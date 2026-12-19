// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { installDomStubs, renderWithQueries } from "@/test/dom";

vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/calendar-feed/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { fake } from "@/test/fake-fns";
import { Route } from "@/routes/_authenticated/calendar";
import type { CalEvent } from "@/features/cal/types";

const event = (uid: string, title: string, startTime: string): CalEvent => ({
  uid, slug: uid, title, description: null, category: "Coffee", coverImageUrl: null, startTime, endTime: startTime,
  timeZone: "America/New_York", location: "Astoria", capacity: null, status: "SCHEDULED", host: { name: "Host", username: "twc" },
  goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [],
});

vi.spyOn(Route, "useRouteContext").mockReturnValue({ user: { id: "u1", name: "Rosa", email: "u1@x.test" } } as never);
const navigate = vi.fn();
beforeEach(() => {
  vi.spyOn(Route, "useSearch").mockReturnValue({ month: "2026-12" } as never);
  vi.spyOn(Route, "useNavigate").mockReturnValue(navigate as never);
});
afterEach(() => { cleanup(); fake.reset(); navigate.mockClear(); });
const Page = Route.options.component as React.ComponentType;
const seed: [unknown[], unknown][] = [
  [["viewer"], { signedIn: true, member: true, admin: false }],
  [["profile", "u1"], { profile: { full_name: "Rosa", status: "approved", catalogue_number: 1 }, avatarUrl: undefined }],
  [["calendar-feed", "u1"], { on: false, since: null }],
  [["cal", "member-events", { tab: "all", month: "2026-12", take: 100 }], { events: [event("e1", "Coffee Connections", "2026-12-05T15:00:00.000Z")], total: 1, categories: ["Coffee"], host: "Host" }],
];

