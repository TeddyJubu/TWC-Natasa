// @vitest-environment jsdom
// An admin has one page, /admin: the club, then her own profile (owner's request, 2026-12-21). There an admin who is a
// member has the member's cards for her tier; one with no membership only who she is and how she signs in. An admin
// signs in as a member does, with her password alone (owner's decision, 2026-12-21), so /account always leads to /admin.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Profile } from "@/features/members/queries";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

const auth = vi.hoisted(() => ({ listAccounts: vi.fn(), changePassword: vi.fn(), deleteUser: vi.fn(), signOut: vi.fn() }));
// The unsaved-changes blocker's options, last render first.
const blocker = vi.hoisted(() => ({ opts: undefined as { disabled?: boolean } | undefined }));
// Every read of a card that answers members (and, for some, admins) only: a page that draws no such card never asks.
const asked = vi.hoisted(() => [] as string[]);

vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/events/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/calendar-feed/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/billing/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/badges/fns", () => ({ memberBadgesFn: async () => ({}) }));
vi.mock("@/features/lexicon-ai/fns", () => ({ helperStateFn: async () => null, youBothSummaryFn: async () => null }));
vi.mock("@/features/weekly/fns", () => ({ weeklyQuestionFn: async () => { asked.push("weekly"); return null; }, answerWeeklyFn: async () => null }));
vi.mock("@/features/market/fns", () => ({ ownMarketFn: async () => { asked.push("market"); return { items: [], visibility: "members", limit: 6, offers: false }; } }));
vi.mock("@/features/portfolio/fns", () => ({ ownPortfolioFn: async () => { asked.push("portfolio"); return { open: true, photos: [] }; }, removePortfolioPhotoFn: async () => null }));
vi.mock("@/features/leads/fns", () => ({
  ownLeadsFn: async () => { asked.push("leads"); return { open: false, leads: [] }; },
  profileStatsFn: async () => ({ open: true, month: { views: 12, leads: 2 }, weeks: [] }),
}));
vi.mock("@/features/lexicon/fns", () => ({
  ownLexiconFn: async () => ({
    answers: {}, visibility: { story: "members", business: "everyone", looking: "members", favorites: "members", fun: "members", month: "members" },
    cardPrompts: [], currently: "", tier: "member", founding: false, ambassador: false,
    star: { points: { cover: false, story: false, business: false, favorites: false, looking: false }, lit: 0, full: false },
  }),
}));
vi.mock("@/features/guestbook/fns", () => {
  const own = { visibility: "members", open: true, pending: [], approved: [], declined: [], written: [] };
  return { ownGuestbookFn: async () => { asked.push("guestbook"); return own; }, decideGuestbookNoteFn: async () => own, setGuestbookVisibilityFn: async () => own };
});
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
vi.mock("@/app/auth-client", () => ({ getAuthClient: async () => auth }));
vi.mock("@/features/notifications/Bell", () => ({ NotificationBell: () => null }));
vi.mock("@/features/eve/EveLauncher", () => ({ EveLauncher: () => <aside aria-label="Eve" />, EveBarButton: () => <button type="button">Open Eve</button> }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useBlocker: (opts: { disabled?: boolean }) => { blocker.opts = opts; return { status: "idle" }; },
  Navigate: ({ to, hash }: { to: string; hash?: string }) => <p data-testid="sent">{`${to}#${hash ?? ""}`}</p> }));

import { Route } from "@/routes/_authenticated/account";
import { YourProfile } from "@/features/admin/home/You";
import { ADMIN_SECTIONS, ADMIN_ACCOUNT, MY_ACCOUNT, ownHash } from "@/app/layout/shell-nav";
import { AirShell } from "./AirShell";

vi.spyOn(Route, "useRouteContext").mockReturnValue({ user: { id: "u1", email: "nora@example.test" } } as never);
const Page = Route.options.component as React.ComponentType;
beforeEach(() => {
  asked.length = 0;
  localStorage.setItem("twc-youre-in:v1:u1", "1");
  auth.listAccounts.mockResolvedValue({ data: [{ providerId: "credential" }], error: null });
});
afterEach(() => { cleanup(); fake.reset(); vi.clearAllMocks(); blocker.opts = undefined; });

const profile: Profile = {
  id: "u1", full_name: "Nora Example", role_title: "", business: "", neighborhood: null, specialty: "", bio: "", looking_for: "", website: "",
  avatar_path: null, business_logo_url: null, cover_path: null, directory_visible: false, public_profile: false, directory_public: false, status: "pending", catalogue_number: null,
  member_since: null, card_color: "mustard", tier: "member", founding: false, ambassador: false, currently: "", created_at: "", updated_at: "",
};
const member = (tier: Profile["tier"]): Partial<Profile> => ({ status: "approved", catalogue_number: 3, member_since: "2026-01-05T12:00:00Z", directory_visible: true, neighborhood: "Astoria", tier });
const noBilling = { enabled: true, status: "none", payLink: null, choices: [], cardSaved: false, portal: false };
type Role = "admin" | undefined;

