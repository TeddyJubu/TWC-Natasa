// The worker that keeps the site and the messages service in step (docs/agents/messages.md, "The site's side"): the
// inactive list, the unread notices told once and acknowledged, the hourly comparison and the guard rails that keep a mistake
// from erasing everyone, and the erasure that follows an account's deletion. Against src/test/fake-messages-service.ts.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { afterAccountDelete } from "@/server/account-delete";
import { erasePerson } from "@/server/erase-person";
import { removeMember } from "@/features/admin/remove.server";
import { setEmailChoice } from "@/server/notify";
import { SECRET, startFakeMessages, type FakeService } from "@/test/fake-messages-service";
import { eraseAtService } from "./erase.server";
import { COMPARE_EVERY_MS, goneFor, inactiveOf, serviceIds, startMessagesSync, stopMessagesSync, syncOnce, tellNotices } from "./sync.server";
import { messageTopic } from "./notices";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// Nia and Noor are members, Gia is on the guest tier, Pen is pending, Ada is an admin, Dot's account was deleted.
const [NIA, NOOR, GIA, PEN, ADA, DOT] = [1, 2, 3, 4, 5, 6].map(id);
let db: DB;
let fake: FakeService;
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const rows = <T,>(sql: string, ...args: (string | number)[]) => db.prepare(sql).all(...args) as T[];
const mail = () => rows<{ recipient: string; subject: string; body: string; topic: string }>("select recipient, subject, body, topic from outbox order by id");
const bell = () => rows<{ user_id: string; kind: string; link: string; ref: string; read_at: number | null }>("select user_id, kind, link, ref, read_at from notifications order by id");
const notice = (n: number, to = NIA, from = NOOR, conversationId = "c-1") => ({ id: n, to, from, conversationId });
let warn: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-messages-sync-")));
  fake = await startFakeMessages();
});
afterAll(async () => { await fake.close(); vi.unstubAllEnvs(); });
beforeEach(() => {
  vi.stubEnv("MESSAGES_URL", fake.url);
  vi.stubEnv("MESSAGES_SECRET", SECRET);
  Object.assign(fake, { calls: [], conversations: {}, unread: {}, ids: [], pageSize: 2, notices: [], messages: {}, inactive: [], acked: [], erased: [], fail: {}, delay: 0, down: false });
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  db = openDb(":memory:");
  const at = new Date().toISOString();
  for (const [who, name, tier, status] of [[NIA, "Nia Okafor", "member", "approved"], [NOOR, "Noor Haddad", "business", "approved"], [GIA, "Gia Rossi", "guest", "approved"], [PEN, "Pen Pending", "member", "pending"], [ADA, "Ada Admin", "member", "pending"]] as const) {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, at, at);
    run("update profiles set status = ?, full_name = ?, neighborhood = 'Greenpoint', tier = ?, directory_visible = 1 where id = ?", status, name, tier, who);
  }
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADA);
});
afterEach(async () => {
  await stopMessagesSync();
  warn.mockRestore();
  vi.unstubAllEnvs();
  vi.stubEnv("DATA_DIR", process.env.DATA_DIR ?? "");
});

describe("the ids and the inactive list", () => {
  it("reads every page of the service's ids, and gives up on a list it can't read whole", async () => {
    fake.ids = [NIA, NOOR, GIA, PEN, ADA];
    expect(await serviceIds()).toEqual([NIA, NOOR, GIA, PEN, ADA]);
    expect(fake.calls.map((c) => c.path)).toEqual(["/internal/users", "/internal/users?after=2", "/internal/users?after=4"]);
    expect(fake.calls.every((c) => c.scope === "site" && c.sub === "site")).toBe(true);
    fake.fail["/internal/users"] = 500;
    await expect(serviceIds()).rejects.toMatchObject({ status: 503 });
  });

  it("sends the accounts the service knows that are not approved members or admins with the feature, whole, only when it changes", async () => {
    fake.ids = [NIA, NOOR, GIA, PEN, ADA, DOT];
    expect(inactiveOf(db, fake.ids)).toEqual([GIA, PEN, DOT].sort());
    await syncOnce(db);
    await syncOnce(db);
    expect(fake.inactive).toEqual([[GIA, PEN, DOT].sort()]);
    // Gia is upgraded: the list that goes next is the whole of it again, without her.
    run("update profiles set tier = 'member' where id = ?", GIA);
    await syncOnce(db);
    expect(fake.inactive.at(-1)).toEqual([PEN, DOT].sort());
    expect(fake.inactive).toHaveLength(2);
    // An admin is in whatever her membership.
    expect(inactiveOf(db, [ADA])).toEqual([]);
  });

  it("does nothing, and asks nothing, while messages are off", async () => {
    vi.stubEnv("MESSAGES_URL", "");
    fake.ids = [NIA];
    fake.notices = [notice(1)];
    await syncOnce(db, { compare: true });
    startMessagesSync(db);
    await stopMessagesSync();
    expect(fake.calls).toEqual([]);
    expect(mail()).toEqual([]);
  });
});

