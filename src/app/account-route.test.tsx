// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { QueryClient } from "@tanstack/react-query";
import type { MemberProfile } from "@/index";
import { demoMembers } from "@/showcase/demo-members";
import type { Profile } from "@/features/members/queries";
import { NEIGHBORHOOD_SEED } from "@/features/neighborhoods/queries";
import { chooseValue, renderWithQueries, selectOptions } from "@/test/dom";
import { PassDialog } from "@/features/account/MemberPass";
import { restoreTz, setTz } from "@/test/tz";
import { fake } from "@/test/fake-fns";

// The page's unsaved-changes blocker: the options it registers, last render first.
type BlockerOpts = { shouldBlockFn: (a: { current: { pathname: string }; next: { pathname: string } }) => Promise<boolean>; disabled?: boolean; enableBeforeUnload?: boolean };
const blocker = vi.hoisted(() => ({ opts: undefined as BlockerOpts | undefined }));
const auth = vi.hoisted(() => ({ listAccounts: vi.fn(), changePassword: vi.fn(), deleteUser: vi.fn(), signOut: vi.fn() }));

vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/events/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/calendar-feed/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/weekly/fns", () => ({ weeklyQuestionFn: async () => null, answerWeeklyFn: async () => null, profileWeeklyFn: async () => [], adminWeeksFn: async () => null, setWeeklyQuestionFn: async () => null, removeWeeklyQuestionFn: async () => null, removeWeeklyAnswerFn: async () => null, weeklyEmailFn: async () => ({ offered: false, on: true }), setWeeklyEmailFn: async () => ({ offered: false, on: true }) }));
// Her portfolio and badges load on their own too (their rules: portfolio.test.ts, badges' own tests).
const portfolio = vi.hoisted(() => ({ open: true, photos: [] as { id: number; url: string; alt: string }[] }));
vi.mock("@/features/portfolio/fns", () => ({ ownPortfolioFn: async () => ({ open: portfolio.open, photos: portfolio.photos }), memberPortfolioFn: async () => null, removePortfolioPhotoFn: async () => ({ open: true, photos: [] }) }));
vi.mock("@/features/badges/fns", () => ({ memberBadgesFn: async () => ({ "catalogue-27": ["founding"] }), setAwardedBadgeFn: async () => null, starsOfTheMonthFn: async () => [], setStarOfTheMonthFn: async () => null }));
vi.mock("@/features/market/fns", () => ({ ownMarketFn: async () => ({ items: [], visibility: "members", limit: 6, offers: false }), marketTabFn: async () => null, saveMarketItemFn: async () => null, deleteMarketItemFn: async () => null, setMarketVisibilityFn: async () => null, removeMarketItemFn: async () => null }));
// The Lexicon card loads on its own, outside the queue the other cards' calls share (its own test: lexicon-draft.test.ts).
const lexiconSaves = vi.hoisted(() => [] as unknown[]);
vi.mock("@/features/lexicon/fns", () => {
  const own = {
    answers: {}, visibility: { story: "members", business: "everyone", looking: "members", favorites: "members", fun: "members", month: "members" },
    cardPrompts: [], currently: "", tier: "member", founding: false, ambassador: false,
    star: { points: { cover: false, story: false, business: false, favorites: false, looking: false }, lit: 0, full: false },
  };
  // Her own page's card, as the server gives it to "View directory card" (fictional).
  const card = {
    key: "catalogue-27", catalogueNumber: 27, slug: "rosa-diaz-27", name: "Rosa Diaz", role: "Founder", business: "Diaz Bakery", neighborhood: "Astoria",
    constellation: "wq", tier: "member", founding: false, ambassador: false, starFull: false,
    back: { answers: [{ prompt: "spot", tab: "favorites", label: "Your favorite neighborhood spot", text: "Kinship Coffee", value: { kind: "name", name: "Kinship Coffee" } }] },
  };
  const page = { card, own: true, star: own.star, tabs: [], youBoth: null, neighbors: [] };
  return { ownLexiconFn: async () => own, saveLexiconFn: async ({ data }: { data: unknown }) => { lexiconSaves.push(data); return own; }, lexiconDirectoryFn: async () => [], lexiconProfileFn: async () => page, meTooFn: async () => [], setMemberTierFn: async () => null };
});
// "Help me write it" (SYE-94): off here, as it is unless the server's AI_HELPER is on (its dialog: HelpMeWrite.test.tsx).
const helper = vi.hoisted(() => ({ state: null as { left: number | null } | null, read: 0 }));
vi.mock("@/features/lexicon-ai/fns", () => ({ helperStateFn: async () => { helper.read++; return helper.state; }, youBothSummaryFn: async () => null }));
// The Guestbook card loads on its own too (its rules: src/features/guestbook/guestbook.test.ts and policy.test.ts).
vi.mock("@/features/guestbook/fns", () => {
  const own = { visibility: "members", open: true, pending: [], approved: [], declined: [], written: [] };
  return {
    ownGuestbookFn: async () => own, decideGuestbookNoteFn: async () => own, setGuestbookVisibilityFn: async () => own, guestbookFn: async () => null,
    writeGuestbookNoteFn: async () => null, deleteOwnGuestbookNoteFn: async () => ({ ok: true }), adminRemoveGuestbookNoteFn: async () => ({ ok: true }),
  };
});
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
vi.mock("@/app/auth-client", () => ({ getAuthClient: async () => auth }));
vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs,
  useBlocker: (opts: BlockerOpts) => { blocker.opts = opts; return { status: "idle" }; },
}));

import { Route } from "@/routes/_authenticated/account";

vi.spyOn(Route, "useRouteContext").mockReturnValue({ user: { id: "u1", email: "rosa@example.test" } } as never);
const Page = Route.options.component as React.ComponentType;
beforeEach(() => {
  // Hide the one-time “You’re in” panel unless a test clears storage on purpose.
  localStorage.setItem("twc-youre-in:v1:u1", "1");
  auth.listAccounts.mockResolvedValue({ data: [{ providerId: "credential" }], error: null });
});
afterEach(() => {
  cleanup();
  fake.reset();
  vi.clearAllMocks();
  blocker.opts = undefined;
});

const base: Profile = {
  id: "u1", full_name: "Rosa Diaz", role_title: "Founder", business: "Diaz Bakery", neighborhood: "Astoria",
  specialty: "Food", bio: "", looking_for: "", website: "", avatar_path: null, business_logo_url: null, directory_visible: false,
  public_profile: false, directory_public: false, status: "approved", catalogue_number: 27, member_since: "2026-01-05T12:00:00Z", card_color: "mustard", tier: "member", founding: false, ambassador: false, currently: "", cover_path: null,
  created_at: "", updated_at: "",
};

const card = (name: string, n: number): MemberProfile => ({
  id: `u-${n}`, name, role: "Maker", business: `${name} Co`, neighborhood: "Astoria", area: "Western Queens", specialty: "",
  bio: "", lookingFor: "", image: "x.jpg", imageAlt: `Portrait of ${name}`, catalogueNumber: n,
});

const viewer = (admin = false) => [["viewer"], { signedIn: true, member: true, admin }] as [unknown[], unknown];

function renderAccount(
  over: Partial<Profile> = {}, intros: MemberProfile[] = [], events: unknown[] = [], admin = false,
  extra: [unknown[], unknown][] = [], logoUrl?: string,
) {
  const profile = { ...base, ...over };
  return renderWithQueries(<Page />, [
    viewer(admin),
    [["profile", "u1"], { profile, avatarUrl: undefined, logoUrl }],
    [["events"], events],
    [["rsvps", "u1"], []],
    [["rsvps", "u1", "plans"], []],
    [["booking", "u1"], null],
    [["booking", "u1", "payment"], { cents: null, confirming: false }],
    [["intros", "u1", profile.neighborhood], intros],
    [["calendar-feed", "u1"], { on: false, since: null }],
    [["rsvps", "u1", "passport"], { kinds: [0, 6, 2, 1, 0, 0, 0, 0], other: 0 }],
    ...extra,
  ]);
}

const button = (name: RegExp | string) => screen.getByRole("button", { name }) as HTMLButtonElement;
/** The profile's save bar; its buttons are read inside it, since a search by role through the whole page takes most of a second on a busy machine. */
const saveBar = () => within(document.getElementById("account-profile")!.closest(".ui-savebar-strip") as HTMLElement);
const save = () => saveBar().getByRole("button", { name: /save changes/i }) as HTMLButtonElement;
/** The save bar holds no buttons until something changed. */
const noSave = () => saveBar().queryByRole("button", { name: /save changes/i }) === null;
/** The save bar's own words (other parts of the page have theirs: a loading line, a field's counter, "Password changed"). */
const status = () => saveBar().getByRole("status").textContent;
/** The page's error line, found by its attribute for the same reason. */
const alertShown = () => waitFor(() => {
  const line = document.querySelector<HTMLElement>('[role="alert"]');
  expect(line).not.toBeNull();
  return line!;
});
/** Her directory card's part of the page; its button and fields are read inside it, for the save bar's reason. */
const directoryCard = () => within(document.getElementById("directory-card")!);
const editDirectoryCard = () => fireEvent.click(directoryCard().getByRole("button", { name: "Edit directory card" }));

