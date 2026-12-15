// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";

vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { fake } from "@/test/fake-fns";
import { Route, type EventsLoad } from "@/routes/events";
import { parseGatheringsSearch, type GatheringsSearch } from "@/features/cal/event-state";
import type { CalEvent, EventList } from "@/features/cal/types";
import { rememberSiteUrl } from "@/app/site-url";

afterEach(() => rememberSiteUrl(undefined)); // the origin the router hands a page (APP_URL), set per test

const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const event = (uid: string, title: string, over: Partial<CalEvent> = {}): CalEvent => ({
  uid, slug: uid, title, description: null, category: "Supper", coverImageUrl: null, startTime: future(3), endTime: future(4),
  timeZone: "America/New_York", location: "Astoria", capacity: null, status: "SCHEDULED", host: { name: "Host", username: "twc" },
  goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [], ...over,
});
const page = (events: CalEvent[], total = events.length): EventList => ({ events, total, categories: ["Supper", "Coffee"], host: "Host" });
/** The usual list load: the next event (anything ahead?) and the first page. */
const listLoad = (events: CalEvent[], total = events.length): EventsLoad => ({ next: page(events.slice(0, 1), total), page: page(events, total) });

let search: GatheringsSearch;
let loaderData: EventsLoad | undefined;
const navigate = vi.fn();
beforeEach(() => {
  search = {};
  loaderData = undefined;
  navigate.mockClear();
  vi.spyOn(Route, "useSearch").mockImplementation(() => search as never);
  vi.spyOn(Route, "useLoaderData").mockImplementation(() => loaderData as never);
  vi.spyOn(Route, "useNavigate").mockImplementation(() => navigate as never);
});
afterEach(() => { cleanup(); fake.reset(); });
const Page = Route.options.component as React.ComponentType;
// The nav asks who is looking; a signed-out answer keeps these tests about the calendar's own fetches.
const renderPage = () => renderWithQueries(<Page />, [[["viewer"], { signedIn: false, member: false, admin: false }]]);
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));
const lastSearch = () => (navigate.mock.lastCall![0] as { search: (p: GatheringsSearch) => GatheringsSearch }).search(search);
const h1 = () => screen.getByRole("heading", { level: 1 });
/** The program head's side notes (the experience tiles further down have their own "new dates" line). */
const headMeta = () => [...document.querySelectorAll(".twc-shead .twc-meta")].map((p) => p.textContent).join(" ");
type Head = { meta: Record<string, string>[]; scripts: { children: string }[] };
const head = (data: EventsLoad) => (Route.options.head as (c: unknown) => Head)({ loaderData: data });
const monthOf = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "long", timeZone: "America/New_York" });

