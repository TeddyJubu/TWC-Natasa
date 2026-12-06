// Erasing a person from Cal, and old waitlists (audit A-22, task E-18; owner's answer to question 36): her upcoming
// answers become "can't go" on every calendar, and a waitlist goes 30 days after its event. Every Cal call is a fake.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { clearCalCache, eraseFromCal, purgeOldWaitlists, WAITLIST_KEEP_DAYS, type RawEvent } from "./cal.server";

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const event = (uid: string, over: Partial<RawEvent> = {}): RawEvent => ({
  uid, slug: uid, title: `Event ${uid}`, description: null, category: null, coverImageUrl: null, startTime: at(2), endTime: at(3),
  timeZone: "America/New_York", location: null, capacity: null, status: "SCHEDULED", host: { name: "Host", username: "twc" },
  goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [], ...over,
});
type Call = { url: URL; method: string; body: unknown };
type Answer = { email: string; name: string; status: string; plusOnes: number; note: string | null };
let calls: Call[] = [];
let events: RawEvent[] = [];
let answers: Record<string, Answer[]> = {};
let down = false;
let postsLeft = Infinity;
let endless = false;
let byHost: Record<string, RawEvent[]> | null = null;
const ok = (data: unknown) => Response.json({ status: "success", data });

beforeEach(() => {
  calls = [];
  events = [];
  answers = {};
  down = false;
  postsLeft = Infinity;
  endless = false;
  byHost = null;
  vi.stubEnv("CAL_API_KEY", "secret-test-key");
  vi.stubEnv("CAL_API_URL", "http://cal.test");
  vi.stubEnv("CAL_WEB_URL", "https://cal.example");
  vi.stubEnv("CAL_WEB_PRIVATE_URL", "http://cal-web.test");
  clearCalCache();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
    const c = { url: new URL(String(input)), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    if (down) return new Response("down", { status: 502 });
    if (c.url.pathname.endsWith("/me")) return ok({ username: "twc", name: "TWC" });
    const rsvps = /\/community-events\/([^/]+)\/rsvps$/.exec(c.url.pathname);
    if (rsvps && c.method === "POST" && postsLeft-- <= 0) return new Response("down", { status: 502 });
    if (rsvps) return c.method === "POST" ? ok({ uid: "r1", ...(c.body as object) }) : ok((answers[rsvps[1]] ?? []).map((a, n) => ({ uid: `r${n}`, createdAt: "", updatedAt: "", ...a })));
    const one = /\/community-events\/([^/]+)$/.exec(c.url.pathname);
    if (one) {
      const found = events.find((e) => e.uid === decodeURIComponent(one[1]));
      return found ? ok(found) : Response.json({ status: "error", error: { message: "Not found" } }, { status: 404 });
    }
    const period = c.url.searchParams.get("period");
    if (endless) return ok(Array.from({ length: 100 }, (_, n) => event(`e${c.url.searchParams.get("skip")}-${n}`)));
    const list = byHost ? byHost[c.url.host] ?? [] : events;
    return ok(period === "upcoming" ? list.filter((e) => Date.parse(e.endTime) > Date.now()) : period === "past" ? list.filter((e) => Date.parse(e.endTime) <= Date.now()) : []);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  clearCalCache();
});
const posted = () => calls.filter((c) => c.method === "POST").map((c) => [c.url.pathname.split("/").at(-2), c.body]);

describe("eraseFromCal", () => {
  it("turns her upcoming answers into can't go with no guests, on her own row only, keeping her name", async () => {
    const db = openDb(":memory:");
    events = [event("supper"), event("walk"), event("talk"), event("gone", { status: "CANCELLED" })];
    answers = {
      supper: [{ email: "Rosa@X.test", name: "Rosa D", status: "GOING", plusOnes: 2, note: "veg" }, { email: "bea@x.test", name: "Bea", status: "GOING", plusOnes: 0, note: null }],
      walk: [{ email: "rosa@x.test", name: "Rosa", status: "MAYBE", plusOnes: 0, note: null }],
      talk: [{ email: "rosa@x.test", name: "Rosa", status: "NOT_GOING", plusOnes: 0, note: null }],
      gone: [{ email: "rosa@x.test", name: "Rosa", status: "GOING", plusOnes: 0, note: null }],
    };
    expect(await eraseFromCal(db, " ROSA@x.test ")).toBe(2);
    expect(posted()).toEqual([
      ["supper", { name: "Rosa D", email: "Rosa@X.test", status: "NOT_GOING", plusOnes: 0 }],
      ["walk", { name: "Rosa", email: "rosa@x.test", status: "NOT_GOING", plusOnes: 0 }],
    ]);
  });

  it("throws when Cal can't be read, so an erasure never runs half-way", async () => {
    events = [event("supper")];
    down = true;
    await expect(eraseFromCal(openDb(":memory:"), "rosa@x.test")).rejects.toBeTruthy();
  });

  it("reads every calendar before writing, so one that can't be read changes nothing on the others", async () => {
    vi.stubEnv("CAL_API_KEY", "");
    vi.stubEnv("CAL_ACCOUNTS", JSON.stringify({ Club: { apiKey: "k1", apiUrl: "http://club.test" }, Shop: { apiKey: "k2", apiUrl: "http://shop.test" } }));
    vi.stubEnv("CAL_DEFAULT_ACCOUNT", "Club");
    clearCalCache();
    byHost = { "club.test": [event("supper")], "shop.test": [event("fair")] };
    answers = { supper: [{ email: "rosa@x.test", name: "Rosa", status: "GOING", plusOnes: 0, note: null }], fair: [{ email: "rosa@x.test", name: "Rosa", status: "MAYBE", plusOnes: 0, note: null }] };
    expect(await eraseFromCal(openDb(":memory:"), "rosa@x.test")).toBe(2);
    expect(calls.filter((c) => c.method === "POST").map((c) => [c.url.host, c.url.pathname.split("/").at(-2)])).toEqual([["club.test", "supper"], ["shop.test", "fair"]]);

    calls = [];
    clearCalCache();
    byHost = { "club.test": [event("supper")] };
    vi.stubEnv("CAL_ACCOUNTS", JSON.stringify({ Club: { apiKey: "k1", apiUrl: "http://club.test" }, Shop: { apiKey: "k2", apiUrl: "http://down.test" } }));
    clearCalCache();
    const fetchOk = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) =>
      new URL(String(input)).host === "down.test" ? new Response("down", { status: 502 }) : fetchOk(input, init)));
    await expect(eraseFromCal(openDb(":memory:"), "rosa@x.test")).rejects.toBeTruthy();
    expect(posted()).toEqual([]);
  });

  it("refuses, with nothing written, when a calendar's list is cut short", async () => {
    endless = true;
    await expect(eraseFromCal(openDb(":memory:"), "rosa@x.test")).rejects.toMatchObject({ status: 503 });
    expect(posted()).toEqual([]);
  });

  it("a write that fails after others landed throws; the next try skips what changed and finishes", async () => {
    events = [event("supper"), event("walk")];
    answers = { supper: [{ email: "rosa@x.test", name: "Rosa", status: "GOING", plusOnes: 0, note: null }], walk: [{ email: "rosa@x.test", name: "Rosa", status: "GOING", plusOnes: 0, note: null }] };
    postsLeft = 1;
    await expect(eraseFromCal(openDb(":memory:"), "rosa@x.test")).rejects.toBeTruthy();
    answers.supper[0].status = "NOT_GOING";
    postsLeft = Infinity;
    calls = [];
    clearCalCache();
    expect(await eraseFromCal(openDb(":memory:"), "rosa@x.test")).toBe(1);
    expect(posted().map(([uid]) => uid)).toEqual(["walk"]);
  });

  it("does nothing, and asks nothing, where Cal isn't set up", async () => {
    vi.stubEnv("CAL_API_KEY", "");
    expect(await eraseFromCal(openDb(":memory:"), "rosa@x.test")).toBe(0);
    expect(calls).toEqual([]);
  });
});