describe("the notices", () => {
  it("tells a reader once, in an email and on her bell, with her writer's first name and a link to the conversation and no words, then acknowledges it", async () => {
    fake.notices = [notice(11)];
    await tellNotices(db);
    const [m] = mail();
    expect(m).toMatchObject({ recipient: `${NIA}@x.test`, subject: "Noor sent you a message", topic: messageTopic("c-1", NOOR) });
    expect(m!.body).toContain("Hi Nia,");
    expect(m!.body).toContain("Noor sent you a private message on The Women's Collective. We don't put what she wrote in an email.");
    expect(m!.body).toMatch(/\/messages\?c=c-1\b/);
    expect(m!.body).not.toContain("Haddad");
    expect(bell()).toEqual([{ user_id: NIA, kind: "message.received", link: "/messages?c=c-1", ref: messageTopic("c-1", NOOR), read_at: null }]);
    expect(fake.acked).toEqual([11]);
    expect(fake.calls.at(-1)).toMatchObject({ method: "POST", path: "/internal/notices/ack", body: { ids: [11] } });
  });

  it("offers her group's one-click unsubscribe, and keeps her choice: with Someone wrote to you off she gets no email, the bell still rings, and it is acknowledged", async () => {
    fake.notices = [notice(1)];
    await tellNotices(db);
    expect(mail()[0]!.body).toContain("(Someone wrote to you)");
    run("delete from outbox");
    setEmailChoice(db, NIA, "messages", "off");
    fake.notices = [notice(2, NIA, NOOR, "c-2")];
    await tellNotices(db);
    expect(mail()).toEqual([]);
    expect(bell().map((b) => b.link)).toEqual(["/messages?c=c-1", "/messages?c=c-2"]);
    expect(fake.acked).toEqual([1, 2]);
  });

  it("moves an unread one up the bell instead of repeating it, and never tells a retry twice", async () => {
    fake.notices = [notice(1)];
    await tellNotices(db, 1_000_000);
    // The acknowledgement was lost and the service sends it again a minute later: no second email, one row.
    await tellNotices(db, 1_060_000);
    expect(mail()).toHaveLength(1);
    expect(bell()).toHaveLength(1);
    // She hadn't read it and Noor wrote again; the next notice comes long after: another email, the same bell row, moved up.
    await tellNotices(db, 2_000_000);
    expect(mail()).toHaveLength(2);
    expect(bell()).toHaveLength(1);
    // A different conversation is its own row.
    fake.notices = [notice(2, NIA, NOOR, "c-2")];
    await tellNotices(db, 3_000_000);
    expect(bell()).toHaveLength(2);
  });

  it("acknowledges a notice for a reader or a writer who is gone and tells no one; skips one that is malformed", async () => {
    fake.notices = [notice(1, DOT), notice(2, NIA, DOT), { id: 3, to: NIA, from: NOOR, conversationId: "../etc" } as never, { id: 4 } as never, null as never];
    await tellNotices(db);
    expect(mail()).toEqual([]);
    expect(fake.acked).toEqual([1, 2]);
  });

  it("leaves a notice it couldn't store unacknowledged, for the next run", async () => {
    run("drop table outbox");
    fake.notices = [notice(1)];
    await tellNotices(db);
    expect(fake.acked).toEqual([]);
    expect(warn.mock.calls.map((c: unknown[]) => String(c[0]))).toEqual(["[messages] a notice could not be stored; it is tried again next minute"]);
  });

  it("is a member's own choice for the bell and the phone, as every notification is, and a pending account is told nothing", async () => {
    fake.notices = [notice(1, PEN)];
    await tellNotices(db);
    expect(mail()).toEqual([]);
    expect(bell()).toEqual([]);
    expect(fake.acked).toEqual([1]);
  });

  it("is one run at a time: a run in step, a failure of one part left to the next minute, and the log line holding a status and nothing else", async () => {
    fake.ids = [NIA];
    fake.notices = [notice(1)];
    fake.fail["/internal/users"] = 502;
    await syncOnce(db);
    // The ids failed; the notices still went.
    expect(fake.acked).toEqual([1]);
    expect(warn.mock.calls.map((c: unknown[]) => String(c[0]))).toEqual(["[messages] GET /internal/users failed: 502"]);
  });
});

