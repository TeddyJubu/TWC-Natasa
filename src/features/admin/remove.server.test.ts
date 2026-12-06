// Removing a member (audit A-28, task M-9a): an admin's confirmed command, built on erasePerson, recorded in audit_log.
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { mediaFile, writeMedia } from "@/server/media";
import { TINY } from "@/test/images";
import { ADMIN_NOT_REMOVED, removeMember } from "./remove.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const OTHER_ADMIN = "00000000-0000-4000-8000-00000000000b";
const ROSA = "00000000-0000-4000-8000-000000000001";
const LENA = "00000000-0000-4000-8000-000000000002";
const AT = "2026-01-01T00:00:00.000Z";
let db: DB;
const as = (id: string) => ({ db, actor: { id, email: `${id}@x.test` } });
const run = (sql: string, ...args: (string | number | null)[]) => void db.prepare(sql).run(...args);
const count = (sql: string, ...args: string[]) => (db.prepare(sql).get(...args) as { n: number }).n;
const user = (id: string, email: string) =>
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, ?, ?)`, id, email, AT, AT);
const audit = () => db.prepare("select actor_id, kind, subject_type, subject_id, detail from audit_log where kind = 'member.removed'").all();

beforeAll(() => vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-remove-"))));
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  db = openDb(":memory:");
  user(ADMIN, "admin@x.test");
  user(OTHER_ADMIN, "other@x.test");
  run("insert into user_roles (user_id, role) values (?, 'admin'), (?, 'admin')", ADMIN, OTHER_ADMIN);
  user(ROSA, "rosa@x.test");
  user(LENA, "lena@x.test");
  run("update profiles set status = 'approved' where id in (?, ?)", ROSA, LENA);
  run(`insert into session (id, expiresAt, token, createdAt, updatedAt, userId) values ('s1', ?, 't1', ?, ?, ?)`, "2099-01-01T00:00:00.000Z", AT, AT, ROSA);
  run("insert into applications (email, full_name, user_id) values ('rosa@x.test', 'Rosa', ?)", ROSA);
  run("insert into applications (email, full_name) values ('ROSA@x.test', 'Rosa')");
  run("insert into applications (email, full_name, user_id) values ('lena@x.test', 'Lena', ?)", LENA);
  run("insert into inbox_messages (kind, name, email, topic, message) values ('contact', 'Rosa', 'rosa@x.test', 'Press', 'hi')");
});

describe("removeMember", () => {
  it("erases her account, sessions, profile and everything under her address, and only hers", () => {
    writeMedia("avatars", `${ROSA}/avatar-1.png`, TINY.png);
    removeMember(as(ADMIN), { id: ROSA, confirm: true });
    expect(count(`select count(*) n from "user" where id = ?`, ROSA)).toBe(0);
    expect(count("select count(*) n from session where userId = ?", ROSA)).toBe(0);
    expect(count("select count(*) n from profiles where id = ?", ROSA)).toBe(0);
    expect(count("select count(*) n from applications where lower(email) = 'rosa@x.test'")).toBe(0);
    expect(count("select count(*) n from inbox_messages where email = 'rosa@x.test'")).toBe(0);
    expect(existsSync(mediaFile("avatars", `${ROSA}/avatar-1.png`)!)).toBe(false);
    expect(count("select count(*) n from profiles where id = ?", LENA)).toBe(1);
    expect(count("select count(*) n from applications where user_id = ?", LENA)).toBe(1);
  });

  it("writes one audit_log row in the same transaction: the admin, the kind and her id, never her address", () => {
    removeMember(as(ADMIN), { id: ROSA, confirm: true });
    expect(audit()).toEqual([{ actor_id: ADMIN, kind: "member.removed", subject_type: "member", subject_id: ROSA, detail: "{}" }]);
    expect(JSON.stringify(db.prepare("select * from audit_log").all())).not.toContain("rosa@");
  });

  it("refuses without confirm: true, and removes nothing", () => {
    for (const input of [{ id: ROSA }, { id: ROSA, confirm: "true" }, null]) {
      expect(() => removeMember(as(ADMIN), input)).toThrow();
    }
    expect(count(`select count(*) n from "user" where id = ?`, ROSA)).toBe(1);
    expect(audit()).toEqual([]);
  });

  it("refuses an admin (409) and logs nothing; her role goes first", () => {
    expect(() => removeMember(as(ADMIN), { id: OTHER_ADMIN, confirm: true })).toThrow(expect.objectContaining({ message: ADMIN_NOT_REMOVED, status: 409 }));
    expect(() => removeMember(as(ADMIN), { id: ADMIN, confirm: true })).toThrow(ADMIN_NOT_REMOVED);
    expect(count(`select count(*) n from "user" where id = ?`, OTHER_ADMIN)).toBe(1);
    expect(audit()).toEqual([]);
  });

  it("answers 404 for no such member", () => {
    expect(() => removeMember(as(ADMIN), { id: "00000000-0000-4000-8000-000000000099", confirm: true })).toThrow(expect.objectContaining({ status: 404 }));
    expect(audit()).toEqual([]);
  });

  it("is an admin's only: a member is refused, and removes nothing", () => {
    expect(() => removeMember(as(LENA), { id: ROSA, confirm: true })).toThrow(/only/i);
    expect(count(`select count(*) n from "user" where id = ?`, ROSA)).toBe(1);
  });
});
