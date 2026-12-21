// Admin Mail's sync (design TWCN-17 §4, §5, §7): Gmail → site within a run, club mail only, history first and the
// backfill when it has expired, a lost token marked once with one alert to the admins, and no setting at all = nothing kept.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { forgetAccess, quietUntilAt, sealToken, SYNC_UNITS_PER_MINUTE } from "@/server/gmail";
import { FakeGmail, GMAIL_ENV, type FakeMessage } from "@/test/fake-gmail";
import { createAutomation, getAutomation, saveAutomation, setAutomationStatus } from "@/features/automations/automations.server";
import { advanceRuns, topicOf } from "@/features/automations/engine.server";
import type { Graph } from "@/features/automations/graph";
import { mailOverview } from "./mail.server";
import { gmailState, startGmailSync, stopGmailSync, syncGmail } from "./sync.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const AT = "2026-01-01T00:00:00.000Z";
const KEY = Buffer.from(GMAIL_ENV.GMAIL_TOKEN_KEY, "base64");
let db: DB;
let gmail: FakeGmail;
const msg = (id: string, to: string, labels = ["INBOX", "UNREAD"]): FakeMessage => ({ id, labels, headers: { From: "maya@x.test", To: to, Subject: id } });
const cachedIds = () => (db.prepare("select id from gmail_messages order by id").all() as { id: string }[]).map((r) => r.id);

