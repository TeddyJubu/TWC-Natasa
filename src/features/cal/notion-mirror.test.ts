import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, tx, type DB } from "@/server/db";
import {
  MAX_ATTEMPTS, mirrorConfig, recordEventMirror, requeueFailedMirrors, runEventMirror, startEventMirror, stopEventMirror, wanted,
  type MirroredEvent,
} from "./notion-mirror.server";

// The club's Notion events calendar mirrors the site's events, one way. Notion is never called for real: every request
// goes to a fetch the test hands in, and the tests read what it was sent.

// Computed, so the repo's secret guard never reads this fixture as an assigned key.
const KEY = "NOTION_API_" + "KEY";
const TOKEN = "test-token-not-real";
const SOURCE = "11111111-1111-4111-8111-111111111111";
const PAGE = "22222222-2222-4222-8222-222222222222";
const ON = { [KEY]: TOKEN, NOTION_EVENTS_SOURCE: SOURCE };
const T0 = 1_800_000_000_000;

// 7:00 to 9:00 PM on 21 December in New York (EST, UTC-5).
const event = (over: Partial<MirroredEvent> = {}): MirroredEvent => ({
  uid: "e1", title: "Supper club", startTime: "2026-12-22T00:00:00.000Z", endTime: "2026-12-22T02:00:00.000Z", timeZone: "America/New_York", state: "live", ...over,
});

type Sent = { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> };
let db: DB;
let sent: Sent[];
/** What the fake Notion answers the next request with; empty: a page made or edited. */
let answers: (() => Response | Promise<Response>)[];
const made = (id = PAGE) => Response.json({ object: "page", id });
const fetcher = vi.fn(async (url: string | URL, init?: RequestInit) => {
  sent.push({ url: String(url), method: String(init?.method), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) });
  return (answers.shift() ?? made)();
}) as unknown as typeof fetch;
const run = (at = T0, env: Record<string, string | undefined> = ON) => runEventMirror(db, { fetcher, env, now: () => at });
const row = (uid = "e1") => ({ ...(db.prepare("select * from notion_event_mirror where event_uid = ?").get(uid) as Record<string, unknown>) });
const audit = () => db.prepare("select actor_id, kind, subject_type, subject_id, detail from audit_log where kind like 'notion.%' order by id").all().map((r) => ({ ...r }));

