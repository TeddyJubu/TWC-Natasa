// /admin's Activity read (SYE-68): admin only; admin_actions and audit_log in one list, newest first; names resolved
// at read time; searched and paged on the server.
import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "@/server/db";
import { ACTIVITY_MAX_PAGES, ACTIVITY_PAGE, adminActivity, SYSTEM_ACTOR } from "./activity.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ROSA = "00000000-0000-4000-8000-000000000001";
const AT = "2026-01-01T00:00:00.000Z";
let db: DB;
const as = (id: string) => ({ db, actor: { id, email: `${id}@x.test` } });
const user = (id: string, name: string) => {
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`).run(id, name, `${id}@x.test`, AT, AT);
  db.prepare("update profiles set full_name = ? where id = ?").run(name, id);
};
/** One audit_log row at a given time (logAudit stamps "now"; the table takes an explicit time on insert). */
const audit = (at: string, e: { actor: string | null; kind: string; subject?: { type: string; id: string }; detail?: Record<string, unknown> }) =>
  db.prepare("insert into audit_log (at, actor_id, kind, subject_type, subject_id, detail) values (?, ?, ?, ?, ?, ?)")
    .run(at, e.actor, e.kind, e.subject?.type ?? null, e.subject?.id ?? null, JSON.stringify(e.detail ?? {}));
const lines = (query = "", pages = 1) => adminActivity(as(ADMIN), { query, pages }).entries.map((e) => `${e.actor} ${e.text}`);

beforeEach(() => {
  db = openDb(":memory:");
  user(ADMIN, "Natasa");
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  user(ROSA, "Rosa Diaz");
});

describe("adminActivity", () => {
  it("calls whoever acted and has gone a removed account, since a member's own doings are here too", () => {
    audit(AT, { actor: "gone", kind: "ai.draft", detail: {} });
    expect(lines()[0]).toMatch(/^A removed account /);
  });

  it("is admin only", () => {
    expect(() => adminActivity(as(ROSA))).toThrow(expect.objectContaining({ status: 403 }));
  });

  it("merges admin_actions and audit_log, newest first, with the actor, the member and the site's own jobs", () => {
    db.prepare("insert into admin_actions (actor_id, action, member_id, detail, created_at) values (?, 'neighborhood', ?, 'Astoria', '2026-11-02T10:00:00.000Z')").run(ADMIN, ROSA);
    audit("2026-11-03T10:00:00.000Z", { actor: ADMIN, kind: "member.cohort", subject: { type: "member", id: ROSA }, detail: { from: null, to: "nb50" } });
    audit("2026-11-01T10:00:00.000Z", { actor: null, kind: "account.unverified_purged", detail: { accounts: 2 } });
    expect(lines()).toEqual([
      "Natasa put Rosa Diaz in the North Brooklyn Founding 50 cohort",
      "Natasa set Rosa Diaz’s neighborhood to Astoria",
      `${SYSTEM_ACTOR} removed 2 accounts never confirmed in 30 days`,
    ]);
    expect(adminActivity(as(ADMIN)).entries[0]!.at).toBe("2026-11-03T10:00:00.000Z");
  });

  it("resolves names when read: a renamed member by her name now, a deleted account as a removed account", () => {
    audit("2026-11-03T10:00:00.000Z", { actor: ADMIN, kind: "member.nonprofit-verified", subject: { type: "member", id: ROSA } });
    db.prepare("update profiles set full_name = 'Rosa D. Ruiz' where id = ?").run(ROSA);
    expect(lines()).toEqual(["Natasa verified Rosa D. Ruiz’s nonprofit status"]);
    db.prepare(`delete from "user" where id = ?`).run(ROSA);
    expect(lines()).toEqual(["Natasa verified a removed account’s nonprofit status"]);
  });

  it("names the imported record a photo was put on, while the record is there", () => {
    db.prepare("insert into legacy_members (legacy_id, email, full_name) values ('L1', 'old@x.test', 'Olga Old')").run();
    audit("2026-11-03T10:00:00.000Z", { actor: ADMIN, kind: "import.photo_set", subject: { type: "legacy_member", id: "L1" }, detail: { replaced: false } });
    expect(lines("olga")).toEqual(["Natasa added a photo for Olga Old, who hadn’t signed up yet"]);
    db.prepare("delete from legacy_members").run();
    expect(lines()).toEqual(["Natasa added a photo for an imported member, who hadn’t signed up yet"]);
  });

  it("searches what the admin reads, the actor and the sentence, on the server", () => {
    audit("2026-11-03T10:00:00.000Z", { actor: ADMIN, kind: "member.cohort", subject: { type: "member", id: ROSA }, detail: { from: null, to: "wq12" } });
    audit("2026-11-04T10:00:00.000Z", { actor: null, kind: "outbox.failed", subject: { type: "outbox", id: "1" }, detail: { attempts: 5, code: "send-failed" } });
    expect(lines("queens rosa")).toEqual(["Natasa put Rosa Diaz in the first 12 Western Queens cohort"]);
    expect(lines("the site email")).toEqual([`${SYSTEM_ACTOR} gave up sending a queued email or newsletter change (send-failed)`]);
    expect(adminActivity(as(ADMIN), { query: "nobody" })).toEqual({ entries: [], more: false });
  });

  it("names an outbox failure by its delivery's kind, read from the outbox row", () => {
    const at = Date.parse(AT);
    const row = db.prepare("insert into outbox (kind, recipient, subject, body, status, created_at, updated_at, next_at) values ('newsletter', 'a@x.test', 'Hi', 'Hi', 'failed', ?, ?, ?)").run(at, at, at);
    audit("2026-11-04T10:00:00.000Z", { actor: null, kind: "outbox.failed", subject: { type: "outbox", id: String(row.lastInsertRowid) }, detail: { attempts: 5, code: "http-500" } });
    expect(lines("newsletter")).toEqual([`${SYSTEM_ACTOR} gave up sending a newsletter sign-up (http-500)`]);
    db.prepare("delete from outbox where id = ?").run(row.lastInsertRowid);
    const later = Date.parse("2026-11-05T10:00:00.000Z");
    db.prepare("insert into outbox (id, kind, recipient, subject, body, status, created_at, updated_at, next_at) values (?, 'unsubscribe', 'b@x.test', 'Hi', 'Hi', 'erase_queued', ?, ?, ?)").run(row.lastInsertRowid, later, later, later);
    expect(lines("the site")).toEqual([`${SYSTEM_ACTOR} gave up sending a queued email or newsletter change (http-500)`]);
  });

  it("names an application by her account's current name once one is linked", () => {
    db.prepare("insert into applications (id, full_name, email, user_id) values ('app1', 'Rosa Old', ?, ?)").run(`${ROSA}@x.test`, ROSA);
    db.prepare("insert into admin_actions (actor_id, action, application_id, detail, created_at) values (?, 'approved', 'app1', '', ?)").run(ADMIN, AT);
    expect(lines()).toEqual(["Natasa approved Rosa Diaz’s application"]);
  });

  it("pages by ACTIVITY_PAGE, newest first, and says whether older rows remain", () => {
    for (let i = 0; i < ACTIVITY_PAGE + 5; i++) {
      audit(`2026-11-01T10:${String(i).padStart(2, "0")}:00.000Z`, { actor: null, kind: "waitlist.purged", detail: { rows: i, events: 1 } });
    }
    const first = adminActivity(as(ADMIN), { query: "", pages: 1 });
    expect([first.entries.length, first.more]).toEqual([ACTIVITY_PAGE, true]);
    expect(first.entries[0]!.text).toBe(`cleared ${ACTIVITY_PAGE + 4} waitlist places from 1 past event`);
    expect(first.entries.at(-1)!.text).toBe("cleared 5 waitlist places from 1 past event");
    const both = adminActivity(as(ADMIN), { query: "", pages: 2 });
    expect([both.entries.length, both.more, both.entries.at(-1)!.text]).toEqual([ACTIVITY_PAGE + 5, false, "cleared 0 waitlist places from 1 past event"]);
    const searched = adminActivity(as(ADMIN), { query: "waitlist", pages: 1 });
    expect([searched.entries.length, searched.more]).toEqual([ACTIVITY_PAGE, true]);
    expect(adminActivity(as(ADMIN), { query: "", pages: ACTIVITY_MAX_PAGES + 5 }).entries).toHaveLength(ACTIVITY_PAGE + 5);
    expect(() => adminActivity(as(ADMIN), { query: 5 })).toThrow(/Invalid/);
  });
});
