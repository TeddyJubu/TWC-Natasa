// The events kept from before the club's calendar: whole, once each beside Cal's, filtered like Cal's, and read by
// nothing but the Past tab.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { filterListed, type RawEvent } from "@/features/cal/cal.server";
import type { CalEvent } from "@/features/cal/types";
import { KEPT_EVENTS, pastEvents, sameEvent } from "./past-events";

const event = (uid: string, title: string, startTime: string, over: Partial<CalEvent> = {}): CalEvent => ({
  uid, slug: uid, title, description: null, category: null, coverImageUrl: null, startTime, endTime: new Date(Date.parse(startTime) + 3_600_000).toISOString(),
  timeZone: "America/New_York", location: null, capacity: null, status: "SCHEDULED", host: { name: "Host", username: "twc" },
  goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [], ...over,
});
const titles = (list: { title: string }[]) => list.map((e) => e.title);
const keptCalled = (text: string) => KEPT_EVENTS.find((e) => e.title.includes(text))!;

describe("the kept events", () => {
  it("are all 29, newest first, from 29 April to 11 December 2026, each with a real start", () => {
    expect(KEPT_EVENTS).toHaveLength(29);
    const starts = KEPT_EVENTS.map((e) => Date.parse(e.startTime));
    expect(starts.every(Number.isFinite)).toBe(true);
    expect(pastEvents([], 0).shown.map((e) => Date.parse(e.startTime))).toEqual([...starts].sort((a, b) => b - a));
    expect([KEPT_EVENTS.at(-1)!.startTime, KEPT_EVENTS[0].startTime]).toEqual(["2026-04-29T21:00:00.000Z", "2026-12-11T14:00:00.000Z"]);
    for (const e of KEPT_EVENTS) if (e.endTime) expect(Date.parse(e.endTime)).toBeGreaterThan(Date.parse(e.startTime));
    expect(new Set(KEPT_EVENTS.map((e) => e.key)).size).toBe(29);
  });
  it("each have their flyer with its own words, but October's Zoom, whose flyer showed members on the call", () => {
    expect(titles(KEPT_EVENTS.filter((e) => !e.flyer))).toEqual(["North Brooklyn Women Collective October Zoom"]);
    for (const e of KEPT_EVENTS) if (e.flyer) expect(e.flyer.alt).toMatch(/^Flyer .{20}/);
    expect(readdirSync("src/assets/photography/flyers")).toHaveLength(28);
  });
  it("carry no link, phone number, email, handle or call details", () => {
    expect(JSON.stringify(KEPT_EVENTS.map(({ title, where, note }) => [title, where, note])))
      .not.toMatch(/https?:|www\.|\.com|@\w|passcode|meeting id|\d{3}[-. ]\d{3}[-. ]\d{4}/i);
  });
});

describe("beside Cal's", () => {
  it("an event in both is shown once, as Cal's, with the kept flyer and note", () => {
    const cal = event("klara", "NBWC Book Club: Klara and the Sun", "2026-11-23T23:00:00.000Z", { location: "Mya & Brooklyn, 46 Roebling St" });
    const { shown, total } = pastEvents([cal], 1);
    expect([shown.length, total]).toEqual([29, 29]);
    const [card] = shown.filter((e) => /Klara/.test(e.title));
    expect(card).toMatchObject({ key: "klara", title: cal.title, where: "Mya & Brooklyn", event: cal, flyer: keptCalled("Klara").flyer, note: keptCalled("Klara").note });
  });
  it("two events on one day stay apart, and one renamed since is known by its start and constellation", () => {
    const coffee = event("c", "WQWC Coffee Meetup", "2026-12-11T14:00:00.000Z", { location: "Melting Cups, Sunnyside" });
    const founders = event("f", "Founders’ morning", "2026-12-11T14:00:00.000Z", { location: "Blue Panda, Williamsburg" });
    expect(KEPT_EVENTS.filter((k) => sameEvent(k, coffee)).map((k) => k.title)).toEqual(["WQWC | Coffee + Connections"]);
    expect(KEPT_EVENTS.filter((k) => sameEvent(k, founders)).map((k) => k.title)).toEqual(["Women Who Make It Work: Space, Calm & Backup"]);
    expect(pastEvents([coffee, founders], 2).total).toBe(29);
  });
  it("every kept event entered in Cal under its own name is known again, and only that one", () => {
    for (const k of KEPT_EVENTS) expect(titles(KEPT_EVENTS.filter((o) => sameEvent(o, event("x", k.title, k.startTime))))).toEqual([k.title]);
  });
  it("another day's or another event is not it", () => {
    expect(KEPT_EVENTS.some((k) => sameEvent(k, event("x", "NBWC November Zoom: Where Are You Going?", "2026-11-20T17:00:00.000Z")))).toBe(false);
    expect(pastEvents([event("x", "Winter supper", "2026-12-12T23:00:00.000Z")], 1).total).toBe(30);
  });
  it("kept events as old as the last one Cal has sent wait while more of Cal's are still to load", () => {
    const cal = [event("a", "Winter supper", "2026-12-12T23:00:00.000Z"), event("b", "Autumn walk", "2026-11-10T01:00:00.000Z")];
    const part = pastEvents(cal, 5);
    expect(part.shown.at(-1)!.key).toBe("b");
    expect(part.total).toBe(34);
    expect(pastEvents(cal, 2).shown).toHaveLength(31);
  });
  it("the search, the category and the month read the kept events as they read Cal's", () => {
    expect(titles(pastEvents([], 0, { q: "soft bar" }).shown)).toEqual(["The One at Soft Bar | NBWC Bookclub Episode #1"]);
    expect(titles(pastEvents([], 0, { category: "Coffee Connection" }).shown)).toEqual([
      "WQWC | Coffee + Connections", "NBWC: Coffee with the Collective, A Moment in the Frame", "WQWC Coffee Meetup Sunnyside", "Coffee & Connection @ Greenpoint",
    ]);
    expect(pastEvents([], 0, { month: "2026-06" }).shown).toHaveLength(4);
    expect(pastEvents([], 0, { business: "cafe" })).toEqual({ shown: [], total: 0 });
  });
});

it("an event of Cal's is in Past, and no longer in Upcoming, from the moment it ends, with nothing to do by hand", () => {
  const supper = { ...event("s", "Supper", "2026-12-18T00:00:00.000Z"), hidden: false } as unknown as RawEvent; // ends at 01:00
  const at = (tab: "upcoming" | "past", now: string) => filterListed([supper], { tab, now: Date.parse(now) }, () => true).length;
  expect([at("upcoming", "2026-12-18T00:59:00.000Z"), at("past", "2026-12-18T00:59:00.000Z")]).toEqual([1, 0]);
  expect([at("upcoming", "2026-12-18T01:00:00.000Z"), at("past", "2026-12-18T01:00:00.000Z")]).toEqual([0, 1]);
});

// History, not live events: the feeds, the sitemap, RSVPs and every other page never see them.
it("only the Past tab and the home page's six newest read them", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && f !== "routeTree.gen.ts");
  const readers = files.filter((f) => /from "(@\/features\/events|\.)\/past-events"/.test(readFileSync(join("src", f), "utf8")));
  expect(readers.sort()).toEqual(["features/events/PastEvents.tsx", "routes/events.tsx", "routes/index.tsx"]);
});