describe("/calendar", () => {
  it("stays out of search", () => {
    const meta = (Route.options.head as () => { meta: Record<string, string>[] })().meta;
    expect(meta).toContainEqual({ name: "robots", content: "noindex" });
  });

  it("names the month as its one h1, in the member frame, with the month's events in the grid and the program", () => {
    renderWithQueries(<Page />, seed);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["December, 2026"]);
    expect(within(screen.getByRole("navigation", { name: "Members" })).getByRole("link", { name: "Calendar" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getAllByRole("link", { name: /Coffee Connections/ }).length).toBeGreaterThanOrEqual(2); // a day’s pill and its program row
  });

  it("names the month once: the grid's own title is only announced", () => {
    renderWithQueries(<Page />, seed);
    expect(screen.queryByRole("heading", { name: "December 2026" })).toBeNull();
    expect(screen.getAllByText(/December/).filter((n) => !n.closest(".sr-only") && n.tagName !== "TABLE")
      .map((n) => n.textContent)).toEqual(["December, 2026"]);
  });

  it("draws the neighbouring months' events on the grid's leading and trailing days", () => {
    const month = (m: string, events: CalEvent[]): [unknown[], unknown] =>
      [["cal", "member-events", { tab: "all", month: m, take: 100 }], { events, total: events.length, categories: ["Coffee"], host: "Host" }];
    renderWithQueries(<Page />, [
      ...seed,
      month("2026-11", [event("n1", "November coffee", "2026-11-30T15:00:00.000Z")]),
      month("2027-01", [event("j1", "January coffee", "2027-01-02T15:00:00.000Z")]),
    ]);
    const day = (d: string) => within(document.querySelector<HTMLElement>(`[data-day="${d}"]`)!);
    expect(day("2026-11-30").getByRole("link", { name: /November coffee/ })).toBeTruthy();
    expect(day("2027-01-02").getByRole("link", { name: /January coffee/ })).toBeTruthy();
    // The program under the grid stays the month's own.
    expect(screen.getAllByRole("link", { name: /November coffee/ })).toHaveLength(1);
  });

  it("with no month in the address opens on the next event's month when this one has nothing left", async () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({} as never);
    const later = event("l1", "Spring coffee", "2027-03-10T15:00:00.000Z");
    renderWithQueries(<Page />, [
      ...seed,
      [["cal", "member-events", { tab: "upcoming", take: 1 }], { events: [later], total: 1, categories: ["Coffee"], host: "Host" }],
      [["cal", "member-events", { tab: "all", month: "2027-03", take: 100 }], { events: [later], total: 1, categories: ["Coffee"], host: "Host" }],
    ]);
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("March, 2027");
    expect(within(document.querySelector<HTMLElement>('[data-day="2027-03-10"]')!).getByRole("link", { name: /Spring coffee/ })).toBeTruthy();
  });

  const empty = (month: string, filters: object = {}): [unknown[], unknown] =>
    [["cal", "member-events", { ...filters, tab: "all", month, take: 100 }], { events: [], total: 0, categories: ["Coffee"], host: "Host" }];
  const after = (month: string, events: CalEvent[], filters: object = {}): [unknown[], unknown] =>
    [["cal", "member-events", { ...filters, tab: "all", after: month, take: 1 }], { events, total: events.length, categories: ["Coffee"], host: "Host" }];

  it("an empty month says so and offers the month of the next event after it", async () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ month: "2027-02" } as never);
    renderWithQueries(<Page />, [...seed, empty("2027-02"), after("2027-02", [event("l1", "Spring coffee", "2027-03-10T15:00:00.000Z")])]);
    const note = screen.getByText("No events in February 2027.").parentElement!;
    fireEvent.click(within(note).getByRole("button", { name: "Next event: March 2027" }));
    const update = navigate.mock.calls[0][0] as { search: (prev: object) => object };
    expect(update.search({ category: "Coffee" })).toEqual({ category: "Coffee", month: "2027-03" });
    expect(screen.queryByText("Loading events…")).toBeNull();
  });

  it("under a category, an empty month points at the next event of that category", () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ month: "2027-02", category: "Coffee" } as never);
    renderWithQueries(<Page />, [...seed, empty("2027-02", { category: "Coffee" }), after("2027-02", [event("l2", "April coffee", "2027-04-02T15:00:00.000Z")], { category: "Coffee" })]);
    expect(screen.getByRole("button", { name: "Next event: April 2027" })).toBeTruthy();
  });

  it("an empty month after the last event says nothing is announced after it, and never points back at an upcoming one", () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ month: "2027-06" } as never);
    renderWithQueries(<Page />, [
      ...seed, empty("2027-06"), after("2027-06", []),
      // The next upcoming event is months before the one shown: the old link's target.
      [["cal", "member-events", { tab: "upcoming", take: 1 }], { events: [event("e1", "Coffee Connections", "2026-12-05T15:00:00.000Z")], total: 1, categories: ["Coffee"], host: "Host" }],
    ]);
    const note = screen.getByRole("status");
    expect(note.textContent).toBe("No events in June 2027, and none announced after it yet.");
    expect(within(note).queryByRole("button")).toBeNull();
  });

  it("asks what comes after a month as the member list (members-only events included), and only for an empty month", async () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ month: "2027-02" } as never);
    renderWithQueries(<Page />, [...seed, empty("2027-02")]);
    const asked = () => fake.calls.filter((c) => (c[1] as { after?: string } | undefined)?.after);
    await waitFor(() => expect(asked()).toEqual([["memberCalEventsFn", { tab: "all", after: "2027-02", take: 1 }]]));
    expect(screen.queryByRole("status")).toBeNull(); // no answer yet (the fake's null): the month says nothing
    cleanup(); fake.reset();
    vi.spyOn(Route, "useSearch").mockReturnValue({ month: "2026-12" } as never);
    renderWithQueries(<Page />, seed);
    // Every other read of the page has gone out (her RSVPs last) and the question still hasn't.
    await waitFor(() => expect(fake.calls.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(asked()).toEqual([]);
  });

  it("a month with events says nothing about being empty", () => {
    renderWithQueries(<Page />, seed);
    expect(screen.queryByText(/No events in/)).toBeNull();
  });

  it("while it decides which month to open, keeps the head and the grid's place: one h1, no second visible \"Calendar\"", () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({} as never);
    fake.results = [new Promise(() => {})];
    const { container } = renderWithQueries(<Page />, seed.slice(0, 3));
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Calendar"); // a name for screen readers and the route's focus
    expect(h1.querySelector(".sr-only")?.textContent).toBe("Calendar");
    expect(h1.querySelector("[aria-hidden]")).toBeTruthy();
    expect(screen.queryByRole("grid")).toBeNull();
    expect(container.querySelector("table.twc-cal[aria-hidden]")).toBeTruthy();
    expect(screen.getByText("Loading events…")).toBeTruthy();
  });

  it("with a month in the address, names it and draws its grid before the events arrive", () => {
    fake.results = Array.from({ length: 6 }, () => new Promise(() => {}));
    renderWithQueries(<Page />, seed.slice(0, 3));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("December, 2026");
    expect(screen.getByRole("grid", { name: "December 2026" })).toBeTruthy();
    expect(screen.queryByText(/No events in/)).toBeNull();
  });

  // UX audit, 2026-12-16: on a phone the categories came as three wrapped rows of pills into 72px kept for one, and the
  // grid below moved (CLS 0.066). Now the room is one row's, and on a phone the pills keep one line that slides.
  it("keeps the category filter's room until its categories come, and on a phone the pills keep one sliding line", () => {
    fake.results = Array.from({ length: 6 }, () => new Promise(() => {}));
    const { container } = renderWithQueries(<Page />, seed.slice(0, 3));
    const room = container.querySelector<HTMLElement>(".air-cal .mt-8")!;
    expect(room.className).toMatch(/\bmin-h-18\b/);
    expect(room.className).toMatch(/\bmax-sm:min-h-20\b/);
    expect(room.childElementCount).toBe(0);
    cleanup();
    renderWithQueries(<Page />, seed);
    const pills = screen.getByText("Browse by category").parentElement!.querySelector(".ui-picks")!;
    expect(pills.className).toMatch(/\bui-picks--scrolls\b/);
    expect(pills.closest(".mt-8")!.className).not.toMatch(/min-h-/);
  });

  // The Zoom tab, a member's only, came in over a grid already drawn and pushed it down (CLS 0.11 at 834px).
  it("until it knows who is looking, draws only a waiting line under the head, and then the tabs, filter and grid at once", async () => {
    fake.results = [new Promise(() => {})]; // the viewer never answers
    const { container } = renderWithQueries(<Page />, seed.slice(1, 3));
    const section = container.querySelector(".air-cal")!;
    expect(section.querySelector("table")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Calendars" })).toBeNull();
    expect(section.querySelector('[role="status"].ui-loading')).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("December, 2026");
    cleanup();
    fake.reset();
    renderWithQueries(<Page />, seed);
    expect(screen.getByRole("navigation", { name: "Calendars" })).toBeTruthy();
    expect(screen.getByRole("grid", { name: "December 2026" })).toBeTruthy();
  });

  it("when the calendar isn't answering, says so at the first failed try, with no silent retries", async () => {
    installDomStubs();
    // The app's own client, with its default of three retries.
    const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    for (const [key, data] of seed.slice(0, 3)) queryClient.setQueryData(key, data);
    fake.results = Array.from({ length: 8 }, () => new Error("The calendar isn’t responding."));
    render(<QueryClientProvider client={queryClient}><Page /></QueryClientProvider>);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We couldn’t load the calendar right now.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    const own = queryClient.getQueryState(["cal", "member-events", { tab: "all", month: "2026-12", take: 100 }])!;
    expect([own.status, own.fetchStatus, own.fetchFailureCount]).toEqual(["error", "idle", 1]);
    expect(screen.queryByText("Loading events…")).toBeNull();
    expect(screen.queryByText(/No events in/)).toBeNull();
    queryClient.clear();
  });

  it("a refresh that fails keeps the month's events on screen under the banner", async () => {
    installDomStubs();
    const queryClient = new QueryClient();
    for (const [key, data] of seed) queryClient.setQueryData(key, data, { updatedAt: 1 }); // old enough to refetch on mount
    fake.results = Array.from({ length: 12 }, () => new Error("The calendar isn’t responding."));
    render(<QueryClientProvider client={queryClient}><Page /></QueryClientProvider>);
    await screen.findByText("We couldn’t load the calendar right now.");
    expect(screen.getAllByRole("link", { name: /Coffee Connections/ }).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/No events in/)).toBeNull();
    queryClient.clear();
  });

  it("draws the month's program as the home page's cards, each with what it is to her", async () => {
    const soon = (uid: string, title: string, more: Partial<CalEvent> = {}): CalEvent =>
      ({ ...event(uid, title, "2099-12-05T15:00:00.000Z"), endTime: "2099-12-05T17:00:00.000Z", ...more });
    const events = [
      soon("g", "Coffee on me"), soon("m", "Inner circle", { membersOnly: true }), soon("c", "Called off", { status: "CANCELLED" }),
      soon("a", "Guest night", { access: { kind: "guests", memberPrice: null, guestPrice: null }, capacity: 10, spotsLeft: 2 }),
      { ...soon("o", "Long ago"), startTime: "2099-12-01T15:00:00.000Z", endTime: "2020-01-01T00:00:00.000Z" },
    ];
    vi.spyOn(Route, "useSearch").mockReturnValue({ month: "2099-12" } as never);
    renderWithQueries(<Page />, [...seed.slice(0, 3), [["rsvps", "u1"], ["g"]],
      [["cal", "member-events", { tab: "all", month: "2099-12", take: 100 }], { events, total: 5, categories: ["Coffee"], host: "Host" }]]);
    const cards = within(screen.getByRole("list", { name: "Events in December" }));
    const card = (name: RegExp) => cards.getByRole("link", { name }).closest("li")!;
    expect([...card(/Coffee on me/).querySelectorAll(".twc-chip")].map((c) => c.textContent)).toEqual(["You’re going"]);
    expect(cards.getByRole("link", { name: /^Coffee on me ?, Details$/ })).toBeTruthy(); // never an RSVP she has sent
    expect(cards.getByRole("link", { name: /^Inner circle ?, RSVP$/ })).toBeTruthy();
    expect([...card(/Inner circle/).querySelectorAll(".twc-chip")].map((c) => c.textContent)).toEqual(["Members only"]);
    expect([...card(/Guest night/).querySelectorAll(".twc-chip")].map((c) => c.textContent)).toEqual(["Guests welcome", "2 spots left"]);
    expect(card(/Called off ?, Details/).textContent).toContain("Cancelled");
    expect(card(/Long ago ?, Details/).textContent).toContain("Ended");
  });

  it("a month with no events has no band of cards", () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ month: "2027-02" } as never);
    const { container } = renderWithQueries(<Page />, [...seed, empty("2027-02"), after("2027-02", [])]);
    expect(container.querySelector(".twc-evcards")).toBeNull();
    expect(container.querySelector(".air-cal-wait")).toBeNull();
  });

  it("“Add to my calendar” opens the members' feed, for members and admins alone", async () => {
    renderWithQueries(<Page />, seed);
    expect(screen.queryByRole("button", { name: "Subscribe to the members’ calendar" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add to my calendar" }));
    expect(within(await screen.findByRole("dialog", { name: "Add to my calendar" })).getByRole("button", { name: "Subscribe to the members’ calendar" })).toBeTruthy();
    cleanup();
    renderWithQueries(<Page />, [[["viewer"], { signedIn: true, member: false, admin: false }], ...seed.slice(1, 2)]);
    expect(screen.queryByRole("button", { name: "Add to my calendar" })).toBeNull();
  });

  it("anyone not yet a member keeps the public calendar", () => {
    renderWithQueries(<Page />, [
      [["viewer"], { signedIn: true, member: false, admin: false }],
      [["profile", "u1"], { profile: { full_name: "Rosa", status: "pending", catalogue_number: null }, avatarUrl: undefined }],
      [["cal", "events", { tab: "all", month: "2026-12", take: 100 }], { events: [event("p1", "Public coffee", "2026-12-05T15:00:00.000Z")], total: 1, categories: [], host: "Host" }],
      [["cal", "member-events", { tab: "all", month: "2026-12", take: 100 }], { events: [event("i1", "Inner circle", "2026-12-06T15:00:00.000Z")], total: 1, categories: [], host: "Host" }],
    ]);
    expect(screen.getAllByRole("link", { name: /Public coffee/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /Inner circle/ })).toBeNull();
  });

  it("keeps only a real month from the address", () => {
    const parse = Route.options.validateSearch as (raw: Record<string, unknown>) => { month?: string };
    expect(parse({ month: "2026-12" })).toEqual({ month: "2026-12" });
    expect(parse({ month: "2026-13" })).toEqual({});
    expect(parse({ month: "<script>" })).toEqual({});
  });
});
