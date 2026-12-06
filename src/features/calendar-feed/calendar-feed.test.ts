// The members' private calendar feed (0025): minting, replacing and turning off a link, and GET /api/calendar/<token>.ics
// with a fake Cal. Every refusal is the one same 404; Cal down is a 503, never an empty calendar.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCalCache, type RawEvent } from "@/features/cal/cal.server";
import { setDraft, setMembersOnly } from "@/features/cal/event-settings.server";
import { buildIcs } from "@/features/cal/time";
import type { Ctx } from "@/server/context.server";
import { openDb, type DB } from "@/server/db";
import { calendarFeedResponse, calendarFeedState, mintCalendarFeed, publicCalendarResponse, turnOffCalendarFeed } from "./calendar-feed.server";
import { subscribeLinks } from "./queries";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ADMIN, BEA, PIA, DEE] = ["a3", "b3", "c3", "d3"].map(id);
const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const event = (uid: string, over: Partial<RawEvent> = {}): RawEvent => ({
  uid, slug: uid, title: `Event ${uid}`, description: null, category: null, coverImageUrl: null, startTime: at(2), endTime: at(2.1),
  timeZone: "America/New_York", location: null, capacity: null, status: "SCHEDULED", host: { name: "Host", username: "twc" },
  goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [], ...over,
});

let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const fileOf = (url: string) => url.slice(url.lastIndexOf("/") + 1);
const fetchFeed = (url: string) => calendarFeedResponse(db, fileOf(url));
/** RFC 5545 unfolding: a CRLF followed by one space joins the lines. */
const unfold = (ics: string) => ics.replace(/\r\n /g, "");

let calUp = true;
let upcoming: RawEvent[] = [];
let past: RawEvent[] = [];
const network = vi.fn(async (input: string | URL) => {
  if (!calUp) return new Response("down", { status: 502 });
  const url = new URL(String(input));
  if (url.pathname.endsWith("/me")) return Response.json({ status: "success", data: { username: "twc", name: "TWC" } });
  const list = url.searchParams.get("period") === "past" ? past : upcoming;
  const skip = Number(url.searchParams.get("skip") ?? 0);
  return Response.json({ status: "success", data: list.slice(skip, skip + Number(url.searchParams.get("take") ?? list.length)) });
});

beforeEach(() => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-feed-")));
  vi.stubEnv("CAL_API_KEY", "secret-test-key");
  vi.stubEnv("CAL_API_URL", "http://cal.test");
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubGlobal("fetch", network);
  network.mockClear();
  clearCalCache();
  calUp = true;
  db = openDb(":memory:");
  const now = new Date().toISOString();
  for (const who of [ADMIN, BEA, PIA, DEE]) {
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(who, `${who}@x.test`, now, now);
  }
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  db.prepare("update profiles set status = 'approved' where id = ?").run(BEA);
  db.prepare("update profiles set status = 'declined' where id = ?").run(DEE);
  setMembersOnly(db, "inner", true);
  upcoming = [
    event("public", { title: "Supper club", location: "Astoria Park, Queens", description: "Bring a dish; we’ll bring the rest." }),
    event("inner", { hidden: true, title: "Members’ salon" }),
    event("link", { hidden: true, title: "Link-only draft" }),
    event("off", { status: "CANCELLED", title: "Cancelled picnic", startTime: at(5), endTime: at(5.1) }),
  ];
  past = [
    event("recent", { title: "Last week", startTime: at(-29), endTime: at(-28.9) }),
    event("old", { title: "Long ago", startTime: at(-40), endTime: at(-39.9) }),
  ];
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  clearCalCache();
});

describe("the members' calendar link", () => {
  it("is minted once as a 32-byte link; only its SHA-256 is stored", () => {
    expect(calendarFeedState(as(BEA))).toEqual({ on: false, since: null });
    const { url } = mintCalendarFeed(as(BEA));
    expect(url).toMatch(/^https:\/\/club\.test\/api\/calendar\/[A-Za-z0-9_-]{43}\.ics$/);
    const token = fileOf(url).replace(/\.ics$/, "");
    const rows = db.prepare("select * from calendar_feeds").all() as Record<string, string>[];
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(calendarFeedState(as(BEA)).on).toBe(true);
    expect(JSON.stringify(calendarFeedState(as(BEA)))).not.toContain(token);
  });

  it("is for approved members and admins only", () => {
    for (const who of [null, PIA, DEE]) {
      expect(() => mintCalendarFeed(as(who))).toThrow(/sign in|only/i);
      expect(() => calendarFeedState(as(who))).toThrow(/sign in|only/i);
      expect(() => turnOffCalendarFeed(as(who))).toThrow(/sign in|only/i);
    }
    expect(mintCalendarFeed(as(ADMIN)).url).toContain("/api/calendar/");
  });

  it("offers Google's add-by-URL link and the webcal address", () => {
    const links = subscribeLinks("https://club.test/api/calendar/abc.ics");
    expect(links.webcal).toBe("webcal://club.test/api/calendar/abc.ics");
    expect(links.google).toBe("https://calendar.google.com/calendar/render?cid=webcal%3A%2F%2Fclub.test%2Fapi%2Fcalendar%2Fabc.ics");
  });
});

