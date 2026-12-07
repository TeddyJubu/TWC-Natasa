// /calendar.ics read by a real iCalendar parser (ical.js), on the built server against a stand-in Cal (audit A-33,
// SYE-89): what a subscribed calendar app sees. Every event is a VEVENT with one stable UID at the instant Cal holds,
// whatever its time zone; a cancelled one stays in, marked; an online one says "Online" and never carries its call's
// link; a hidden one is left out; and when an event moves, the next read (after the server's one-minute list cache)
// has the same UID at the new time, so the subscriber's copy moves rather than doubling.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import ICAL from "ical.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startBuiltServer, type BuiltServer } from "./harness";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
type RawEvent = Record<string, unknown> & { uid: string; startTime: string; endTime: string };

/** Cal's two list reads by period, from a list the test may change. */
async function startCal(events: RawEvent[]) {
  const ok = (data: unknown) => JSON.stringify({ status: "success", data });
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://cal.test");
    response.setHeader("content-type", "application/json");
    if (url.pathname === "/v2/me") return response.end(ok({ username: "twc", name: "Host" }));
    if (url.pathname === "/v2/community-events" && url.searchParams.get("skip") === "0") {
      const now = Date.now();
      const upcoming = url.searchParams.get("period") === "upcoming";
      return response.end(ok(events.filter((e) => (Date.parse(e.endTime) > now) === upcoming)));
    }
    if (url.pathname === "/v2/community-events") return response.end(ok([]));
    response.statusCode = 404;
    response.end(JSON.stringify({ status: "error", error: { code: "NotFoundException", message: "Not found" } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, stop: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const at = (ms: number) => new Date(Math.floor(ms / HOUR) * HOUR).toISOString();
const event = (uid: string, over: Partial<RawEvent> & { start: number; zone?: string }): RawEvent => {
  const { start, zone = "America/New_York", ...rest } = over;
  return {
    uid, slug: uid, title: uid, description: null, category: null, coverImageUrl: null, startTime: at(start), endTime: at(start + 2 * HOUR),
    timeZone: zone, location: "The Library, 100 Main St", capacity: null, status: "SCHEDULED", host: { name: "Host", username: "twc" },
    goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [], ...rest,
  };
};

type Seen = { uid: string; summary: string; start: string; end: string; status: string | null; location: string | null; url: string | null; stamp: string };
function parse(text: string): Seen[] {
  const calendar = new ICAL.Component(ICAL.parse(text));
  expect(calendar.name).toBe("vcalendar");
  return calendar.getAllSubcomponents("vevent").map((c) => {
    const e = new ICAL.Event(c);
    return {
      uid: e.uid, summary: e.summary, start: e.startDate.toJSDate().toISOString(), end: e.endDate.toJSDate().toISOString(),
      status: (c.getFirstPropertyValue("status") as string | null) ?? null, location: e.location ?? null,
      url: (c.getFirstPropertyValue("url") as string | null) ?? null, stamp: (c.getFirstPropertyValue("dtstamp") as ICAL.Time).toJSDate().toISOString(),
    };
  });
}

describe("/calendar.ics in a real iCalendar parser", () => {
  const now = Date.now();
  const LONG = "Supper club: la cena de las vecinas, très bien, with a title long enough to fold ✨ — and then some more words";
  const events: RawEvent[] = [
    event("supper", { start: now + 3 * DAY, title: LONG }),
    event("zoom-talk", { start: now + 4 * DAY, title: "Online talk", location: "https://zoom.us/j/123456789?pwd=secret-call-code" }),
    event("tokyo-night", { start: now + 5 * DAY, zone: "Asia/Tokyo", title: "Tokyo night", location: "Shibuya, Tokyo" }),
    event("called-off", { start: now + 6 * DAY, title: "Picnic", status: "CANCELLED" }),
    event("last-week", { start: now - 7 * DAY, title: "Last week's walk" }),
    event("hidden-one", { start: now + 7 * DAY, title: "Hidden", hidden: true }),
  ];
  let cal: Awaited<ReturnType<typeof startCal>>;
  let server: BuiltServer;
  let first: Seen[];
  const read = async () => {
    const response = await fetch(`${server.origin}/calendar.ics`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    return response.text();
  };

  beforeAll(async () => {
    cal = await startCal(events);
    server = await startBuiltServer({ cal: cal.origin });
    first = parse(await read());
  });
  afterAll(async () => {
    await server?.stop();
    await cal?.stop();
  });

  it("parses as one calendar with every listed event once, at the instant Cal holds, in any time zone", () => {
    expect(first.map((e) => e.uid)).toEqual(["last-week", "supper", "zoom-talk", "tokyo-night", "called-off"].map((u) => `${u}@thewomenscollective.club`));
    for (const seen of first) {
      const raw = events.find((e) => `${e.uid}@thewomenscollective.club` === seen.uid)!;
      expect(seen.start, seen.uid).toBe(raw.startTime);
      expect(seen.end, seen.uid).toBe(raw.endTime);
      expect(seen.url, seen.uid).toBe(`https://built.test/events/${raw.uid}`);
    }
    expect(first.find((e) => e.uid.startsWith("supper"))!.summary).toBe(LONG);
  });

  it("keeps a cancelled event in, marked, so a subscriber's copy is cancelled rather than left standing", () => {
    expect(first.find((e) => e.uid.startsWith("called-off"))).toMatchObject({ status: "CANCELLED", summary: "Cancelled: Picnic" });
    expect(first.filter((e) => !e.uid.startsWith("called-off")).every((e) => e.status === null)).toBe(true);
  });

  it("says an online event is online and never carries its call's link", async () => {
    expect(first.find((e) => e.uid.startsWith("zoom-talk"))!.location).toBe("Online");
    expect(await read()).not.toMatch(/zoom\.us|secret-call-code/);
  });

  it("when an event moves or is cancelled in Cal, the next read has the same UID at the new time, and nothing doubles", async () => {
    const moved = events.find((e) => e.uid === "supper")!;
    moved.startTime = at(now + 10 * DAY);
    moved.endTime = at(now + 10 * DAY + 3 * HOUR);
    events.find((e) => e.uid === "tokyo-night")!.status = "CANCELLED";
    // The server keeps Cal's list for a minute (LIST_TTL in cal.server.ts): a subscriber polling sooner sees the old time.
    await new Promise((resolve) => setTimeout(resolve, 61_000));
    const second = parse(await read());
    expect(second.map((e) => e.uid).sort()).toEqual(first.map((e) => e.uid).sort());
    const supper = second.find((e) => e.uid.startsWith("supper"))!;
    expect(supper).toMatchObject({ start: moved.startTime, end: moved.endTime, summary: LONG, status: null });
    expect(Date.parse(supper.stamp)).toBeGreaterThan(Date.parse(first.find((e) => e.uid.startsWith("supper"))!.stamp));
    expect(second.find((e) => e.uid.startsWith("tokyo-night"))).toMatchObject({ status: "CANCELLED", summary: "Cancelled: Tokyo night" });
  }, 90_000);
});
