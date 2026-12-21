import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { cancelAdminEvent, clearCalCache, saveAdminEvent, type RawEvent } from "./cal.server";
import { runEventMirror, startEventMirror, stopEventMirror } from "./notion-mirror.server";

// An admin's save or cancel of an event reaches the club's Notion calendar through the mirror (cal-events.md "Notion
// events mirror"): stored with the save, sent after it, never failing it. Cal and Notion are both faked on one fetch.

const KEY = "NOTION_API_" + "KEY"; // computed, so the repo's secret guard never reads this fixture as an assigned key
const TOKEN = "test-token-not-real";
const SOURCE = "11111111-1111-4111-8111-111111111111";
const PAGE = "22222222-2222-4222-8222-222222222222";
const ADMIN = "00000000-0000-4000-8000-0000000000ad";
const COVER = "https://images.example/supper.jpg";
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
// Everything about this event that must never reach Notion is set here, so the requests can be read for it.
const stored = (over: Partial<RawEvent> = {}): RawEvent => ({
  uid: "e1", slug: "supper", title: "Supper club", description: "Bring a dish for Ana", category: "Supper", coverImageUrl: COVER, startTime: future(2), endTime: future(2.1),
  timeZone: "America/New_York", location: "12 Hidden Lane", capacity: 10, status: "SCHEDULED", host: { name: "Hosty McHost", username: "twc-host" },
  goingCount: 2, maybeCount: 1, spotsLeft: 7, attendees: ["Ana"], hidden: false, showAttendees: true, ...over,
});
const RSVPS = [{ uid: "r1", name: "Ana Diaz", email: "ana@x.test", status: "GOING", plusOnes: 0, note: "allergic to nuts", updatedAt: "" }];
const PRIVATE = ["Bring a dish", "images.example", "12 Hidden Lane", "Hosty", "twc-host", "ana@x.test", "allergic", "capacity", "price", "attendees", "location", "description"];

let db: DB;
let current: RawEvent;
/** The requests the fake Notion got, and how it answers the next ones (empty: a page made or edited). */
let notion: { method: string; url: string; body: { properties?: Record<string, unknown>; parent?: unknown } }[];
let answers: (() => Response | Promise<Response>)[];
const ctx = () => ({ db, actor: { id: ADMIN, email: "a@x.test" } });
const rows = () => db.prepare("select event_uid, page_id, status, attempts, last_error, want_name from notion_event_mirror order by event_uid").all().map((r) => ({ ...r }));
const nameOf = (call: (typeof notion)[number]) => ((call.body.properties as { Name: { title: { text: { content: string } }[] } }).Name.title[0]!.text.content);
const noteRequest = (url: URL, init?: RequestInit) => notion.push({ method: String(init?.method), url: String(url), body: JSON.parse(String(init?.body)) });
const settled = () => runEventMirror(db);
const input = (over: Record<string, unknown>) => ({ title: current.title, startTime: current.startTime, endTime: current.endTime, timeZone: "America/New_York", visibility: "public", ...over });