describe("/account", () => {
  describe("business logo", () => {
    const png = () => new File(["x"], "logo.PNG", { type: "image/png" });

    it("is optional: an upload stores it in her own avatars folder and points her profile at it", async () => {
      renderAccount();
      expect(screen.queryByRole("button", { name: /remove logo/i })).toBeNull();
      fake.results = [{ ...base, business_logo_url: "u1/logo-1.png" }];
      fireEvent.change(screen.getByLabelText(/add business logo/i), { target: { files: [png()] } });
      await waitFor(() => expect(fake.calls.map(([c]) => c)).toContain("/api/images"));
      const form = fake.calls.find(([c]) => c === "/api/images")![1] as FormData;
      expect([form.get("kind"), (form.get("file") as File).name]).toEqual(["logo", "logo.PNG"]);
    });

    it("rejects a GIF or a file over 5 MB before any upload", async () => {
      renderAccount();
      const input = screen.getByLabelText(/add business logo/i);
      fireEvent.change(input, { target: { files: [new File(["x"], "a.gif", { type: "image/gif" })] } });
      expect((await alertShown()).textContent).toMatch(/JPG, PNG or WebP/);
      const big = new File(["x"], "big.png", { type: "image/png" });
      Object.defineProperty(big, "size", { value: 5 * 1024 * 1024 + 1 });
      fireEvent.change(input, { target: { files: [big] } });
      await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/over 5 MB/));
      expect(fake.calls.filter(([c]) => c === "/api/images")).toEqual([]);
    });

    it("shows her logo with a Remove button that clears it and deletes the file", async () => {
      renderAccount({ business_logo_url: "u1/logo-1.png" }, [], [], false, [], "https://club.test/media/avatars/u1/logo-1.png");
      expect((screen.getByRole("img", { name: "Diaz Bakery logo" }) as HTMLImageElement).src).toBe("https://club.test/media/avatars/u1/logo-1.png");
      fake.results = [{ ...base, business_logo_url: null }];
      fireEvent.click(screen.getByRole("button", { name: /remove logo/i }));
      await waitFor(() => expect(fake.calls).toContainEqual(["removeLogoFn"]));
    });
  });

  it("announces loading with role=status", () => {
    fake.results = [new Promise(() => {}) as never];
    renderWithQueries(<Page />, [viewer()]);
    expect(screen.getByRole("status")).toBeTruthy();
    // The landmark exists while loading, so route focus has a target (T28).
    expect(screen.getByRole("main").id).toBe("main");
  });

  it("the not-found screen sits in main#main too", async () => {
    fake.results = [null];
    renderWithQueries(<Page />, [viewer()]);
    expect(await screen.findByText("Profile Not Found")).toBeTruthy();
    expect(screen.getByRole("main").id).toBe("main");
  });

  it("names no way to the admin pages, and the account menu carries the flag it shows (WCAG 2.5.3)", () => {
    renderAccount();
    const menu = screen.getByRole("button", { name: /account menu/ });
    expect(menu.getAttribute("aria-label")).toContain(menu.querySelector(".twc-flag")!.textContent!);
    fireEvent.click(menu);
    expect(screen.queryByRole("link", { name: "Admin" })).toBeNull();
  });

  it("shows a declined application as declined, not in review", () => {
    renderAccount({ status: "declined", catalogue_number: null });
    expect(screen.getAllByText(/not approved/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/in review/i)).toBeNull();
    expect(screen.queryByText(/application pending/i)).toBeNull();
    expect(screen.queryByText(/being reviewed/i)).toBeNull();
    expect(screen.getByText("Application not approved")).toBeTruthy();
    expect(screen.getByText(/weren’t able to offer you a membership/i)).toBeTruthy();
  });

  it("says a declined member's new application is under review", () => {
    const profile = { ...base, status: "declined", catalogue_number: null } as Profile;
    renderAccount({ status: "declined", catalogue_number: null }, [], [], false, [[["profile", "u1"], { profile, avatarUrl: undefined, hasApplication: true, appliedAt: "2026-12-20T12:00:00Z" }]]);
    expect(screen.getByText("Application under review")).toBeTruthy();
    expect(screen.getByText(/We have your new application/)).toBeTruthy();
    expect(screen.queryByText(/not approved|weren’t able to offer/i)).toBeNull();
  });

  it("a guest-tier member is told other members are locked, never that nobody lives near her", () => {
    const locked = { directory: "Members only. Upgrade to Member." };
    renderAccount({ tier: "guest" }, [], [], false, [[["viewer"], { signedIn: true, member: true, admin: false, locked }]]);
    const main = screen.getByRole("main");
    expect(main.textContent).not.toMatch(/Just you, for now|No introductions yet/);
    expect(document.getElementById("introductions")!.textContent).toContain("Members only.");
    expect(document.querySelector('.me-counts a[href="#introductions"]')).toBeNull();
  });

  it("a declined account sees only the head and Account settings: nothing to fill in, nothing promised", () => {
    renderAccount({ status: "declined", catalogue_number: null, neighborhood: null });
    const main = screen.getByRole("main");
    expect([...main.querySelectorAll("section[id]")].map((s) => s.id)).toEqual(["profile", "settings"]);
    expect(main.textContent).not.toMatch(/welcomed in|once you’re approved|once your membership|this time|you’ll meet|save your seat|how neighbors see you|choose your neighborhood/i);
    // No map, card, words or visibility to edit, and no card to preview.
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: /^edit|^add|view directory card/i })).toBeNull();
    expect(screen.queryByRole("region", { name: "Membership" })).toBeNull();
    const contact = screen.getAllByRole("link", { name: /contact us/i });
    expect(contact).toHaveLength(2); // the head's honest message, and changing her email in Account settings
    for (const link of contact) expect(link.getAttribute("href")).toBe("/contact");
    expect(screen.queryByRole("link", { name: /start your application/i })).toBeNull();
    // Her account is still hers: password and delete.
    const settings = screen.getByRole("region", { name: "Account settings" });
    expect(within(settings).getByRole("button", { name: "Change password" })).toBeTruthy();
    expect(within(settings).getByRole("button", { name: "Delete my account" })).toBeTruthy();
    // The menu offers only what is on the page.
    fireEvent.click(screen.getByRole("button", { name: /account menu/ }));
    const nav = screen.getByRole("navigation", { name: "My account" });
    expect(within(nav).getAllByRole("link").map((a) => a.textContent)).toEqual(["Profile", "Account settings", "Notifications"]);
  });

  const withApplication = (queryClient: QueryClient) =>
    act(async () => { queryClient.setQueryData(["profile", "u1"], (d: object) => ({ ...d, hasApplication: true })); });

  it("still shows a pending application as in review", async () => {
    const { queryClient } = renderAccount({ status: "pending", catalogue_number: null });
    await withApplication(queryClient);
    await waitFor(() => expect(screen.getByText("Application under review")).toBeTruthy());
    expect(within(screen.getByRole("region", { name: "Membership" })).getByText("Under review")).toBeTruthy();
  });

  // Live check, 2026-12-07: an account made at /auth with no application on file said "Application under review".
  it("a pending account with no application says so, and the membership card agrees", () => {
    renderAccount({ status: "pending", catalogue_number: null, member_since: null });
    expect(screen.getByText("No application yet")).toBeTruthy();
    expect(screen.queryByText(/under review|being reviewed|while you wait/i)).toBeNull();
    expect(screen.getByText(/stays private until you apply/)).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Membership" })).getByText(/You haven’t applied yet/)).toBeTruthy();
  });

  // UX audit ACC-01 (P1): the step that opens everything sits at the top, and again beside her Membership status.
  it("a pending account with no application is offered the application in the head and on Membership", () => {
    renderAccount({ status: "pending", catalogue_number: null, member_since: null });
    const head = screen.getByRole("region", { name: "Rosa Diaz" });
    const pill = within(head).getByRole("link", { name: "Start your application" });
    expect(pill.getAttribute("href")).toBe("/join");
    expect(pill.className.split(" ")).toContain("twc-btn"); // JoinButton, the one join pill (AGENTS.md)
    expect(within(screen.getByRole("region", { name: "Membership" })).getByRole("link", { name: "Start your application" }).getAttribute("href")).toBe("/join");
  });

  it("an applicant waiting on review is offered no application, in the head or on Membership", async () => {
    const { queryClient } = renderAccount({ status: "pending", catalogue_number: null, member_since: null });
    await withApplication(queryClient);
    await waitFor(() => expect(screen.getByText("Application under review")).toBeTruthy());
    expect(screen.queryByRole("link", { name: /start your application/i })).toBeNull();
    expect(document.querySelector("a[href='/join']")).toBeNull();
  });

  it("a pending member sees the review state: honest subline, no verified badge, membership card agrees", async () => {
    const { queryClient } = renderAccount({ status: "pending", catalogue_number: null, member_since: null });
    await withApplication(queryClient);
    expect(screen.getByRole("heading", { level: 1, name: "Rosa Diaz" })).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/application under review/i)).toBeTruthy());
    expect(screen.queryByText(/approved member since/i)).toBeNull();
    expect(screen.queryByText(/verified member/i)).toBeNull();
    expect(screen.queryByText("Verified")).toBeNull();
    const membership = screen.getByRole("region", { name: "Membership" });
    // Her membership card is her application: stamped Under review, and no member number before there is one.
    expect(within(membership).getByRole("article", { name: "Your membership application" })).toBeTruthy();
    expect(within(membership).getByText("Under review")).toBeTruthy();
    expect(within(membership).queryByText("Member no.")).toBeNull();
  });

  it("an approved member's cover: her work and place, her tier and badges, a card preview", async () => {
    renderAccount();
    const cover = screen.getByRole("region", { name: "Rosa Diaz" });
    // What she does, then where, under her name; the surname set in italic; her number and since when beside her portrait.
    expect(within(cover).getByText("Founder · Diaz Bakery")).toBeTruthy();
    expect(within(cover).getByText("Western Queens · Lyra")).toBeTruthy();
    expect(within(cover).getByText(/^No\. 27 · Since Jan/)).toBeTruthy();
    expect((await within(cover).findByText("Founding Member")).classList.contains("twc-flag")).toBe(true);
    expect(within(cover).getByText("Member").classList.contains("twc-flag")).toBe(true);
    expect(within(cover).getByRole("heading", { level: 1 }).querySelector("i")?.textContent).toBe("Diaz");
    fireEvent.click(screen.getByRole("button", { name: "View directory card" }));
    // Her own Lexicon card, the one members see in the directory: her star number on its tab, her answers on its back.
    const pass = screen.getByRole("dialog", { name: "Rosa Diaz" });
    const own = await within(pass).findByRole("article", { name: "Rosa Diaz" });
    expect(own.querySelector(".lex-tab")!.textContent).toContain("Star #27");
    expect(within(own).getByText("Kinship Coffee")).toBeTruthy();
    expect(within(pass).queryByRole("radio")).toBeNull();
    const membership = screen.getByRole("region", { name: "Membership" });
    expect(within(membership).getByRole("article", { name: "Your membership card" })).toBeTruthy();
    expect(within(membership).getByText("WQ-000027")).toBeTruthy();
    expect(within(membership).getByText("Member")).toBeTruthy();
  });

  describe("On your page, what members read there (owner's design, 2026-12-19)", () => {
    const page = () => within(screen.getByRole("region", { name: "On your page" }));
    const block = (title: string) => within(screen.getByRole("heading", { level: 4, name: title }).parentElement!);
    const blocks = () => page().getAllByRole("heading", { level: 4 }).map((h) => h.textContent);

    it("shows her cover image's place, what she says about herself and her passport, and the way to Business under her membership", async () => {
      portfolio.photos = [{ id: 1, url: "/media/avatars/u1/portfolio-1.png", alt: "A tray of buns" }];
      renderAccount({ bio: "I bake.", looking_for: "Cafe owners, photographers" });
      expect(page().getByLabelText(/add a cover image/i)).toBeTruthy();
      expect(blocks()).toEqual(["About", "I can help with", "I’m looking for", "Portfolio", "Recommendations", "Event passport"]);
      expect(block("About").getByText("I bake.")).toBeTruthy();
      expect(block("I’m looking for").getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Cafe owners", "photographers"]);
      expect(block("Event passport").getByText("6 coffees · 2 panels · 1 market")).toBeTruthy();
      expect(await block("Portfolio").findByRole("img", { name: "A tray of buns" })).toBeTruthy();
      expect(await block("Recommendations").findByText(/^None yet/)).toBeTruthy();
      expect(block("Promote your business").getByRole("link", { name: "Upgrade · $145 a year" }).getAttribute("href")).toBe("/membership");
      portfolio.photos = [];
    });

    it("a cover image is sent as one, shown once it lands, and taken off again", async () => {
      renderAccount();
      fake.results = [{ ...base, cover_path: "u1/cover-1.webp" }];
      fireEvent.change(page().getByLabelText(/add a cover image/i), { target: { files: [new File(["x"], "stall.png", { type: "image/png" })] } });
      await waitFor(() => expect(fake.calls.map(([c]) => c)).toContain("/api/images"));
      const form = fake.calls.find(([c]) => c === "/api/images")![1] as FormData;
      expect([form.get("kind"), (form.get("file") as File).name]).toEqual(["cover", "stall.png"]);
      cleanup();
      fake.reset();
      renderAccount({}, [], [], false, [[["profile", "u1"], { profile: { ...base, cover_path: "u1/cover-1.webp" }, avatarUrl: undefined, coverUrl: "/media/avatars/u1/cover-1.webp" }]]);
      expect(page().getByLabelText(/change cover image/i)).toBeTruthy();
      fake.results = [{ ...base, cover_path: null }];
      fireEvent.click(page().getByRole("button", { name: "Remove cover image" }));
      fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }));
      await waitFor(() => expect(fake.calls).toContainEqual(["removeCoverFn"]));
    });

    it("an answer given beside her star is the one the cards keep, over an older edit still waiting there", async () => {
      renderAccount({ role_title: "" });
      editDirectoryCard();
      const role = directoryCard().getByLabelText<HTMLInputElement>(/^role/i); // found once: the wait below would search the whole page at every redraw
      fireEvent.change(role, { target: { value: "An old thought" } });
      fireEvent.change(directoryCard().getByLabelText(/^specialty/i), { target: { value: "Bread" } });
      const star = within((await screen.findByText("Skip for now", { selector: "button" })).closest("section")!);
      fireEvent.click(star.getByRole("button", { name: "Skip for now" })); // her headshot
      fireEvent.change(star.getByLabelText(/^your profession/i), { target: { value: "Baker" } });
      fake.results = [{ ...base, role_title: "Baker" }];
      fireEvent.submit(star.getByLabelText(/^your profession/i).closest("form")!);
      await waitFor(() => expect(role.value).toBe("Baker"));
      expect(role.isConnected).toBe(true);
      fake.results = [{ ...base, role_title: "Baker", specialty: "Bread" }];
      fireEvent.click(save());
      await waitFor(() => expect(fake.calls.filter(([c]) => c === "saveProfileFn").map(([, v]) => v)).toEqual([{ role_title: "Baker" }, { specialty: "Bread" }]));
    });

    it("Show my card opens her membership card, and closes", async () => {
      renderAccount();
      fireEvent.click(within(screen.getByRole("region", { name: "Rosa Diaz" })).getByRole("button", { name: "Show my card" }));
      const dialog = await screen.findByRole("dialog", { name: "My member card" });
      expect(within(dialog).getByText("WQ-000027")).toBeTruthy();
      fireEvent.click(within(dialog).getByRole("button", { name: "Close your member card" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "My member card" })).toBeNull());
    });

    it("a Business member reads this month's numbers and how to book her spotlight, with no upgrade", () => {
      renderAccount({ tier: "business" }, [], [], false, [[["leads", "stats", "u1"], { open: true, weeks: [], month: { views: 84, leads: 1 } }]]);
      expect(block("This month").getByText("84")).toBeTruthy();
      expect(block("This month").getByText("inquiry")).toBeTruthy();
      expect(block("Your spotlight").getByRole("link", { name: "Book my spotlight" }).getAttribute("href")).toBe("/contact");
      expect(screen.queryByRole("heading", { name: "Promote your business" })).toBeNull();
    });

    it("before approval and for a Guest, what the club keeps for members isn't drawn", () => {
      renderAccount({ status: "pending", catalogue_number: null });
      expect(blocks()).toEqual(["About", "I can help with", "I’m looking for"]);
      expect(page().queryByLabelText(/cover image/i)).toBeNull();
      fireEvent.click(page().getByRole("button", { name: "Add about you" }));
      expect(document.activeElement).toBe(screen.getByLabelText(/^bio/i));
      cleanup();
      renderAccount({ tier: "guest" });
      expect(blocks()).toEqual(["About", "I can help with", "I’m looking for", "Event passport"]);
      expect(page().queryByLabelText(/cover image/i)).toBeNull();
      expect(screen.getByRole("heading", { name: "Promote your business" })).toBeTruthy();
      // One left from a membership she had can still be taken off, not changed.
      cleanup();
      renderAccount({}, [], [], false, [[["profile", "u1"], { profile: { ...base, tier: "guest", cover_path: "u1/cover-1.webp" }, avatarUrl: undefined, coverUrl: "/media/avatars/u1/cover-1.webp" }]]);
      expect(page().getByRole("button", { name: "Remove cover image" })).toBeTruthy();
      expect(page().queryByLabelText(/change cover image/i)).toBeNull();
    });

    it("a lapsed Member still removes the photos she left, and adds none", async () => {
      Object.assign(portfolio, { open: false, photos: [{ id: 1, url: "/media/avatars/u1/portfolio-1.png", alt: "A tray of buns" }] });
      renderAccount({ tier: "guest" });
      await page().findByRole("heading", { level: 4, name: "Portfolio" });
      expect(block("Portfolio").getByRole("button", { name: /remove.*A tray of buns/i })).toBeTruthy();
      expect(block("Portfolio").getByText(/comes with Member/)).toBeTruthy();
      expect(page().queryByRole("button", { name: "Add a photo" })).toBeNull();
      Object.assign(portfolio, { open: true, photos: [] });
    });
  });

  describe("before approval", () => {
    const panel = () => screen.getByRole("region", { name: "Unlocks once you’re welcomed in" });
    const joinLinks = () => screen.queryAllByRole("link", { name: /start your application/i });
    const MEMBERS_CARDS = ["weekly", "events", "calendar-feed", "market", "headshot", "guestbook", "introductions"];

    // Owner's decision, 2026-12-16 ("one panel"; UX audit ACC-03): one panel in place of the seven locked cards.
    it("one panel stands in for the seven members' cards, a line each, and every card's link lands on its line", () => {
      renderAccount({ status: "pending", catalogue_number: null });
      expect(screen.getAllByText("Unlocks once you’re welcomed in")).toHaveLength(1);
      const ids = [...document.querySelectorAll("main section[id]")].map((el) => el.id);
      for (const id of MEMBERS_CARDS) {
        expect(ids).not.toContain(id);
        // The account menu's #weekly, #events… still land: on the panel's line for that card.
        expect(panel().contains(document.getElementById(id))).toBe(true);
      }
      expect(within(panel()).getAllByText(/^(This week’s question|Your market|Headshot session|Events|Members’ calendar|Introductions|Guestbook)$/).map((e) => e.textContent))
        .toEqual(["This week’s question", "Events", "Members’ calendar", "Your market", "Headshot session", "Guestbook", "Introductions"]);
      expect(ids.indexOf("unlocks")).toBe(ids.indexOf("membership") + 1);
      expect(screen.queryByRole("button", { name: /subscribe to the members’ calendar/i })).toBeNull();
      expect(screen.queryByRole("button", { name: /request my session/i })).toBeNull();
      // One way to apply in the panel, beside the head's and Membership's.
      expect(within(panel()).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/join"]);
      expect(joinLinks().map((a) => a.getAttribute("href"))).toEqual(["/join", "/join", "/join"]);
    });

    it("a pending applicant (application on file) reads that it is being reviewed, with no /join link", async () => {
      const { queryClient } = renderAccount({ status: "pending", catalogue_number: null });
      await act(async () => { queryClient.setQueryData(["profile", "u1"], (d: object) => ({ ...d, hasApplication: true })); });
      await waitFor(() => expect(joinLinks()).toHaveLength(0));
      expect(within(panel()).getByText(/your application is being reviewed/i)).toBeTruthy();
      expect(within(panel()).queryByRole("link")).toBeNull();
    });

    it("an approved member sees the real cards and no panel", () => {
      renderAccount();
      expect(screen.queryByRole("region", { name: "Unlocks once you’re welcomed in" })).toBeNull();
      const ids = [...document.querySelectorAll("main section[id]")].map((el) => el.id);
      for (const id of MEMBERS_CARDS) expect(ids).toContain(id);
      expect(joinLinks()).toHaveLength(0);
    });
  });

  describe("members' calendar", () => {
    const URL_ONCE = "https://club.test/api/calendar/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.ics";
    const feedCard = () => within(document.getElementById("calendar-feed")!);

    it("says plainly who can see it and how slowly Google updates, then shows a new link once with Google and Apple or Outlook", async () => {
      renderAccount();
      expect(feedCard().getByText(/anyone with this link can see members’ events/i)).toBeTruthy();
      expect(feedCard().getByText(/google may take up to a day to show a change/i)).toBeTruthy();
      fake.results.push({ url: URL_ONCE }, { on: true, since: "2026-12-02T10:00:00Z" });
      fireEvent.click(feedCard().getByRole("button", { name: "Subscribe to the members’ calendar" }));
      await waitFor(() => expect((feedCard().getByLabelText(/shown once/i) as HTMLInputElement).value).toBe(URL_ONCE));
      expect(fake.calls[0]).toEqual(["mintCalendarFeedFn"]);
      expect(feedCard().getByRole("link", { name: /google calendar/i }).getAttribute("href"))
        .toBe(`https://calendar.google.com/calendar/render?cid=${encodeURIComponent(URL_ONCE.replace("https:", "webcal:"))}`);
      expect(feedCard().getByRole("link", { name: "Apple or Outlook" }).getAttribute("href")).toBe(URL_ONCE.replace("https:", "webcal:"));
      expect(feedCard().getByRole("button", { name: "Get a new link" })).toBeTruthy();
    });

    it("an existing link isn't shown again; Get a new link and Turn off each ask first", async () => {
      renderAccount({}, [], [], false, [[["calendar-feed", "u1"], { on: true, since: "2026-11-30T10:00:00Z" }]]);
      expect(feedCard().getByText(/your link is on \(since november 30, 2026\)/i)).toBeTruthy();
      expect(feedCard().queryByRole("textbox")).toBeNull();
      fireEvent.click(feedCard().getByRole("button", { name: "Get a new link" }));
      const renew = await screen.findByRole("alertdialog");
      expect(within(renew).getByText(/get a new link\?/i)).toBeTruthy();
      expect(within(renew).getByText(/old link stops working at once/i)).toBeTruthy();
      fake.results.push({ url: URL_ONCE }, { on: true, since: "2026-12-02T10:00:00Z" });
      fireEvent.click(within(renew).getByRole("button", { name: "Get a new link" }));
      await waitFor(() => expect((feedCard().getByLabelText(/shown once/i) as HTMLInputElement).value).toBe(URL_ONCE));
      expect(fake.calls[0]).toEqual(["mintCalendarFeedFn"]);
      fake.reset();
      fireEvent.click(feedCard().getByRole("button", { name: "Turn off" }));
      const dialog = await screen.findByRole("alertdialog");
      expect(within(dialog).getByText(/turn off your calendar link\?/i)).toBeTruthy();
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      expect(fake.calls).toEqual([]);
      fireEvent.click(feedCard().getByRole("button", { name: "Turn off" }));
      fake.results.push(null, { on: false, since: null });
      fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Turn off" }));
      await waitFor(() => expect(fake.calls[0]).toEqual(["turnOffCalendarFeedFn"]));
      fireEvent.click(await feedCard().findByRole("button", { name: "Subscribe to the members’ calendar" }));
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
  });

  it("hides an inactive neighborhood from the select unless it is her current one", () => {
    const hoods = NEIGHBORHOOD_SEED.map((n) => (n.slug === "rego-park" ? { ...n, active: false } : n));
    const options = () =>
      selectOptions(screen.getByRole("combobox", { name: /neighborhood/i })).map((o) => o.textContent);
    renderAccount({ neighborhood: "Astoria" }, [], [], false, [[["neighborhoods"], hoods]]);
    editDirectoryCard();
    expect(options()).toContain("Sunnyside");
    expect(options()).not.toContain("Rego Park");
    cleanup();
    renderAccount({ neighborhood: "Rego Park" }, [], [], false, [[["neighborhoods"], hoods]]);
    editDirectoryCard();
    expect(options().filter((o) => o === "Rego Park")).toHaveLength(1);
    expect(screen.getByRole("combobox", { name: /neighborhood/i }).textContent).toContain("Rego Park");
  });

  describe("no neighborhood", () => {
    const select = () => screen.getByRole("combobox", { name: /neighborhood/i });

    it("offers a blank first choice, selected when she has none", () => {
      renderAccount({ neighborhood: null });
      editDirectoryCard();
      const first = selectOptions(select())[0]!;
      expect(first.textContent).toBe("Choose your neighborhood");
      expect(first.dataset.value).toBe("");
      expect(select().hasAttribute("data-placeholder")).toBe(true);
    });

    it("says it isn't chosen yet and introduces neighbors from across the constellation", () => {
      renderAccount({ neighborhood: null });
      expect(screen.getByText("Not chosen yet")).toBeTruthy();
      expect(screen.getByText("Neighbors from across the constellation.")).toBeTruthy();
    });

    it("still introduces her neighborhood first when she has one", () => {
      renderAccount({ neighborhood: "Astoria" });
      expect(screen.getByText("Neighbors from Astoria first, then across the constellation.")).toBeTruthy();
    });

    it("saves the blank choice as null", async () => {
      renderAccount({ neighborhood: "Astoria" });
      editDirectoryCard();
      chooseValue(select(), "");
      fake.results = [{ ...base, neighborhood: null }];
      fireEvent.click(save());
      await waitFor(() => expect(fake.calls).toContainEqual(["saveProfileFn", expect.objectContaining({ neighborhood: null })]));
    });
  });

  // The directory is members-only (owner decision, 2026-11-24): there is no public-website switch any more.
  describe("visibility", () => {
    const directorySwitch = () => screen.getByRole("switch", { name: /in the member directory$/i }) as HTMLButtonElement;
    const visibility = () => screen.getByRole("region", { name: "Visibility" });
    const describedBy = (el: Element) => (el.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent).join(" ");

    // The visitors' switch (owner's ask, 2026-12-21; `directory_public`, 0086): her own yes to her name and photo on the public /directory page.
    const visitorsSwitch = () => screen.getByRole("switch", { name: "Show my name and photo to visitors on the public Directory page" }) as HTMLButtonElement;

    it("offers the member directory switch and the visitors' switch, and no public-website switch or link", () => {
      renderAccount({ directory_visible: true, public_profile: true });
      expect(within(visibility()).getAllByRole("switch")).toEqual([directorySwitch(), visitorsSwitch()]);
      expect(screen.queryByText(/public website/i)).toBeNull();
      expect(within(visibility()).queryByRole("link")).toBeNull();
    });

    it("keeps the visitors' switch off until she turns it on: not read from the directory switch or the old public one", () => {
      renderAccount({ directory_visible: true, public_profile: true });
      expect(visitorsSwitch().getAttribute("aria-checked")).toBe("false");
      expect(describedBy(visitorsSwitch())).toMatch(/^Off: no one who isn’t signed in sees you\./);
    });

    it("saves the visitors' switch on its own, and says what it shows when it is on", async () => {
      renderAccount({ directory_visible: true });
      fireEvent.click(visitorsSwitch());
      expect(visitorsSwitch().getAttribute("aria-checked")).toBe("true");
      expect(describedBy(visitorsSwitch())).toBe("Anyone who isn’t signed in may see your name and photo there, with a few other members. Switch it off whenever you like.");
      fake.results = [{ ...base, directory_visible: true, directory_public: true }];
      fireEvent.click(save());
      await waitFor(() => expect(fake.calls[0]).toEqual(["saveProfileFn", { directory_public: true }]));
    });

    it("is not offered until she is listed: first the directory, then visitors", async () => {
      renderAccount({ directory_visible: false });
      expect(visitorsSwitch().hasAttribute("disabled") || visitorsSwitch().getAttribute("aria-disabled") === "true").toBe(true);
      expect(describedBy(visitorsSwitch())).toBe("Turn on your place in the member directory first.");
      fireEvent.click(directorySwitch());
      expect(visitorsSwitch().hasAttribute("disabled") || visitorsSwitch().getAttribute("aria-disabled") === "true").toBe(false);
      fireEvent.click(visitorsSwitch());
      fake.results = [{ ...base, directory_visible: true, directory_public: true }];
      fireEvent.click(save());
      await waitFor(() => expect(fake.calls[0]).toEqual(["saveProfileFn", { directory_visible: true, directory_public: true }]));
    });

    it("takes her off the visitors' page with her listing: one switch off turns the other off", async () => {
      renderAccount({ directory_visible: true, directory_public: true });
      expect(visitorsSwitch().getAttribute("aria-checked")).toBe("true");
      fireEvent.click(directorySwitch());
      expect(visitorsSwitch().getAttribute("aria-checked")).toBe("false");
      fake.results = [{ ...base, directory_visible: false, directory_public: false }];
      fireEvent.click(save());
      await waitFor(() => expect(fake.calls[0]).toEqual(["saveProfileFn", { directory_visible: false, directory_public: false }]));
    });

    it("is not offered to a pending member, who is not in the directory yet", () => {
      renderAccount({ status: "pending", catalogue_number: null, member_since: null, directory_visible: true, directory_public: true });
      expect(within(visibility()).getAllByRole("switch")).toEqual([directorySwitch()]);
      expect(screen.queryByText(/visitors/i)).toBeNull();
    });

    it("says in one sentence who can see her card", () => {
      renderAccount({ directory_visible: false });
      expect(within(visibility()).getByText("Only you and the collective’s admins can see your card.")).toBeTruthy();
      fireEvent.click(directorySwitch());
      expect(within(visibility()).getByText("Only signed-in members can find you.")).toBeTruthy();
      cleanup();
      renderAccount({ directory_visible: true, public_profile: true });
      expect(within(visibility()).getByText("Only signed-in members can find you.")).toBeTruthy();
      cleanup();
      renderAccount({ status: "pending", catalogue_number: null, member_since: null });
      // Once in the head is enough (ACC-11): the subtitle says only when her choice counts.
      expect(within(visibility()).getByText("Saved now, used from the day you’re welcomed in.")).toBeTruthy();
      expect(within(visibility()).queryByText(/stays private/)).toBeNull();
    });

    it("saves only the directory switch", async () => {
      renderAccount({ directory_visible: false });
      fireEvent.click(directorySwitch());
      fake.results = [{ ...base, directory_visible: true }];
      fireEvent.click(save());
      await waitFor(() => expect(fake.calls[0]).toEqual(["saveProfileFn", { directory_visible: true }]));
    });

    it("tells pending members a saved choice takes effect after approval, and never tells a member she isn't one yet", () => {
      renderAccount({ status: "pending", directory_visible: true });
      expect(describedBy(directorySwitch())).toBe("Saved now, used from the day you’re welcomed in.");
      cleanup();
      renderAccount({ directory_visible: true });
      expect(describedBy(directorySwitch())).toBe("Only signed-in members can find you.");
      expect(within(visibility()).queryByText(/welcomed in/i)).toBeNull();
    });

    // ACC-14: a short name, then the rest as its description, and the words still switch it.
    it("names the switch by its label alone and describes it by the line under it", () => {
      renderAccount({ directory_visible: false });
      expect(screen.getByRole("switch", { name: "Show me in the member directory" })).toBe(directorySwitch());
      fireEvent.click(within(visibility()).getByText("Show me in the member directory"));
      expect(directorySwitch().getAttribute("aria-checked")).toBe("true");
    });
  });

  it("shows a one-time You’re in panel for a newly approved member with a private card", () => {
    localStorage.removeItem("twc-youre-in:v1:u1");
    renderAccount({ directory_visible: false, public_profile: false });
    const panel = screen.getByRole("region", { name: "You’re in" });
    expect(within(panel).getByText(/private draft until you choose to show it/i)).toBeTruthy();
    expect(within(panel).getByRole("link", { name: /open visibility/i })).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Got it" }));
    expect(screen.queryByRole("region", { name: "You’re in" })).toBeNull();
    cleanup();
    renderAccount({ directory_visible: false, public_profile: false });
    expect(screen.queryByRole("region", { name: "You’re in" })).toBeNull();
  });

  it.each([
    { directory_visible: true, public_profile: false },
    { directory_visible: true, public_profile: true },
  ])("hides You’re in once the card is listed ($directory_visible/$public_profile)", (visibility) => {
    localStorage.removeItem("twc-youre-in:v1:u1");
    renderAccount(visibility);
    expect(screen.queryByRole("region", { name: "You’re in" })).toBeNull();
  });

  it("pending members do not see You’re in", () => {
    localStorage.removeItem("twc-youre-in:v1:u1");
    renderAccount({ status: "pending", catalogue_number: null });
    expect(screen.queryByRole("region", { name: "You’re in" })).toBeNull();
  });

  describe("introductions", () => {
    it("are a row each, named by what it shows: her name, then her craft and where", () => {
      renderAccount({}, [card("Lena Ortiz", 40), card("Mei Chen", 41)]);
      const list = within(document.getElementById("introductions")!);
      // Never an aria-label over the words (axe label-content-name-mismatch).
      expect(list.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([null, null]);
      expect(list.getByRole("button", { name: /^Lena Ortiz\s*Maker · Western Queens$/ })).toBeTruthy();
      expect(list.getByRole("button", { name: /^Mei Chen\s*Maker · Western Queens$/ })).toBeTruthy();
    });

    it("open a card into a dialog with that member's bio", () => {
      renderAccount({}, [{ ...card("Lena Ortiz", 40), bio: "Lena paints murals." }, card("Mei Chen", 41)]);
      expect(screen.queryByRole("dialog")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /^Lena Ortiz/ }));
      const dialog = screen.getByRole("dialog", { name: "Lena Ortiz, member profile" });
      expect(within(dialog).getByText("Lena paints murals.")).toBeTruthy();
      fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("show an empty state, never demo members", () => {
      renderAccount({}, []);
      expect(screen.getByText(/no introductions yet/i)).toBeTruthy();
      expect(screen.queryByText(/sample profiles/i)).toBeNull();
      for (const m of demoMembers) expect(screen.queryByText(m.name)).toBeNull();
    });
  });

  describe("editing and saving", () => {
    // ACC-09: an example that looks filled in gets skipped, so each starts "e.g.", as the lexicon's do.
    it("starts every example in the Directory card and In your words with e.g., so none reads as an answer", () => {
      renderAccount();
      editDirectoryCard();
      fireEvent.click(button("Edit in your words"));
      const examples = ["role_title", "specialty", "website", "looking_for"].map((key) => document.getElementById(`account-${key}`)?.getAttribute("placeholder"));
      expect(examples).toEqual(["e.g. Founder & Designer", "e.g. Food & hospitality", "e.g. https://yourstudio.com", "e.g. Retail partners and fellow makers"]);
    });

    // ACC-10: the website's rule shows as she leaves the field, not only when she presses Save.
    it("checks the website as she leaves it and says what is wrong under it, until it is a web address", () => {
      renderAccount();
      editDirectoryCard();
      const website = screen.getByLabelText("Website") as HTMLInputElement;
      fireEvent.change(website, { target: { value: "not a url" } });
      expect(website.getAttribute("aria-invalid")).toBeNull(); // not while she types
      fireEvent.blur(website);
      expect(website.getAttribute("aria-invalid")).toBe("true");
      const error = document.getElementById(website.getAttribute("aria-describedby")!)!;
      expect(error.textContent).toBe("Enter the full web address, starting with https:// or http://");
      expect(error.getAttribute("role")).toBe("alert");
      // A web address to the browser, but not to the database's rule (http:// or https://): the error stays.
      fireEvent.change(website, { target: { value: "https:diazbakery.com" } });
      expect(website.getAttribute("aria-invalid")).toBe("true");
      fireEvent.change(website, { target: { value: "https://diazbakery.com" } });
      expect(website.getAttribute("aria-invalid")).toBeNull();
      expect(website.getAttribute("aria-describedby")).toBeNull();
      fireEvent.change(website, { target: { value: "HTTP://diazbakery.com" } });
      fireEvent.blur(website);
      expect(website.getAttribute("aria-invalid")).toBeNull();
      fireEvent.change(website, { target: { value: "" } });
      fireEvent.blur(website);
      expect(website.getAttribute("aria-invalid")).toBeNull(); // it is optional
    });

    it("there is no Save, Discard or status until something has changed", () => {
      renderAccount();
      expect(noSave()).toBe(true);
      editDirectoryCard();
      expect(noSave()).toBe(true);
      expect(screen.queryByRole("button", { name: /discard/i })).toBeNull();
      expect(status()).toBe("");
    });

    it("Discard drops the draft, closes the cards and takes the bar away", () => {
      renderAccount();
      editDirectoryCard();
      fireEvent.change(screen.getByLabelText(/^role/i), { target: { value: "Owner" } });
      expect(status()).toBe("Unsaved changes");
      fireEvent.click(button(/discard changes/i));
      expect(noSave()).toBe(true);
      expect(status()).toBe("");
      expect(screen.queryByLabelText(/^role/i)).toBeNull();
      expect(within(screen.getByRole("region", { name: "Directory card" })).getByText("Founder")).toBeTruthy();
      expect(fake.calls.filter(([c]) => c === "saveProfileFn")).toEqual([]);
    });

    it("edit → dirty → save sends only the changed fields, then goes quiet and clean", async () => {
      renderAccount();
      editDirectoryCard();
      fireEvent.change(screen.getByLabelText(/^role/i), { target: { value: "  Owner " } });
      expect(save().disabled).toBe(false);
      expect(status()).toBe("Unsaved changes");
      fake.results = [{ ...base, role_title: "Owner" }];
      fireEvent.click(save());
      await waitFor(() => expect(fake.calls[0]).toEqual(["saveProfileFn", { role_title: "Owner" }]));
      expect(fake.calls.filter(([c]) => c === "saveProfileFn")).toHaveLength(1);
      await waitFor(() => expect(status()).toBe("All changes saved"));
      expect(noSave()).toBe(true);
      expect(within(screen.getByRole("region", { name: "Directory card" })).getByText("Owner")).toBeTruthy();
    });

    it("Save and Discard hand focus to the card's Edit button as their buttons leave, never to the page's body (TWCN-21, MEM-1)", async () => {
      renderAccount();
      editDirectoryCard();
      fireEvent.change(screen.getByLabelText(/^role/i), { target: { value: "Owner" } });
      const discard = button(/discard changes/i);
      discard.focus();
      fireEvent.click(discard);
      expect(document.activeElement).toBe(button(/edit directory card/i));
      editDirectoryCard();
      fireEvent.change(screen.getByLabelText(/^role/i), { target: { value: "Owner" } });
      fake.results = [{ ...base, role_title: "Owner" }];
      save().focus();
      fireEvent.click(save());
      await waitFor(() => expect(status()).toBe("All changes saved"));
      expect(document.activeElement).toBe(button(/edit directory card/i));
    });

    it("shows a quiet error when the save fails, keeping the edit", async () => {
      renderAccount();
      editDirectoryCard();
      fireEvent.change(screen.getByLabelText(/^role/i), { target: { value: "Owner" } });
      fake.results = [new Error("We couldn’t save that.")];
      fireEvent.click(save());
      expect((await alertShown()).textContent).toMatch(/couldn’t save that/);
      expect(save().disabled).toBe(false);
    });

    it("a row's Add opens its card for editing with that field focused", () => {
      renderAccount({ website: "" });
      fireEvent.click(button("Add website"));
      expect(document.activeElement).toBe(screen.getByLabelText(/^website/i));
      expect(screen.getByLabelText(/^full name/i)).toBeTruthy();
    });

    it("Edit and Add buttons name their card or field", () => {
      renderAccount({ business: "", website: "" });
      expect(button("Edit directory card")).toBeTruthy();
      expect(button("Edit in your words")).toBeTruthy();
      expect(button("Add business")).toBeTruthy();
      expect(button("Add website")).toBeTruthy();
    });

    it("doesn't call a portrait pick or a reverted edit unsaved, and goes clean after saving", async () => {
      renderAccount();
      const ok = new File(["x"], "me.png", { type: "image/png" });
      fake.results = [new Promise(() => {}) as never]; // upload never settles
      fireEvent.change(screen.getByLabelText(/upload a portrait/i), { target: { files: [ok] } });
      await act(() => new Promise((r) => setTimeout(r, 20))); // let the upload take its never-settling result
      expect(noSave()).toBe(true);
      editDirectoryCard();
      const name = directoryCard().getByLabelText(/^full name/i);
      fireEvent.change(name, { target: { value: "Rosa M. Diaz" } });
      fireEvent.change(name, { target: { value: "Rosa Diaz" } });
      expect(noSave()).toBe(true);
      fireEvent.change(name, { target: { value: "Rosa M. Diaz" } });
      expect(save().disabled).toBe(false);
      fake.reset();
      fake.results = [{ ...base, full_name: "Rosa M. Diaz" }];
      fireEvent.click(save());
      await waitFor(() => expect(noSave()).toBe(true));
      expect(await screen.findByRole("heading", { level: 1, name: "Rosa M. Diaz" })).toBeTruthy();
    });

    it("Preview card opens her Lexicon card with her unsaved values", async () => {
      renderAccount();
      editDirectoryCard();
      fireEvent.change(screen.getByLabelText(/^full name/i), { target: { value: "Rosa M. Diaz" } });
      fireEvent.change(screen.getByLabelText(/^role/i), { target: { value: "Head Baker" } });
      fireEvent.click(button(/preview card/i));
      const dialog = screen.getByRole("dialog", { name: "Rosa M. Diaz" });
      const own = await within(dialog).findByRole("article", { name: "Rosa M. Diaz" });
      expect(within(own).getByText("Head Baker · Diaz Bakery")).toBeTruthy();
      expect(fake.calls).toEqual([]);
    });
  });

  describe("card preview of unsaved edits", () => {
    const facts = { full_name: "", role_title: "Founder", business: "Diaz Bakery", neighborhood: "Astoria", catalogue_number: 27, approved: true };
    it("a cleared name shows the card's \"Your name\", never the saved one", async () => {
      renderWithQueries(<PassDialog open onClose={() => {}} facts={facts} />);
      const own = await screen.findByRole("article", { name: "Your name" });
      expect(own.textContent).not.toContain("Rosa Diaz");
    });
    it("her portrait's alt text follows the draft name", async () => {
      renderWithQueries(<PassDialog open onClose={() => {}} facts={{ ...facts, full_name: "Rosa M. Diaz", avatar: "/media/avatars/u1.webp" }} />);
      const own = await screen.findByRole("article", { name: "Rosa M. Diaz" });
      expect(within(own).getAllByAltText("Rosa M. Diaz’s portrait").length).toBeGreaterThan(0);
    });
  });

  describe("card preview before approval: her draft card (ACC-04, owner's decision, 2026-12-16)", () => {
    const pending = { status: "pending" as const, catalogue_number: null };
    const draftDialog = () => screen.getByRole("dialog", { name: "Your draft directory card" });

    it("Preview draws her draft card from her unsaved facts: name, role · business, constellation, initials, Star #— and the Draft stamp", () => {
      renderAccount(pending);
      editDirectoryCard();
      fireEvent.change(screen.getByLabelText(/^full name/i), { target: { value: "Rosa M. Diaz" } });
      fireEvent.change(screen.getByLabelText(/^role/i), { target: { value: "Head Baker" } });
      fireEvent.click(button(/preview card/i));
      const card = within(draftDialog()).getByRole("article", { name: "Rosa M. Diaz, draft card" });
      expect(within(card).getByRole("heading", { level: 2, name: "Rosa M. Diaz" })).toBeTruthy();
      expect(within(card).getByText("Head Baker · Diaz Bakery")).toBeTruthy();
      expect(card.querySelector(".lex-tab")!.textContent).toContain("Western Queens");
      expect(card.textContent).not.toContain("Astoria");
      expect(card.querySelector(".lex-mat")!.textContent).toBe("RM");
      expect(card.querySelector(".lex-tab")!.textContent).toContain("Star #—");
      expect(card.querySelector(".lex-tab")!.textContent).not.toMatch(/Star #\d/);
      expect(within(card).getByText("Draft").closest("p")!.textContent).toBe("Draft — drawn for real once you’re welcomed in");
      // No colour swatches (they save card_color, a member's), no turning over, no link to a page she doesn't have yet.
      expect(within(draftDialog()).queryByRole("radio")).toBeNull();
      expect(within(draftDialog()).queryByRole("link")).toBeNull();
      expect(within(draftDialog()).queryByRole("button", { name: /turn over/i })).toBeNull();
      expect(within(draftDialog()).queryByText(/Loading/)).toBeNull();
      expect(fake.calls).toEqual([]);
    });

    it("draws only the facts she has set: no business, no neighborhood, no name means none on the card, nothing put in their place", () => {
      renderAccount({ ...pending, full_name: "", business: "", neighborhood: null as unknown as string });
      fireEvent.click(screen.getByRole("button", { name: "View directory card" }));
      const card = within(draftDialog()).getByRole("article", { name: "Your draft card" });
      expect(within(card).queryByRole("heading")).toBeNull();
      expect(card.querySelector(".lex-work")!.textContent).toBe("Founder");
      expect(card.querySelector(".lex-tab")!.textContent).toBe("Star #—No star number yet");
      expect(card.textContent).not.toMatch(/Your name|Diaz|Astoria/);
      expect(within(card).getByText("Draft")).toBeTruthy();
    });

    it("the head's View directory card opens the same draft, her portrait on it when she has one", () => {
      renderWithQueries(<PassDialog open onClose={() => {}} facts={{ full_name: "Rosa Diaz", role_title: "", business: "Diaz Bakery", neighborhood: "Astoria", catalogue_number: null, approved: false, avatar: "/media/avatars/u1.webp" }} />);
      const card = screen.getByRole("article", { name: "Rosa Diaz, draft card" });
      expect(within(card).getAllByAltText("Rosa Diaz’s portrait").length).toBeGreaterThan(0);
      expect(card.querySelector(".lex-work")!.textContent).toBe("Diaz Bakery");
    });

    it("an approved member still gets her real card, with no Draft stamp", async () => {
      renderAccount();
      fireEvent.click(screen.getByRole("button", { name: "View directory card" }));
      const pass = screen.getByRole("dialog", { name: "Rosa Diaz" });
      await within(pass).findByRole("article", { name: "Rosa Diaz" });
      expect(within(pass).queryByText("Draft")).toBeNull();
      expect(pass.querySelector(".lex-card--draft")).toBeNull();
    });
  });

  describe("focus after the card dialog closes (ACC-05)", () => {
    it("goes back to Preview, the control that opened it", async () => {
      renderAccount({ status: "pending", catalogue_number: null });
      editDirectoryCard();
      fireEvent.change(screen.getByLabelText(/^role/i), { target: { value: "Head Baker" } });
      const preview = button(/preview card/i);
      preview.focus();
      fireEvent.click(preview);
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close your directory card" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(document.activeElement).toBe(preview);
    });

    it("goes back to Preview when a click opened it without focusing it (Safari)", async () => {
      renderAccount({ status: "pending", catalogue_number: null });
      editDirectoryCard();
      fireEvent.change(screen.getByLabelText(/^role/i), { target: { value: "Head Baker" } });
      const preview = button(/preview card/i);
      (document.activeElement as HTMLElement | null)?.blur();
      fireEvent.click(preview);
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close your directory card" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(document.activeElement).toBe(preview);
    });

    it("goes to the head's View directory card when Preview has gone meanwhile", async () => {
      const { queryClient } = renderAccount({ status: "pending", catalogue_number: null });
      editDirectoryCard();
      fireEvent.change(screen.getByLabelText(/^role/i), { target: { value: "Head Baker" } });
      const preview = button(/preview card/i);
      preview.focus();
      fireEvent.click(preview);
      // Her edit arrives from another tab while the card is open: nothing is unsaved any more, so the bar and its Preview go.
      act(() => { queryClient.setQueryData(["profile", "u1"], { profile: { ...base, status: "pending", catalogue_number: null, role_title: "Head Baker" }, avatarUrl: undefined }); });
      await waitFor(() => expect(preview.isConnected).toBe(false));
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close your directory card" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "View directory card" }));
    });
  });

  describe("Your lexicon's tabs (ACC-15, ACC-16)", () => {
    const lexicon = () => document.getElementById("lexicon")!;
    const whoSees = async (tab: string) => {
      await waitFor(() => expect(document.getElementById(`lexicon-vis-${tab}`)).toBeTruthy());
      return selectOptions(document.getElementById(`lexicon-vis-${tab}`)!).map((o) => [o.dataset.value, o.textContent]);
    };

    it("each point is a card under its own heading, and a question is typed in its row, with no button to open first", async () => {
      renderAccount();
      const favorites = within(await screen.findByRole("region", { name: "Favorites" }));
      expect(favorites.getByRole("heading", { level: 3, name: "Favorites" })).toBeTruthy();
      expect(favorites.getByText("Any 3 of 7 light it")).toBeTruthy();
      expect(document.getElementById("lexicon-vis-favorites")!.textContent).toBe("All members");
      expect(favorites.queryByRole("button", { name: /Book on your nightstand/ })).toBeNull();
      expect(favorites.getByLabelText(/^Book on your nightstand$/)).toBe(document.getElementById("lexicon-book"));
    });

    // Owner's request, 2026-12-21: "Type in place, avoid new forms all over again". Leaving a row saves it, alone.
    it("saves a row by itself when she leaves it, sending only that answer, and says Saved.", async () => {
      renderAccount();
      await waitFor(() => expect(document.getElementById("lexicon-book")).toBeTruthy());
      const book = document.getElementById("lexicon-book")!;
      fireEvent.change(book, { target: { value: "Middlemarch" } });
      expect(document.querySelector(".app-savebar:not([data-away])")).toBeTruthy();
      fake.results = [{ profile: base, avatarUrl: undefined }, []];
      lexiconSaves.length = 0;
      fireEvent.blur(book, { relatedTarget: document.body });
      await waitFor(() => expect(lexiconSaves).toEqual([{ answers: { book: { kind: "title", title: "Middlemarch" } } }]));
    });

    // Owner's decision, 2026-12-16: "hide Everyone". While public profiles are off it reaches the same people as All members.
    it("offers Everyone only to a tab that already holds it, under its own name, and saves nothing on its own", async () => {
      renderAccount();
      expect(await whoSees("story")).toEqual([["members", "All members"], ["constellation", "My constellation only"], ["hidden", "Hidden"]]);
      const business = await whoSees("business");
      expect(business[0]).toEqual(["everyone", "Everyone (members, for now)"]);
      expect(document.getElementById("lexicon-vis-business")!.textContent).toContain("Everyone (members, for now)");
      expect(within(lexicon()).queryByRole("button", { name: "Save lexicon" })).toBeNull();
    });

    it("keeps Everyone in reach on a tab that held it until she saves another choice", async () => {
      renderAccount();
      await whoSees("business");
      chooseValue(document.getElementById("lexicon-vis-business")!, "members");
      expect(within(lexicon()).getByRole("button", { name: "Save lexicon" })).toBeTruthy();
      expect((await whoSees("business")).map(([v]) => v)).toEqual(["everyone", "members", "constellation", "hidden"]);
    });
  });

  describe("Your lexicon's save bar (ACC-06, ACC-07)", () => {
    const lexicon = () => document.getElementById("lexicon")!;
    /** A question's field: it stands in its row, open. */
    const field = async (id: string) => {
      await waitFor(() => expect(document.getElementById(`lexicon-${id}`)).toBeTruthy());
      return document.getElementById(`lexicon-${id}`) as HTMLTextAreaElement;
    };
    const row = field;
    const lexiconBar = () => lexicon().querySelector(".app-savebar") as HTMLElement;

    it("floats at the window's foot while she has unsaved changes, like the profile's, and is out of sight otherwise", async () => {
      renderAccount();
      const currently = await field("currently");
      expect(lexiconBar().closest(".ui-savebar-strip")!.className).toMatch(/\bsticky\b/);
      // It can only float along the box it is in: its form draws none, so that box is the lexicon's, questions and all.
      const form = lexiconBar().closest("form")!;
      expect(form.className).toBe("contents");
      expect(form.parentElement!.contains(currently)).toBe(true);
      expect(lexiconBar().hasAttribute("data-away")).toBe(true);
      expect(within(lexicon()).queryByRole("button", { name: "Save lexicon" })).toBeNull();
      fireEvent.change(currently, { target: { value: "launching my spring menu" } });
      expect(lexiconBar().hasAttribute("data-away")).toBe(false);
      // Named apart from the profile's, since the two can be open at once.
      expect(within(lexiconBar()).getByText("Unsaved lexicon changes")).toBeTruthy();
      expect(within(lexicon()).getByRole("button", { name: "Save lexicon" })).toBeTruthy();
    });

    it("with both forms unsaved, both bars are open, each with its own Save and Discard", async () => {
      renderAccount();
      fireEvent.change(await field("currently"), { target: { value: "launching my spring menu" } });
      editDirectoryCard();
      fireEvent.change(screen.getByLabelText(/^role/i), { target: { value: "Owner" } });
      const open = [...document.querySelectorAll(".app-savebar:not([data-away])")];
      expect(open).toHaveLength(2);
      expect(within(open[0] as HTMLElement).getByRole("button", { name: "Save lexicon" })).toBeTruthy();
      expect(within(open[1] as HTMLElement).getByRole("button", { name: /save changes/i })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Discard lexicon changes" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Discard changes" })).toBeTruthy();
    });

    it("Discard closes the rows and lands focus on the first question she changed, in the page's order", async () => {
      renderAccount();
      fireEvent.change(await field("book"), { target: { value: "Middlemarch" } });
      fireEvent.change(await field("currently"), { target: { value: "launching my spring menu" } });
      const discard = screen.getByRole("button", { name: "Discard lexicon changes" });
      discard.focus();
      fireEvent.click(discard);
      expect((document.getElementById("lexicon-book") as HTMLTextAreaElement).value).toBe("");
      expect(document.activeElement).toBe(await row("currently"));
      expect((await field("currently")).value).toBe("");
    });

    it("Discard pressed from the row being typed in throws the change away, never saves it on the way", async () => {
      renderAccount();
      const currently = await field("currently");
      currently.focus();
      fireEvent.change(currently, { target: { value: "a typo" } });
      const discard = screen.getByRole("button", { name: "Discard lexicon changes" });
      // A mouse press leaves the focus where it is; Tab moves it to Discard, which is no leaving of the row either.
      expect(fireEvent.mouseDown(discard)).toBe(false);
      const before = lexiconSaves.length;
      act(() => discard.focus());
      fireEvent.click(discard);
      expect((await field("currently")).value).toBe("");
      expect(lexiconSaves).toHaveLength(before);
    });

    it("a changed Show on my card lands on its question", async () => {
      const { queryClient } = renderAccount();
      await row("spot");
      // A saved answer, so its box shows.
      act(() => { queryClient.setQueryData(["lexicon", "own", "u1"], (own: Record<string, unknown>) => ({ ...own, answers: { spot: { kind: "name", name: "Kinship Coffee" } } })); });
      await field("spot");
      await waitFor(() => expect(document.getElementById("lexicon-spot-pick")).toBeTruthy());
      fireEvent.click(document.getElementById("lexicon-spot-pick")!);
      const discard = screen.getByRole("button", { name: "Discard lexicon changes" });
      discard.focus();
      fireEvent.click(discard);
      expect(document.activeElement).toBe(await row("spot"));
    });

    it("Discard after swapping a card pick never lands on a box the reset turns off, even from a click that left focus on the body", async () => {
      const { queryClient } = renderAccount();
      await row("live_now");
      act(() => {
        queryClient.setQueryData(["lexicon", "own", "u1"], (own: Record<string, unknown>) => ({
          ...own,
          answers: { live_now: { kind: "place", place: "Astoria" }, what_i_do: { kind: "line", text: "Bread" }, spot: { kind: "name", name: "Kinship Coffee" }, book: { kind: "title", title: "Middlemarch" } },
          cardPrompts: ["what_i_do", "spot", "book"],
        }));
      });
      const box = (id: string) => document.getElementById(`lexicon-${id}-pick`) as HTMLInputElement;
      await field("book");
      await field("live_now");
      await waitFor(() => expect(box("book")?.checked).toBe(true));
      fireEvent.click(box("book")); // off
      fireEvent.click(box("live_now")); // on: three picks again, so the saved ones come back with live_now's box off
      (document.activeElement as HTMLElement | null)?.blur();
      fireEvent.click(screen.getByRole("button", { name: "Discard lexicon changes" }));
      // The rows are shut again, so focus goes to the first changed question's own button, in the page's order.
      expect(document.activeElement).toBe(await row("live_now"));
    });

    it("Save lands on the first changed question too, and says Saved. for a moment", async () => {
      renderAccount();
      const currently = await field("currently");
      fireEvent.change(currently, { target: { value: "launching my spring menu" } });
      // The save re-reads her profile and introductions (the Lexicon's Looking for is her Looking to meet).
      fake.results = [{ profile: base, avatarUrl: undefined }, []];
      const save = screen.getByRole("button", { name: "Save lexicon" });
      save.focus();
      fireEvent.click(save);
      await waitFor(() => expect(within(lexiconBar().parentElement!).getByRole("status").textContent).toBe("Saved."));
      expect(document.activeElement).toBe(await row("currently"));
    });
  });

  describe("where you belong", () => {
    const where = () => screen.getByRole("region", { name: "Where you belong" });

    const head = () => screen.getByRole("region", { name: "Rosa Diaz" });

    it("is in the first column of her card's part, with her map; her post, nearest stop and who's near are beside her star", () => {
      renderAccount({}, [card("Lena Ortiz", 3)]);
      const order = [...document.querySelectorAll("main section[id]")].map((el) => el.id);
      expect(order.slice(order.indexOf("directory-card"), order.indexOf("membership"))).toEqual(["directory-card", "words", "where"]);
      expect(within(where()).getByRole("group", { name: "Map of Astoria" })).toBeTruthy();
      const text = head().textContent;
      expect(text).toContain("Astoria · 11106");
      expect(text).toContain("Broadway, N, W trains");
      expect(text).toContain("1 neighbor");
      expect(text).toContain("never your address");
    });

    it("drops what it doesn't know: a neighborhood with no place has no map, ZIP or stop", () => {
      renderAccount({ neighborhood: "Bayside" }, [], [], false, [[["neighborhoods"], [...NEIGHBORHOOD_SEED, { slug: "bayside", name: "Bayside", color: "#123456", logoUrl: null, active: true }]]]);
      expect(where().textContent).toContain("Bayside. We don’t have a map of it yet.");
      expect(within(where()).queryByRole("group")).toBeNull();
      expect(head().textContent).toMatch(/Home postBayside(?! ·)/);
      expect(head().textContent).not.toMatch(/Nearest stop/);
      expect(head().textContent).toContain("Just you, for now");
    });

    // ACC-08 (owner's decision, 2026-12-16): the picker opens in this card, never the Directory card below it.
    const picker = () => within(where()).getByRole("combobox", { name: "Your neighborhood" });
    const whereEdit = () => within(where()).getByRole("button", { name: /where you belong/ });

    it("without a neighborhood, opens its own picker in the card, focused, and leaves the Directory card closed", () => {
      renderAccount({ neighborhood: null });
      fireEvent.click(within(where()).getByRole("button", { name: "Choose your neighborhood" }));
      expect(document.activeElement).toBe(picker());
      expect(whereEdit().textContent).toContain("Done editing");
      expect(button("Edit directory card").textContent).toContain("Edit");
      expect(within(screen.getByRole("region", { name: "Directory card" })).queryByRole("combobox")).toBeNull();
      expect(selectOptions(picker())[0]!.textContent).toBe("Choose your neighborhood");
    });

    it("Edit opens the picker in the card; a choice goes into the page's one draft and the save bar saves it", async () => {
      renderAccount({ neighborhood: "Astoria" });
      expect(whereEdit().textContent).toContain("Edit");
      fireEvent.click(whereEdit());
      expect(document.activeElement).toBe(picker());
      expect(whereEdit().textContent).toContain("Done editing");
      expect(picker().textContent).toContain("Astoria");
      expect(noSave()).toBe(true);
      chooseValue(picker(), "Sunnyside");
      expect(within(where()).getByText("Your pin moves to Sunnyside when you save.")).toBeTruthy();
      // One field: the Directory card shows the same draft, and its own select agrees when it opens.
      expect(within(screen.getByRole("region", { name: "Directory card" })).getByText("Sunnyside")).toBeTruthy();
      editDirectoryCard();
      expect(screen.getByRole("combobox", { name: "Neighborhood" }).textContent).toContain("Sunnyside");
      expect(status()).toBe("Unsaved changes");
      fake.results = [{ ...base, neighborhood: "Sunnyside" }];
      fireEvent.click(save());
      await waitFor(() => expect(fake.calls).toContainEqual(["saveProfileFn", { neighborhood: "Sunnyside" }]));
      // The card she had open first on the page gets the focus back once Save takes the bar's buttons away.
      await waitFor(() => expect(document.activeElement).toBe(button("Edit directory card")));
      expect(within(where()).queryByRole("combobox")).toBeNull();
    });

    it("Done editing closes the picker, keeps her choice and hands focus back to Edit", () => {
      renderAccount({ neighborhood: "Astoria" });
      fireEvent.click(whereEdit());
      chooseValue(picker(), "Sunnyside");
      fireEvent.click(whereEdit());
      expect(within(where()).queryByRole("combobox")).toBeNull();
      expect(document.activeElement).toBe(whereEdit());
      expect(whereEdit().textContent).toContain("Edit");
      expect(status()).toBe("Unsaved changes");
    });

    it("Cancel, or Escape on the shut picker, puts back her choice from when it opened and hands focus back to Edit", () => {
      renderAccount({ neighborhood: "Astoria" });
      fireEvent.click(whereEdit());
      chooseValue(picker(), "Sunnyside");
      fireEvent.click(within(where()).getByRole("button", { name: /^Cancel/ }));
      expect(within(where()).queryByRole("combobox")).toBeNull();
      expect(document.activeElement).toBe(whereEdit());
      expect(noSave()).toBe(true);
      fireEvent.click(whereEdit());
      chooseValue(picker(), "");
      expect(within(where()).getByText("Your pin comes off the map when you save.")).toBeTruthy();
      fireEvent.keyDown(picker(), { key: "Escape" });
      expect(within(where()).queryByRole("combobox")).toBeNull();
      expect(document.activeElement).toBe(whereEdit());
      expect(noSave()).toBe(true);
    });
  });

  describe("navigation", () => {
    it("carries this week's question among the lexicon's extra pages, there before her answers are read", async () => {
      renderAccount();
      const ids = [...document.querySelectorAll("main section[id]")].map((el) => el.id);
      expect(ids.indexOf("weekly")).toBe(ids.indexOf("lexicon") + 1);
      expect(document.getElementById("lexicon")!.contains(document.getElementById("weekly"))).toBe(true);
      expect(await screen.findByText("No question this week. A new one comes on Mondays.")).toBeTruthy();
    });
    it("offers Help me write it beside her business description, story and bio only while the server says it is on", async () => {
      renderAccount();
      const lexicon = document.getElementById("lexicon")!;
      const open = async (id: string) => { await waitFor(() => document.getElementById(`lexicon-${id}`) ?? Promise.reject(new Error(id))); };
      await open("what_i_do");
      await waitFor(() => expect(helper.read).toBeGreaterThan(0));
      await act(async () => {});
      expect(within(lexicon).queryByRole("button", { name: /Help me write it/ })).toBeNull();
      cleanup();
      helper.state = { left: 3 };
      try {
        renderAccount();
        const on = document.getElementById("lexicon")!;
        for (const id of ["what_i_do", "business_story"]) await open(id);
        await waitFor(() => expect(within(on).getAllByRole("button", { name: /Help me write it/ })).toHaveLength(2));
        const buttons = within(on).getAllByRole("button", { name: /Help me write it/ });
        expect(buttons.map((b) => b.textContent)).toEqual(["Help me write it: How your business started, in 3 sentences", "Help me write it: What do you do, in one line?"]);
        fireEvent.click(button("Edit in your words"));
        expect(await screen.findByRole("button", { name: /Help me write it.*Your bio/, hidden: true })).toBeTruthy();
      } finally {
        helper.state = null;
      }
    });
    it("tabs anchor this page's account cards; sign out sits beside her name", () => {
      renderAccount();
      fireEvent.click(screen.getByRole("button", { name: /account menu/ }));
      const nav = screen.getByRole("navigation", { name: "My account" });
      for (const name of ["Home", "Members", "Gatherings", "Admin"]) expect(within(nav).queryByRole("link", { name })).toBeNull();
      // Every card on the page, in page order (NAV-02; the directory is members-only, so it is the Directory card).
      expect(within(nav).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
        ["Profile", "#profile"], ["Visibility", "#visibility"], ["Your lexicon", "#lexicon"], ["This week’s question", "#weekly"],
        ["Directory card", "#directory-card"], ["In your words", "#words"], ["Where you belong", "#where"], ["Membership", "#membership"],
        ["Events", "#events"], ["Members’ calendar", "#calendar-feed"], ["Your market", "#market"], ["Headshot session", "#headshot"],
        ["Guestbook", "#guestbook"], ["Introductions", "#introductions"], ["Account settings", "#settings"],
        // Then her notification settings, a page of their own (TWCN-19).
        ["Notifications", "/account/notifications"],
      ]);
      const order = [...document.querySelectorAll("main section[id]")].map((el) => el.id);
      const anchors = within(nav).getAllByRole("link").map((a) => a.getAttribute("href")!).filter((h) => h.startsWith("#")).map((h) => h.slice(1));
      expect(order.filter((id) => anchors.includes(id))).toEqual(anchors);
      expect(within(nav).queryByRole("link", { name: /public/i })).toBeNull();
      expect(within(nav).getByRole("link", { name: "Profile" }).getAttribute("aria-current")).toBe("location");
      expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Open menu" })).toBeNull();
      // The canvas's member header: its six links (Upgrade is the plans, /membership), her flag.
      const pages = within(screen.getByRole("navigation", { name: "Members" })).getAllByRole("link").filter((a) => !a.closest("[aria-label='My account']"));
      expect(pages.map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-current")])).toEqual([
        ["Feed", "/feed", null], ["Rooms", "/rooms", null], ["Directory", "/directory", null], ["Calendar", "/calendar", null], ["My profile", "/account", "page"], ["Upgrade", "/membership", null],
      ]);
      expect(within(screen.getByRole("button", { name: /account menu/ })).getByText("Member", { selector: ".twc-flag" })).toBeTruthy();
      expect(document.getElementById("events")).toBeTruthy();
      expect(document.getElementById("introductions")).toBeTruthy();
    });

    // Review of #342: her Business messages (#leads) are in the menu exactly while the page draws them (one read, shared).
    it("names her Business messages in the menu only while the page draws them", async () => {
      const leads = (own: object) => [[["leads", "own", "u1"], own], [["leads", "stats", "u1"], { open: false }]] as [unknown[], unknown][];
      const menuLinks = () => {
        fireEvent.click(screen.getByRole("button", { name: /account menu/ }));
        return within(screen.getByRole("navigation", { name: "My account" })).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")]);
      };
      renderAccount({}, [], [], false, leads({ open: true, leads: [] }));
      expect(await screen.findByRole("region", { name: "Messages and profile stats" })).toBeTruthy();
      expect(menuLinks()).toContainEqual(["Messages and profile stats", "#leads"]);
      cleanup();
      renderAccount({}, [], [], false, leads({ open: false, leads: [] })); // a tier without the lead form, and nothing left from one
      expect(document.getElementById("leads")).toBeNull();
      expect(menuLinks().map(([label]) => label)).not.toContain("Messages and profile stats");
    });

    it("Account settings leads to Notification settings, the bell's name for that page too (NAV-08)", () => {
      renderAccount();
      const settings = screen.getByRole("region", { name: "Account settings" });
      expect(within(settings).getByRole("link", { name: "Notification settings" }).getAttribute("href")).toBe("/account/notifications");
    });

    // NAV-02: the menu names every part of the page she can jump to, and only those, so the scroll tracker marks the right
    // one: approved (every card), before approval with and without an application (the members' cards are the rows of
    // the one Unlocks panel, each carrying its card's anchor) and declined (the head and Account settings).
    it.each([
      ["an approved member", {}, false, ["unlocks"]],
      ["a member waiting for approval who hasn't applied", { status: "pending", catalogue_number: null }, false, []],
      ["a member waiting for approval who has applied", { status: "pending", catalogue_number: null }, true, []],
      ["a declined account", { status: "declined", catalogue_number: null }, true, ["unlocks"]],
      // A Business member's messages (#leads, before Account settings) join the menu while the page draws them.
      ["a Business member", { tier: "business" }, false, ["unlocks"], true],
    ] as [string, Partial<Profile>, boolean, string[], boolean?][])("names every part of the page for %s, each one there, in page order", async (_who, over, applied, absent, leads = false) => {
      const profile = { ...base, ...over };
      renderAccount(over, [], [], false, [
        [["profile", "u1"], { profile, avatarUrl: undefined, hasApplication: applied }],
        ...(leads ? [[["leads", "own", "u1"], { open: true, leads: [] }], [["leads", "stats", "u1"], { open: false }]] as [unknown[], unknown][] : []),
      ]);
      if (leads) await screen.findByRole("region", { name: "Messages and profile stats" });
      fireEvent.click(screen.getByRole("button", { name: /account menu/ }));
      const nav = screen.getByRole("navigation", { name: "My account" });
      const anchors = within(nav).getAllByRole("link").map((a) => a.getAttribute("href")!).filter((h) => h.startsWith("#")).map((h) => h.slice(1));
      // The cards that load on their own (the Lexicon, the market) are drawn once their reads land.
      await waitFor(() => expect(anchors.filter((id) => !document.getElementById(id))).toEqual([]));
      const main = screen.getByRole("main");
      const drawn = [...main.querySelectorAll("[id]")].map((el) => el.id).filter((id) => anchors.includes(id));
      // Before approval the members' cards are rows of one panel, in the order it lists them.
      if (over.status === "pending") expect([...drawn].sort()).toEqual([...anchors].sort());
      else expect(drawn).toEqual(anchors);
      // Every card on the page is in the menu; the Unlocks panel is reached through its rows' anchors, the star's panel through Profile.
      const sections = [...main.querySelectorAll("section[id]")].map((el) => el.id).filter((id) => !["youre-in", "unlocks", "profile-point"].includes(id));
      expect(sections.filter((id) => !anchors.includes(id))).toEqual([]);
      for (const id of absent) expect(document.getElementById(id)).toBeNull();
      expect(anchors.includes("leads")).toBe(leads);
      if (over.status === "pending") {
        const panel = document.getElementById("unlocks")!;
        for (const id of ["weekly", "market", "headshot", "events", "calendar-feed", "introductions", "guestbook"]) expect(panel.contains(document.getElementById(id))).toBe(true);
      }
    });

    it("on phones each member header link is a 44px tap target (A7)", () => {
      const css = readFileSync(resolve(process.cwd(), "src/app/twc-app.css"), "utf8");
      const phone = /@media \(max-width: 1100px\) \{\s*\.air-top \{[^@]*?\.air-nav > a \{([^}]*)\}/.exec(css)?.[1] ?? ""; // landscape phones too
      expect(phone).toMatch(/min-height: 44px/);
      expect(phone).toMatch(/min-width: 44px/);
    });
  });

  describe("gatherings and headshot dates", () => {
    afterEach(() => {
      restoreTz();
      vi.useRealTimers();
    });

    it("shows an empty state when nothing is scheduled", () => {
      renderAccount({}, [], []);
      expect(screen.getByText(/no events on the calendar yet/i)).toBeTruthy();
    });

    it.each([
      ["loading", new Promise(() => {})],
      ["failed", new Error("offline")],
    ])("hides the empty state while events are %s", async (_label, result) => {
      // A failure is the read and its one retry, with the calendar feed's own read (no answer) between them.
      fake.results = (result instanceof Error ? [result, undefined, result] : [result]) as never;
      renderWithQueries(<Page />, [
        viewer(),
        [["profile", "u1"], { profile: base, avatarUrl: undefined }],
        [["rsvps", "u1"], []],
        [["rsvps", "u1", "plans"], []],
        [["booking", "u1"], null],
        [["booking", "u1", "payment"], { cents: null, confirming: false }],
        [["intros", "u1", base.neighborhood], []],
        [["rsvps", "u1", "passport"], { kinds: [], other: 0 }],
      ]);
      await waitFor(() => expect(fake.calls[0]).toEqual(["eventsFn", { from: expect.any(String) }]));
      if (result instanceof Error) await waitFor(() => expect(fake.calls.map(([fn]) => fn).slice(0, 3)).toEqual(["eventsFn", "calendarFeedFn", "eventsFn"]));
      expect(screen.queryByText(/no events on the calendar yet/i)).toBeNull();
    });

    const ev = (id: string, over: object = {}) => ({
      id, slug: "", full: false, title: `Event ${id}`, description: "", location: "Bar", neighborhood: "Astoria",
      starts_at: "2099-11-09T00:30:00Z", kind: "gathering", ...over,
    });
    const withPlans = (events: unknown[], plans: unknown[]) => renderAccount({}, [], events, false, [[["rsvps", "u1", "plans"], plans]]);
    /** Her tickets: the week at the top of the page names events too. */
    const tickets = () => within(document.getElementById("events")!);
    const ticket = (name: string) => tickets().getByRole("link", { name }).closest("li")!;

    it("reads like the event's page: line breaks kept, members-only marked, a call as Online and never its link", () => {
      withPlans([
        ev("e1", { title: "Money talk", description: "Three members.\n\nBring a question.", location: "https://zoom.us/j/5550001111", membersOnly: true }),
        ev("e2", { title: "Supper Club", location: "Bar Bolonat, 611 Hudson St" }),
      ], []);
      const [call, supper] = [ticket("Money talk"), ticket("Supper Club")];
      expect(within(call).getByText(/Three members\./).className).toContain("whitespace-pre-line");
      expect(within(call).getByText("Members only")).toBeTruthy();
      expect(within(call).getByText("Online")).toBeTruthy();
      expect(call.innerHTML).not.toContain("zoom.us");
      expect(within(supper).queryByText("Members only")).toBeNull();
      expect(within(supper).getByText("Bar Bolonat")).toBeTruthy();
      expect(supper.textContent).not.toContain("611 Hudson");
    });

    it("a seat is an invitation until taken; going is a stamp and a state, with a quiet way out", async () => {
      withPlans([ev("e1", { title: "Supper Club" })], []);
      expect(button("RSVP to Supper Club")).toBeTruthy();
      // The ticket opens the event's page (Cal's slug, or its uid on a row without one: the page takes either).
      expect(tickets().getByRole("link", { name: "Supper Club" }).getAttribute("href")).toBe("/events/e1");
      expect(tickets().queryByText("You’re going")).toBeNull();
      cleanup();
      withPlans([ev("e1", { title: "Supper Club" })], [{ eventId: "e1", status: "GOING", waitlisted: false }]);
      expect(tickets().getByText("You’re going")).toBeTruthy();
      expect(tickets().getByText("Going")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^RSVP to/ })).toBeNull();
      fireEvent.click(button("Can’t make it to Supper Club"));
      await waitFor(() => expect(fake.calls[0]).toEqual(["setRsvpFn", { eventId: "e1", going: false }]));
    });

    it("says where and when on a line each: the place, then its hours; the neighborhood sits by the date", () => {
      withPlans([
        ev("e1", { title: "Supper Club", location: "The Library, 1 Main St", neighborhood: null, ends_at: "2099-11-09T02:30:00Z" }),
        ev("e2", { title: "Book Swap", location: null, neighborhood: "Astoria" }),
      ], []);
      const lines = (name: string) => within(ticket(name)).getAllByRole("listitem").map((li) => li.textContent);
      expect(lines("Supper Club")).toEqual(["The Library", "7:30 PM – 9:30 PM"]);
      expect(lines("Book Swap")).toEqual(["7:30 PM"]);
      expect(ticket("Book Swap").querySelector(".air-ticket__date")!.textContent).toContain("Astoria");
    });

    it("an event whose RSVPs are elsewhere leads there, and takes no answer here", () => {
      withPlans([ev("e1", { title: "Supper Club", rsvp: { place: "luma", url: "https://luma.com/abc", lumaId: "evt-Ab12" } })], []);
      const link = screen.getByRole("link", { name: /^RSVP on Luma/ });
      expect(link.getAttribute("href")).toBe("https://luma.com/abc");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      expect(screen.queryByRole("button", { name: /^RSVP to|waitlist/ })).toBeNull();
    });

    it("shows her real answer on each event, soonest first", () => {
      withPlans(
        [ev("open"), ev("going"), ev("maybe"), ev("waiting", { full: true }), ev("full", { full: true }), ev("maybe-full", { full: true })],
        [
          { eventId: "going", status: "GOING", waitlisted: false }, { eventId: "maybe", status: "MAYBE", waitlisted: false },
          { eventId: "waiting", status: null, waitlisted: true }, { eventId: "maybe-full", status: "MAYBE", waitlisted: false },
        ],
      );
      const events = within(document.getElementById("events")!);
      expect(events.getByRole("heading", { level: 3 }).textContent).toBe("Upcoming · 6 events");
      expect(events.getAllByRole("heading", { level: 4 }).map((h) => h.textContent)).toEqual(["open", "going", "maybe", "waiting", "full", "maybe-full"].map((id) => `Event ${id}`));
      const row = (id: string) => within(events.getByRole("link", { name: `Event ${id}` }).closest("li")!);
      expect(row("going").getByText("You’re going")).toBeTruthy();
      expect(row("maybe").getByText("Maybe")).toBeTruthy();
      expect(row("maybe").getByRole("button", { name: "RSVP to Event maybe" })).toBeTruthy();
      expect(row("maybe").getByRole("button", { name: "Can’t make it to Event maybe" })).toBeTruthy();
      expect(row("maybe-full").getByRole("button", { name: "Join the waitlist for Event maybe-full" })).toBeTruthy();
      expect(row("waiting").getByText("On the waitlist")).toBeTruthy();
      expect(row("waiting").queryByRole("button", { name: /join the waitlist/i })).toBeNull();
      expect(row("waiting").getByRole("button", { name: "Leave the waitlist for Event waiting" })).toBeTruthy();
      expect(row("full").getByRole("button", { name: "Full · Join the waitlist for Event full" })).toBeTruthy();
      expect(row("open").getByRole("button", { name: "RSVP to Event open" })).toBeTruthy();
    });

    it("shows six, and the rest she hasn't answered on request, landing on the first it brought", async () => {
      withPlans(Array.from({ length: 9 }, (_, i) => ev(`e${i + 1}`)), [{ eventId: "e8", status: "GOING", waitlisted: false }]);
      const titles = () => tickets().getAllByRole("heading", { level: 4 }).map((h) => h.textContent);
      expect(titles()).toEqual([1, 2, 3, 4, 5, 6, 8].map((n) => `Event e${n}`));
      fireEvent.click(tickets().getByRole("button", { name: "Show all 9 events" }));
      expect(titles()).toHaveLength(9);
      expect(tickets().queryByRole("button", { name: /^Show all/ })).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(tickets().getByRole("link", { name: "Event e7" })));
    });

    it("joins and leaves a full event's waitlist as herself, then refreshes her answers and the events", async () => {
      const { queryClient } = withPlans([ev("waiting", { full: true }), ev("full", { full: true })], [{ eventId: "waiting", status: null, waitlisted: true }]);
      const refreshed = vi.spyOn(queryClient, "invalidateQueries");
      fireEvent.click(button("Full · Join the waitlist for Event full"));
      await waitFor(() => expect(fake.calls[0]).toEqual(["setMemberWaitlistFn", { eventId: "full", on: true }]));
      await waitFor(() => expect(refreshed.mock.calls.map(([f]) => f?.queryKey)).toEqual(expect.arrayContaining([["rsvps"], ["events"]])));
      // (The refresh above emptied the fakes' events; a fresh page for the way out.)
      cleanup();
      fake.reset();
      withPlans([ev("waiting", { full: true })], [{ eventId: "waiting", status: null, waitlisted: true }]);
      fireEvent.click(button("Leave the waitlist for Event waiting"));
      await waitFor(() => expect(fake.calls[0]).toEqual(["setMemberWaitlistFn", { eventId: "waiting", on: false }]));
    });

    it("says why a waitlist join was refused (a spot opened)", async () => {
      withPlans([ev("full", { full: true })], []);
      fake.results = [new Error("There are still spots open, so you can RSVP instead.")];
      fireEvent.click(button("Full · Join the waitlist for Event full"));
      expect((await alertShown()).textContent).toMatch(/still spots open/);
    });

    it("a full event offers its waitlist, not a seat it can't take", () => {
      withPlans([ev("e1", { slug: "supper-club", full: true, title: "Supper Club" })], []);
      expect(screen.queryByRole("button", { name: /^RSVP to/ })).toBeNull();
      expect(button("Full · Join the waitlist for Supper Club")).toBeTruthy();
      expect(tickets().getByRole("link", { name: "Supper Club" }).getAttribute("href")).toBe("/events/supper-club");
    });

    it("a ticketed event offers no seat or waitlist, only that tickets open soon; an earlier Maybe keeps its way out (SYE-54)", () => {
      withPlans([
        ev("t1", { title: "Panel", ticketed: true, full: true }), ev("t2", { title: "Talk", ticketed: true }),
        ev("t3", { title: "Gala", ticketed: true, rsvp: { place: "luma", url: "https://luma.com/abc", lumaId: "evt-Ab12" } }),
      ], [{ eventId: "t2", status: "MAYBE", waitlisted: false }]);
      const row = (name: string) => within(ticket(name));
      expect(row("Panel").getByText("Tickets open soon")).toBeTruthy();
      // An outside RSVP set on a ticketed event is no way in either.
      expect(row("Gala").getByText("Tickets open soon")).toBeTruthy();
      expect(row("Gala").queryAllByRole("link").map((l) => l.getAttribute("href"))).not.toContain("https://luma.com/abc");
      expect(row("Panel").queryByRole("button")).toBeNull();
      expect(row("Talk").queryByRole("button", { name: /RSVP|waitlist/i })).toBeNull();
      expect(row("Talk").getByRole("button", { name: /can.t make it/i })).toBeTruthy();
    });

    it("an event on sale leads to its page for a ticket, and says sold out once it is full", () => {
      withPlans([ev("s1", { slug: "gala", title: "Gala", ticketed: true, onSale: true }), ev("s2", { title: "Talk", ticketed: true, onSale: true, full: true })], []);
      expect(within(ticket("Gala")).getByRole("link", { name: "Get tickets to Gala" }).getAttribute("href")).toBe("/events/gala");
      expect(within(ticket("Talk")).getByText("Sold out")).toBeTruthy();
      expect(screen.queryByText("Tickets open soon")).toBeNull();
    });

    it("a member who holds a ticket and said she can't go is led to it, never sold another", () => {
      withPlans([ev("s1", { slug: "gala", title: "Gala", ticketed: true, onSale: true, full: true })], [{ eventId: "s1", status: null, waitlisted: false, ticket: true }]);
      expect(within(ticket("Gala")).getByRole("link", { name: "You have a ticket to Gala" }).getAttribute("href")).toBe("/events/gala");
      expect(within(ticket("Gala")).queryByText("Sold out")).toBeNull();
    });

    it("an event paid at the door offers a seat and names what it costs (SYE-69)", () => {
      withPlans([ev("d1", { title: "Christmas", atDoor: { memberPrice: "$15" } }), ev("d2", { title: "Swap", atDoor: { memberPrice: null } })], []);
      const row = (name: string) => within(ticket(name));
      expect(row("Christmas").getByText("Member price $15 · pay at the door")).toBeTruthy();
      expect(row("Christmas").getByRole("button", { name: /^RSVP/ })).toBeTruthy();
      expect(row("Christmas").queryByText("Tickets open soon")).toBeNull();
      expect(row("Swap").getByText("Pay at the door")).toBeTruthy();
    });

    it("formats event day and time in New York time", () => {
      setTz("Asia/Tokyo");
      const ev = { id: "e1", title: "Supper Club", description: "", location: "Bar", neighborhood: "Astoria", starts_at: "2026-11-09T00:30:00Z", created_at: "" };
      renderAccount({}, [], [ev]);
      const item = ticket("Supper Club");
      expect(item.textContent).toMatch(/^8Nov · Sun/);
      expect(item.textContent).toMatch(/7:30 PM/);
    });

    it("lets members pick today in their own timezone", () => {
      setTz("America/Los_Angeles");
      vi.useFakeTimers({ now: new Date("2026-11-09T03:00:00Z"), toFake: ["Date"] });
      renderAccount();
      expect(screen.getByLabelText("Date").getAttribute("min")).toBe("2026-11-08");
    });

    it("requests a headshot session through the existing booking call", async () => {
      renderAccount();
      fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2099-12-03" } });
      chooseValue(screen.getByLabelText(/time of day/i), "Evening");
      fireEvent.change(screen.getByLabelText(/^notes/i), { target: { value: "Bringing cakes" } });
      fake.results = [{ id: "b1", user_id: "u1", preferred_date: "2099-12-03", preferred_time: "Evening", notes: "Bringing cakes", status: "requested", created_at: "" }];
      fireEvent.click(button(/request my session/i));
      await waitFor(() =>
        expect(fake.calls).toContainEqual(["bookHeadshotFn", { preferred_date: "2099-12-03", preferred_time: "Evening", notes: "Bringing cakes" }]),
      );
      expect(await screen.findByText(/request received/i)).toBeTruthy();
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: /request received/i }))); // the form is gone
    });

    it("refuses a day that has gone, typed by hand, and says so", () => {
      renderAccount();
      const date = screen.getByLabelText("Date");
      fireEvent.change(date, { target: { value: "2020-01-02" } });
      expect(screen.getByText("Choose today or a later day.")).toBeTruthy();
      fireEvent.click(button(/request my session/i));
      expect(document.activeElement).toBe(date);
      expect(fake.calls).toEqual([]);
    });

    it("sends a session that is paid first to Stripe's page, at the server's price (SYE-86)", async () => {
      const assign = vi.fn();
      vi.stubGlobal("location", { ...window.location, assign });
      renderAccount(undefined, [], [], false, [[["booking", "u1", "payment"], { cents: 2000, confirming: false }]]);
      expect(screen.getByText(/write to info@thewomenscollective\.club/i)).toBeTruthy();
      fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2099-12-03" } });
      fake.results = [{ url: "https://checkout.stripe.test/c/1" }];
      fireEvent.click(button(/pay \$20 and request/i));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/c/1"));
      expect(fake.calls).toContainEqual(["headshotCheckoutFn", { preferred_date: "2099-12-03", preferred_time: "Morning", notes: "" }]);
      expect(fake.calls.map(([c]) => c)).not.toContain("bookHeadshotFn");
      vi.unstubAllGlobals();
    });

    // T6: the member sees what an admin decided, not "Request received" forever.
    it.each([
      ["requested", /request received/i, /we’ll confirm it here/i],
      ["confirmed", /session confirmed/i, /changing it sends it back/i],
      ["declined", /we couldn’t fit this one in/i, /choose another date/i],
    ])("shows a %s headshot request's status", (status, title, body) => {
      const booking = { id: "b1", user_id: "u1", preferred_date: "2099-12-03", preferred_time: "Morning", notes: "", status, created_at: "" };
      renderWithQueries(<Page />, [
        viewer(),
        [["profile", "u1"], { profile: base, avatarUrl: undefined }],
        [["events"], []],
        [["rsvps", "u1"], []],
        [["booking", "u1"], booking],
        [["intros", "u1", base.neighborhood], []],
      ]);
      expect(screen.getByText(title)).toBeTruthy();
      expect(screen.getByText(body)).toBeTruthy();
      expect(screen.getByText(/Thursday, December 3 · Morning/)).toBeTruthy();
    });
  });

  it("rejects an oversized portrait before uploading", async () => {
    renderAccount();
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.jpg", { type: "image/jpeg" });
    const input = screen.getByLabelText(/upload a portrait/i) as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { files: [big] } });
    });
    expect((await alertShown()).textContent).toMatch(/5 MB/);
    expect(fake.calls.some((c) => c[0] === "/api/images")).toBe(false);
  });

  it("offers Remove portrait only when she has one, and asks before taking it off", async () => {
    const withPortrait = () => renderWithQueries(<Page />, [viewer(), [["profile", "u1"], { profile: { ...base, avatar_path: "u1/avatar-1.png" }, avatarUrl: "/media/avatars/u1/avatar-1.png" }],
      [["events"], []], [["rsvps", "u1"], []], [["rsvps", "u1", "plans"], []], [["booking", "u1"], null], [["booking", "u1", "payment"], { cents: null, confirming: false }],
      [["intros", "u1", base.neighborhood], []], [["calendar-feed", "u1"], { on: false, since: null }]]);
    renderAccount();
    expect(screen.queryByRole("button", { name: "Remove portrait" })).toBeNull();
    cleanup();
    withPortrait();
    fireEvent.click(button("Remove portrait"));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Remove your portrait?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(fake.calls).not.toContainEqual(["removePortraitFn"]);
    fireEvent.click(button("Remove portrait"));
    fake.results = [{ ...base, avatar_path: null }];
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["removePortraitFn"]));
  });

  it("an upload's refusal goes once the portrait is removed", async () => {
    renderWithQueries(<Page />, [viewer(), [["profile", "u1"], { profile: { ...base, avatar_path: "u1/avatar-1.png" }, avatarUrl: "/media/avatars/u1/avatar-1.png" }],
      [["events"], []], [["rsvps", "u1"], []], [["rsvps", "u1", "plans"], []], [["booking", "u1"], null], [["booking", "u1", "payment"], { cents: null, confirming: false }],
      [["intros", "u1", base.neighborhood], []], [["calendar-feed", "u1"], { on: false, since: null }]]);
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText(/replace a portrait/i), { target: { files: [big] } });
    expect((await alertShown()).textContent).toMatch(/5 MB/);
    fake.results = [{ ...base, avatar_path: null }];
    fireEvent.click(button("Remove portrait"));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["removePortraitFn"]));
    await waitFor(() => expect(document.querySelector("#profile [role=alert]")?.textContent ?? "").toBe(""));
  });

  describe("unsaved changes (A1)", () => {
    const toCalendar = { current: { pathname: "/account" }, next: { pathname: "/calendar" } };
    const makeDirty = () => {
      editDirectoryCard();
      fireEvent.change(screen.getByLabelText(/^role/i), { target: { value: "Owner" } });
    };

    it("the card's button says Done editing, and closing the fields keeps the draft (and the save bar)", () => {
      renderAccount();
      editDirectoryCard();
      fireEvent.change(screen.getByLabelText(/^role/i), { target: { value: "Owner" } });
      fireEvent.click(button("Done editing directory card"));
      expect(screen.queryByLabelText(/^role/i)).toBeNull();
      expect(within(screen.getByRole("region", { name: "Directory card" })).getByText("Owner")).toBeTruthy();
      expect(status()).toBe("Unsaved changes");
      expect(save()).toBeTruthy();
    });

    it("guards nothing while the draft is clean", () => {
      renderAccount();
      expect(blocker.opts?.disabled).toBe(true);
      expect(blocker.opts?.enableBeforeUnload).toBe(false);
    });

    it("asks before another page drops the draft: Stay keeps her here, Leave lets her go", async () => {
      renderAccount();
      makeDirty();
      expect(blocker.opts?.disabled).toBe(false);
      expect(blocker.opts?.enableBeforeUnload).toBe(true);

      let blocked = blocker.opts!.shouldBlockFn(toCalendar);
      const dialog = await screen.findByRole("alertdialog");
      expect(within(dialog).getByRole("heading", { name: "Leave this page?" })).toBeTruthy();
      expect(dialog.textContent).toMatch(/unsaved changes to your profile will be lost/i);
      fireEvent.click(within(dialog).getByRole("button", { name: "Stay" }));
      await expect(blocked).resolves.toBe(true);
      expect(status()).toBe("Unsaved changes");

      blocked = blocker.opts!.shouldBlockFn(toCalendar);
      fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Leave" }));
      await expect(blocked).resolves.toBe(false);
    });

    it("never asks when she only moves between this page's cards", async () => {
      renderAccount();
      makeDirty();
      await expect(blocker.opts!.shouldBlockFn({ current: { pathname: "/account" }, next: { pathname: "/account" } })).resolves.toBe(false);
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    it("stops guarding once the draft is saved or discarded", () => {
      renderAccount();
      makeDirty();
      fireEvent.click(button(/discard changes/i));
      expect(blocker.opts?.disabled).toBe(true);
    });
  });

  describe("empty words (A8)", () => {
    /** The card that changes them: the profile above it shows the same words. */
    const words = () => within(document.getElementById("words")!);
    it("an empty bio and ask read as muted placeholders with Add, not as her words", () => {
      renderAccount({ bio: "", looking_for: "" });
      const bio = screen.getByText(/^No bio added\./);
      const ask = words().getByText(/^No one named yet\./);
      for (const empty of [bio, ask]) {
        expect(empty.closest(".air-val--empty")).toBeTruthy();
      }
      fireEvent.click(button("Add bio"));
      expect(document.activeElement).toBe(screen.getByLabelText(/^bio/i));
      cleanup();
      renderAccount({ bio: "", looking_for: "" });
      fireEvent.click(button("Add looking to meet"));
      expect(document.activeElement).toBe(screen.getByLabelText(/^looking to meet/i));
    });

    it("her words, once written, are the line's value, with no Add beside them", () => {
      renderAccount({ bio: "I bake.", looking_for: "Cafe owners" });
      expect(words().getByText("I bake.").closest(".air-val--empty")).toBeNull();
      expect(words().getByText("Cafe owners").closest(".air-val--empty")).toBeNull();
      expect(screen.queryByRole("button", { name: /add bio|add looking/i })).toBeNull();
    });
  });

  describe("directory card anchors (A6)", () => {
    afterEach(() => window.history.replaceState(null, "", "/"));

    it("an old #public-card link lands on the Directory card, and the address shows its new anchor", () => {
      const scrolled = vi.fn();
      Element.prototype.scrollIntoView = scrolled;
      window.history.replaceState(null, "", "/account#public-card");
      renderAccount();
      const card = screen.getByRole("region", { name: "Directory card" });
      expect(card.id).toBe("directory-card");
      expect(window.location.hash).toBe("#directory-card");
      expect(scrolled.mock.contexts[0]).toBe(card);
      expect(document.activeElement).toBe(within(card).getByRole("heading", { level: 3 }));
    });
  });

  describe("account settings (A3)", () => {
    const settings = () => within(screen.getByRole("region", { name: "Account settings" }));

    it("shows how she signs in as steps, each with what she can change, and what each is for", () => {
      renderAccount();
      expect(settings().getByText("Your sign-in · 2 of 2 steps set")).toBeTruthy();
      expect(settings().getAllByRole("listitem").map((li) => li.querySelector("h3")!.textContent)).toEqual(["rosa@example.test", "Password set"]);
      fireEvent.click(settings().getByRole("button", { name: "Delete my account" }));
      for (const p of settings().getByRole("form", { name: "Delete your account?" }).querySelectorAll("p")) expect(p.className).toMatch(/\bmax-w-\[58ch\]/);
      fireEvent.click(settings().getByRole("button", { name: "Cancel" }));
      expect(settings().getByRole("button", { name: "Delete my account" })).toBeTruthy();
    });

    it("says nothing about the admin pages to a member", () => {
      renderAccount();
      expect(settings().queryByText(/admin pages/i)).toBeNull();
    });

    describe("arriving at #settings (ADM-2)", () => {
      const real = { scroll: Element.prototype.scrollIntoView, observer: globalThis.ResizeObserver };
      afterEach(() => {
        Element.prototype.scrollIntoView = real.scroll;
        globalThis.ResizeObserver = real.observer;
        window.history.replaceState(null, "", "/");
      });

      it("keeps the card at the top while the cards above it take their height, until she scrolls herself", () => {
        const scrolled = vi.fn();
        Element.prototype.scrollIntoView = scrolled;
        let resized = () => {};
        globalThis.ResizeObserver = class { constructor(cb: () => void) { resized = cb; } observe() {} unobserve() {} disconnect() { resized = () => {}; } } as unknown as typeof ResizeObserver;
        window.history.replaceState(null, "", "/account#settings");
        renderAccount();
        const card = screen.getByRole("region", { name: "Account settings" });
        expect(scrolled.mock.contexts.at(-1)).toBe(card);
        const before = scrolled.mock.calls.length;
        act(() => resized());
        expect(scrolled.mock.calls.length).toBe(before + 1);
        expect(scrolled.mock.contexts.at(-1)).toBe(card);
        act(() => { window.dispatchEvent(new Event("wheel")); });
        act(() => resized());
        expect(scrolled.mock.calls.length).toBe(before + 1);
      });
    });

    it("comes after the member cards, with her email, a password change and Delete my account (moved from Membership)", () => {
      renderAccount();
      const order = [...document.querySelectorAll("main section[id]")].map((el) => el.id);
      expect(order.at(-1)).toBe("settings");
      expect(settings().getByText("rosa@example.test")).toBeTruthy();
      expect(settings().getByRole("link", { name: /contact us/i }).getAttribute("href")).toBe("/contact");
      expect(settings().getByRole("button", { name: "Delete my account" })).toBeTruthy();
      expect(within(screen.getByRole("region", { name: "Membership" })).queryByRole("button", { name: /delete/i })).toBeNull();
    });

    it("changes her password with her current one, signing other devices out", async () => {
      auth.changePassword.mockResolvedValue({ data: { token: "t" }, error: null });
      renderAccount();
      fireEvent.click(settings().getByRole("button", { name: "Change password" }));
      expect(document.activeElement).toBe(settings().getByLabelText("Current password"));
      fireEvent.change(settings().getByLabelText("Current password"), { target: { value: "old secret" } });
      fireEvent.change(settings().getByLabelText("New password"), { target: { value: "new secret 123" } });
      fireEvent.click(settings().getByRole("button", { name: "Change password" }));
      await waitFor(() => expect(auth.changePassword).toHaveBeenCalledWith({ currentPassword: "old secret", newPassword: "new secret 123", revokeOtherSessions: true }));
      expect(await settings().findByText(/password changed/i)).toBeTruthy();
      expect(settings().queryByLabelText("Current password")).toBeNull();
      expect(document.activeElement).toBe(settings().getByRole("button", { name: "Change password" }));
    });

    it("says plainly when the current password is wrong, or there were too many tries", async () => {
      auth.changePassword.mockResolvedValueOnce({ data: null, error: { code: "INVALID_PASSWORD", status: 400 } });
      renderAccount();
      fireEvent.click(settings().getByRole("button", { name: "Change password" }));
      fireEvent.change(settings().getByLabelText("Current password"), { target: { value: "nope" } });
      fireEvent.change(settings().getByLabelText("New password"), { target: { value: "new secret 123" } });
      fireEvent.click(settings().getByRole("button", { name: "Change password" }));
      expect((await settings().findByRole("alert")).textContent).toBe("That current password didn’t match. Try again.");
      auth.changePassword.mockResolvedValueOnce({ data: null, error: { status: 429 } });
      fireEvent.click(settings().getByRole("button", { name: "Change password" }));
      await waitFor(() => expect(settings().getByRole("alert").textContent).toMatch(/too many tries/i));
    });

    it("a Google-only account is told she signs in with Google, with no password form", async () => {
      auth.listAccounts.mockResolvedValue({ data: [{ providerId: "google" }], error: null });
      renderAccount();
      expect(await settings().findByText(/^You sign in with Google/)).toBeTruthy();
      expect(settings().queryByRole("button", { name: "Change password" })).toBeNull();
    });
  });
});
