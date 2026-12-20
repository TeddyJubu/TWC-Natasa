// @vitest-environment jsdom
// The top of Home: the day in a sentence, the finder by keyboard and what it finds, and the Add menu.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { adminCalEventsQuery } from "@/features/cal/queries";
import type { AdminCalEvent } from "@/features/cal/types";
import { adminApplications, adminCounts, adminImported, adminMembers } from "@/showcase/admin-fixtures";
import { ADMIN_EVENTS } from "@/showcase/events-fixtures";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
vi.mock("@/features/admin/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));

import { Start } from "./Start";
import { find, peopleOf, SHOWN, type HitGroup } from "./start-find";
import { ago } from "./start-now";
import { HOME_EVENTS } from "./Week";

/** Sunday 20 December 2026, noon in New York. */
const NOW = Date.parse("2026-12-20T17:00:00Z");
const HOUR = 3_600_000;
const event = (title: string, hours: number, over: Partial<AdminCalEvent> = {}): AdminCalEvent => ({
  ...ADMIN_EVENTS.open, uid: title.toLowerCase().replace(/\W+/g, "-"), title, timeZone: "America/New_York", goingCount: 0,
  startTime: new Date(NOW + hours * HOUR).toISOString(), endTime: new Date(NOW + (hours + 2) * HOUR).toISOString(), ...over,
});
const list = (events: AdminCalEvent[]) => ({ events, total: events.length, categories: [] });
type Seed = [readonly unknown[], unknown];
const cal = (events: AdminCalEvent[]): Seed[] => [
  [adminCalEventsQuery(HOME_EVENTS).queryKey, list(events)],
  [adminCalEventsQuery({ tab: "upcoming", skip: 20, take: 100 }).queryKey, list([])], [adminCalEventsQuery({ tab: "past", skip: 0, take: 100 }).queryKey, list([event("Autumn salon", -900)])],
];
const PEOPLE: Seed[] = [[["admin", "members"], adminMembers], [["admin", "imported-members"], adminImported], [["admin", "applications"], adminApplications]];
const COUNTS: Seed = [["admin", "counts"], adminCounts];
const render = (seed: Seed[] = [COUNTS, ...PEOPLE, ...cal([event("Studio hours", 8, { goingCount: 18 })])]) => renderWithQueries(<Start />, seed);

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); });
afterEach(() => { cleanup(); fake.reset(); vi.useRealTimers(); });

const day = () => document.querySelector(".ahs-day")!.textContent;
const field = () => screen.findByRole("combobox", { name: "Find a person, page or event" });
const options = () => screen.queryAllByRole("option").map((o) => o.textContent);
const openFinder = async () => { fireEvent.click(screen.getByRole("button", { name: "Find a person, page or event" })); return field(); };
/** The highlighted result, as a screen reader is told of it. */
const current = (input: HTMLElement) => document.getElementById(input.getAttribute("aria-activedescendant") ?? "")?.textContent;

describe("the day", () => {
  it.each([
    ["what is on today, and how many are coming", [event("Studio hours", 8, { goingCount: 18 })], "Studio hours at 8:00 PM, 18 going."],
    ["the rest of a full day", [event("Coffee", 1), event("Studio hours", 8), event("Late talk", 9)], "Coffee at 1:00 PM, and 2 more today."],
    ["one already under way", [event("Studio hours", -1, { goingCount: 4 })], "Studio hours is on now, 4 going."],
    ["tomorrow's, when nothing is on", [event("Morning walk", 21)], "Nothing is on today. Next is Morning walk, tomorrow at 9:00 AM."],
    ["a weekday within the week", [event("Salon", 80)], "Nothing is on today. Next is Salon, on Wednesday at 8:00 PM."],
    ["a date further off", [event("Plant swap", 17 * 24)], "Nothing is on today. Next is Plant swap, on January 6 at 12:00 PM."],
    ["an empty calendar", [], "Nothing is on today, and nothing is coming up."],
    ["neither a draft nor a cancelled event", [event("Draft", 2, { visibility: "draft" }), event("Off", 3, { status: "CANCELLED" })], "Nothing is on today, and nothing is coming up."],
  ])("says %s", async (_, events, said) => {
    render([COUNTS, ...cal(events)]);
    await waitFor(() => expect(day()).toBe(`Sunday, December 20 ${said}`));
  });

  it("is New York's, wherever she is: in London it is already the 21st, and tonight's event is still today's", async () => {
    const zone = process.env.TZ;
    process.env.TZ = "Europe/London";
    vi.setSystemTime(Date.parse("2026-12-21T01:30:00Z"));
    try {
      expect(new Date().getDate()).toBe(21);
      render([COUNTS, ...cal([event("Late talk", 9)])]); // 9 PM on the 20th in New York
      await waitFor(() => expect(day()).toBe("Sunday, December 20 Late talk at 9:00 PM."));
    } finally {
      if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
    }
  });

  it("is the date alone when the calendar can't be read", async () => {
    fake.results = [new Error("Cal is down")];
    render([COUNTS]);
    await waitFor(() => expect(fake.calls).toHaveLength(1));
    await waitFor(() => expect(day()).toBe("Sunday, December 20"));
  });
});