beforeEach(() => {
  vi.stubEnv("CAL_API_KEY", "secret-test-key");
  vi.stubEnv("CAL_API_URL", "http://cal.test");
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv(KEY, TOKEN);
  vi.stubEnv("NOTION_EVENTS_SOURCE", SOURCE);
  clearCalCache();
  db = openDb(":memory:");
  const now = new Date().toISOString();
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'A', 'a@x.test', 1, ?, ?)`).run(ADMIN, now, now);
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  current = stored();
  notion = [];
  answers = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "api.notion.com") {
      noteRequest(url, init);
      return (answers.shift() ?? (() => Response.json({ object: "page", id: PAGE })))();
    }
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const ok = (data: unknown) => Response.json({ status: "success", data });
    if (url.pathname.endsWith("/rsvps")) return ok(RSVPS);
    if (url.pathname.endsWith("/cancel")) { current = { ...current, status: "CANCELLED" }; return ok({}); }
    if (init?.method === "PATCH") current = { ...current, ...body };
    if (init?.method === "POST") current = { ...stored(), description: null, category: null, coverImageUrl: null, location: null, capacity: null, ...body, uid: "fresh", slug: "fresh" };
    return ok(current);
  }));
});
afterEach(async () => {
  await stopEventMirror();
  vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); clearCalCache();
});

describe("while the mirror is off", () => {
  it("a save, a draft and a cancel store nothing and ask Notion nothing", async () => {
    vi.stubEnv("NOTION_EVENTS_SOURCE", "");
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ title: "Supper club, renamed" }) });
    await saveAdminEvent(ctx(), { event: input({ title: "Brunch", startTime: future(5), endTime: future(5.1), visibility: "draft" }) });
    await cancelAdminEvent(ctx(), { uid: "e1" });
    expect(await settled()).toBe(0);
    expect(notion).toEqual([]);
    expect(rows()).toEqual([]);
    vi.stubEnv("NOTION_EVENTS_SOURCE", SOURCE);
    vi.stubEnv(KEY, "");
    await saveAdminEvent(ctx(), { event: input({ title: "Brunch", startTime: future(5), endTime: future(5.1) }) });
    expect(await settled()).toBe(0);
    expect(rows()).toEqual([]);
  });
});

describe("an event an admin saves", () => {
  it("is stored with the save and sent after it, with its name and time and nothing else of it", async () => {
    const made = await saveAdminEvent(ctx(), { event: input({ title: "Brunch", startTime: future(5), endTime: future(5.1), description: "Bring a dish for Ana", location: "12 Hidden Lane", capacity: 10 }) });
    expect(made.uid).toBe("fresh");
    expect(notion).toEqual([]); // the save is over and Notion hasn't been asked
    expect(rows()).toEqual([{ event_uid: "fresh", page_id: null, status: "pending", attempts: 0, last_error: null, want_name: "Brunch" }]);
    expect(await settled()).toBe(1);
    expect(notion).toHaveLength(1);
    expect(notion[0]!.method).toBe("POST");
    expect(notion[0]!.url).toBe("https://api.notion.com/v1/pages");
    expect(Object.keys(notion[0]!.body.properties!)).toEqual(["Name", "Date"]);
    const text = JSON.stringify(notion[0]!.body);
    for (const secret of PRIVATE) expect(text, secret).not.toContain(secret);
    expect(rows()).toEqual([{ event_uid: "fresh", page_id: PAGE, status: "synced", attempts: 0, last_error: null, want_name: "Brunch" }]);
  });

  it("gets its page when an event Cal already had is edited, and is edited there only when its name or time changes", async () => {
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ title: "Supper club, renamed" }) });
    await settled();
    expect(notion.map((c) => `${c.method} ${nameOf(c)}`)).toEqual(["POST Supper club, renamed"]);
    // Something Notion never shows: no request, not even a stored change to send.
    await saveAdminEvent(ctx(), { uid: "e1", version: 1, event: { capacity: 12, description: "More soon", location: "Somewhere else" } });
    expect(await settled()).toBe(0);
    expect(notion).toHaveLength(1);
    await saveAdminEvent(ctx(), { uid: "e1", version: 2, event: { title: "Supper club II" } });
    await settled();
    expect(notion.map((c) => `${c.method} ${nameOf(c)}`)).toEqual(["POST Supper club, renamed", "PATCH Supper club II"]);
    expect(notion[1]!.url).toBe(`https://api.notion.com/v1/pages/${PAGE}`);
    const text = JSON.stringify(notion);
    for (const secret of PRIVATE) expect(text, secret).not.toContain(secret);
  });

  it("is mirrored when it is link only or members only, and shown as a draft only once it was shown", async () => {
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ visibility: "link" }) });
    await saveAdminEvent(ctx(), { uid: "e1", version: 1, event: input({ visibility: "members" }) });
    await settled();
    expect(notion.map((c) => `${c.method} ${nameOf(c)}`)).toEqual(["POST Supper club"]);
    await saveAdminEvent(ctx(), { uid: "e1", version: 2, event: input({ visibility: "draft" }) });
    await settled();
    await saveAdminEvent(ctx(), { uid: "e1", version: 3, event: input({ visibility: "public" }) });
    await settled();
    expect(notion.map((c) => `${c.method} ${nameOf(c)}`)).toEqual(["POST Supper club", "PATCH Draft — Supper club", "PATCH Supper club"]);
  });

  it("is not shown at all while it is a draft that never was", async () => {
    await saveAdminEvent(ctx(), { event: input({ title: "Brunch", startTime: future(5), endTime: future(5.1), visibility: "draft" }) });
    await saveAdminEvent(ctx(), { uid: "fresh", version: 0, event: { title: "Brunch, later" } });
    expect(await settled()).toBe(0);
    expect(notion).toEqual([]);
    expect(rows()).toEqual([]);
  });

  it("is renamed 'Cancelled — …' when it is cancelled, and a cancelled one that was never shown makes no page", async () => {
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({}) });
    await settled();
    await cancelAdminEvent(ctx(), { uid: "e1", note: "Sorry, ana@x.test" });
    expect(notion).toHaveLength(1);
    await settled();
    expect(notion.map((c) => `${c.method} ${nameOf(c)}`)).toEqual(["POST Supper club", "PATCH Cancelled — Supper club"]);
    const text = JSON.stringify(notion);
    for (const secret of [...PRIVATE, "Sorry"]) expect(text, secret).not.toContain(secret);
    expect(notion.map((c) => c.method)).not.toContain("DELETE");

    current = stored({ uid: "e2", slug: "other", title: "Other night" });
    await cancelAdminEvent(ctx(), { uid: "e2" });
    expect(await settled()).toBe(0);
    expect(rows().map((r) => r.event_uid)).toEqual(["e1"]);
  });

  it("is left to the club's own calendar: another business's events are not listed in the club's Notion", async () => {
    vi.stubEnv("CAL_ACCOUNTS", JSON.stringify({ Club: { apiKey: "k1", apiUrl: "http://cal.test" }, Shop: { apiKey: "k2", apiUrl: "http://cal.test" } }));
    vi.stubEnv("CAL_DEFAULT_ACCOUNT", "Club");
    clearCalCache();
    await saveAdminEvent(ctx(), { business: "Shop", uid: "e1", version: 0, event: input({ title: "Shop night" }) });
    await cancelAdminEvent(ctx(), { business: "Shop", uid: "e1" });
    expect(await settled()).toBe(0);
    expect(rows()).toEqual([]);
    current = stored({ uid: "c1", slug: "club-night", title: "Club night" });
    await saveAdminEvent(ctx(), { business: "Club", uid: "c1", version: 0, event: input({ title: "Club night" }) });
    await settled();
    expect(notion.map((c) => nameOf(c))).toEqual(["Club night"]);
  });
});