describe("the hourly comparison", () => {
  const ids = (n: number, from = 100) => Array.from({ length: n }, (_, i) => id(from + i));
  const hold = (list: string[]) => { for (const who of list) run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'x', ?, 1, 'x', 'x')`, who, `${who}@x.test`); };

  it("has the service erase the accounts this database no longer has, and only them", async () => {
    fake.ids = [NIA, NOOR, DOT];
    await syncOnce(db, { compare: true });
    expect(fake.erased).toEqual([DOT]);
    expect(fake.calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual([`/internal/users/${DOT}`]);
  });

  it("does not run in an ordinary minute", async () => {
    fake.ids = [NIA, DOT];
    await syncOnce(db);
    expect(fake.erased).toEqual([]);
  });

  it("refuses when this database has no accounts at all (a wrong or empty database must never read as everyone gone)", async () => {
    run("delete from profiles");
    run(`delete from "user"`);
    fake.ids = ids(20);
    await syncOnce(db, { compare: true });
    expect(fake.erased).toEqual([]);
    expect(warn.mock.calls.map((c: unknown[]) => String(c[0]))).toContain("[messages] comparison refused: this database has no accounts");
  });

  it("skips, with a log line, when more than 20 percent of the service's ids (and more than 5) would go", () => {
    hold(ids(30));
    // 9 of 39 gone: 23 percent, and more than 5.
    expect(goneFor(db, [...ids(30), ...ids(9, 500)])).toBeNull();
    expect(warn.mock.calls.map((c: unknown[]) => String(c[0]))).toEqual(["[messages] comparison skipped: 9 of 39 ids would be erased"]);
    // Exactly 20 percent (8 of 40) is not more than 20 percent: it goes ahead.
    expect(goneFor(db, [...ids(30), NIA, NOOR, ...ids(8, 500)])).toHaveLength(8);
  });

  it("goes ahead for up to 5, however large their share, and for a small share of a large list", () => {
    // 3 of 4 is 75 percent, but only 3.
    expect(goneFor(db, [NIA, id(900), id(901), id(902)])).toEqual([id(900), id(901), id(902)]);
    // 5 of 10 is half, and exactly 5: not more than 5.
    expect(goneFor(db, [NIA, NOOR, GIA, PEN, ADA, ...ids(5, 800)])).toHaveLength(5);
    hold(ids(40));
    // 6 of 46 is 13 percent.
    expect(goneFor(db, [...ids(40), ...ids(6, 900)])).toHaveLength(6);
    expect(goneFor(db, [])).toEqual([]);
  });

  it("is made once an hour by the worker, with the first an hour after it starts", async () => {
    // The worker's timer is caught, and its minute is fired by hand at the times a test chooses.
    let minute: (() => void) | undefined;
    const real = globalThis.setInterval;
    const spy = vi.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, ms: number) => { if (ms === 60_000) minute = fn; return real(() => undefined, 1_000_000); }) as never);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      fake.ids = [NIA, DOT];
      startMessagesSync(db);
      await vi.waitFor(() => expect(fake.calls.some((c) => c.path === "/internal/notices")).toBe(true), { timeout: 5000 });
      expect(fake.erased).toEqual([]);
      // Half an hour on: a minute that is not the hour's.
      vi.setSystemTime(Date.now() + COMPARE_EVERY_MS / 2);
      minute!();
      await vi.waitFor(() => expect(fake.calls.filter((c) => c.path === "/internal/notices")).toHaveLength(2), { timeout: 5000 });
      expect(fake.erased).toEqual([]);
      vi.setSystemTime(Date.now() + COMPARE_EVERY_MS / 2 + 1000);
      minute!();
      await vi.waitFor(() => expect(fake.erased).toEqual([DOT]), { timeout: 5000 });
    } finally {
      spy.mockRestore();
      await stopMessagesSync();
      vi.useRealTimers();
    }
  });

  it("starts one worker, only while messages are on, that doesn't keep the process alive", async () => {
    const unref = vi.fn();
    const real = globalThis.setInterval;
    const spy = vi.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, ms: number) => { const t = real(fn, ms); const o = t.unref.bind(t); t.unref = () => { unref(); return o(); }; return t; }) as never);
    try {
      startMessagesSync(db);
      startMessagesSync(db);
      expect(spy.mock.calls.filter((c) => c[1] === 60_000)).toHaveLength(1);
      expect(unref).toHaveBeenCalledTimes(1);
      await stopMessagesSync();
      vi.stubEnv("MESSAGES_URL", "");
      startMessagesSync(db);
      expect(spy.mock.calls.filter((c) => c[1] === 60_000)).toHaveLength(1);
    } finally { spy.mockRestore(); }
  });
});

describe("an account's deletion", () => {
  it("asks the service to erase her conversations after Better Auth deletes her, and again for nobody else", async () => {
    afterAccountDelete({ id: NIA, email: `${NIA}@x.test` });
    await vi.waitFor(() => expect(fake.erased).toEqual([NIA]));
    expect(fake.calls.filter((c) => c.method === "DELETE").map((c) => [c.scope, c.path])).toEqual([["site", `/internal/users/${NIA}`]]);
  });

  it("asks it when an admin removes a member, after the removal has gone in", async () => {
    run("update profiles set status = 'approved' where id = ?", NOOR);
    await removeMember({ db, actor: { id: ADA, email: `${ADA}@x.test` } }, { id: NOOR, confirm: true }, async () => 0);
    await vi.waitFor(() => expect(fake.erased).toEqual([NOOR]));
    expect(rows("select 1 from \"user\" where id = ?", NOOR)).toEqual([]);
  });

  it("is best effort: a service that is down, or off, changes nothing about her deletion, and the comparison finishes it", async () => {
    fake.down = true;
    expect(await eraseAtService(NIA)).toBe(false);
    fake.down = false;
    fake.fail["/internal"] = 500;
    expect(await eraseAtService(NIA)).toBe(false);
    fake.fail = {};
    vi.stubEnv("MESSAGES_SECRET", "");
    fake.calls = [];
    expect(await eraseAtService(NIA)).toBe(false);
    expect(fake.calls).toEqual([]);
    vi.stubEnv("MESSAGES_SECRET", SECRET);
    // She is gone here and the service still has her: the next hourly comparison erases her.
    fake.ids = [NIA, DOT];
    await syncOnce(db, { compare: true });
    expect(fake.erased).toEqual([DOT]);
  });

  it("takes back a writer's waiting notices with her account: its email, its summary row and its bell row", () => {
    const topic = messageTopic("c-1", NOOR);
    run("insert into outbox (kind, recipient, subject, body, topic, status, next_at, created_at, updated_at) values ('email', ?, 's', 'b', ?, 'pending', 0, 1, 1)", `${NIA}@x.test`, topic);
    run("insert into outbox (kind, recipient, subject, body, topic, status, next_at, created_at, updated_at) values ('email', ?, 's', 'b', ?, 'pending', 0, 1, 1)", `${NIA}@x.test`, messageTopic("c-2", GIA));
    run("insert into notifications (user_id, kind, link, ref, created_at) values (?, 'message.received', '/messages', ?, 1)", NIA, topic);
    run("insert into notifications (user_id, kind, link, ref, created_at) values (?, 'message.received', '/messages', ?, 1)", NIA, messageTopic("c-2", GIA));
    run("insert into notification_digest (user_id, grp, kind, mode, subject, body, topic, created_at) values (?, 'messages', 'message.received', 'daily', 's', 'b', ?, 1)", NIA, topic);
    erasePerson(db, { userId: NOOR, email: `${NOOR}@x.test` });
    expect(rows<{ topic: string }>("select topic from outbox").map((r) => r.topic)).toEqual([messageTopic("c-2", GIA)]);
    expect(bell().map((b) => b.ref)).toEqual([messageTopic("c-2", GIA)]);
    expect(rows("select 1 from notification_digest")).toEqual([]);
  });
});
