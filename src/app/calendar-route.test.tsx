// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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

  it("an empty month says so and offers the next event's month", async () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ month: "2027-02" } as never);
    renderWithQueries(<Page />, [
      ...seed,
      [["cal", "member-events", { tab: "all", month: "2027-02", take: 100 }], { events: [], total: 0, categories: ["Coffee"], host: "Host" }],
      [["cal", "member-events", { tab: "upcoming", take: 1 }], { events: [event("l1", "Spring coffee", "2027-03-10T15:00:00.000Z")], total: 1, categories: ["Coffee"], host: "Host" }],
    ]);
    const note = screen.getByText("No events in February 2027.").parentElement!;
    fireEvent.click(within(note).getByRole("button", { name: "Next event: March 2027" }));
    const update = navigate.mock.calls[0][0] as { search: (prev: object) => object };
    expect(update.search({ category: "Coffee" })).toEqual({ category: "Coffee", month: "2027-03" });
    expect(screen.queryByText("Loading events…")).toBeNull();
  });

  it("under a category, an empty month points at the next event of that category", () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ month: "2027-02", category: "Coffee" } as never);
    renderWithQueries(<Page />, [
      ...seed,
      [["cal", "member-events", { category: "Coffee", tab: "all", month: "2027-02", take: 100 }], { events: [], total: 0, categories: ["Coffee"], host: "Host" }],
      [["cal", "member-events", { tab: "upcoming", take: 1, category: "Coffee" }], { events: [event("l2", "April coffee", "2027-04-02T15:00:00.000Z")], total: 1, categories: ["Coffee"], host: "Host" }],
    ]);
    expect(screen.getByRole("button", { name: "Next event: April 2027" })).toBeTruthy();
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
    expect(container.querySelector("[aria-hidden] > table.twc-cal")).toBeTruthy();
    expect(screen.getByText("Loading events…")).toBeTruthy();
  });

  it("with a month in the address, names it and draws its grid before the events arrive", () => {
    fake.results = Array.from({ length: 6 }, () => new Promise(() => {}));
    renderWithQueries(<Page />, seed.slice(0, 3));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("December, 2026");
    expect(screen.getByRole("grid", { name: "December 2026" })).toBeTruthy();
    expect(screen.queryByText(/No events in/)).toBeNull();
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
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeTruthy();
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