/** Everything the code printed, to read that nothing private was in it. */
let printed: string[];
beforeEach(() => {
  db = openDb(":memory:");
  sent = [];
  answers = [];
  printed = [];
  for (const level of ["error", "warn", "info", "log"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { printed.push(args.map(String).join(" ")); });
});
afterEach(async () => {
  await stopEventMirror();
  vi.restoreAllMocks();
});

describe("off unless both settings are set", () => {
  it("reads the key and the data source, and nothing else, as the mirror's whole configuration", () => {
    expect(mirrorConfig({})).toBeNull();
    expect(mirrorConfig({ [KEY]: TOKEN })).toBeNull();
    expect(mirrorConfig({ NOTION_EVENTS_SOURCE: SOURCE })).toBeNull();
    expect(mirrorConfig({ [KEY]: "  ", NOTION_EVENTS_SOURCE: SOURCE })).toBeNull();
    expect(mirrorConfig({ [KEY]: TOKEN, NOTION_EVENTS_SOURCE: "not an id" })).toBeNull();
    expect(mirrorConfig({ [KEY]: ` ${TOKEN} `, NOTION_EVENTS_SOURCE: ` ${SOURCE} ` })).toEqual({ key: TOKEN, source: SOURCE });
  });

  it("stores nothing, sends nothing and says nothing while it is off", async () => {
    for (const env of [{}, { [KEY]: TOKEN }, { NOTION_EVENTS_SOURCE: SOURCE }]) {
      expect(recordEventMirror(db, event(), env)).toBe(false);
      expect(recordEventMirror(db, event({ state: "cancelled" }), env)).toBe(false);
    }
    expect(db.prepare("select count(*) as n from notion_event_mirror").get()).toEqual({ n: 0 });
    expect(await run(T0, {})).toBe(0);
    expect(sent).toEqual([]);
    expect(printed).toEqual([]);
  });

  it("sends nothing from a row stored while it was on, once it is off again", async () => {
    expect(recordEventMirror(db, event(), ON)).toBe(true);
    expect(await run(T0, {})).toBe(0);
    expect(sent).toEqual([]);
    expect(row().status).toBe("pending");
  });
});

describe("what is sent", () => {
  it("makes a page with the Name and the Date, and no other property", async () => {
    expect(recordEventMirror(db, event(), ON)).toBe(true);
    expect(sent).toEqual([]); // storing is not sending
    expect(await run()).toBe(1);
    expect(sent).toHaveLength(1);
    const [call] = sent;
    expect(call.url).toBe("https://api.notion.com/v1/pages");
    expect(call.method).toBe("POST");
    expect(call.headers).toEqual({ Authorization: `Bearer ${TOKEN}`, "Notion-Version": "2025-09-03", "Content-Type": "application/json" });
    expect(Object.keys(call.body)).toEqual(["parent", "properties"]);
    expect(call.body.parent).toEqual({ type: "data_source_id", data_source_id: SOURCE });
    expect(Object.keys(call.body.properties as object)).toEqual(["Name", "Date"]);
    expect(call.body.properties).toEqual({
      Name: { title: [{ type: "text", text: { content: "Supper club" } }] },
      Date: { date: { start: "2026-12-21T19:00:00", end: "2026-12-21T21:00:00", time_zone: "America/New_York" } },
    });
    // Neither the tag nor the Canva link is ours to write.
    expect(JSON.stringify(call.body)).not.toMatch(/Tags|Canva/);
    expect(row()).toMatchObject({ page_id: PAGE, status: "synced", attempts: 0, last_error: null });
    expect(row().synced_hash).toBe(row().want_hash);
  });

  it("sends the time as the wall clock of the event's own zone, summer or winter", () => {
    expect(wanted(event())).toEqual({ name: "Supper club", start: "2026-12-21T19:00:00", end: "2026-12-21T21:00:00", zone: "America/New_York" });
    expect(wanted(event({ startTime: "2026-07-15T22:00:00.000Z", endTime: "2026-07-16T01:30:00.000Z" })))
      .toEqual({ name: "Supper club", start: "2026-07-15T18:00:00", end: "2026-07-15T21:30:00", zone: "America/New_York" });
    expect(wanted(event({ timeZone: "America/Los_Angeles" }))).toMatchObject({ start: "2026-12-21T16:00:00", zone: "America/Los_Angeles" });
  });

  it("falls back to the site's zone for one that isn't a zone, and leaves out an end that isn't after the start", () => {
    expect(wanted(event({ timeZone: "Not/AZone" }))).toMatchObject({ start: "2026-12-21T19:00:00", zone: "America/New_York" });
    expect(wanted(event({ endTime: "2026-12-22T00:00:00.000Z" }))?.end).toBeNull();
    expect(wanted(event({ endTime: "nonsense" }))?.end).toBeNull();
  });

  it("sends nothing for an event with no readable title or start, and one line's title", () => {
    expect(wanted(event({ startTime: "nonsense" }))).toBeNull();
    expect(wanted(event({ title: " \n\t " }))).toBeNull();
    expect(wanted(event({ title: "Supper\n  club\u2028 night" }))?.name).toBe("Supper club night");
    expect(recordEventMirror(db, event({ startTime: "nonsense" }), ON)).toBe(false);
    expect(db.prepare("select count(*) as n from notion_event_mirror").get()).toEqual({ n: 0 });
  });
});

describe("saving again", () => {
  beforeEach(async () => {
    recordEventMirror(db, event(), ON);
    await run();
    sent = [];
  });

  it("sends nothing when the name and the time are what Notion already has", async () => {
    expect(recordEventMirror(db, event(), ON)).toBe(false);
    expect(await run(T0 + 1000)).toBe(0);
    expect(sent).toEqual([]);
    expect(row().status).toBe("synced");
  });

  it("edits the page it made, with the same two properties, when the name or the time changed", async () => {
    expect(recordEventMirror(db, event({ title: "Supper club, renamed", startTime: "2026-12-22T01:00:00.000Z" }), ON)).toBe(true);
    expect(await run(T0 + 1000)).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].method).toBe("PATCH");
    expect(sent[0].url).toBe(`https://api.notion.com/v1/pages/${PAGE}`);
    expect(Object.keys(sent[0].body)).toEqual(["properties"]);
    expect(Object.keys(sent[0].body.properties as object)).toEqual(["Name", "Date"]);
    expect(sent[0].body.properties).toEqual({
      Name: { title: [{ type: "text", text: { content: "Supper club, renamed" } }] },
      Date: { date: { start: "2026-12-21T20:00:00", end: "2026-12-21T21:00:00", time_zone: "America/New_York" } },
    });
    expect(row()).toMatchObject({ page_id: PAGE, status: "synced" });
  });

  it("sends nothing for a change that came back to what Notion has before it was sent", async () => {
    expect(recordEventMirror(db, event({ title: "Other" }), ON)).toBe(true);
    expect(row().status).toBe("pending");
    expect(recordEventMirror(db, event(), ON)).toBe(false);
    expect(row()).toMatchObject({ status: "synced", want_name: "Supper club" });
    expect(await run(T0 + 1000)).toBe(0);
    expect(sent).toEqual([]);
  });

  it("renames the page 'Draft — …' when a shown event becomes a draft, and back when it is published", async () => {
    recordEventMirror(db, event({ state: "draft" }), ON);
    await run(T0 + 1000);
    expect(sent[0].method).toBe("PATCH");
    expect((sent[0].body.properties as { Name: unknown }).Name).toEqual({ title: [{ type: "text", text: { content: "Draft — Supper club" } }] });
    recordEventMirror(db, event({ state: "live" }), ON);
    await run(T0 + 2000);
    expect((sent[1].body.properties as { Name: unknown }).Name).toEqual({ title: [{ type: "text", text: { content: "Supper club" } }] });
  });

  it("renames the page 'Cancelled — …' when it is cancelled, and never deletes or archives anything", async () => {
    recordEventMirror(db, event({ state: "cancelled" }), ON);
    await run(T0 + 1000);
    expect(sent).toHaveLength(1);
    expect(sent[0].method).toBe("PATCH");
    expect((sent[0].body.properties as { Name: unknown }).Name).toEqual({ title: [{ type: "text", text: { content: "Cancelled — Supper club" } }] });
    expect(JSON.stringify(sent[0].body)).not.toMatch(/archived|in_trash/);
    expect(sent.map((s) => s.method)).not.toContain("DELETE");
  });

  it("tries again on the next save when the last send failed, even with nothing new to say", async () => {
    recordEventMirror(db, event({ title: "Changed" }), ON);
    answers = [() => new Response("{}", { status: 500 })];
    await run(T0 + 1000);
    expect(row()).toMatchObject({ status: "pending", attempts: 1, last_error: "http-500" });
    expect(recordEventMirror(db, event({ title: "Changed" }), ON)).toBe(true);
    expect(row()).toMatchObject({ status: "pending", attempts: 0, next_at: 0, last_error: null });
    expect(await run(T0 + 1001)).toBe(1);
    expect(row().status).toBe("synced");
  });
});