const viewerOf = (role: Role, p: Profile) => ({
  signedIn: true, member: p.status === "approved", admin: role === "admin", declined: p.status === "declined",
  business: p.status === "approved" && p.tier === "business",
});
function renderAs(role: Role, over: Partial<Profile> = {}, billing: object = noBilling) {
  const mine = { ...profile, ...over };
  // An admin's cards are on /admin, under the club; everyone else's page is /account.
  return renderWithQueries(role === "admin" ? <main><YourProfile me={{ id: "u1", name: "Nora", email: "nora@example.test" }} /></main> : <Page />, [
    [["viewer"], viewerOf(role, mine)],
    [["profile", "u1"], { profile: mine, avatarUrl: undefined, hasApplication: mine.status !== "pending" }],
    [["calendar-feed", "u1"], { on: false, since: null }],
    [["billing", "u1"], billing],
    [["events"], []], [["rsvps", "u1"], []], [["rsvps", "u1", "plans"], []],
    [["booking", "u1"], null], [["booking", "u1", "payment"], { cents: null, confirming: false }],
    [["intros", "u1", mine.neighborhood], []], [["rsvps", "u1", "passport"], { kinds: [0, 0, 0, 0, 0, 0, 0, 0], other: 0 }],
  ]);
}
const sections = () => [...screen.getByRole("main").querySelectorAll("section[id]")].map((s) => s.id).filter((id) => id !== "profile-point" && id !== "your-profile"); // the star's panel is part of Profile, and the last is all of it
const flags = () => [...document.querySelectorAll(".me-id__flags > *")].map((f) => f.textContent);
const openMenu = () => {
  fireEvent.click(screen.getByRole("button", { name: /account menu/ }));
  return within(screen.getByRole("navigation", { name: "My account" })).getAllByRole("link");
};
const anchors = (links: HTMLElement[]) => links.map((a) => a.getAttribute("href")!).filter((h) => h.includes("#")).map((h) => h.split("#")[1]!);
const region = (name: string) => within(screen.getByRole("region", { name }));

const MEMBER_CARDS = ["profile", "visibility", "lexicon", "weekly", "directory-card", "words", "where", "membership", "events", "calendar-feed", "market", "headshot", "guestbook", "introductions"];
const ADMIN_CARDS = ["profile", "directory-card", "words", "calendar-feed"];
/** What an admin with no membership must never read: an application's words, or a promise of what waits behind one. */
const APPLICANT = /no application|not approved|under review|being reviewed|my application|your application|welcomed in|until you apply|not yet applied|haven’t applied|weren’t able to offer/i;

describe("an admin's /account", () => {
  const land = (hash: string, viewer: object = viewerOf("admin", profile)) => {
    window.history.replaceState(null, "", `/account${hash}`);
    renderWithQueries(<Page />, [[["viewer"], viewer], [["profile", "u1"], { profile, hasApplication: false }], [["billing", "u1"], noBilling], [["calendar-feed", "u1"], { on: false, since: null }]]);
  };
  afterEach(() => window.history.replaceState(null, "", "/"));

  it.each([["", ""], ["#settings", "settings"], ["#headshot-paid", "headshot-paid"], ["#public-card", "directory-card"], ["#events", "your-events"]])("%s leads to her one page, on the same card", (from, to) => {
    land(from);
    expect(screen.getByTestId("sent").textContent).toBe(`/admin#${to}`);
  });

  it("no card of hers goes by the name of one of the club's pages, which /admin#<name> opens", () => {
    for (const { hash } of [...MY_ACCOUNT, ...ADMIN_ACCOUNT]) expect(ADMIN_SECTIONS as readonly string[], hash).not.toContain(ownHash(hash));
  });
});