describe("/events", () => {
  it("is indexable, and marks up listed gatherings as Events, escaped", () => {
    rememberSiteUrl("https://example.com");
    const list = head(listLoad([event("e1", "Book club </script>")]));
    const calendar = head({ month: "2027-03", months: { "2027-03": page([event("c1", "Coffee")]) } });
    vi.unstubAllEnvs();
    expect(list.meta).not.toContainEqual({ name: "robots", content: "noindex" });
    expect(list.scripts[0].children).not.toContain("<");
    const graph = JSON.parse(list.scripts[0].children)["@graph"];
    expect(graph[1]).toMatchObject({ "@type": "Event", name: "Book club </script>", url: "https://example.com/events/e1" });
    expect(JSON.parse(calendar.scripts[0].children)["@graph"][1]).toMatchObject({ name: "Coffee" });
  });

  it("offers our own public feed to subscribe to, in Google or any app that takes webcal (audit A-33)", () => {
    rememberSiteUrl("https://example.com");
    loaderData = listLoad([event("e1", "Supper club")]);
    renderPage();
    const section = screen.getByRole("region", { name: "Subscribe to our calendar" });
    // The site's own /calendar.ics, which the server builds from Cal's listed events, never a hand-kept Google calendar.
    const site = "https://example.com";
    expect(within(section).getByRole("link", { name: /Google Calendar/ }).getAttribute("href"))
      .toBe(`https://calendar.google.com/calendar/render?cid=${encodeURIComponent(`${site.replace(/^https?:/, "webcal:")}/calendar.ics`)}`);
    expect(within(section).getByRole("link", { name: "Apple or Outlook" }).getAttribute("href")).toBe(`${site.replace(/^https?:/, "webcal:")}/calendar.ics`);
  });

  it("asks for an idea, a space or a guest at the foot of the page, each button leading to its own page", () => {
    loaderData = listLoad([event("e1", "Supper club")]);
    renderPage();
    const panels = within(screen.getByRole("region", { name: "Ideas, hosts and guests" }));
    expect(panels.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Propose an event", "Host an event", "Bring a guest"]);
    expect(panels.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/events/propose", "/events/host", "/membership"]);
  });

  it("opens on the program: its h1 names it, the first event comes before the experience tiles, with no client fetch", () => {
    loaderData = listLoad([event("e1", "Supper club")]);
    renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(h1().textContent).toBe(`Program, ${monthOf(future(3))}`);
    const row = screen.getByRole("link", { name: "Supper club" });
    expect(row.getAttribute("href")).toBe("/events/e1");
    // The whole strip is the target: one link per row, stretched over it (twc-ev__link), which wears the focus ring.
    expect(row.closest("li")!.querySelectorAll("a")).toHaveLength(1);
    expect(row.className).toContain("twc-ev__link");
    // The tiles are a secondary section under the list, one level down.
    const tiles = screen.getByRole("heading", { level: 2, name: /Zooms/ });
    expect(row.compareDocumentPosition(tiles) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fake.calls).toEqual([]);
    expectNoSkippedHeadings();
  });

  it("names a month only when every upcoming event is in it; a list that runs on is Upcoming events, with its span", () => {
    const [jan, feb, mar] = ["2099-01-10T17:00:00.000Z", "2099-02-10T17:00:00.000Z", "2099-03-10T17:00:00.000Z"];
    const at = (uid: string, startTime: string) => event(uid, uid, { startTime, endTime: startTime });
    loaderData = listLoad([at("a", jan), at("b", jan)]);
    const one = renderPage();
    expect(h1().textContent).toBe("Program, January");
    expect(headMeta()).toContain("January 2099");
    one.unmount();
    loaderData = listLoad([at("a", jan), at("b", feb), at("c", mar)]);
    const many = renderPage();
    expect(h1().textContent).toBe("Upcoming events");
    expect(headMeta()).toContain("January 2099 to March 2099");
    expect(headMeta()).not.toContain("Month");
    many.unmount();
    // Two of fourteen loaded, both in January: the other twelve may not be, so no month is claimed.
    loaderData = listLoad([at("a", jan), at("b", jan)], 14);
    renderPage();
    expect(h1().textContent).toBe("Upcoming events");
    expect(headMeta()).toContain("From January 2099");
  });

  it("keeps the filters in the URL and drops defaults; the view toggle reads List / Calendar", () => {
    expect(parseGatheringsSearch({ tab: "upcoming", view: "grid", month: "2026-13", q: "  ", category: "Coffee" })).toEqual({ category: "Coffee" });
    expect(parseGatheringsSearch({ tab: "past", view: "calendar", month: "2026-12", q: "brunch", business: "cafe" }))
      .toEqual({ tab: "past", view: "calendar", month: "2026-12", q: "brunch", business: "cafe" });
    loaderData = listLoad([event("e1", "Supper club")]);
    renderPage();
    const views = within(screen.getByRole("group", { name: "View as" }));
    expect(views.getAllByRole("button").map((b) => b.textContent)).toEqual(["List", "Calendar"]);
    fireEvent.click(screen.getByRole("button", { name: "Past" }));
    expect(lastSearch()).toEqual({ tab: "past" });
    fireEvent.click(screen.getByRole("button", { name: "Calendar" }));
    expect(lastSearch()).toEqual({ view: "calendar" });
    fireEvent.click(screen.getByRole("button", { name: "Coffee" }));
    expect(lastSearch()).toEqual({ category: "Coffee" });
  });

  it("with nothing ahead keeps only the tabs, and offers the letter for the next date", () => {
    loaderData = { next: page([]), page: page([]) };
    renderPage();
    expect(screen.getByText("No events on the calendar yet.")).toBeTruthy();
    expect(screen.getByText("Get the letter and hear about the next date first.")).toBeTruthy();
    expect(screen.getByRole("form", { name: "Newsletter sign-up" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Past" })).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("group", { name: "View as" })).toBeNull();
    expect(screen.queryByText("Browse by category")).toBeNull();
    expect(h1().textContent).toBe("Upcoming events");
    expectNoSkippedHeadings();
  });

  it("the past tab is headed Past events, never a month, and keeps its search", () => {
    search = { tab: "past" };
    loaderData = { next: page([]), page: page([event("p1", "Last spring", { startTime: future(-30), endTime: future(-29) })]) };
    renderPage();
    expect(h1().textContent).toBe("Past events");
    expect(screen.getByRole("searchbox")).toBeTruthy();
    expect(headMeta()).not.toMatch(/New dates posted/);
  });

  it("the past tab draws the kept events with Cal's, newest first, each flyer described, and only Cal's as links", () => {
    search = { tab: "past" };
    loaderData = { next: page([]), page: page([event("c1", "Winter supper", { startTime: "2026-12-12T23:00:00.000Z", endTime: "2026-12-13T01:00:00.000Z" })]) };
    renderPage();
    const cards = [...document.querySelectorAll<HTMLElement>(".twc-past > li")];
    expect(cards).toHaveLength(30);
    expect(cards[0].querySelector("a")!.getAttribute("href")).toBe("/events/c1");
    expect(document.querySelectorAll(".twc-past a")).toHaveLength(1); // the kept ones have no page, so no RSVP
    expect(within(cards[2]).getByRole("heading", { level: 3 }).textContent).toBe("WQWC | Coffee + Connections");
    expect(cards[2].textContent).toContain("Fri, Dec 11, 2026 · 9:00 AM ESTWestern Queens");
    expect(cards.at(-1)!.textContent).toContain("Milk & Roses · 35 Box St, Greenpoint");
    const flyers = within(document.querySelector<HTMLElement>(".twc-past")!).getAllByRole("img");
    expect(flyers).toHaveLength(28);
    for (const img of flyers) {
      expect(img.getAttribute("alt")).toMatch(/^Flyer /);
      expect(img.getAttribute("loading")).toBe("lazy");
    }
    expect(headMeta()).toContain("30 events so far");
    expect(fake.calls).toEqual([]);
    expectNoSkippedHeadings();
  });

  it("with Cal down the past tab still shows the kept events, says what may be missing, and adds Cal's once it answers", async () => {
    search = { tab: "past" };
    loaderData = { next: page([]), failed: true };
    fake.results = [page([event("c1", "Winter supper", { startTime: "2026-12-12T23:00:00.000Z", endTime: "2026-12-13T01:00:00.000Z" })])]; // the page's own read
    renderPage();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/couldn’t load the calendar right now, so the latest events may be missing/);
    expect(document.querySelectorAll(".twc-past > li")).toHaveLength(29);
    expect(headMeta()).toContain("Most recent first");
    expect(await screen.findByRole("link", { name: "Winter supper" })).toBeTruthy();
    expect(document.querySelectorAll(".twc-past > li")).toHaveLength(30);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("the kept events never enter the page's structured data", () => {
    rememberSiteUrl("https://example.com");
    const ld = head({ next: page([]), page: page([event("c1", "Winter supper")]) }).scripts[0].children;
    expect(JSON.parse(ld)["@graph"].filter((n: { "@type": string }) => n["@type"] === "Event")).toHaveLength(1);
    expect(head({ next: page([]), page: page([]) }).scripts).toEqual([]);
  });

  it("a search says what it found, and an empty one can be cleared", () => {
    search = { q: "brunch", category: "Coffee" };
    loaderData = { next: page([event("e1", "Supper club")]), page: page([event("e2", "Brunch"), event("e3", "Brunch two")]) };
    const { unmount } = renderPage();
    expect(h1().textContent).toBe("Program");
    expect(headMeta()).toMatch(/Found\s*2 events/);
    expect(headMeta()).not.toMatch(/New dates posted/);
    unmount();
    loaderData = { next: page([event("e1", "Supper club")]), page: page([]) };
    renderPage();
    expect(screen.getByText("Nothing matches that.")).toBeTruthy();
    // The empty list's own button (the search box's ✕, also "Clear search", empties only the box).
    fireEvent.click(screen.getByText("Clear search", { selector: "button" }));
    expect(lastSearch()).toEqual({});
  });

  it("shows an outage with a retry instead of breaking", async () => {
    loaderData = { next: page([event("e1", "Supper club")]) };
    fake.results = [new Error("down")];
    renderPage();
    await settle();
    expect((await screen.findByRole("alert")).textContent).toMatch(/couldn’t load the calendar/);
    fake.results = [page([event("e1", "Back again")])];
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Back again" })).toBeTruthy();
  });

  it("loads more with the next offset", async () => {
    loaderData = listLoad([event("e1", "First")], 2);
    renderPage();
    fake.results = [page([event("e2", "Second")], 2)];
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByRole("link", { name: "Second" })).toBeTruthy();
    expect(fake.calls[0][1]).toMatchObject({ skip: 1, take: 12, tab: "upcoming" });
  });
});

describe("/events?view=calendar", () => {
  const march = event("m1", "March supper", { startTime: "2027-03-10T23:00:00.000Z", endTime: "2027-03-11T01:00:00.000Z" });
  const april = event("a1", "April coffee", { startTime: "2027-04-02T14:00:00.000Z", endTime: "2027-04-02T15:00:00.000Z" });

  it("with no month in the address opens where the next event is, loading the month and both neighbours", async () => {
    const queryClient = new QueryClient();
    fake.results = [page([march]), page([]), page([march]), page([april])];
    const load = Route.options.loader as (c: unknown) => Promise<EventsLoad>;
    const data = await load({ context: { queryClient }, deps: { view: "calendar" } });
    expect(data.month).toBe("2027-03");
    expect(Object.keys(data.months!).sort()).toEqual(["2027-02", "2027-03", "2027-04"]);
    expect(fake.calls.map((c) => (c[1] as { month?: string }).month)).toEqual([undefined, "2027-02", "2027-03", "2027-04"]);
  });

  it("names the shown month once, and draws the next month's events on the grid's trailing days", () => {
    search = { view: "calendar" };
    loaderData = { next: page([march]), month: "2027-03", months: { "2027-02": page([]), "2027-03": page([march]), "2027-04": page([april]) } };
    renderPage();
    expect(h1().textContent).toBe("Program, March");
    expect(screen.queryByRole("heading", { name: "March 2027" })).toBeNull();
    expect(within(document.querySelector<HTMLElement>('[data-day="2027-03-10"]')!).getByRole("link", { name: /March supper/ })).toBeTruthy();
    expect(within(document.querySelector<HTMLElement>('[data-day="2027-04-02"]')!).getByRole("link", { name: /April coffee/ })).toBeTruthy();
    expect(fake.calls).toEqual([]);
    expectNoSkippedHeadings();
  });

  const load = Route.options.loader as (c: unknown) => Promise<EventsLoad>;
  const emptyMonths = (month: string) => Object.fromEntries([-1, 0, 1].map((by) => {
    const d = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1 + by, 1));
    return [d.toISOString().slice(0, 7), page([])];
  }));

  it("the loader asks what comes after an empty month, under the address's filters, and not after a month with events", async () => {
    fake.results = [page([march]), page([]), page([]), page([]), page([april])];
    const data = await load({ context: { queryClient: new QueryClient() }, deps: { view: "calendar", month: "2027-01", category: "Coffee" } });
    expect(fake.calls.at(-1)).toEqual(["calEventsFn", { category: "Coffee", q: undefined, business: undefined, tab: "all", after: "2027-01", take: 1 }]);
    expect(data.after?.events.map((e) => e.uid)).toEqual(["a1"]);
    fake.reset();
    fake.results = [page([march]), page([]), page([march]), page([])];
    const busy = await load({ context: { queryClient: new QueryClient() }, deps: { view: "calendar", month: "2027-03" } });
    expect(fake.calls).toHaveLength(4);
    expect(busy.after).toBeUndefined();
  });

  it("an empty month offers the month of the next event after it, from the server's HTML", () => {
    search = { view: "calendar", month: "2027-01" };
    loaderData = { next: page([march]), month: "2027-01", months: emptyMonths("2027-01"), after: page([march]) };
    renderPage();
    const note = screen.getByRole("status");
    expect(note.querySelector("p")!.textContent).toBe("No events in January 2027.");
    fireEvent.click(within(note).getByRole("button", { name: "Next event: March 2027" }));
    expect(lastSearch()).toEqual({ view: "calendar", month: "2027-03" });
    expect(fake.calls).toEqual([]);
  });

  it("an empty month after the last event says so with no link, never back to the next upcoming event", () => {
    search = { view: "calendar", month: "2027-06" };
    loaderData = { next: page([march]), month: "2027-06", months: emptyMonths("2027-06"), after: page([]) };
    renderPage();
    const note = screen.getByRole("status");
    expect(note.textContent).toBe("No events in June 2027, and none announced after it yet.");
    expect(within(note).queryByRole("button")).toBeNull();
  });

  it("under a search or category the question keeps them; without the loader's answer the page asks once", async () => {
    search = { view: "calendar", month: "2027-01", category: "Coffee", q: "walk" };
    loaderData = { next: page([march]), month: "2027-01", months: {} };
    fake.results = [page([]), page([]), page([]), page([april])];
    renderPage();
    await waitFor(() => expect(fake.calls.filter((c) => (c[1] as { after?: string }).after)).toEqual([["calEventsFn", { category: "Coffee", q: "walk", business: undefined, tab: "all", after: "2027-01", take: 1 }]]));
  });

  it("colours the chips and the legend from the page's whole category list", () => {
    search = { view: "calendar" };
    const all = { ...page([march]), categories: ["Book club", "Coffee", "Supper", "Walk"] };
    loaderData = { next: page([march]), month: "2027-03", months: { "2027-02": page([]), "2027-03": all, "2027-04": page([april]) } };
    renderPage();
    // Supper is the second unknown of the four (Book club, Supper, Walk), whatever this month shows.
    expect(within(document.querySelector<HTMLElement>('[data-day="2027-03-10"]')!).getByRole("link").className).toContain("twc-kind--9");
    const legend = screen.getByRole("list", { name: "Categories" });
    expect([...legend.querySelectorAll("li")].map((li) => [li.textContent, li.querySelector(".twc-e")!.className])).toEqual([["Supper", "twc-e twc-kind twc-kind--9"]]);
  });
});
