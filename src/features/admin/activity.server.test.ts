// /admin's Activity read (SYE-68): admin only; admin_actions and audit_log in one list, newest first; names resolved
// at read time; searched and paged on the server.
import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "@/server/db";
import { ACTIVITY_PAGE, adminActivity, SYSTEM_ACTOR } from "./activity.server";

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

  it("searches what the admin reads, the actor and the sentence, on the server", () => {
    audit("2026-11-03T10:00:00.000Z", { actor: ADMIN, kind: "member.cohort", subject: { type: "member", id: ROSA }, detail: { from: null, to: "wq12" } });
    audit("2026-11-04T10:00:00.000Z", { actor: null, kind: "outbox.failed", subject: { type: "outbox", id: "1" }, detail: { attempts: 5, code: "send-failed" } });
    expect(lines("queens rosa")).toEqual(["Natasa put Rosa Diaz in the first 12 Western Queens cohort"]);
    expect(lines("the site email")).toEqual([`${SYSTEM_ACTOR} gave up sending an email (send-failed)`]);
    expect(adminActivity(as(ADMIN), { query: "nobody" })).toEqual({ entries: [], total: 0 });
  });

  it("pages by ACTIVITY_PAGE, newest first", () => {
    for (let i = 0; i < ACTIVITY_PAGE + 5; i++) {
      audit(`2026-11-01T10:00:${String(i % 60).padStart(2, "0")}.${String(i).padStart(3, "0")}Z`, { actor: null, kind: "waitlist.purged", detail: { rows: i, events: 1 } });
    }
    const first = adminActivity(as(ADMIN), { query: "", pages: 1 });
    expect([first.entries.length, first.total]).toEqual([ACTIVITY_PAGE, ACTIVITY_PAGE + 5]);
    expect(adminActivity(as(ADMIN), { query: "", pages: 2 }).entries).toHaveLength(ACTIVITY_PAGE + 5);
    expect(() => adminActivity(as(ADMIN), { query: 5 })).toThrow(/Invalid/);
  });
});