beforeEach(() => {
  db = openDb(":memory:");
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Nat', 'nat@x.test', 1, ?, ?)`).run(ADMIN, AT, AT);
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  for (const [name, value] of Object.entries(GMAIL_ENV)) vi.stubEnv(name, value);
  gmail = new FakeGmail().install();
  forgetAccess();
  db.prepare("insert into gmail_state (id, account, token, connected_at) values (1, ?, ?, ?)").run(GMAIL_ENV.GMAIL_ACCOUNT, sealToken("1//stored", KEY), AT);
});
afterEach(async () => {
  await stopGmailSync();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("syncGmail", () => {
  it("backfills once, then follows history: new club mail in, personal mail never, labels copied, deletions gone", async () => {
    gmail.add(msg("a", "info@thewomenscollective.club"), msg("b", "support@thewomenscollective.club"), msg("p", "club.owner@gmail.test"));
    gmail.historyId = "200";
    await syncGmail(db);
    expect(cachedIds()).toEqual(["a", "b"]);
    expect(gmailState(db)).toMatchObject({ history_id: "200", sync_error: null });

    gmail.add(msg("c", "hello@thewomenscollective.club"), msg("q", "club.owner@gmail.test"));
    gmail.history = [
      { messagesAdded: [{ message: { id: "c" } }, { message: { id: "q" } }] },
      { labelsRemoved: [{ message: { id: "a", labelIds: [] }, labelIds: ["INBOX", "UNREAD"] }] },
      { labelsAdded: [{ message: { id: "p", labelIds: ["STARRED"] }, labelIds: ["STARRED"] }] },
      { messagesDeleted: [{ message: { id: "b" } }] },
    ];
    gmail.historyId = "250";
    gmail.calls = [];
    await syncGmail(db);
    expect(cachedIds()).toEqual(["a", "c"]);
    expect(db.prepare("select unread, inbox from gmail_messages where id = 'a'").get()).toEqual({ unread: 0, inbox: 0 });
    expect(gmailState(db)!.history_id).toBe("250");
    expect(gmail.api()).toEqual(["GET /history", "GET /messages/c", "GET /messages/q"]);
    expect(gmail.calls[0]!.url.searchParams.get("startHistoryId")).toBe("200");
  });

  it("backfills again when Gmail's history has expired", async () => {
    gmail.add(msg("a", "info@thewomenscollective.club"));
    await syncGmail(db);
    gmail.messages.delete("a");
    gmail.add(msg("z", "info@thewomenscollective.club"));
    gmail.history = "expired";
    await syncGmail(db);
    expect(cachedIds()).toEqual(["z"]);
  });

  it("keeps what it had and notes the failure when Gmail doesn't answer", async () => {
    gmail.add(msg("a", "info@thewomenscollective.club"));
    await syncGmail(db);
    vi.spyOn(console, "error").mockImplementation(() => {});
    gmail.fail = (c) => (c.url.hostname === "gmail.googleapis.com" ? new Response("{}", { status: 503 }) : null);
    await syncGmail(db);
    expect(cachedIds()).toEqual(["a"]);
    expect(gmailState(db)!.sync_error).toBe("unavailable");
    expect((await mailOverview({ db, actor: { id: ADMIN, email: "nat@x.test" } }, {})).messages).toHaveLength(1);
  });

  it("marks a revoked token disconnected and alerts the admins once", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    gmail.tokenError = "invalid_grant";
    await syncGmail(db);
    await syncGmail(db);
    expect(gmailState(db)).toMatchObject({ sync_error: "disconnected", alerted: 1 });
    expect(db.prepare("select count(*) as n from outbox where subject = 'Admin Mail: Gmail is disconnected'").get()).toEqual({ n: 1 });
    expect((await mailOverview({ db, actor: { id: ADMIN, email: "nat@x.test" } }, {})).connected).toBe(false);
  });

  it("applies a label change Gmail reports as a delta only, keeping the message's other flags", async () => {
    gmail.add(msg("a", "info@thewomenscollective.club", ["INBOX", "UNREAD"]));
    await syncGmail(db);
    gmail.history = [
      { labelsRemoved: [{ message: { id: "a" }, labelIds: ["INBOX"] }] },
      { labelsAdded: [{ message: { id: "a" }, labelIds: ["STARRED", "TRASH"] }] },
    ];
    await syncGmail(db);
    expect(db.prepare("select unread, inbox, trash, starred from gmail_messages where id = 'a'").get()).toEqual({ unread: 1, inbox: 0, trash: 1, starred: 1 });
    gmail.history = [{ labelsRemoved: [{ message: { id: "a" }, labelIds: ["STARRED"] }] }];
    await syncGmail(db);
    expect(db.prepare("select starred from gmail_messages where id = 'a'").get()).toEqual({ starred: 0 });
  });

  it("a later first copy reads again what it held beyond its reach: still in Gmail, kept with Gmail's flags; gone, dropped", async () => {
    gmail.add({ ...msg("old", "info@thewomenscollective.club"), date: 1_700_000_000_000 }, { ...msg("new", "info@thewomenscollective.club"), date: 1_765_000_000_000 }, { ...msg("gone", "info@thewomenscollective.club"), date: 1_765_000_000_100 });
    await syncGmail(db);
    // Past the window now: Gmail's bounded list no longer has the old one, and the third was deleted.
    gmail.messages.delete("gone");
    gmail.list = (m) => m.id !== "old";
    gmail.messages.get("old")!.labels = ["STARRED"];
    db.prepare("update gmail_state set history_id = null").run();
    await syncGmail(db);
    expect(cachedIds()).toEqual(["new", "old"]);
    expect(db.prepare("select inbox, unread, starred from gmail_messages where id = 'old'").get()).toEqual({ inbox: 0, unread: 0, starred: 1 });
  });

  it("never stores again a held row erased while its refresh waited (an account deleted mid-copy)", async () => {
    gmail.add({ ...msg("old", "info@thewomenscollective.club"), date: 1_700_000_000_000 }, { ...msg("new", "info@thewomenscollective.club"), date: 1_765_000_000_000 });
    await syncGmail(db);
    gmail.list = (m) => m.id !== "old";
    db.prepare("update gmail_state set history_id = null").run();
    gmail.fail = (c) => (c.url.pathname.endsWith("/messages/old") ? FakeGmail.quota403() : null);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await syncGmail(db);
    db.prepare("delete from gmail_messages where id = 'old'").run();
    gmail.fail = null;
    gmail.clock = quietUntilAt();
    await syncGmail(db);
    expect(gmail.api()).toContain("GET /messages/old");
    expect(cachedIds()).toEqual(["new"]);
    expect(gmailState(db)?.history_id).not.toBeNull();
  });

  it("copies Spam and Trash in the first copy, with the star, and never keeps a draft", async () => {
    gmail.add(
      msg("s", "info@thewomenscollective.club", ["SPAM"]), msg("t", "info@thewomenscollective.club", ["TRASH", "STARRED"]),
      msg("d", "info@thewomenscollective.club", ["DRAFT"]), msg("i", "info@thewomenscollective.club", ["INBOX", "STARRED"]),
    );
    await syncGmail(db);
    expect(db.prepare("select id, inbox, spam, trash, starred from gmail_messages order by id").all().map((r) => ({ ...r }))).toEqual([
      { id: "i", inbox: 1, spam: 0, trash: 0, starred: 1 }, { id: "s", inbox: 0, spam: 1, trash: 0, starred: 0 }, { id: "t", inbox: 0, spam: 0, trash: 1, starred: 1 },
    ]);
    gmail.add(msg("d2", "info@thewomenscollective.club", ["DRAFT"]));
    gmail.history = [{ messagesAdded: [{ message: { id: "d2" } }] }];
    await syncGmail(db);
    expect(cachedIds()).toEqual(["i", "s", "t"]);
  });

  it("tries once more with a fresh token when Gmail refuses the one in memory, and marks it disconnected when that fails too", async () => {
    gmail.add(msg("a", "info@thewomenscollective.club"));
    await syncGmail(db);
    const tokens = () => gmail.calls.filter((c) => c.url.hostname === "oauth2.googleapis.com").length;
    const before = tokens();
    let refused = 1;
    gmail.fail = (c) => (c.url.pathname.endsWith("/history") && refused-- > 0 ? new Response("{}", { status: 401 }) : null);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await syncGmail(db);
    expect(tokens()).toBe(before + 1);
    expect(gmailState(db)).toMatchObject({ sync_error: null, alerted: 0 });

    gmail.fail = (c) => (c.url.pathname.endsWith("/history") ? new Response("{}", { status: 401 }) : null);
    await syncGmail(db);
    expect(gmailState(db)).toMatchObject({ sync_error: "disconnected", alerted: 1 });
  });

  it("drops and rebuilds the cache when CLUB_ADDRESSES changes, showing nothing admitted under the old list", async () => {
    gmail.add(msg("a", "info@thewomenscollective.club"), msg("h", "hello@thewomenscollective.club"));
    await syncGmail(db);
    expect(cachedIds()).toEqual(["a", "h"]);
    vi.stubEnv("CLUB_ADDRESSES", "info@thewomenscollective.club");
    const me = { db, actor: { id: ADMIN, email: "nat@x.test" } };
    expect((await mailOverview(me, {})).messages).toEqual([]);
    await syncGmail(db);
    expect(cachedIds()).toEqual(["a"]);
    expect((await mailOverview(me, {})).messages.map((m) => m.id)).toEqual(["a"]);
  });

  it("on Google's quota keeps what it read, never says refused or alerts, and carries on next run from there", async () => {
    const club = Array.from({ length: 30 }, (_, i) => msg(`c${String(i).padStart(2, "0")}`, "info@thewomenscollective.club"));
    gmail.add(...club);
    gmail.historyId = "300";
    let reads = 0;
    gmail.fail = (c) => (/\/messages\/c\d+$/.test(c.url.pathname) && ++reads > 11 ? FakeGmail.quota403() : null);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await syncGmail(db);
    expect(cachedIds()).toHaveLength(11);
    expect(gmailState(db)).toMatchObject({ history_id: null, synced_at: null, sync_error: null, alerted: 0 });
    expect(db.prepare("select count(*) as n from outbox").get()).toEqual({ n: 0 });
    const me = { db, actor: { id: ADMIN, email: "nat@x.test" } };
    expect(await mailOverview(me, {})).toMatchObject({ connected: true, error: null, fetching: { done: 11, total: 30 } });
    expect((await mailOverview(me, {})).messages).toHaveLength(11);
    expect(vi.mocked(console.error).mock.calls.map((c) => String(c[0]))).toContain("[gmail] request failed (status 403, code quota)");

    // Within the quiet, a run asks Google nothing at all.
    gmail.fail = null;
    gmail.calls = [];
    await syncGmail(db);
    expect(gmail.api()).toEqual([]);
    expect(cachedIds()).toHaveLength(11);

    // After it, the run reads only the rest (no new profile or list), and the history id is the one taken first.
    gmail.historyId = "350";
    gmail.clock = quietUntilAt();
    await syncGmail(db);
    expect(gmail.api().filter((c) => c !== "GET /messages/c11" && !/^GET \/messages\/c(1[2-9]|2\d)$/.test(c))).toEqual([]);
    expect(gmail.api()).toHaveLength(19);
    expect(cachedIds()).toEqual(club.map((m) => m.id));
    expect(gmailState(db)).toMatchObject({ history_id: "300", sync_error: null });
    expect((await mailOverview(me, {})).fetching).toBeNull();
  });

  it("drops a partial first copy when CLUB_ADDRESSES changes, showing none of it meanwhile", async () => {
    gmail.add(msg("a", "info@thewomenscollective.club"), msg("h", "hello@thewomenscollective.club"), msg("i", "info@thewomenscollective.club"));
    let reads = 0;
    gmail.fail = (c) => (/\/messages\/\w$/.test(c.url.pathname) && ++reads > 2 ? FakeGmail.quota403() : null);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await syncGmail(db);
    expect(cachedIds()).toEqual(["a", "h"]);
    vi.stubEnv("CLUB_ADDRESSES", "info@thewomenscollective.club");
    const me = { db, actor: { id: ADMIN, email: "nat@x.test" } };
    expect((await mailOverview(me, {})).messages).toEqual([]);
    gmail.fail = null;
    gmail.clock = quietUntilAt();
    await syncGmail(db);
    expect(cachedIds()).toEqual(["a", "i"]);
    expect((await mailOverview(me, {})).messages.map((m) => m.id).sort()).toEqual(["a", "i"]);
  });

  it("waits Retry-After on a 429 the same way, and reads at the sync's pace, never in a burst", async () => {
    gmail.add(...Array.from({ length: 10 }, (_, i) => msg(`c${i}`, "info@thewomenscollective.club")));
    let first = true;
    gmail.fail = (c) => (c.url.pathname.endsWith("/messages/c3") && first ? ((first = false), FakeGmail.tooMany(90)) : null);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const start = gmail.clock;
    await syncGmail(db);
    expect(cachedIds()).toHaveLength(3);
    expect(quietUntilAt()).toBeGreaterThanOrEqual(start + 90_000);
    gmail.clock = quietUntilAt();
    await syncGmail(db);
    expect(cachedIds()).toHaveLength(10);
    expect(Math.max(...gmail.waits)).toBeLessThanOrEqual((20 * 60_000) / SYNC_UNITS_PER_MINUTE);
    expect(gmail.waits.filter((w) => w > 0).length).toBeGreaterThan(5);
  });

  it("catches up history under the same pace: mail already kept isn't read again, and a quota stop loses nothing", async () => {
    gmail.add(msg("a", "info@thewomenscollective.club"));
    gmail.historyId = "200";
    await syncGmail(db);
    const added = Array.from({ length: 12 }, (_, i) => msg(`n${String(i).padStart(2, "0")}`, i % 2 ? "club.owner@gmail.test" : "hello@thewomenscollective.club"));
    gmail.add(...added);
    gmail.history = [{ messagesAdded: [{ message: { id: "a" } }, ...added.map((m) => ({ message: { id: m.id } }))] }];
    gmail.historyId = "260";
    let reads = 0;
    gmail.fail = (c) => (/\/messages\/n\d+$/.test(c.url.pathname) && ++reads > 5 ? FakeGmail.quota403() : null);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await syncGmail(db);
    expect(gmailState(db)).toMatchObject({ history_id: "200", sync_error: null });
    expect(cachedIds()).toEqual(["a", "n00", "n02", "n04"]);
    gmail.fail = null;
    gmail.calls = [];
    gmail.clock = quietUntilAt();
    await syncGmail(db);
    expect(gmail.api().filter((c) => c.startsWith("GET /messages/"))).toEqual(
      ["n01", "n03", "n05", "n06", "n07", "n08", "n09", "n10", "n11"].map((id) => `GET /messages/${id}`));
    expect(cachedIds()).toEqual(["a", "n00", "n02", "n04", "n06", "n08", "n10"]);
    expect(gmailState(db)!.history_id).toBe("260");
  });

  it("does nothing while not connected", async () => {
    db.prepare("delete from gmail_state").run();
    await syncGmail(db);
    expect(gmail.calls).toEqual([]);
  });

  it("starts an email.received automation on a new inbound email in history, and resumes its wait on their reply", async () => {
    const ctx = { db, actor: { id: ADMIN, email: "nat@x.test" } };
    const { id: aid } = createAutomation(ctx, { name: "Reply to teddy" });
    const graph = {
      nodes: [
        { id: "t", kind: "trigger", x: 0, y: 0, config: { trigger: "email.received" } },
        { id: "c", kind: "condition", x: 0, y: 0, config: { field: "sender_email", value: "teddy" } },
        { id: "r1", kind: "reply", x: 0, y: 0, config: { body: "gotcha" } },
        { id: "w", kind: "wait_reply", x: 0, y: 0, config: { amount: 7, unit: "days" } },
        { id: "r2", kind: "reply", x: 0, y: 0, config: { body: "mission accomplished" } },
      ],
      edges: [{ from: "t", port: "next", to: "c" }, { from: "c", port: "yes", to: "r1" }, { from: "r1", port: "next", to: "w" }, { from: "w", port: "next", to: "r2" }],
    } as unknown as Graph;
    saveAutomation(ctx, { id: aid, version: getAutomation(ctx, { id: aid }).version, name: "Reply to teddy", graph });
    setAutomationStatus(ctx, { id: aid, on: true });

    // The first copy is history's starting point, not mail to act on: an old email in it starts nothing.
    gmail.add({ id: "old", threadId: "t-old", labels: ["INBOX"], headers: { From: "teddy@x.test", To: "info@thewomenscollective.club", Subject: "Old" } });
    gmail.historyId = "100";
    await syncGmail(db);
    expect(db.prepare("select count(*) as n from automation_runs").get()).toEqual({ n: 0 });

    // A new email arrives: history reports it, the run starts and its first reply is queued.
    gmail.add({ id: "in1", threadId: "t1", date: 1_765_000_000_000, labels: ["INBOX", "UNREAD"], headers: { From: "Teddy <teddy@x.test>", To: "info@thewomenscollective.club", Subject: "Hello", "Message-ID": "<m1@x.test>" } });
    gmail.history = [{ messagesAdded: [{ message: { id: "in1" } }] }];
    gmail.historyId = "110";
    await syncGmail(db);
    expect(db.prepare("select user_id, email, thread_id, mail_id, status from automation_runs where automation_id = ?").get(aid)).toEqual({ user_id: null, email: "teddy@x.test", thread_id: "t1", mail_id: "in1", status: "waiting" });
    advanceRuns(db, Date.now() + 1000);
    expect(db.prepare("select recipient, subject, body, topic from outbox where kind = 'email'").all().map((r) => ({ ...r }))).toEqual([{ recipient: "teddy@x.test", subject: "Re: Hello", body: "gotcha\n", topic: topicOf(aid) }]);

    // Their reply is in the same conversation: it resumes the wait, never starts a second run.
    gmail.add({ id: "in2", threadId: "t1", date: 1_765_000_100_000, labels: ["INBOX", "UNREAD"], headers: { From: "teddy@x.test", To: "info@thewomenscollective.club", Subject: "Re: Hello", "Message-ID": "<m2@x.test>", References: "<m1@x.test>" } });
    gmail.history = [{ messagesAdded: [{ message: { id: "in2" } }] }];
    gmail.historyId = "120";
    await syncGmail(db);
    expect(db.prepare("select count(*) as n from automation_runs where automation_id = ?").get(aid)).toEqual({ n: 1 });
    advanceRuns(db, Date.now() + 2000);
    expect(db.prepare("select body from outbox where kind = 'email' order by id").all().map((r) => (r as { body: string }).body)).toEqual(["gotcha\n", "mission accomplished\n"]);
  });
});

describe("startGmailSync", () => {
  it("with no Gmail setting at all, drops whatever a past connection kept and starts nothing", async () => {
    db.prepare("insert into gmail_messages (id, thread_id, internal_date, unread, inbox, sent, spam, trash, attachments) values ('a', 't', 1, 0, 1, 0, 0, 0, 0)").run();
    vi.unstubAllEnvs();
    startGmailSync(db);
    expect(gmailState(db)).toBeUndefined();
    expect(cachedIds()).toEqual([]);
    expect(gmail.calls).toEqual([]);
  });

  it("drops the same when only CLUB_ADDRESSES is left", () => {
    vi.unstubAllEnvs();
    vi.stubEnv("CLUB_ADDRESSES", "info@thewomenscollective.club");
    startGmailSync(db);
    expect(gmailState(db)).toBeUndefined();
    expect(gmail.calls).toEqual([]);
  });

  it("with a partial set, keeps the connection (a fix and a restart picks it up) and asks Google nothing", () => {
    vi.stubEnv("GMAIL_TOKEN_KEY", "");
    startGmailSync(db);
    expect(gmailState(db)).toBeDefined();
    expect(gmail.calls).toEqual([]);
  });
});
