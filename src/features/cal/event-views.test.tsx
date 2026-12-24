// @vitest-environment jsdom
// The public event pieces after the 2026-12-04 UI review: one colour per event wherever it is a row or a band, no
// call link in any list, the embed's Cancelled chip, the title band holding the date and place, and row-shaped loading.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { eventField, programRow } from "@/app/canvas/program";
import { EventCover, EventFacts, EventHero, EventList, EventsSkeleton, EventsWidget, KindLegend, LONG_TITLE } from "./events-ui";
import { gridKinds, kindClass } from "./event-state";
import type { CalEvent } from "./types";

afterEach(cleanup);

const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const event = (over: Partial<CalEvent> = {}): CalEvent => ({
  uid: "e1", slug: "coffee", title: "North Brooklyn coffee introductions", description: null, category: "Coffee", coverImageUrl: null,
  startTime: future(3), endTime: future(4), timeZone: "America/New_York", location: "Cafe Riviera, 830 Manhattan Ave, Brooklyn", capacity: null,
  status: "SCHEDULED", host: { name: "Host", username: "twc" }, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [], ...over,
});
const call = event({ uid: "e2", slug: "panel", title: "All constellations panel: money talk", category: "Panel", location: "https://zoom.us/j/0000000000" });

describe("colour means one thing in each place", () => {
  it("a row and the title band wear the event's constellation field, the same one as the home program", () => {
    const coffee = event();
    expect(eventField(coffee)).toBe("twc-c-ev-mint");
    expect(programRow(coffee).field).toBe(eventField(coffee));
    const list = render(<EventList events={[coffee, call]} />);
    const rows = screen.getAllByRole("listitem");
    expect(rows[0].className).toContain(eventField(coffee));
    expect(rows[1].className).toContain("twc-c-ev-peri");
    for (const row of rows) expect(row.className).not.toContain("twc-kind");
    list.unmount();
    const { container } = render(<EventHero event={coffee} />);
    expect(container.querySelector(".twc-phd")!.className).toContain(eventField(coffee));
    expect(container.querySelector(".twc-phd")!.className).not.toContain("twc-kind");
  });

  it("leads back to All events through a 44px tap target", () => {
    render(<EventHero event={event()} />);
    expect(screen.getByRole("link", { name: /All events/ }).className).toContain("ui-back"); // 44px in ui/pager.css (tap-targets.test.ts)
  });

  it("a WQWC title is Western Queens even at a Greenpoint address, as NBWC is North Brooklyn", () => {
    expect(eventField(event({ title: "WQWC Headshots ✦ Founding Members Afternoon", location: "67 West St, 4th floor, Greenpoint, Brooklyn" }))).toBe("twc-c-lilac");
    expect(eventField(event({ title: "NBWC Volleyball Reunion", location: "Online" }))).toBe("twc-c-ev-mint");
  });

  it("is the same for a member, who is sent the call's link, as for a visitor, who is sent Online", () => {
    for (const location of ["https://zoom.us/j/1 (Western Queens room)", "Join at meet.google.com/abc Astoria"]) {
      expect(eventField(event({ title: "Money talk", location }))).toBe(eventField(event({ title: "Money talk", location: "Online" })));
    }
  });

  it("the category stays on the row as its chip, and the legend keeps the kind's colour", () => {
    render(<EventList events={[event()]} />);
    expect(within(screen.getByRole("listitem")).getByText("Coffee").className).toContain("twc-chip");
    cleanup();
    const kinds = gridKinds(["Coffee", "Walk"]);
    render(<KindLegend events={[event(), { ...call, category: "Walk" }]} kinds={kinds} />);
    const swatches = [...screen.getByRole("list", { name: "Categories" }).querySelectorAll(".twc-e")].map((s) => s.className);
    // Its seven kinds, then the one category here that is none of them.
    expect(swatches).toHaveLength(8);
    expect(swatches[1]).toBe(`twc-e ${kindClass("Coffee", kinds)}`);
    expect(swatches[7]).toBe(`twc-e ${kindClass("Walk", kinds)}`);
    expect(new Set(swatches).size).toBe(8);
  });
});

describe("no list prints a call's link", () => {
  it("the programme rows show the place's name, a call as Online", () => {
    const { container } = render(<EventList events={[event(), call]} />);
    const rows = screen.getAllByRole("listitem");
    expect(within(rows[0]).getByText("Cafe Riviera")).toBeTruthy();
    expect(within(rows[1]).getByText("Online")).toBeTruthy();
    expect(container.innerHTML).not.toContain("zoom.us");
    expect(container.innerHTML).not.toContain("830 Manhattan");
  });

  it("the embed widget does the same", () => {
    const { container } = render(<EventsWidget events={[call]} />);
    expect(screen.getByText("Online")).toBeTruthy();
    expect(container.innerHTML).not.toContain("zoom.us");
  });
});