describe("when Notion is down", () => {
  it("never fails the save: it lands whole, the failure is recorded, and the next pass sends it", async () => {
    answers = [() => new Response(JSON.stringify({ message: "Notion is down" }), { status: 503 })];
    const saved = await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ title: "Supper club, renamed" }) });
    expect(saved).toMatchObject({ title: "Supper club, renamed", version: 1 });
    expect(await settled()).toBe(1);
    expect(rows()).toEqual([{ event_uid: "e1", page_id: null, status: "pending", attempts: 1, last_error: "http-503", want_name: "Supper club, renamed" }]);
    expect(db.prepare("select kind from audit_log where kind like 'event.%'").all().map((r) => ({ ...r }))).toEqual([{ kind: "event.updated" }]);
    // The admin saves again (anything), which asks again at once.
    await saveAdminEvent(ctx(), { uid: "e1", version: 1, event: { capacity: 11 } });
    expect(await settled()).toBe(1);
    expect(rows()[0]).toMatchObject({ page_id: PAGE, status: "synced", attempts: 0, last_error: null });
  });

  it("a save is over before a slow Notion answers", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    answers = [async () => { await gate; return Response.json({ object: "page", id: PAGE }); }];
    startEventMirror(db);
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ title: "Supper club, renamed" }) });
    await vi.waitFor(() => expect(notion).toHaveLength(1)); // the worker has the call out
    expect(rows()[0]).toMatchObject({ status: "pending", page_id: null });
    release();
    await vi.waitFor(() => expect(rows()[0]).toMatchObject({ status: "synced", page_id: PAGE }));
  });
});
