// The audit log (migration 0030, audit A-67, task S-16): append-only in the database, written by one helper.
import { describe, expect, it } from "vitest";
import { logAudit } from "./audit-log";
import { openDb } from "./db";

const fresh = () => openDb(":memory:");
const rows = (db: ReturnType<typeof fresh>) => db.prepare("select id, actor_id, kind, subject_type, subject_id, detail from audit_log order by id").all();

describe("audit_log", () => {
  it("takes a row from the helper, with its time, kind, subject and detail", () => {
    const db = fresh();
    const id = logAudit(db, { actor: "admin-1", kind: "member.removed", subject: { type: "member", id: "m-1" }, detail: { reason: "asked", count: 2 } });
    logAudit(db, { actor: null, kind: "outbox.retried" });
    expect(id).toBe(1);
    expect(rows(db)).toEqual([
      { id: 1, actor_id: "admin-1", kind: "member.removed", subject_type: "member", subject_id: "m-1", detail: '{"reason":"asked","count":2}' },
      { id: 2, actor_id: null, kind: "outbox.retried", subject_type: null, subject_id: null, detail: "{}" },
    ]);
    expect((db.prepare("select at from audit_log where id = 1").get() as { at: string }).at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  });

  it("refuses every update and every delete, whatever the column or condition", () => {
    const db = fresh();
    logAudit(db, { actor: "admin-1", kind: "note.added", subject: { type: "member", id: "m-1" } });
    expect(() => db.prepare("update audit_log set kind = 'note.removed' where id = 1").run()).toThrow(/append-only/);
    expect(() => db.prepare("update audit_log set actor_id = null").run()).toThrow(/append-only/);
    expect(() => db.prepare("delete from audit_log where id = 1").run()).toThrow(/append-only/);
    expect(() => db.prepare("delete from audit_log").run()).toThrow(/append-only/);
    expect(() => db.prepare("replace into audit_log (id, kind) values (1, 'note.removed')").run()).toThrow(/append-only/);
    expect(() => db.prepare("insert or replace into audit_log (id, kind) values (1, 'note.removed')").run()).toThrow(/append-only/);
    expect(() => db.prepare("insert into audit_log (id, kind) values (1, 'x') on conflict (id) do update set kind = 'y'").run()).toThrow(/append-only/);
    expect(rows(db)).toMatchObject([{ id: 1, kind: "note.added" }]);
    expect(rows(db)).toHaveLength(1);
  });

  it("keeps a row when the account behind it is deleted: no foreign key to cascade or set null", () => {
    const db = fresh();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('admin-1', 'A', 'a@example.test', 1, '2026-12-05', '2026-12-05')`).run();
    logAudit(db, { actor: "admin-1", kind: "member.approved", subject: { type: "member", id: "m-1" } });
    db.prepare(`delete from "user" where id = 'admin-1'`).run();
    expect(rows(db)).toMatchObject([{ actor_id: "admin-1" }]);
  });

  it("counts detail in characters, as the table does, not in UTF-16 units", () => {
    const db = fresh();
    const detail = { t: "\u{1F600}".repeat(1000) };
    expect(JSON.stringify(detail).length).toBeGreaterThan(2000);
    logAudit(db, { actor: null, kind: "x", detail });
    expect(rows(db)).toHaveLength(1);
  });

  it("the helper refuses a badly shaped entry before writing, and so does the table", () => {
    const db = fresh();
    for (const kind of ["", "Member.Removed", "member removed", "1st", "x".repeat(65)]) expect(() => logAudit(db, { actor: null, kind })).toThrow(/kind/);
    expect(() => logAudit(db, { actor: null, kind: "x", subject: { type: "Member", id: "1" } })).toThrow(/subject/);
    expect(() => logAudit(db, { actor: null, kind: "x", subject: { type: "member", id: "" } })).toThrow(/subject/);
    expect(() => logAudit(db, { actor: null, kind: "x", detail: { long: "y".repeat(2001) } })).toThrow(/detail/);
    expect(() => logAudit(db, { actor: "a".repeat(65), kind: "x" })).toThrow(/actor/);
    expect(() => logAudit(db, { actor: "a\0b", kind: "x" })).toThrow(/actor/);
    expect(() => logAudit(db, { actor: null, kind: "x", subject: { type: "member", id: "m\0" } })).toThrow(/subject/);
    for (const detail of [[1], "x", null]) expect(() => logAudit(db, { actor: null, kind: "x", detail: detail as never })).toThrow(/detail/);
    expect(rows(db)).toEqual([]);
    const insert = (sql: string) => () => db.prepare(sql).run();
    expect(insert("insert into audit_log (kind) values ('Bad Kind')")).toThrow(/CHECK/);
    expect(insert("insert into audit_log (kind, detail) values ('x', 'not json')")).toThrow(/CHECK/);
    expect(insert("insert into audit_log (kind, detail) values ('x', '[1]')")).toThrow(/CHECK/);
    expect(insert("insert into audit_log (kind, subject_type) values ('x', 'member')")).toThrow(/CHECK/);
    expect(insert("insert into audit_log (kind) values ('x' || char(0) || ' BAD')")).toThrow(/CHECK/);
    expect(insert("insert into audit_log (kind, at) values ('x', 'a' || char(0) || 'b')")).toThrow(/CHECK/);
    expect(insert("insert into audit_log (id, kind) values (-1, 'x')")).toThrow(/CHECK/);
    expect(rows(db)).toEqual([]);
    logAudit(db, { actor: null, kind: "x" });
    logAudit(db, { actor: null, kind: "x" });
    expect(insert("insert into audit_log (kind, actor_id) values ('x', 'a' || char(0))")).toThrow(/CHECK/);
    expect(insert("insert into audit_log (kind, subject_type, subject_id) values ('x', 'member', 'm' || char(0))")).toThrow(/CHECK/);
  });
});