describe("the embed widget", () => {
  it("marks a cancelled event with the Cancelled chip, like every other list, and only that one", () => {
    render(<EventsWidget events={[event(), event({ uid: "gone", slug: "toast", title: "Holiday toast", status: "CANCELLED" })]} />);
    const [open, gone] = screen.getAllByRole("listitem");
    expect(within(gone).getByText("Cancelled").className).toContain("twc-chip");
    expect(within(open).queryByText("Cancelled")).toBeNull();
  });

  it("wears each event's constellation field", () => {
    render(<EventsWidget events={[event()]} />);
    expect(screen.getByRole("listitem").className).toContain("twc-c-ev-mint");
  });
});

describe("the event page's head", () => {
  it("holds the date and the place in the title band, above a cover shown whole, no taller than 40vh until there is room beside it", () => {
    const e = event({ coverSrc: "/media/covers/e1?v=1" });
    const { container } = render(<><EventHero event={e}><button type="button">RSVP</button></EventHero><EventCover event={e} /></>);
    const band = container.querySelector<HTMLElement>(".twc-phd")!;
    expect(within(band).getByRole("heading", { level: 1 }).textContent).toBe("North Brooklyn coffee introductions");
    expect(band.querySelector("time")!.getAttribute("datetime")).toBeTruthy();
    expect(within(band).getByRole("link", { name: /Cafe Riviera, 830 Manhattan Ave, Brooklyn/ }).getAttribute("href")).toContain("google.com/maps");
    expect(within(band).getByRole("button", { name: "RSVP" })).toBeTruthy();
    const cover = container.querySelector("img")!;
    expect(cover.className).toContain("max-h-[40vh]");
    expect(cover.className).toContain("object-contain");
    // The band comes before the poster.
    expect(band.compareDocumentPosition(cover) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a long title steps down the canvas scale; a short one keeps the display size", () => {
    const long = "Headshot day with a neighbourhood photographer: bring two outfits and a friend who needs one too";
    expect(long.length).toBeGreaterThan(LONG_TITLE);
    const first = render(<EventHero event={event({ title: long })} />);
    expect(screen.getByRole("heading", { level: 1 }).className).toMatch(/\btwc-h2\b/);
    expect(screen.getByRole("heading", { level: 1 }).className).not.toContain("twc-display");
    first.unmount();
    render(<EventHero event={event({ title: "x".repeat(LONG_TITLE) })} />);
    expect(screen.getByRole("heading", { level: 1 }).className).toMatch(/\btwc-display\b/);
  });

  it("says whose event it is over the title, and drops the initials that say it again", () => {
    render(<EventHero event={event({ title: "NBWC | January Book Club", category: "Social", location: "Williamsburg, Brooklyn" })} />);
    expect(screen.getByText("North Brooklyn · Social")).toBeTruthy();
    const title = screen.getByRole("heading", { level: 1, name: "January Book Club" });
    expect(title.className).toContain("twc-evtitle--line");
    expect(screen.getByRole("link", { name: "Williamsburg, Brooklyn (opens map)" })).toBeTruthy();
  });

  it("rules what is left under the poster, and leaves out a number it doesn't have", () => {
    const facts = (over: Parameters<typeof event>[0]) => {
      const { container, unmount } = render(<EventFacts event={event(over)} />);
      const rows = [...container.querySelectorAll("dl > div")].map((r) => `${r.querySelector("dt")!.textContent}: ${r.querySelector("dd")!.textContent}`);
      unmount();
      return rows;
    };
    const host = { name: "The Women’s Collective", username: "twc" };
    expect(facts({ host, capacity: 15, spotsLeft: 13, goingCount: 2, maybeCount: 1 })).toEqual(["Spots left: 13 of 15", "Going: 2", "Maybe: 1", "Host: The Women’s Collective"]);
    expect(facts({ host, capacity: 15, spotsLeft: 0, goingCount: 15, maybeCount: 0 })[0]).toBe("Spots left: None");
    expect(facts({ host, capacity: null, spotsLeft: null, goingCount: 0, maybeCount: 0 })).toEqual(["Host: The Women’s Collective"]);
    expect(facts({ host, status: "CANCELLED", capacity: 15, spotsLeft: 13, goingCount: 2, maybeCount: 0 })).toEqual(["Host: The Women’s Collective"]);
  });

  it("a visitor's online event reads Online, with nothing to open", () => {
    const { container } = render(<EventHero event={event({ location: "Online" })} />);
    expect(within(container.querySelector<HTMLElement>(".twc-phd")!).getByText("Online")).toBeTruthy();
    expect(container.querySelector(".twc-phd a")).toBeNull();
  });
});

describe("loading", () => {
  it("is rows, like the list that arrives, not a grid of cards, and says so after a moment", async () => {
    const { container } = render(<EventsSkeleton />);
    expect(container.querySelectorAll(".ui-skel__strip")).toHaveLength(3);
    expect((await screen.findByText("Loading events")).getAttribute("role")).toBe("status");
  });
});