describe("purgeOldWaitlists", () => {
  const seed = (db: DB, uid: string, email: string, createdDaysAgo: number) =>
    db.prepare("insert into event_waitlist (event_uid, email, name, created_at) values (?, ?, 'X', ?)").run(uid, email, at(-createdDaysAgo));
  const left = (db: DB) => (db.prepare("select event_uid, email from event_waitlist order by id").all() as object[]).map((r) => ({ ...r }));

  it("deletes the waitlists of events over for more than the limit, or gone from Cal, and keeps the rest", async () => {
    const db = openDb(":memory:");
    events = [
      event("old", { startTime: at(-WAITLIST_KEEP_DAYS - 11), endTime: at(-WAITLIST_KEEP_DAYS - 10) }),
      event("recent", { startTime: at(-11), endTime: at(-10) }),
      event("long-ahead", { startTime: at(60), endTime: at(61) }),
    ];
    seed(db, "old", "a@x.test", 50);
    seed(db, "old", "b@x.test", 40);
    seed(db, "recent", "c@x.test", 45);
    seed(db, "long-ahead", "d@x.test", 45);
    seed(db, "deleted", "e@x.test", 45);
    seed(db, "fresh", "f@x.test", 2);
    expect(await purgeOldWaitlists(db)).toBe(3);
    expect(left(db)).toEqual([{ event_uid: "recent", email: "c@x.test" }, { event_uid: "long-ahead", email: "d@x.test" }, { event_uid: "fresh", email: "f@x.test" }]);
    // Only rows older than the limit are candidates: the fresh one was never read.
    expect(calls.some((c) => c.url.pathname.endsWith("/fresh"))).toBe(false);
    expect(db.prepare("select kind, detail from audit_log").all().map((r) => ({ ...(r as object) }))).toEqual([
      { kind: "waitlist.purged", detail: JSON.stringify({ rows: 3, events: 2 }) },
    ]);
  });

  it("keeps everything when Cal can't be read, until a later run", async () => {
    const db = openDb(":memory:");
    seed(db, "old", "a@x.test", 50);
    down = true;
    expect(await purgeOldWaitlists(db)).toBe(0);
    expect(left(db)).toHaveLength(1);
  });
});
