// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";

vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { fake } from "@/test/fake-fns";
import { Route, type EventsLoad } from "@/routes/events";
import type { EventsSearch } from "@/routes/events";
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
/** The usual load: the program, and no past events from Cal. */
const listLoad = (events: CalEvent[], total = events.length): EventsLoad => ({ upcoming: page(events, total), past: page([]) });
const winter = event("c1", "Winter supper", { startTime: "2026-12-12T23:00:00.000Z", endTime: "2026-12-13T01:00:00.000Z" });

let search: EventsSearch;
let loaderData: EventsLoad | undefined;
beforeEach(() => {
  search = {};
  loaderData = undefined;
  vi.spyOn(Route, "useSearch").mockImplementation(() => search as never);
  vi.spyOn(Route, "useLoaderData").mockImplementation(() => loaderData as never);
});
afterEach(() => { cleanup(); fake.reset(); });
const Page = Route.options.component as React.ComponentType;
// The nav asks who is looking; a signed-out answer keeps these tests about the calendar's own fetches.
const renderPage = () => renderWithQueries(<Page />, [[["viewer"], { signedIn: false, member: false, admin: false }]]);
const h1 = () => screen.getByRole("heading", { level: 1 });
const programTitle = () => document.getElementById("program-title")!.textContent;
/** The side notes of one section's head (the experience tiles have their own "new dates" line). */
const metaOf = (id: string) => [...document.getElementById(id)!.parentElement!.querySelectorAll(".twc-meta")].map((p) => p.textContent).join(" ");
const headMeta = () => metaOf("program-title");
type Head = { meta: Record<string, string>[]; scripts: { children: string }[] };
const head = (data: EventsLoad) => (Route.options.head as (c: unknown) => Head)({ loaderData: data });
const monthOf = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "long", timeZone: "America/New_York" });

