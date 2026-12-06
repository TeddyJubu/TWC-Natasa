// Removing an inbox message (audit A-28, task M-9d): confirmed, admin only, logged with ids only.
import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "@/server/db";
import { removeMessage } from "./remove-message.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const MEMBER = "00000000-0000-4000-8000-000000000001";
const AT = "2026-01-01T00:00:00.000Z";
let db: DB;
let rosa: string;
let ana: string;
const as = (id: string) => ({ db, actor: { id, email: `${id}@x.test` } });
const user = (id: string) =>
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, ?, ?)`).run(id, `${id}@x.test`, AT, AT);
const message = (email: string, status = "new") => (db.prepare(
  "insert into inbox_messages (kind, name, email, topic, message, status) values ('contact', 'N', ?, 'Press', 'a private message', ?) returning id",
).get(email, status) as { id: string }).id;
const left = () => (db.prepare("select id from inbox_messages order by id").all() as { id: string }[]).map((m) => m.id).sort();
const audit = () => db.prepare("select actor_id, kind, subject_type, subject_id, detail from audit_log where kind = 'inbox.message-removed'").all();

beforeEach(() => {
  db = openDb(":memory:");
  user(ADMIN);
  user(MEMBER);
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  rosa = message("rosa@x.test");
  ana = message("ana@x.test", "archived");
});

describe("removeMessage", () => {
  it("deletes that message, new or archived, and only it", () => {
    removeMessage(as(ADMIN), { id: rosa, confirm: true });
    expect(left()).toEqual([ana]);
    removeMessage(as(ADMIN), { id: ana, confirm: true });
    expect(left()).toEqual([]);
  });

  it("writes one audit_log row per removal: the admin, the message's id and kind, never its sender or text", () => {
    removeMessage(as(ADMIN), { id: rosa, confirm: true });
    expect(audit()).toEqual([{ actor_id: ADMIN, kind: "inbox.message-removed", subject_type: "inbox_message", subject_id: rosa, detail: JSON.stringify({ kind: "contact" }) }]);
    const all = JSON.stringify(db.prepare("select * from audit_log").all());
    expect(all).not.toContain("rosa@");
    expect(all).not.toContain("private message");
  });

  it("refuses without confirm: true (400), and deletes nothing", () => {
    for (const input of [{ id: rosa }, { id: rosa, confirm: "true" }, null]) {
      expect(() => removeMessage(as(ADMIN), input)).toThrow(expect.objectContaining({ status: 400 }));
    }
    expect(left()).toEqual([rosa, ana].sort());
    expect(audit()).toEqual([]);
  });

  it("answers 404 for a message already gone, and logs nothing", () => {
    removeMessage(as(ADMIN), { id: rosa, confirm: true });
    expect(() => removeMessage(as(ADMIN), { id: rosa, confirm: true })).toThrow(expect.objectContaining({ status: 404 }));
    expect(audit()).toHaveLength(1);
  });

  it("is an admin's only: a member and a visitor are refused, and nothing is deleted", () => {
    expect(() => removeMessage(as(MEMBER), { id: rosa, confirm: true })).toThrow(/only/i);
    expect(() => removeMessage({ db, actor: null }, { id: rosa, confirm: true })).toThrow();
    expect(left()).toEqual([rosa, ana].sort());
  });
});
