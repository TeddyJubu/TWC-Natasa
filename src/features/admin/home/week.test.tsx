// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { adminCalEventsQuery } from "@/features/cal/queries";
import type { AdminCalEvent } from "@/features/cal/types";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { HOME_EVENTS, Week } from "./Week";

const event = (uid: string, startTime: string, over: Partial<AdminCalEvent> = {}): AdminCalEvent => ({
  uid, slug: uid, title: uid, description: null, category: null, coverImageUrl: null, startTime, endTime: new Date(Date.parse(startTime) + 7_200_000).toISOString(),
  timeZone: "America/New_York", location: "The Library", capacity: null, status: "SCHEDULED", host: { name: null, username: null },
  goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [], visibility: "public", showAttendees: true, version: 1, waiting: 0, ...over,
});
const show = (events: AdminCalEvent[]) =>
  renderWithQueries(<Week />, [[adminCalEventsQuery(HOME_EVENTS).queryKey, { events, total: events.length, categories: [] }]]);
const days = () => within(screen.getByRole("list", { name: "Today and the six days after it" })).getAllByRole("listitem");
/** An event's line in the list under the strip. */
const line = (title: string) => screen.getByRole("heading", { level: 3, name: title }).closest("li")!;
/** What a line says; Intl puts a narrow space before AM and PM. */
const words = (el: Element) => el.textContent!.replace(/\s/g, " ");

// Sunday, December 20, 2026, 9 pm in New York: already Monday in UTC.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-21T02:00:00Z") }); fake.reset(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("the strip", () => {
  it("is seven days from today in New York, whatever the day is in UTC", () => {
    show([]);
    expect(days().map((d) => d.querySelector("p")!.textContent)).toEqual([
      "Today, Sun, Dec 20: nothing on", "Mon, Dec 21: nothing on", "Tue, Dec 22: nothing on", "Wed, Dec 23: nothing on",
      "Thu, Dec 24: nothing on", "Fri, Dec 25: nothing on", "Sat, Dec 26: nothing on",
    ]);
  });

  it("puts an event on its own zone's day, and names the zone when it isn't New York's", () => {
    show([event("Supper", "2026-12-23T00:30:00Z"), event("Coast call", "2026-12-24T04:00:00Z", { timeZone: "America/Los_Angeles" })]);
    expect(words(within(days()[2]!).getByRole("link"))).toBe("7:30 PMSupper");
    expect(words(within(days()[3]!).getByRole("link"))).toBe("8 PM PSTCoast call");
  });

  it("keeps an event that has begun on today, even one from last night", () => {
    show([event("Retreat", "2026-12-19T15:00:00Z", { endTime: "2026-12-22T15:00:00Z" })]);
    expect(within(days()[0]!).getByRole("link", { name: /Retreat/ }).textContent).toContain("On now");
    expect(words(line("Retreat"))).toContain("Today");
  });

  it("names two events on a busy day and says how many more there are", () => {
    show(["One", "Two", "Three", "Four"].map((t, i) => event(t, `2026-12-22T${15 + i}:00:00Z`)));
    const busy = within(days()[2]!);
    expect(busy.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/admin/events/One", "/admin/events/Two"]);
    expect(busy.getByText("2 more")).toBeTruthy();
    expect(busy.getByText(/4 events/)).toBeTruthy();
  });
});

describe("the events to come", () => {
  it("are the next five, each leading to its own page, with a later one marked by its date", () => {
    show([1, 2, 3, 4, 12, 13].map((n) => event(`Event ${n}`, new Date(Date.parse("2026-12-20T17:00:00Z") + n * 86_400_000).toISOString())));
    const titles = screen.getAllByRole("heading", { level: 3 });
    expect(titles.map((t) => t.textContent)).toEqual(["Event 1", "Event 2", "Event 3", "Event 4", "Event 12"]);
    expect(within(titles[0]!).getByRole("link").getAttribute("href")).toBe("/admin/events/Event 1");
    expect(words(line("Event 1"))).toMatch(/^Mon 21/);
    expect(words(line("Event 12"))).toMatch(/^Fri Jan 1/);
  });

  it("say how full each is: a meter only with a limit, Full and who waits only when it is", () => {
    show([
      event("Salon", "2026-12-22T17:00:00Z", { capacity: 24, goingCount: 24, spotsLeft: 0, waiting: 4 }),
      event("Workshop", "2026-12-23T17:00:00Z", { capacity: 20, goingCount: 5, spotsLeft: 15 }),
      event("Walk", "2026-12-24T17:00:00Z", { goingCount: 7 }),
    ]);
    expect(line("Salon").textContent).toContain("24 of 24 going");
    expect(within(line("Salon")).getByText("Full")).toBeTruthy();
    expect(within(line("Salon")).getByText("4 waiting for a place")).toBeTruthy();
    expect(line("Workshop").querySelector("svg rect + rect")!.getAttribute("width")).toBe("25");
    expect(line("Workshop").textContent).not.toMatch(/Full|waiting/);
    expect(line("Walk").textContent).toContain("7 going");
    expect(line("Walk").querySelector("svg")).toBeNull();
  });

  it("say who can see one, and count nobody for one that is off or takes its RSVPs elsewhere", () => {
    const at = "2026-12-22T17:00:00Z";
    show([
      event("Draft one", at, { visibility: "draft" }), event("Inner one", at, { visibility: "members" }), event("Quiet one", at, { visibility: "link" }),
      event("Off one", at, { status: "CANCELLED", goingCount: 9, capacity: 9, spotsLeft: 0 }),
      event("Market", at, { rsvp: { place: "partiful", url: "https://partiful.com/e/example", lumaId: null }, goingCount: 2 }),
    ]);
    for (const [title, chip] of [["Draft one", "Draft"], ["Inner one", "Members only"], ["Quiet one", "Link only"], ["Off one", "Cancelled"], ["Market", "RSVP on Partiful"]])
      expect(within(line(title!)).getByText(chip!), title).toBeTruthy();
    for (const title of ["Off one", "Market"]) expect(line(title).textContent, title).not.toMatch(/going|Full/);
  });

  it("never show a call's link as the place", () => {
    show([event("Call", "2026-12-22T17:00:00Z", { location: "https://zoom.us/j/123456" })]);
    expect(words(line("Call"))).toContain("12 PM, Online");
    expect(line("Call").textContent).not.toContain("zoom.us");
  });

  it("say so when the seven days are empty and something comes after", () => {
    show([event("Plant swap", "2027-01-08T17:00:00Z")]);
    expect(screen.getByText(/Nothing is on in these seven days/)).toBeTruthy();
    expect(line("Plant swap")).toBeTruthy();
  });
});

it("with nothing coming up, the week still stands and leads to adding an event", () => {
  show([]);
  expect(screen.getByText("Nothing is coming up")).toBeTruthy();
  expect(screen.getAllByRole("link", { name: "Add an event" }).map((a) => a.getAttribute("href"))).toEqual(["/admin/events/new", "/admin/events/new"]);
  expect(screen.getByRole("link", { name: "All events" }).getAttribute("href")).toBe("/admin/events");
});

it("a read that fails says so, never that nothing is on, and Try again reads it again", async () => {
  fake.results = [new Error("offline"), { events: [event("Salon", "2026-12-22T17:00:00Z")], total: 1, categories: [] }];
  renderWithQueries(<Week />);
  expect(document.body.textContent).not.toContain("nothing on");
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  expect(screen.queryByText("Nothing is coming up")).toBeNull();
  expect(await screen.findByRole("heading", { level: 3, name: "Salon" })).toBeTruthy();
});
