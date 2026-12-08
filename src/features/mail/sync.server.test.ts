// Admin Mail's sync (design TWCN-17 §4, §5, §7): Gmail → site within a run, club mail only, history first and the
// backfill when it has expired, a lost token marked once with one alert to the admins, and no setting at all = nothing kept.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { forgetAccess, sealToken } from "@/server/gmail";
import { FakeGmail, GMAIL_ENV, type FakeMessage } from "@/test/fake-gmail";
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
    expect(db.prepare("select unread, inbox, trash from gmail_messages where id = 'a'").get()).toEqual({ unread: 1, inbox: 0, trash: 1 });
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

  it("does nothing while not connected", async () => {
    db.prepare("delete from gmail_state").run();
    await syncGmail(db);
    expect(gmail.calls).toEqual([]);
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