describe("GET /api/calendar/<token>.ics", () => {
  it("holds public and members-only events from 30 days back, cancelled ones marked, never a link-only one", async () => {
    const res = await fetchFeed(mintCalendarFeed(as(BEA)).url);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/calendar; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    const ics = unfold(await res.text());
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("X-WR-CALNAME:The Women’s Collective — members");
    const uids = [...ics.matchAll(/^UID:(.+)@thewomenscollective\.club$/gm)].map((m) => m[1]);
    expect(uids).toEqual(["recent", "public", "inner", "off"]);
    expect(ics).toContain("SUMMARY:Members’ salon");
    expect(ics).toContain("SUMMARY:Cancelled: Cancelled picnic\r\nSTATUS:CANCELLED");
    expect(ics.match(/STATUS:CANCELLED/g)).toHaveLength(1);
    expect(ics).toContain("LOCATION:Astoria Park\\, Queens");
    expect(ics).toContain("DESCRIPTION:Bring a dish\\; we’ll bring the rest.");
    expect(ics).toContain("URL:https://club.test/events/public");
    expect(ics).not.toContain("Link-only draft");
    expect(ics).not.toContain("Long ago");
  });

  it("with no event to list, is still a valid calendar (one component), not an error", async () => {
    upcoming = []; past = [];
    const res = await fetchFeed(mintCalendarFeed(as(BEA)).url);
    expect(res.status).toBe(200);
    const ics = await res.text();
    expect(ics).not.toContain("BEGIN:VEVENT");
    expect(ics).toContain("BEGIN:VTIMEZONE\r\nTZID:UTC\r\n");
  });

  it("pages through Cal, and answers 503, never a cut-short calendar, past ten pages of a period", async () => {
    const url = mintCalendarFeed(as(BEA)).url;
    upcoming = Array.from({ length: 999 }, (_, i) => event(`e${i}`));
    const full = await fetchFeed(url);
    expect(full.status).toBe(200);
    expect((await full.text()).match(/BEGIN:VEVENT/g)).toHaveLength(1000); // and the past fixture's recent event
    clearCalCache();
    upcoming = Array.from({ length: 1001 }, (_, i) => event(`e${i}`));
    expect((await fetchFeed(url)).status).toBe(503);
  });

  it("gives the 404 when the link is replaced while Cal is answering", async () => {
    const url = mintCalendarFeed(as(BEA)).url;
    network.mockImplementationOnce(async (input: string | URL) => {
      mintCalendarFeed(as(BEA));
      return Response.json({ status: "success", data: new URL(String(input)).searchParams.get("period") === "past" ? past : upcoming });
    });
    expect((await fetchFeed(url)).status).toBe(404);
  });

  it("works for an admin too", async () => {
    expect((await fetchFeed(mintCalendarFeed(as(ADMIN)).url)).status).toBe(200);
  });

  it("folds long lines at 75 octets without splitting a character, using the single-event download's writer", async () => {
    const title = `Constellation supper 🌙 — ${"Astoria’s long table 🌙 ".repeat(8)}`;
    upcoming = [event("long", { title, description: "é😀".repeat(60) })];
    const raw = await (await fetchFeed(mintCalendarFeed(as(BEA)).url)).text();
    for (const line of raw.split("\r\n")) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
      // No line starts or ends inside a surrogate pair (U+FFFD would mean a split character).
      expect(line).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
      expect(line).not.toContain("\uFFFD");
    }
    expect(raw).toMatch(/\r\n /);
    expect(unfold(raw)).toContain(`SUMMARY:${title}`);
    expect(unfold(raw)).toContain(`DESCRIPTION:${"é😀".repeat(60)}`);
    const single = unfold(buildIcs({ uid: "long", title, startTime: at(1), endTime: at(1.1) }));
    expect(single).toContain(`SUMMARY:${title}`);
  });

  it("gives a bad, replaced, turned-off or no-longer-approved link the one same 404", async () => {
    const first = mintCalendarFeed(as(BEA)).url;
    const second = mintCalendarFeed(as(BEA)).url;
    expect((await fetchFeed(second)).status).toBe(200);
    const declined = mintCalendarFeed(as(ADMIN)).url;
    db.prepare("delete from user_roles where user_id = ?").run(ADMIN);
    const answers = [
      await calendarFeedResponse(db, "nonsense"),
      await calendarFeedResponse(db, "A".repeat(43) + ".ics"),
      await calendarFeedResponse(db, fileOf(second).replace(".ics", "")),
      await fetchFeed(first),
      await fetchFeed(declined),
    ];
    db.prepare("update profiles set status = 'declined' where id = ?").run(BEA);
    answers.push(await fetchFeed(second));
    db.prepare("update profiles set status = 'approved' where id = ?").run(BEA);
    expect((await fetchFeed(second)).status).toBe(200);
    turnOffCalendarFeed(as(BEA));
    expect(calendarFeedState(as(BEA)).on).toBe(false);
    answers.push(await fetchFeed(second));
    const seen = await Promise.all(answers.map(async (r) => [r.status, await r.text(), [...r.headers].sort().join("|")].join("\n")));
    expect(new Set(seen).size).toBe(1);
    expect(answers[0].status).toBe(404);
    expect(answers[0].headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("answers 503, never an empty calendar, when Cal is down or not set up", async () => {
    const url = mintCalendarFeed(as(BEA)).url;
    calUp = false;
    const down = await fetchFeed(url);
    expect(down.status).toBe(503);
    expect(down.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await down.text()).not.toContain("VCALENDAR");
    vi.stubEnv("CAL_API_KEY", "");
    clearCalCache();
    expect((await fetchFeed(url)).status).toBe(503);
  });

  it("checks the link before it asks Cal", async () => {
    await calendarFeedResponse(db, "A".repeat(43) + ".ics");
    const url = mintCalendarFeed(as(ADMIN)).url;
    db.prepare("delete from user_roles where user_id = ?").run(ADMIN);
    await fetchFeed(url);
    expect(network).not.toHaveBeenCalled();
  });

  it("answers HEAD with the headers only", async () => {
    const res = await calendarFeedResponse(db, fileOf(mintCalendarFeed(as(BEA)).url), true);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/calendar; charset=utf-8");
    expect(await res.text()).toBe("");
  });

  it("goes with the account", () => {
    mintCalendarFeed(as(BEA));
    db.prepare(`delete from "user" where id = ?`).run(BEA);
    expect(db.prepare("select count(*) as n from calendar_feeds").get()).toEqual({ n: 0 });
  });
});

describe("GET /calendar.ics, the public feed (audit A-33)", () => {
  it("holds the listed events from 30 days back, cancelled ones marked; never a members-only, link-only or draft one", async () => {
    upcoming = [...upcoming, event("draft", { title: "Unpublished supper" }), event("call", { title: "Zoom coffee", location: "https://zoom.us/j/5550001111" })];
    setDraft(db, "draft", true);
    const res = await publicCalendarResponse(db);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/calendar; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=300");
    const ics = unfold(await res.text());
    expect(ics).toContain("X-WR-CALNAME:The Women’s Collective\r\n");
    const uids = [...ics.matchAll(/^UID:(.+)@thewomenscollective\.club$/gm)].map((m) => m[1]);
    expect(uids).toEqual(["recent", "public", "call", "off"]);
    expect(ics).toContain("SUMMARY:Cancelled: Cancelled picnic\r\nSTATUS:CANCELLED");
    expect(ics).toContain("URL:https://club.test/events/public");
    // A call's link goes only to people who are on the event, never into a feed anyone can read.
    expect(ics).toContain("LOCATION:Online");
    expect(ics).not.toContain("zoom.us");
    for (const hidden of ["Members’ salon", "Link-only draft", "Unpublished supper", "Long ago"]) expect(ics).not.toContain(hidden);
  });

  it("with Cal down, answers 503 and stores nothing, never an empty calendar that would wipe subscribers' copies", async () => {
    calUp = false;
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await publicCalendarResponse(db);
    expect(res.status).toBe(503);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Retry-After")).toBe("600");
    expect(await res.text()).not.toContain("VCALENDAR");
    error.mockRestore();
  });

  it("behind the site PIN, only the browser that entered it may keep a copy", async () => {
    vi.stubEnv("SITE_PIN", "123456");
    expect((await publicCalendarResponse(db)).headers.get("Cache-Control")).toBe("private, max-age=300");
  });

  it("answers HEAD with the headers only", async () => {
    const res = await publicCalendarResponse(db, true);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/calendar; charset=utf-8");
    expect(await res.text()).toBe("");
  });
});
