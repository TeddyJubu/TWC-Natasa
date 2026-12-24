// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { MonthCalendar, MonthCalendarPlaceholder } from "./calendar";
import { gridKinds } from "./event-state";
import type { CalEvent } from "./types";

afterEach(cleanup);
const event = (uid: string, startTime: string, timeZone: string, title = uid): CalEvent => ({
  uid, slug: uid, title, description: null, category: null, coverImageUrl: null, startTime,
  endTime: new Date(Date.parse(startTime) + 3_600_000).toISOString(), timeZone, location: null, capacity: null, status: "SCHEDULED",
  host: { name: null, username: null }, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [],
});
const cell = (day: string) => document.querySelector<HTMLElement>(`[data-day="${day}"]`)!;

function Harness({ events, locale = "en-US", start = "2026-12", next }: { events: CalEvent[]; locale?: string; start?: string; next?: CalEvent | null }) {
  const [month, setMonth] = React.useState(start);
  return <MonthCalendar month={month} events={events} locale={locale} onMonthChange={setMonth} next={next} />;
}

describe("MonthCalendar", () => {
  it("puts an event on its own local day, whatever the instant's UTC date", () => {
    // The same instant: still Nov 30 in New York, already Dec 1 in Tokyo.
    const instant = "2026-12-01T03:00:00.000Z";
    renderWithQueries(<Harness events={[event("ny", instant, "America/New_York"), event("tokyo", instant, "Asia/Tokyo")]} />);
    expect(within(cell("2026-11-30")).getByRole("link", { name: /ny/ })).toBeTruthy();
    expect(within(cell("2026-12-01")).getByRole("link", { name: /tokyo/ })).toBeTruthy();
    expect(within(cell("2026-12-01")).queryByRole("link", { name: /ny/ })).toBeNull();
  });

  it("shows an event of several days on each of them, and says on the later ones that it goes on", () => {
    renderWithQueries(<Harness start="2027-02" next={null} events={[{ ...event("retreat", "2027-01-30T15:00:00.000Z", "America/New_York"), endTime: "2027-02-01T20:00:00.000Z" }]} />);
    expect(within(cell("2027-01-31")).getByRole("link", { name: /Continues.*retreat/ })).toBeTruthy();
    expect(within(cell("2027-02-01")).getByRole("link", { name: /Continues.*retreat/ })).toBeTruthy();
    expect(within(cell("2027-02-02")).queryByRole("link")).toBeNull();
    expect(screen.queryByText(/No events in February/)).toBeNull();
  });

  it("ticks the events she is going to, in words for screen readers too", () => {
    const at = "2026-12-05T23:00:00.000Z";
    renderWithQueries(<MonthCalendar month="2026-12" events={[event("mine", at, "UTC"), event("other", at, "UTC")]} onMonthChange={() => {}} locale="en-US" going={new Set(["mine"])} />);
    const links = within(cell("2026-12-05")).getAllByRole("link");
    expect(links.find((l) => /mine/.test(l.textContent ?? ""))?.textContent).toContain("You’re going");
    expect(links.find((l) => /other/.test(l.textContent ?? ""))?.textContent).not.toContain("going");
  });

  it("shows the time in the event's zone", () => {
    renderWithQueries(<Harness events={[event("ny", "2026-12-05T23:00:00.000Z", "America/New_York")]} />);
    expect(within(cell("2026-12-05")).getByRole("link").textContent).toContain("6:00");
  });

  it.each([["en-US", "Sunday"], ["en-GB", "Monday"]])("starts the week on %s's first day", (locale, first) => {
    renderWithQueries(<Harness events={[]} locale={locale} />);
    expect(screen.getAllByRole("columnheader")[0].getAttribute("abbr")).toBe(first);
  });

  it("shows a chip's title alone, with its time in the link's own text and the whole of it as its tooltip", () => {
    const at = "2026-12-05T23:00:00.000Z";
    const long = "NBWC Listening Session: Small Business Saturday recap";
    renderWithQueries(<MonthCalendar month="2026-12" events={[event("a", at, "America/New_York", long), { ...event("b", at, "America/New_York", "NBWC: Zoom coffee"), status: "CANCELLED" }]}
      onMonthChange={() => {}} locale="en-US" going={new Set(["a"])} />);
    const [mine, cancelled] = within(cell("2026-12-05")).getAllByRole("link");
    expect(mine.getAttribute("title")).toBe(`You’re going: 6:00 PM ${long}`);
    expect(cancelled.getAttribute("title")).toBe("Cancelled: 6:00 PM NBWC: Zoom coffee");
    // The tooltip says what the link's own text says, so a screen reader hears nothing new from it.
    expect(mine.textContent!.replace("✓ ", "")).toBe(mine.getAttribute("title"));
    expect(mine.querySelector(".twc-e__title")!.textContent).toBe(`✓ ${long}`);
    expect(mine.querySelector(".sr-only")!.textContent).toContain("6:00 PM");
  });

  it("collapses a busy day into +N more, which opens the whole day", () => {
    const at = (h: number) => `2026-12-10T${h}:00:00.000Z`;
    renderWithQueries(<Harness events={[15, 16, 17, 18].map((h) => event(`e${h}`, at(h), "UTC"))} />);
    const day = cell("2026-12-10");
    expect(within(day).getAllByRole("link")).toHaveLength(2);
    fireEvent.click(within(day).getByRole("button", { name: /\+2 more/ }));
    const panel = screen.getByRole("region", { name: /December 10/ });
    expect(within(panel).getAllByRole("link")).toHaveLength(4);
    expect(document.activeElement?.id).toBe("calendar-day");
  });

  // UX audit NEW-2 (axe label-content-name-mismatch, WCAG 2.5.3): an aria-label over the cell hid the chips' words and the
  // day's number from its name, and a one-event day carried a hidden "+0 more".
  it("names each day by what it shows, the date and its count in words, never an aria-label over them", () => {
    const at = (d: number, h: number) => `2026-12-${String(d).padStart(2, "0")}T${h}:00:00.000Z`;
    renderWithQueries(<Harness events={[event("one", at(7, 15), "UTC", "Supper club"), ...[15, 16, 17].map((h) => event(`busy${h}`, at(10, h), "UTC", `Talk ${h}`))]} />);
    for (const c of document.querySelectorAll('[role="gridcell"]')) expect(c.hasAttribute("aria-label")).toBe(false);
    expect(screen.getByRole("gridcell", { name: /^Monday, December 7, 1 event\b.*3:00 PM Supper club/ })).toBe(cell("2026-12-07"));
    expect(cell("2026-12-07").textContent).not.toMatch(/more/);
    expect(screen.getByRole("gridcell", { name: /^Thursday, December 10, 3 events\b.*Talk 15.*Talk 16.*\+1 more on Thursday, December 10$/ })).toBe(cell("2026-12-10"));
    expect(screen.getByRole("gridcell", { name: "Friday, December 11" })).toBe(cell("2026-12-11"));
  });

  it("moves prev, next and back to Today", () => {
    renderWithQueries(<Harness events={[]} />);
    // The arrows are 44px wide, not just tall (SYE-76, ui/button.css).
    for (const name of ["Previous month", "Next month"]) expect(screen.getByRole("button", { name }).className).toContain("air-icon-btn");
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByRole("grid", { name: "January 2027" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(screen.getByRole("grid", { name: "November 2026" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    const now = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(new Date());
    expect(screen.getByRole("grid", { name: now })).toBeTruthy();
  });

  it("has one tab stop and full keyboard movement, across months", () => {
    renderWithQueries(<Harness events={[]} />);
    expect(document.querySelectorAll('[role="gridcell"][tabindex="0"]')).toHaveLength(1);
    const start = cell("2026-12-01");
    start.focus();
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    press("ArrowRight");
    expect(document.activeElement).toBe(cell("2026-12-02"));
    press("ArrowDown");
    expect(document.activeElement).toBe(cell("2026-12-09"));
    press("Home"); // Sunday in en-US
    expect(document.activeElement).toBe(cell("2026-12-06"));
    press("End");
    expect(document.activeElement).toBe(cell("2026-12-12"));
    press("PageDown");
    expect(screen.getByRole("grid", { name: "January 2027" })).toBeTruthy();
    expect(document.activeElement).toBe(cell("2027-01-12"));
    press("PageUp");
    expect(document.activeElement).toBe(cell("2026-12-12"));
  });

  it("keeps focus on the right day when the new month arrives a render later, as it does from the URL", async () => {
    function FromUrl() {
      const [month, setMonth] = React.useState("2026-12");
      return <MonthCalendar month={month} events={[]} locale="en-US" onMonthChange={(next) => void setTimeout(() => setMonth(next), 0)} />;
    }
    renderWithQueries(<FromUrl />);
    act(() => cell("2026-12-12").focus());
    fireEvent.keyDown(document.activeElement!, { key: "PageDown" });
    await waitFor(() => expect(document.activeElement).toBe(cell("2027-01-12")));
    fireEvent.keyDown(document.activeElement!, { key: "PageUp" });
    await waitFor(() => expect(document.activeElement).toBe(cell("2026-12-12")));
  });

  it("Enter opens a day's events from the keyboard", () => {
    renderWithQueries(<Harness events={[event("one", "2026-12-01T15:00:00.000Z", "UTC")]} />);
    cell("2026-12-01").focus();
    fireEvent.keyDown(cell("2026-12-01"), { key: "Enter" });
    expect(screen.getByRole("region", { name: /December 1/ })).toBeTruthy();
  });
});

describe("an empty month", () => {
  const january = event("j1", "2027-01-08T23:00:00.000Z", "America/New_York");

  it("says there are no events that month and offers the next event's month", () => {
    renderWithQueries(<Harness events={[]} next={january} />);
    const note = screen.getByRole("status");
    expect(note.textContent).toContain("No events in December 2026.");
    fireEvent.click(within(note).getByRole("button", { name: "Next event: January 2027" }));
    expect(screen.getByRole("grid", { name: "January 2027" })).toBeTruthy();
  });

  it("says so above the grid, where a phone shows it, in one status region (CAL-01)", () => {
    renderWithQueries(<Harness events={[]} next={january} />);
    const [note] = screen.getAllByRole("status");
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(note.compareDocumentPosition(screen.getByRole("grid")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Beside the month's buttons, so where there is room the grid doesn't move when it shows.
    expect(note.parentElement).toBe(screen.getByRole("button", { name: "Today" }).closest(".twc-cal__bar")!.parentElement);
  });

  it("with nothing after it, says so and offers no way on", () => {
    renderWithQueries(<Harness events={[]} next={null} />);
    const note = screen.getByRole("status");
    expect(note.textContent).toBe("No events in December 2026, and none announced after it yet.");
    expect(within(note).queryByRole("button")).toBeNull();
  });

  // The last event is in January 2027: the month before it, its own month, and the month after it.
  it.each([
    ["the month before the last event", "2026-12", [], january, "No events in December 2026.", "Next event: January 2027"],
    ["the month of the last event", "2027-01", [january], null, null, null],
    ["the month after the last event", "2027-02", [], null, "No events in February 2027, and none announced after it yet.", null],
  ] as const)("%s", (_name, start, events, next, words, offer) => {
    renderWithQueries(<Harness events={[...events]} start={start} next={next} />);
    if (!words) return expect(screen.queryByRole("status")).toBeNull();
    const note = screen.getByRole("status");
    expect(note.querySelector("p")!.textContent).toBe(words);
    expect(within(note).queryAllByRole("button").map((b) => b.textContent)).toEqual(offer ? [offer] : []);
  });

  it("never points back or at a cancelled event, whatever it is handed: an earlier month, its own, a cancelled one", () => {
    const cases: [string, CalEvent][] = [["2027-02", january], ["2027-06", january], ["2027-01", january], ["2026-12", { ...january, status: "CANCELLED" }]];
    for (const [start, next] of cases) {
      const { unmount } = renderWithQueries(<Harness events={[]} start={start} next={next} />);
      const note = screen.getByRole("status");
      expect(within(note).queryByRole("button"), start).toBeNull();
      expect(note.textContent, start).toMatch(/^No events in \w+ \d{4}\.$/);
      unmount();
    }
  });

  it("counts only the month's own days: a neighbour's event on a leading day leaves it empty", () => {
    renderWithQueries(<Harness events={[event("n1", "2026-11-30T15:00:00.000Z", "America/New_York")]} next={january} />);
    expect(cell("2026-11-30").querySelector("a")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("No events in December 2026.");
  });

  it("says nothing while the month is still loading (no `next`), or when it has an event", () => {
    const { unmount } = renderWithQueries(<Harness events={[]} />);
    expect(screen.queryByRole("status")).toBeNull();
    unmount();
    renderWithQueries(<Harness events={[event("d1", "2026-12-05T15:00:00.000Z", "America/New_York")]} next={january} />);
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("MonthCalendarPlaceholder", () => {
  it("reserves the grid's bar and weeks, hidden from assistive technology and the keyboard", () => {
    const { container } = renderWithQueries(<><Harness events={[]} /><MonthCalendarPlaceholder month="2026-12" /></>);
    const [real, placeholder] = [...container.querySelectorAll("table")];
    expect(placeholder.getAttribute("aria-hidden")).toBe("true");
    expect(placeholder.parentElement!.querySelector(".twc-cal__bar")!.getAttribute("aria-hidden")).toBe("true");
    expect(placeholder.className).toBe(real.className);
    expect(placeholder.querySelectorAll("tbody tr")).toHaveLength(real.querySelectorAll("tbody tr").length);
    expect(screen.getAllByRole("grid")).toHaveLength(1);
    const bar = placeholder.parentElement!.querySelectorAll("button");
    expect([...bar].map((b) => b.disabled)).toEqual([true, true, true]);
  });
});

describe("event kinds", () => {
  const at = "2026-12-10T15:00:00.000Z";
  const withCategory = (uid: string, category: string, start = at) => ({ ...event(uid, start, "UTC"), category });
  const wholeLegend = () => [...screen.getByRole("list", { name: "Categories" }).querySelectorAll("li")].map((li) => [li.textContent, li.querySelector(".twc-e")!.className.replace("twc-e ", "")]);
  /** What the legend names past the canvas's seven kinds. */
  const legend = () => wholeLegend().slice(7);
  const SEVEN = [["Constellation Zooms", 0], ["Coffee Connections", 1], ["Constellation Meetups", 4], ["Expert Panels", 2], ["Hands-on Workshops", 5], ["Incubator Growth Sessions", 6], ["Happy Hours", 7]]
    .map(([name, n]) => [name, `twc-kind twc-kind--${n}`]);

  it("always names the canvas's seven kinds, in its order and colours, on an empty month too", () => {
    renderWithQueries(<Harness events={[]} />);
    expect(wholeLegend()).toEqual(SEVEN);
  });

  it("an event with no category is the kind its title names, singular or plural; one that names none is stone", () => {
    const bare = (uid: string, title: string, day: number) => ({ ...event(uid, `2026-12-${day}T15:00:00.000Z`, "UTC", title), category: null });
    renderWithQueries(<Harness events={[bare("z", "NBWC December Zoom", 10), bare("h", "Happy Hours at Talea", 11), bare("n", "Book swap", 12)]} />);
    const colour = (day: number) => within(cell(`2026-12-${day}`)).getByRole("link").className;
    expect([colour(10), colour(11), colour(12)]).toEqual(["twc-e twc-kind twc-kind--0", "twc-e twc-kind twc-kind--7", "twc-e twc-kind"]);
    expect(legend()).toEqual([]);
    fireEvent.click(within(cell("2026-12-10")).getByRole("button"));
    expect(within(screen.getByRole("region")).getByText("Constellation Zooms").className).toBe("twc-e twc-kind twc-kind--0");
  });

  it("no other category wears a colour the legend gives to one of its seven, however many there are", () => {
    const classes = gridKinds(["Coffee Connection", "Coffee Connections", ...Array.from({ length: 12 }, (_, i) => `Kind ${i}`)]);
    const seven = new Set(SEVEN.map(([, c]) => c));
    // The one named as the legend names it is the legend's, whatever sorts first.
    expect(classes.get("Coffee Connections")).toBe("twc-kind twc-kind--1");
    for (const [name, c] of classes) if (!SEVEN.some(([n]) => n === name)) expect(seven.has(c), name).toBe(false);
  });

  it("colours each chip by its category and leaves one the legend already names out of its extras", () => {
    renderWithQueries(<Harness events={[withCategory("a", "Coffee"), withCategory("b", "Coffee"), withCategory("c", "Panel")]} />);
    expect(within(cell("2026-12-10")).getAllByRole("link")[0].className).toContain("twc-kind twc-kind--1");
    expect(wholeLegend()).toEqual(SEVEN);
  });

  it("a phone's day draws a bar for each event in its kind's colour, at most three, and says the count in words", () => {
    renderWithQueries(<Harness events={[withCategory("a", "Coffee"), withCategory("b", "Coffee"), withCategory("c", "Coffee", "2026-12-11T15:00:00.000Z"), withCategory("d", "Panel", "2026-12-11T18:00:00.000Z")]} />);
    const bars = (day: string) => [...cell(day).querySelectorAll(".twc-cal__line")].map((b) => b.className.replace("twc-cal__line twc-kind ", ""));
    expect([bars("2026-12-10"), bars("2026-12-11")]).toEqual([["twc-kind--1", "twc-kind--1"], ["twc-kind--1", "twc-kind--2"]]);
    expect(cell("2026-12-11").querySelector(".twc-cal__bars")!.getAttribute("aria-hidden")).toBe("true");
    expect(within(cell("2026-12-11")).getByRole("button", { name: "2 events on Friday, December 11" })).toBeTruthy();
    cleanup();
    renderWithQueries(<Harness events={[1, 2, 3, 4].map((n) => withCategory(`e${n}`, "Coffee"))} />);
    expect(bars("2026-12-10")).toHaveLength(2);
    expect(cell("2026-12-10").querySelector(".twc-cal__rest")!.textContent).toBe("+2");
  });

  it("takes each colour from the page's whole category list, the same on the chip, in the legend and in the day's list", () => {
    const categories = ["Book club", "Coffee", "Happy hour", "Headshots", "Supper club", "Walk"];
    const classes = gridKinds(categories);
    const events = [withCategory("a", "Supper club"), withCategory("b", "Walk", "2026-12-11T15:00:00.000Z")];
    renderWithQueries(<MonthCalendar month="2026-12" events={events} onMonthChange={() => {}} locale="en-US" categories={categories} />);
    // Supper club is the third unknown of the whole list, not the first of this month's two.
    expect(classes.get("Supper club")).toBe("twc-kind twc-kind--10");
    expect(within(cell("2026-12-10")).getByRole("link").className).toContain(classes.get("Supper club")!);
    expect(within(cell("2026-12-11")).getByRole("link").className).toContain(classes.get("Walk")!);
    expect(legend()).toEqual([["Supper club", classes.get("Supper club")], ["Walk", classes.get("Walk")]]);
    fireEvent.click(within(cell("2026-12-10")).getByRole("button"));
    const tag = within(screen.getByRole("region", { name: /December 10/ })).getByText("Supper club");
    expect(tag.className).toBe(`twc-e ${classes.get("Supper club")}`);
  });

  it("past the last colour, categories share stone and are named on each chip and in the legend", () => {
    const categories = Array.from({ length: 16 }, (_, i) => `Kind ${String(i).padStart(2, "0")}`);
    const events = categories.map((c, i) => withCategory(`e${i}`, c, `2026-12-${String(i + 1).padStart(2, "0")}T15:00:00.000Z`));
    renderWithQueries(<MonthCalendar month="2026-12" events={events} onMonthChange={() => {}} locale="en-US" categories={categories} />);
    const classes = legend();
    expect(classes.map(([name]) => name)).toEqual(categories);
    const coloured = classes.filter(([, c]) => c !== "twc-kind");
    // The five extras and the market's, the one canvas colour the legend doesn't name.
    expect(coloured).toHaveLength(6);
    expect(new Set(coloured.map(([, c]) => c)).size).toBe(6);
    expect(new Set(classes.slice(6).map(([, c]) => c))).toEqual(new Set(["twc-kind"]));
    // A coloured chip is its title; a stone one also says which category it is.
    expect(within(cell("2026-12-01")).getByRole("link").textContent).not.toContain("Kind 00");
    expect(within(cell("2026-12-14")).getByRole("link").textContent).toContain("· Kind 13");
    expect(within(cell("2026-12-14")).getByRole("link").className).toBe("twc-e twc-kind");
    // The name sits outside the title, which alone is cut short, so a long title never hides it (A-45).
    const stone = within(cell("2026-12-14")).getByRole("link");
    expect(stone.querySelector(".twc-e__title")!.textContent).not.toContain("Kind 13");
    expect(stone.querySelector(":scope > .twc-e__kind")!.textContent).toBe(" · Kind 13");
    // The day's list tags each of them by name on stone, and a coloured one in its colour.
    for (const [day, name, cls] of [["2026-12-14", "Kind 13", "twc-kind"], ["2026-12-15", "Kind 14", "twc-kind"], ["2026-12-16", "Kind 15", "twc-kind"], ["2026-12-01", "Kind 00", "twc-kind twc-kind--8"]]) {
      fireEvent.click(within(cell(day)).getByRole("button"));
      expect(within(screen.getByRole("region")).getByText(name).className, name).toBe(`twc-e ${cls}`);
    }
  });

  it("the day list lets a long category wrap and the link drop under it, so the link never leaves the panel", () => {
    const css = readFileSync(`${process.cwd()}/src/app/twc-public.css`, "utf8");
    expect(css).toMatch(/\.twc-daylist li \{[^}]*flex-wrap: wrap;/);
    expect(css).toMatch(/\.twc-daylist \.twc-e \{[^}]*max-width: 100%;[^}]*overflow-wrap: anywhere;/);
    expect(css).not.toMatch(/\.twc-daylist \.twc-e \{[^}]*flex: none/);
  });

  it("past its seven, the legend names only what the grid shows: a neighbouring month's event off the grid is left out", () => {
    const events = [withCategory("a", "Film"), withCategory("lead", "Walk", "2026-11-30T15:00:00.000Z"), withCategory("off", "Supper", "2026-11-10T15:00:00.000Z")];
    renderWithQueries(<Harness events={events} />);
    expect(legend().map(([name]) => name)).toEqual(["Film", "Walk"]);
  });
});