describe("/events", () => {
  it("is indexable, and marks up the program's events as Events, escaped; the kept past events never enter it", () => {
    rememberSiteUrl("https://example.com");
    const list = head({ upcoming: page([event("e1", "Book club </script>")]), past: page([winter]) });
    vi.unstubAllEnvs();
    expect(list.meta).not.toContainEqual({ name: "robots", content: "noindex" });
    expect(list.scripts[0].children).not.toContain("<");
    const graph = JSON.parse(list.scripts[0].children)["@graph"];
    expect(graph[1]).toMatchObject({ "@type": "Event", name: "Book club </script>", url: "https://example.com/events/e1" });
    expect(graph.filter((n: { "@type": string }) => n["@type"] === "Event")).toHaveLength(1);
    expect(head({ upcoming: page([]), past: page([]) }).scripts).toEqual([]);
  });

  it("is the canvas page in its order: the headline and tiles, the program cards, the past, the three panels, then the Star dictionary, from the server's HTML", () => {
    loaderData = { upcoming: page([event("e1", "Supper club")]), past: page([winter]) };
    renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(h1().textContent).toMatch(/^Zooms .* forward$/);
    const card = screen.getByRole("link", { name: /^Supper club/ });
    expect(card.getAttribute("href")).toBe("/events/e1");
    expect(card.closest(".twc-evcards")).toBeTruthy();
    // Its hours name their zone, as every event time does (DESIGN.md "Events").
    expect(card.closest(".twc-evc")!.querySelector(".twc-evc__meta")!.textContent).toMatch(/\d:\d\d (am|pm) E[SD]T/);
    const order = [h1(), screen.getByRole("heading", { level: 2, name: `Program, ${monthOf(future(3))}` }), card,
      screen.getByRole("heading", { level: 2, name: "Past events" }), screen.getByRole("heading", { level: 2, name: "Propose an event" }),
      screen.getByRole("heading", { level: 2, name: "Our star dictionary" })];
    order.slice(1).forEach((el, i) => expect(order[i].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
    // The canvas has no filters, tabs, view toggle or calendar subscription here.
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /^(Past|Upcoming|List|Calendar)$/i })).toBeNull();
    expect(screen.queryByRole("region", { name: "Subscribe to our calendar" })).toBeNull();
    expect(fake.calls).toEqual([]);
    expectNoSkippedHeadings();
  });

  it("asks for an idea, a space or a guest at the foot of the page, each button leading to its own page", () => {
    loaderData = listLoad([event("e1", "Supper club")]);
    renderPage();
    const panels = within(screen.getByRole("region", { name: "Ideas, hosts and guests" }));
    expect(panels.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Propose an event", "Host an event", "Bring a guest"]);
    expect(panels.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/events/propose", "/events/host", "/membership"]);
  });

  it("ends on the Star dictionary: each constellation's seal, neighborhood, star name and line, then the club's star words", () => {
    loaderData = listLoad([event("e1", "Supper club")]);
    renderPage();
    const dict = screen.getByRole("region", { name: "Our star dictionary" });
    expect(screen.getByText("We have our own language too, and every word has its own sign. You will see these words on the website and in our invitations.")).toBeTruthy();
    // What is read out: the seal in the term is aria-hidden, its lettering with it.
    const spoken = (el: Element) => [...el.childNodes].filter((n) => !(n as Element).querySelector?.("svg[aria-hidden='true']")).map((n) => n.textContent).join("");
    const [sky, words] = [...dict.querySelectorAll("dl")].map((dl) =>
      [...dl.querySelectorAll(":scope > div")].map((row) => [spoken(row.querySelector("dt")!), row.querySelector("dd")!.textContent]));
    expect(sky).toEqual([
      ["North BrooklynPleiades", "The Connector: she opens doors and brings people together."],
      ["Western QueensLyra", "The Standout: she knows her worth and says it out loud."],
      ["Brownstone BrooklynCassiopeia", "The Leader: she keeps her word and her standards."],
      ["Uptown ManhattanAndromeda", "The Visionary: she sees what is possible and is brave enough to start."],
      ["Downtown ManhattanVega", "The Guide: she shares what she knows and brings others up with her."],
    ]);
    expect(dict.querySelectorAll("dl")[0]!.querySelectorAll("dt b")).toHaveLength(5);
    expect(words.map(([word]) => word)).toEqual(["Constellation", "Star", "First light", "Keeper", "Bright star", "Star call", "Morning orbit", "Evening orbit", "Star map", "Brightest star"]);
    expect(words).toContainEqual(["Morning orbit", "A Coffee Connection"]);
  });

  // The seals and symbols are inline SVG, decorative, and made for one dictionary: a second on the page must not reuse an id
  // (a gradient would then paint from the first), and nothing in them is a style attribute (the CSP).
  it("draws five seals and ten symbols, aria-hidden, with ids of their own and no style attribute", async () => {
    const { render } = await import("@testing-library/react");
    const { StarDictionary } = await import("@/app/canvas/StarDictionary");
    const { container } = render(<><StarDictionary /><StarDictionary /></>);
    const dicts = [...container.querySelectorAll(".twc-dict")];
    expect(dicts).toHaveLength(2);
    for (const d of dicts) {
      expect(d.querySelectorAll("svg.twc-dict__seal")).toHaveLength(5);
      expect(d.querySelectorAll(".twc-dict__list--words svg.twc-dict__symbol")).toHaveLength(10);
      expect(d.querySelectorAll("img")).toHaveLength(0);
      for (const svg of d.querySelectorAll("svg")) expect(svg.getAttribute("aria-hidden")).toBe("true");
    }
    const ids = [...container.querySelectorAll("[id]")].map((el) => el.id).filter((id) => id !== "dictionary-title");
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    for (const el of container.querySelectorAll("textPath, [fill^='url(']")) {
      const target = /#([\w-]+)/.exec(el.getAttribute("fill") ?? el.getAttribute("href") ?? "")?.[1];
      expect(container.querySelectorAll(`#${target}`)).toHaveLength(1);
    }
    expect(container.querySelector("[style]")).toBeNull();
  });

  it("names a month only when every upcoming event is in it; a program that runs on is Upcoming events, with its span", () => {
    const [jan, feb, mar] = ["2099-01-10T17:00:00.000Z", "2099-02-10T17:00:00.000Z", "2099-03-10T17:00:00.000Z"];
    const at = (uid: string, startTime: string) => event(uid, uid, { startTime, endTime: startTime });
    loaderData = listLoad([at("a", jan), at("b", jan)]);
    const one = renderPage();
    expect(programTitle()).toBe("Program, January");
    expect(headMeta()).toContain("January 2099");
    one.unmount();
    loaderData = listLoad([at("a", jan), at("b", feb), at("c", mar)]);
    const many = renderPage();
    expect(programTitle()).toBe("Upcoming events");
    expect(headMeta()).toContain("January 2099 to March 2099");
    expect(headMeta()).not.toContain("Month");
    many.unmount();
    // Two of 140 loaded, both in January: the rest may not be, so no month is claimed.
    loaderData = listLoad([at("a", jan), at("b", jan)], 140);
    renderPage();
    expect(programTitle()).toBe("Upcoming events");
    expect(headMeta()).toContain("From January 2099");
  });

  it("with nothing ahead says so and offers the letter for the next date", () => {
    loaderData = listLoad([]);
    renderPage();
    expect(programTitle()).toBe("Upcoming events");
    expect(screen.getByText(/No events on the calendar yet/)).toBeTruthy();
    expect(document.querySelector(".twc-evcards")).toBeNull();
    expect(screen.getByRole("textbox", { name: /email/i })).toBeTruthy();
  });

  it("draws the kept past events with Cal's, newest first, each flyer described, and only Cal's as links", () => {
    loaderData = { upcoming: page([]), past: page([winter]) };
    renderPage();
    const cards = [...document.querySelectorAll<HTMLElement>(".twc-past > li")];
    expect(cards).toHaveLength(30);
    expect(cards[0].querySelector("a")!.getAttribute("href")).toBe("/events/c1");
    expect(document.querySelectorAll(".twc-past a")).toHaveLength(1); // the kept ones have no page, so no RSVP
    expect(within(cards[2]).getByRole("heading", { level: 3 }).textContent).toBe("WQWC | Coffee + Connections");
    expect(cards[2].textContent).toContain("Fri, Dec 11, 2026 · 9:00 AM EST · WQ");
    expect(cards[2].querySelector("abbr")!.getAttribute("title")).toBe("Western Queens");
    expect(cards.at(-1)!.textContent).toContain("Milk & Roses · 35 Box St, Greenpoint");
    const flyers = within(document.querySelector<HTMLElement>(".twc-past")!).getAllByRole("img");
    expect(flyers).toHaveLength(28);
    for (const img of flyers) {
      expect(img.getAttribute("alt")).toMatch(/^Flyer /);
      expect(img.getAttribute("loading")).toBe("lazy");
    }
    expect(metaOf("past-title")).toContain("30 gatherings so far");
    expect(fake.calls).toEqual([]);
  });

  it("with Cal down says so with a retry, still shows the kept past events, and adds Cal's once it answers", async () => {
    loaderData = { failed: true };
    fake.results = [new Error("down"), new Error("down")]; // the page's own reads, the program's and the past's, fail too
    const { unmount } = renderPage();
    expect(screen.getByRole("alert").textContent).toMatch(/couldn’t load the calendar right now\./);
    expect(document.querySelectorAll(".twc-past > li")).toHaveLength(29);
    expect(await screen.findByText(/so the latest events may be missing/)).toBeTruthy();
    unmount();
    fake.reset();
    fake.results = [page([event("e1", "Back again")]), page([winter])];
    renderPage();
    expect(await screen.findByRole("link", { name: /^Back again/ })).toBeTruthy();
    await waitFor(() => expect(document.querySelectorAll(".twc-past > li")).toHaveLength(30));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reads another business's calendar from the address, keeps it in each card's link, with none of the club's kept events", () => {
    search = { business: "studio" };
    loaderData = { upcoming: page([event("e1", "Open studio")]), past: page([]) };
    renderPage();
    // Its card opens the event on that business's calendar, not the club's.
    expect(screen.getByRole("link", { name: /^Open studio/ }).getAttribute("href")).toBe("/events/e1?business=studio");
    expect(document.querySelector(".twc-past")).toBeNull();
    const validate = Route.options.validateSearch as (raw: Record<string, unknown>) => EventsSearch;
    expect(validate({ business: " studio ", tab: "past", view: "calendar", q: "x" })).toEqual({ business: "studio" });
  });
});