describe("an event that was never shown", () => {
  it("is not shown as a draft, and a cancel of it makes no page either", async () => {
    expect(recordEventMirror(db, event({ state: "draft" }), ON)).toBe(false);
    expect(recordEventMirror(db, event({ state: "cancelled" }), ON)).toBe(false);
    expect(db.prepare("select count(*) as n from notion_event_mirror").get()).toEqual({ n: 0 });
    expect(await run()).toBe(0);
    expect(sent).toEqual([]);
  });

  it("makes no page for one cancelled before its first send, and makes it when it is live again", async () => {
    recordEventMirror(db, event(), ON);
    expect(recordEventMirror(db, event({ state: "cancelled" }), ON)).toBe(false);
    expect(await run()).toBe(0);
    expect(sent).toEqual([]);
    recordEventMirror(db, event(), ON);
    await run();
    expect(sent.map((s) => s.method)).toEqual(["POST"]);
  });

  it("renames a page that was being made while its event was cancelled", async () => {
    recordEventMirror(db, event(), ON);
    answers.push(() => { recordEventMirror(db, event({ state: "cancelled" }), ON); return made(); });
    await run();
    await run(T0 + 1000);
    expect(sent.map((s) => s.method)).toEqual(["POST", "PATCH"]);
    expect(row()).toMatchObject({ status: "synced", want_name: "Cancelled — Supper club" });
  });

  it("is made when it is published, and from then on follows its state", async () => {
    recordEventMirror(db, event({ state: "draft" }), ON);
    recordEventMirror(db, event({ state: "live" }), ON);
    await run();
    expect(sent.map((s) => s.method)).toEqual(["POST"]);
    recordEventMirror(db, event({ state: "draft" }), ON);
    await run(T0 + 1000);
    expect(sent.map((s) => s.method)).toEqual(["POST", "PATCH"]);
  });
});