describe("an admin who is a member", () => {
  it("Business: her tier, the month's numbers and every card of a member's, under the club", async () => {
    renderAs("admin", member("business"));
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull(); // the page's own is Home
    expect(screen.getByRole("heading", { level: 3, name: "Nora Example" })).toBeTruthy();
    expect(flags()).toEqual(["Business"]);
    expect(sections()).toEqual([...MEMBER_CARDS, "settings"]);
    expect(await screen.findByText("12")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Membership billing" })).toBeNull();
  });

  it.each(["member", "guest", "nonprofit"] as const)("%s: the cards of her tier, and no field that sells her an upgrade", (tier) => {
    renderAs("admin", member(tier));
    expect(flags()).toEqual([{ member: "Member", guest: "Guest", nonprofit: "Nonprofit" }[tier]]);
    expect(sections()).toEqual([...MEMBER_CARDS, "settings"]);
    expect(screen.queryByRole("heading", { name: /promote your business/i })).toBeNull();
    // Nothing about a sign-in step waits in her week, and her settings read as a member's with one line about her password.
    expect(document.querySelector(".me-week")?.textContent ?? "").not.toMatch(/two-step|sign in again/i);
    expect(region("Account settings").getByText("Your sign-in · 2 of 2 steps set")).toBeTruthy();
    expect(region("Account settings").getByText(/Your password also opens the admin pages/)).toBeTruthy();
  });

  it("the same member without the role still has /account, with the upgrade field", () => {
    renderAs(undefined, member("member"));
    expect(screen.getByRole("heading", { name: /promote your business/i })).toBeTruthy();
    expect(sections()).toEqual([...MEMBER_CARDS, "settings"]);
    expect(screen.queryByRole("complementary", { name: "Eve" })).toBeNull();
  });
});

describe("an admin with no membership", () => {
  it.each(["pending", "declined"] as const)("%s: only who she is and how she signs in, and not a word about applying", async (status) => {
    renderAs("admin", { status });
    expect(screen.getByRole("heading", { level: 3, name: "Nora Example" })).toBeTruthy();
    expect(flags()).toEqual(["Admin"]);
    expect(screen.getByText("This account runs the club as an admin. It has no membership, so it isn’t in the directory and has no member card or number.")).toBeTruthy();
    expect(sections()).toEqual([...ADMIN_CARDS, "settings"]);
    // She signs in with her password alone, which also opens the admin pages, and the page says so.
    expect(await region("Account settings").findByText(/Your password also opens the admin pages/)).toBeTruthy();
    expect(region("Account settings").queryByText(/two-step|code we email|12 hours/i)).toBeNull();
    // Nothing members would open on a page she hasn't got, so none of those reads is sent.
    expect(asked).toEqual([]);
    const main = screen.getByRole("main");
    expect(main.textContent).not.toMatch(APPLICANT);
    expect(main.querySelector("a[href^='/join'], a[href^='/contact?']")).toBeNull();
    expect(within(main).queryByRole("button", { name: /show my card|view directory card|preview/i })).toBeNull();
    expect(main.textContent).not.toMatch(/\bN[oº°]\.? ?\d/);
  });

  it("the same words for a member's visitor: an applicant without the role still reads where her application stands", () => {
    renderAs(undefined);
    expect(screen.getByRole("main").textContent).toMatch(APPLICANT);
    // The solid flag is the admin's alone.
    expect(document.querySelector(".twc-flag--solid")).toBeNull();
    expect(screen.queryByRole("button", { name: /Admin, account menu/ })).toBeNull();
    expect(sections()).toContain("unlocks");
  });

  it("changes her name with only that field sent, and asks before it is dropped", async () => {
    renderAs("admin");
    expect(blocker.opts?.disabled).toBe(true);
    const card = region("Your details");
    fireEvent.click(card.getByRole("button", { name: "Edit your details" }));
    fireEvent.change(card.getByLabelText("Full name"), { target: { value: "Nora Sample" } });
    expect(blocker.opts?.disabled).toBe(false);
    expect(screen.queryByRole("button", { name: /preview/i })).toBeNull();
    fake.results = [{ ...profile, full_name: "Nora Sample" }];
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(fake.calls).toContainEqual(["saveProfileFn", { full_name: "Nora Sample" }]));
    await waitFor(() => expect(blocker.opts?.disabled).toBe(true));
  });

  it("keeps the way to her payments while there is something to manage, in the menu too, and shows nothing otherwise", () => {
    renderAs("admin", {}, { ...noBilling, status: "active", portal: true });
    expect(region("Membership billing").getByRole("link", { name: "Payments and membership" }).getAttribute("href")).toBe("/account/billing");
    cleanup();
    renderAs("admin");
    expect(screen.queryByRole("region", { name: "Membership billing" })).toBeNull();
  });
});

describe("the account menu", () => {
  const states: [string, Role, Partial<Profile>][] = [
    ["Business", "admin", member("business")], ["Member", "admin", member("member")], ["pending", "admin", {}], ["declined", "admin", { status: "declined" }],
    ["a member without the role", undefined, member("member")],
  ];
  const noRole = states.filter(([, role]) => role === undefined);
  it.each(noRole)("%s: lists the sections /account draws, in its order", (_name, role, over) => {
    renderAs(role, over);
    const links = openMenu();
    expect(anchors(links)).toEqual(sections());
    expect(links[0]!.textContent).toBe("Profile");
    expect(links.at(-1)!.textContent).toBe("Notifications");
  });

  it.each(states)("%s: from another page every item leads to a card that is drawn, on /admin for an admin", (_name, role, over) => {
    renderAs(role, over);
    const drawn = sections().map((id) => (role === "admin" ? ownHash(id) : id));
    for (const id of drawn) expect(document.getElementById(id), id).toBeTruthy();
    cleanup();
    const mine = { ...profile, ...over };
    renderWithQueries(
      <AirShell page="/feed" admin={role === "admin"} declined={mine.status === "declined"} name={mine.full_name} catalogueNumber={mine.catalogue_number}><main /></AirShell>,
      [[["viewer"], viewerOf(role, mine)]],
    );
    const home = role === "admin" ? "/admin" : "/account";
    expect(within(screen.getByRole("navigation", { name: "Members" })).getByRole("link", { name: "My profile" }).getAttribute("href")).toBe(home);
    const links = openMenu();
    expect(links[0]!.textContent).toBe(role === "admin" ? "Admin" : "Profile");
    expect(anchors(links)).toEqual(drawn);
    for (const a of links.filter((l) => l.getAttribute("href")!.includes("#"))) expect(a.getAttribute("href")).toContain(`${home}#`);
  });
});
