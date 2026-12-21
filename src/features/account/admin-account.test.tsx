// @vitest-environment jsdom
// One My profile for everyone (owner's request, 2026-12-19, over 2026-12-15's separate admin account): an admin who is a
// member gets the member's page for her tier; one with no membership gets the same page with only what is true of her.
// An admin signs in as a member does, so the role alone decides (owner's decision, 2026-12-21: no second step).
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
  const own = { visibility: "members", open: true, pending: [], approved: [], declined: [] };
  return { ownGuestbookFn: async () => { asked.push("guestbook"); return own; }, decideGuestbookNoteFn: async () => own, setGuestbookVisibilityFn: async () => own };
});
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
vi.mock("@/app/auth-client", () => ({ getAuthClient: async () => auth }));
vi.mock("@/features/notifications/Bell", () => ({ NotificationBell: () => null }));
vi.mock("@/features/eve/EveLauncher", () => ({ EveLauncher: () => <aside aria-label="Eve" />, EveBarButton: () => <button type="button">Open Eve</button> }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useBlocker: (opts: { disabled?: boolean }) => { blocker.opts = opts; return { status: "idle" }; } }));

import { Route } from "@/routes/_authenticated/account";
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
const noBilling = { enabled: true, status: "none", payLink: null, cardSaved: false, portal: false };
type Role = "admin" | undefined;

const viewerOf = (role: Role, p: Profile) => ({
  signedIn: true, member: p.status === "approved", admin: role === "admin", declined: p.status === "declined" && role !== "admin",
  business: p.status === "approved" && p.tier === "business",
});
function renderAs(role: Role, over: Partial<Profile> = {}, billing: object = noBilling) {
  const mine = { ...profile, ...over };
  return renderWithQueries(<Page />, [
    [["viewer"], viewerOf(role, mine)],
    [["profile", "u1"], { profile: mine, avatarUrl: undefined, hasApplication: mine.status !== "pending" }],
    [["calendar-feed", "u1"], { on: false, since: null }],
    [["billing", "u1"], billing],
    [["events"], []], [["rsvps", "u1"], []], [["rsvps", "u1", "plans"], []],
    [["booking", "u1"], null], [["booking", "u1", "payment"], { cents: null, confirming: false }],
    [["intros", "u1", mine.neighborhood], []], [["rsvps", "u1", "passport"], { kinds: [0, 0, 0, 0, 0, 0, 0, 0], other: 0 }],
  ]);
}
const sections = () => [...screen.getByRole("main").querySelectorAll("section[id]")].map((s) => s.id).filter((id) => id !== "profile-point"); // the star's panel is part of Profile
const flags = () => [...document.querySelectorAll(".me-id__flags > *")].map((f) => f.textContent);
/** The banner over the page of an account that runs the club and has no membership: its words, and the notice that holds them. */
const BANNER = "You’re signed in as the club admin";
const banner = () => screen.queryByText(BANNER)?.closest<HTMLElement>(".twc-notice") ?? null;
const openMenu = () => {
  fireEvent.click(screen.getByRole("button", { name: /account menu/ }));
  return within(screen.getByRole("navigation", { name: "My account" })).getAllByRole("link");
};
const anchors = (links: HTMLElement[]) => links.map((a) => a.getAttribute("href")!).filter((h) => h.includes("#")).map((h) => h.split("#")[1]!);
const region = (name: string) => within(screen.getByRole("region", { name }));

const MEMBER_CARDS = ["profile", "visibility", "lexicon", "weekly", "directory-card", "words", "where", "membership", "events", "calendar-feed", "market", "headshot", "guestbook", "introductions"];
const ADMIN_CARDS = ["profile", "lexicon", "weekly", "directory-card", "words", "calendar-feed", "market"];
/** What an admin with no membership must never read: an application's words, or a promise of what waits behind one. */
const APPLICANT = /no application|not approved|under review|being reviewed|my application|your application|welcomed in|until you apply|not yet applied|haven’t applied|weren’t able to offer/i;