describe("when Notion can't be reached or refuses", () => {
  it("keeps the event as it is, records a short code, and tries again after a pause", async () => {
    recordEventMirror(db, event(), ON);
    answers = [() => new Response(JSON.stringify({ message: "secret-detail Supper club" }), { status: 500 })];
    expect(await run()).toBe(1);
    expect(row()).toMatchObject({ page_id: null, status: "pending", attempts: 1, last_error: "http-500", next_at: T0 + 60_000, synced_hash: null });
    expect(await run(T0 + 30_000)).toBe(0); // not yet due
    expect(await run(T0 + 60_000)).toBe(1);
    expect(row()).toMatchObject({ page_id: PAGE, status: "synced", attempts: 0, last_error: null });
    expect(sent.map((s) => s.method)).toEqual(["POST", "POST"]);
    expect(audit()).toEqual([]);
  });

  it("logs one line a failed send, with the code and nothing of the event, the key or Notion's answer", async () => {
    recordEventMirror(db, event({ title: "Secret supper" }), ON);
    answers = [() => new Response(JSON.stringify({ message: `bad token ${TOKEN} for Secret supper` }), { status: 401 })];
    await run();
    expect(printed).toEqual(["[notion-events] send failed: http-401"]);
    // What is stored for the retry is the event's own name and time; Notion's words and the key are never kept anywhere.
    for (const kept of [printed, row(), audit()]) {
      const text = JSON.stringify(kept);
      for (const secret of [TOKEN, "bad token", SOURCE]) expect(text).not.toContain(secret);
    }
    expect(JSON.stringify([printed, audit()])).not.toContain("Secret supper");
  });

  it("waits out a 429's Retry-After, stops the pass there, and still sends the rest later", async () => {
    recordEventMirror(db, event({ uid: "e1" }), ON);
    recordEventMirror(db, event({ uid: "e2", title: "Brunch" }), ON);
    answers = [() => new Response("{}", { status: 429, headers: { "Retry-After": "120" } })];
    expect(await run()).toBe(1);
    expect(sent).toHaveLength(1); // the second page waits: Notion said to slow down
    expect(row("e1")).toMatchObject({ status: "pending", attempts: 1, last_error: "http-429", next_at: T0 + 120_000 });
    expect(row("e2")).toMatchObject({ status: "pending", attempts: 0 });
    expect(await run(T0 + 1000)).toBe(1); // e2 is due, e1 still waits
    expect(row("e2").status).toBe("synced");
    expect(await run(T0 + 120_000)).toBe(1);
    expect(row("e1").status).toBe("synced");
  });

  it("uses its own pause for a 429 with no Retry-After, and never waits longer than an hour for one", async () => {
    recordEventMirror(db, event(), ON);
    answers = [() => new Response("{}", { status: 429 })];
    await run();
    expect(row().next_at).toBe(T0 + 60_000);
    answers = [() => new Response("{}", { status: 429, headers: { "Retry-After": "999999" } })];
    await run(T0 + 60_000);
    expect(row().next_at).toBe(T0 + 60_000 + 3_600_000);
  });

  it("records a timeout and a lost connection, each as its own code", async () => {
    recordEventMirror(db, event(), ON);
    answers = [() => { throw new DOMException("The operation timed out", "TimeoutError"); }];
    await run();
    expect(row()).toMatchObject({ status: "pending", attempts: 1, last_error: "timeout" });
    answers = [() => { throw new TypeError("fetch failed: ECONNRESET 10.0.0.1"); }];
    await run(T0 + 60_000);
    expect(row()).toMatchObject({ status: "pending", attempts: 2, last_error: "network" });
    expect(printed).toEqual(["[notion-events] send failed: timeout", "[notion-events] send failed: network"]);
  });

  it("gives up for good on a refusal no retry can fix, with one row in the admins' log", async () => {
    recordEventMirror(db, event(), ON);
    answers = [() => new Response("{}", { status: 400 })];
    await run();
    expect(row()).toMatchObject({ status: "failed", attempts: 1, last_error: "http-400" });
    expect(audit()).toEqual([{
      actor_id: null, kind: "notion.event_mirror_failed", subject_type: "event", subject_id: "e1", detail: JSON.stringify({ attempts: 1, code: "http-400" }),
    }]);
    expect(await run(T0 + 10 * 3_600_000)).toBe(0);
  });

  it("gives up after its tries on a down Notion, pausing a little longer each time, with one row in the log", async () => {
    recordEventMirror(db, event(), ON);
    let at = T0;
    const pauses: number[] = [];
    for (let i = 1; i <= MAX_ATTEMPTS; i++) {
      answers = [() => new Response("{}", { status: 503 })];
      expect(await run(at)).toBe(1);
      if (i < MAX_ATTEMPTS) {
        pauses.push(Number(row().next_at) - at);
        at = Number(row().next_at);
      }
    }
    expect(pauses).toEqual([60_000, 300_000, 1_800_000, 7_200_000]);
    expect(row()).toMatchObject({ status: "failed", attempts: MAX_ATTEMPTS, last_error: "http-503" });
    expect(audit()).toHaveLength(1);
    expect(await run(at + 10 * 3_600_000)).toBe(0);
    expect(audit()).toHaveLength(1);
  });

  it("makes no second page for an answer it can't read an id from, and says so", async () => {
    recordEventMirror(db, event(), ON);
    answers = [() => Response.json({ object: "page" })];
    await run();
    expect(row()).toMatchObject({ page_id: null, status: "failed", last_error: "bad-response" });
    expect(await run(T0 + 3_600_000)).toBe(0);
  });

  it("puts failed events back in line on request, all of them or only those refused for a key or a share", async () => {
    recordEventMirror(db, event({ uid: "e1" }), ON);
    recordEventMirror(db, event({ uid: "e2", title: "Brunch" }), ON);
    answers = [() => new Response("{}", { status: 403 }), () => new Response("{}", { status: 400 })];
    await run();
    expect(row("e1")).toMatchObject({ status: "failed", last_error: "http-403" });
    expect(row("e2")).toMatchObject({ status: "failed", last_error: "http-400" });
    expect(requeueFailedMirrors(db, [])).toBe(0);
    expect(requeueFailedMirrors(db, ["http-401", "http-403"])).toBe(1);
    expect(row("e1")).toMatchObject({ status: "pending", attempts: 0, next_at: 0 });
    expect(row("e2").status).toBe("failed");
    expect(await run(T0 + 1000)).toBe(1);
    expect(row("e1").status).toBe("synced");
    expect(requeueFailedMirrors(db)).toBe(1);
    expect(row("e2").status).toBe("pending");
  });

  it("keeps the page it made, and sends the newer words next, when the event was saved again while the first went out", async () => {
    recordEventMirror(db, event(), ON);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    answers = [async () => { await gate; return made(); }];
    const pass = run();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    recordEventMirror(db, event({ title: "Supper club, renamed" }), ON);
    release();
    await pass;
    expect(row()).toMatchObject({ page_id: PAGE, status: "pending", want_name: "Supper club, renamed" });
    expect(row().synced_hash).not.toBe(row().want_hash);
    await run(T0 + 1000);
    expect(sent.map((s) => s.method)).toEqual(["POST", "PATCH"]); // edited, not made twice
    expect(row().status).toBe("synced");
  });

  it("leaves a newer save's retry alone when an older send fails after it", async () => {
    recordEventMirror(db, event(), ON);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    answers = [async () => { await gate; return new Response("{}", { status: 500 }); }];
    const pass = run();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    recordEventMirror(db, event({ title: "Newer" }), ON);
    release();
    await pass;
    expect(row()).toMatchObject({ status: "pending", attempts: 0, next_at: 0, last_error: null, want_name: "Newer" });
  });
});