describe("the finder", () => {
  it("reads its lists only once it is opened", async () => {
    fake.results = Array.from({ length: 5 }, () => new Promise(() => {})); // still on their way
    render([COUNTS, cal([])[0]!]);
    await screen.findByText("Sunday, December 20");
    expect(fake.calls).toEqual([]);
    await openFinder();
    await waitFor(() => expect(fake.calls.map(([name]) => name).sort()).toEqual(["adminApplicationsFn", "adminCalEventsFn", "adminCalEventsFn", "adminImportedMembersFn", "adminMembersFn"]));
  });

  it("offers the pages she uses most, then finds as she types; the arrows move and Enter opens it", async () => {
    render();
    const input = await openFinder();
    expect(options()).toEqual(["ApplicationsPeople", "All membersPeople", "EventsCalendar", "Inbox", "PhotosPeople", "Weekly questionForms"]);
    fireEvent.change(input, { target: { value: "o" } });
    await waitFor(() => expect(screen.getAllByRole("group").length).toBeGreaterThan(1));
    const found = options();
    await waitFor(() => expect(current(input)).toBe(found[0]));
    fireEvent.keyDown(input, { key: "ArrowDown" });
    await waitFor(() => expect(current(input)).toBe(found[1]));
    fireEvent.change(input, { target: { value: "ines" } });
    await waitFor(() => expect(options()).toEqual(["Ines MoreauMember, Moreau Studio"]));
    const link = screen.getByRole("option");
    expect(link.getAttribute("href")).toBe("/admin/members?q=Ines+Moreau");
    const pressed = vi.fn((e: Event) => e.preventDefault());
    link.addEventListener("click", pressed);
    await waitFor(() => expect(current(input)).toBe("Ines MoreauMember, Moreau Studio"));
    fireEvent.keyDown(input, { key: "Enter" });
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape whatever is typed, and gives the focus back", async () => {
    render();
    const button = screen.getByRole("button", { name: "Find a person, page or event" });
    button.focus();
    const input = await openFinder();
    fireEvent.change(input, { target: { value: "ines" } });
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it("opens on the shortcut, but never from a field she is writing in", async () => {
    render();
    const note = document.body.appendChild(document.createElement("textarea"));
    note.focus();
    fireEvent.keyDown(note, { key: "k", code: "KeyK", ctrlKey: true });
    expect(screen.queryByRole("combobox")).toBeNull();
    note.remove();
    fireEvent.keyDown(document.body, { key: "k", code: "KeyK", ctrlKey: true });
    expect(await field()).toBeTruthy();
  });

  it("says nothing matches only once every list is in; a list that failed says so, with Try again", async () => {
    render();
    fireEvent.change(await openFinder(), { target: { value: "zzz" } });
    expect(await screen.findByText(/Nothing matches “zzz”/)).toBeTruthy();
    cleanup();
    fake.results = [new Error("offline"), new Error("offline")]; // the read and its one retry
    render([COUNTS, ...PEOPLE.slice(1), ...cal([])]);
    fireEvent.change(await openFinder(), { target: { value: "zzz" } });
    expect(await screen.findByText("We couldn’t load people right now.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText(/Nothing matches/)).toBeNull();
  });
});

describe("what it finds", () => {
  const people = peopleOf(adminMembers, adminImported, adminApplications);
  const events = [event("Studio hours", 8), event("Winter salon", 120)];
  const look = (query: string, over = {}) => find(query, { people, events, mailOn: true, ...over });
  const names = (groups: HitGroup[]) => groups.flatMap((g) => g.hits.map((h) => h.name));

  it("is members, those not signed up yet, and whoever waits to join, once and on the page that can answer her", () => {
    expect(people.filter((p) => p.name === "Dana Okafor")).toMatchObject([{ kind: "Wants to join", page: "applications" }]);
    expect(look("rosa")[0]!.hits[0]).toMatchObject({ name: "Rosa Lind", note: "Not signed up yet, Lind Letterpress", goes: { page: "members", q: "Rosa Lind" } });
    expect(look("theo")[0]!.hits[0]).toMatchObject({ note: "Wants to join, Sunnyside", goes: { page: "applications", q: "Theo Brandt" } });
  });

  it("finds her by an address, and shows the one that matched", () => {
    expect(look("priya.studio@")[0]!.hits[0]!.note).toBe("Member, priya.studio@example.com");
  });

  it("finds a page by the words people use for it", () => {
    expect(names(look("email")).slice(0, 2).sort()).toEqual(["Automations", "Mail"]);
    expect(names(look("email", { mailOn: false }))).not.toContain("Mail");
    expect(names(look("pictures"))).toEqual(["Photos"]);
    expect(names(look("password"))).toEqual(["Your account"]);
    expect(look("-").some((g) => g.label === "Pages")).toBe(false);
  });

  it("puts the group with the best match first", () => {
    expect(look("salon")[0]!.hits[0]).toMatchObject({ name: "Winter salon", goes: { event: "winter-salon" } });
    expect(look("mail")[0]!.label).toBe("Pages"); // not everyone whose address has "mail" in it
  });

  it("shows a few of very many, then leads to all of them", () => {
    const many = peopleOf(Array.from({ length: 40 }, (_, i) => ({ ...adminMembers[0]!, id: `m${i}`, full_name: `Ada ${i}` })));
    const [group] = look("ada", { people: many });
    expect(group!.hits).toHaveLength(SHOWN + 1);
    expect(group!.hits.at(-1)).toMatchObject({ name: "Every match in All members", goes: { page: "members", q: "ada" } });
  });
});

describe("Add", () => {
  const items = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const menu = await screen.findByRole("menu");
    return within(menu).getAllByRole("menuitem").map((i) => [i.textContent, i.getAttribute("href")]);
  };
  const always = [
    ["An event", "/admin/events/new"], ["A form", "/admin/forms"], ["An automation", "/admin/automations"], ["Members’ photos", "/admin/photos"],
    ["Next week’s question", "/admin/question"], ["A neighborhood", "/admin/neighborhoods"],
  ];
  it("leads to where each thing is made, an email only while Mail is set up", async () => {
    render();
    expect(await items()).toEqual([...always, ["An email", "/admin/mail"]]);
    cleanup();
    render([[["admin", "counts"], { ...adminCounts, mail: false }], ...cal([])]);
    expect(await items()).toEqual(always);
  });
});

describe("ago", () => {
  it.each([
    [10_000, "just now"], [60_000, "1 minute ago"], [2.5 * HOUR, "2 hours ago"], [26 * HOUR, "yesterday"], [3 * 24 * HOUR, "3 days ago"], [12 * 24 * HOUR, "Dec 8"], [400 * 24 * HOUR, "Nov 15, 2025"],
  ])("%d ms is %s", (past, said) => expect(ago(new Date(NOW - past).toISOString(), NOW)).toBe(said));
  it("is nothing for a time that isn't one", () => expect(ago("soon", NOW)).toBe(""));
});