describe("an admin who is a member", () => {
  it("Business: the member's page with her tier, the month's numbers, every card, then Admin and Account settings", async () => {
    renderAs("admin", member("business"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nora Example");
    expect(flags()).toEqual(["Business"]);
    expect(sections()).toEqual([...MEMBER_CARDS, "admin", "settings"]);
    expect(await screen.findByText("12")).toBeTruthy();
    expect(screen.getByRole("link", { name: "My profile" }).getAttribute("aria-current")).toBe("page");
    expect(within(screen.getByRole("navigation", { name: "Members" })).getByRole("link", { name: "Membership" }).getAttribute("href")).toBe("/membership");
    expect(screen.getByRole("button", { name: "Nora Example, Business, Admin, account menu" })).toBeTruthy();
    // A member who runs the club has a membership: the banner's words would not be true of her.
    expect(banner()).toBeNull();
    expect(document.querySelector(".me-id .twc-flag--solid")).toBeNull();
    expect(screen.queryByRole("region", { name: "Membership billing" })).toBeNull();
  });

  it.each(["member", "guest", "nonprofit"] as const)("%s: the page of her tier, and no field that sells her an upgrade", (tier) => {
    renderAs("admin", member(tier));
    expect(flags()).toEqual([{ member: "Member", guest: "Guest", nonprofit: "Nonprofit" }[tier]]);
    expect(sections()).toEqual([...MEMBER_CARDS, "admin", "settings"]);
    expect(screen.queryByRole("heading", { name: /promote your business/i })).toBeNull();
    expect(within(screen.getByRole("navigation", { name: "Members" })).queryByRole("link", { name: "Upgrade" })).toBeNull();
  });

  it("the same member without the role still has the upgrade field, and no Admin section", () => {
    renderAs(undefined, member("member"));
    expect(screen.getByRole("heading", { name: /promote your business/i })).toBeTruthy();
    expect(sections()).toEqual([...MEMBER_CARDS, "settings"]);
    expect(screen.queryByRole("complementary", { name: "Eve" })).toBeNull();
  });
});

describe("an admin with no membership", () => {
  it.each(["pending", "declined"] as const)("%s: the same page with only what is true of her, and not a word about applying", async (status) => {
    renderAs("admin", { status });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Nora Example");
    expect(flags()).toEqual(["Admin"]);
    // The badge by her name is the solid one, so it is never read as a plan.
    expect(document.querySelector(".me-id__flags .twc-flag--solid")?.textContent).toBe("Admin");
    // The banner is the first thing in the page, over her name, and says in plain words what this account is and is not.
    // Each word is true of what the page draws for her: no card to show, no number, no place in the directory.
    const note = banner()!;
    expect(note.textContent).toBe(`${BANNER}This account runs the club. It has no membership, so it has no member card or number and isn’t in the directory. That’s how it differs from a member’s page.`);
    expect(screen.getByRole("main").firstElementChild!.contains(note)).toBe(true);
    expect(note.compareDocumentPosition(screen.getByRole("heading", { level: 1 })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Said once: the line that used to stand under her name is the banner now.
    expect(screen.queryAllByText(/runs the club/)).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Nora Example, Admin, account menu" })).toBeTruthy();
    expect(sections()).toEqual([...ADMIN_CARDS, "admin", "settings"]);
    // The feed's and rooms' author line is her work and neighborhood (feed.server.ts), so the line may not promise otherwise.
    expect(screen.getByText("Your name, role, business and neighborhood show on what you post. Only you and the other admins see the rest.")).toBeTruthy();
    await waitFor(() => expect(asked).toEqual(expect.arrayContaining(["weekly", "market"])));
    // Reads the server answers members only are never sent.
    expect(asked).not.toContain("guestbook");
    expect(asked).not.toContain("leads");
    expect(asked).not.toContain("portfolio");
    const main = screen.getByRole("main");
    expect(main.textContent).not.toMatch(APPLICANT);
    expect(main.querySelector("a[href^='/join'], a[href^='/contact?']")).toBeNull();
    expect(within(main).queryByRole("button", { name: /show my card|view directory card|preview/i })).toBeNull();
    expect(main.textContent).not.toMatch(/\bN[oº°]\.? ?\d/);
  });

  it("the same words for a member's visitor: an applicant without the role still reads where her application stands", () => {
    renderAs(undefined);
    expect(screen.getByRole("main").textContent).toMatch(APPLICANT);
    // The banner and the solid flag are the admin's alone.
    expect(banner()).toBeNull();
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
    expect(anchors(openMenu())).toEqual(sections());
    cleanup();
    renderAs("admin");
    expect(screen.queryByRole("region", { name: "Membership billing" })).toBeNull();
  });
});

describe("the Admin section", () => {
  it("is just before Account settings, with the way to the admin pages and Eve", () => {
    renderAs("admin", member("business"));
    const admin = region("Admin");
    expect(admin.getByRole("link", { name: "Open the admin pages" }).getAttribute("href")).toBe("/admin");
    expect(admin.getByRole("button", { name: "Open Eve" })).toBeTruthy();
    expect(screen.getAllByRole("complementary", { name: "Eve" })).toHaveLength(1);
  });
});

describe("the account menu", () => {
  const states: [string, Role, Partial<Profile>][] = [
    ["Business", "admin", member("business")], ["Member", "admin", member("member")], ["pending", "admin", {}], ["declined", "admin", { status: "declined" }],
    ["a member without the role", undefined, member("member")],
  ];
  it.each(states)("%s: lists the sections the page draws, in its order, Admin first for an admin", (_name, role, over) => {
    renderAs(role, over);
    const links = openMenu();
    expect(anchors(links)).toEqual(sections());
    expect(links[0]!.textContent).toBe(role === "admin" ? "Admin" : "Profile");
    expect(links.at(-1)!.textContent).toBe("Notifications");
  });

  it.each(states)("%s: from another page it names nothing /account won't draw", (_name, role, over) => {
    renderAs(role, over);
    const drawn = sections();
    cleanup();
    const mine = { ...profile, ...over };
    renderWithQueries(
      <AirShell page="/feed" admin={role === "admin"} declined={mine.status === "declined" && role !== "admin"} name={mine.full_name} catalogueNumber={mine.catalogue_number}><main /></AirShell>,
      [[["viewer"], viewerOf(role, mine)]],
    );
    expect(anchors(openMenu())).toEqual(drawn);
  });
});