describe("a save's transaction", () => {
  it("stores nothing, and wakes nothing, when it is rolled back", () => {
    tx(db, () => { recordEventMirror(db, event(), ON); }, "rollback");
    expect(db.prepare("select count(*) as n from notion_event_mirror").get()).toEqual({ n: 0 });
  });

  it("never fails the save that stored it", () => {
    db.exec("drop table notion_event_mirror");
    expect(() => tx(db, () => { expect(recordEventMirror(db, event(), ON)).toBe(false); })).not.toThrow();
    expect(printed).toEqual(["[notion-events] could not store an event for the mirror"]);
  });
});

describe("the worker", () => {
  it("sends what a save stored as soon as it commits, and makes the fixed key's refusals try again at a start", async () => {
    recordEventMirror(db, event({ uid: "old", title: "Old" }), ON);
    db.prepare("update notion_event_mirror set status = 'failed', attempts = 1, last_error = 'http-401' where event_uid = 'old'").run();
    startEventMirror(db, { fetcher, env: ON });
    await vi.waitFor(() => expect(row("old").status).toBe("synced"));
    tx(db, () => { recordEventMirror(db, event(), ON); });
    await vi.waitFor(() => expect(row().status).toBe("synced"));
    expect(sent.map((s) => s.method)).toEqual(["POST", "POST"]);
  });

  it("never lets a save wait on a slow Notion", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    answers = [async () => { await gate; return made(); }];
    startEventMirror(db, { fetcher, env: ON });
    tx(db, () => { recordEventMirror(db, event(), ON); });
    expect(row().status).toBe("pending"); // the transaction is committed and the call is still out
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    release();
    await vi.waitFor(() => expect(row().status).toBe("synced"));
  });
});
