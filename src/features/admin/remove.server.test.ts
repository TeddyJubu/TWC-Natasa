// Removing a member (audit A-28, task M-9a): an admin's confirmed command, built on erasePerson, recorded in audit_log.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { mediaFile, writeMedia } from "@/server/media";
import { TINY } from "@/test/images";
import { adminMembers } from "./admin.server";
import { ADMIN_NOT_REMOVED, CAL_NOT_REACHED, removeMember } from "./remove.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const OTHER_ADMIN = "00000000-0000-4000-8000-00000000000b";
const ROSA = "00000000-0000-4000-8000-000000000001";
const LENA = "00000000-0000-4000-8000-000000000002";
const MALLORY = "00000000-0000-4000-8000-000000000003";
const AT = "2026-01-01T00:00:00.000Z";
let db: DB;
let cal: ReturnType<typeof vi.fn<(db: DB, email: string) => Promise<number>>>;
const as = (id: string) => ({ db, actor: { id, email: `${id}@x.test` } });
const remove = (who: string, input: unknown) => removeMember(as(who), input, cal);
const run = (sql: string, ...args: (string | number | null)[]) => void db.prepare(sql).run(...args);
const count = (sql: string, ...args: string[]) => (db.prepare(sql).get(...args) as { n: number }).n;
const user = (id: string, email: string, verified = 1) =>
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, ?, ?, ?)`, id, email, verified, AT, AT);
const exists = (id: string) => count(`select count(*) n from "user" where id = ?`, id) === 1;
const audit = () => db.prepare("select actor_id, kind, subject_type, subject_id, detail from audit_log where kind = 'member.removed'").all();

beforeAll(() => vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-remove-"))));
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  cal = vi.fn(async () => 0);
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
  it("cancels her Cal answers, then erases her account, sessions, profile, uploads and everything under her address, and only hers", async () => {
    writeMedia("avatars", `${ROSA}/avatar-1.png`, TINY.png);
    // One an admin put on her imported record, not claimed yet (0074), and another's.
    for (const [old, email] of [["old-rosa", "rosa@x.test"], ["old-mia", "mia@x.test"]]) {
      run("insert into legacy_members (legacy_id, email, photo_path) values (?, ?, ?)", old, email, `waiting-${old}/avatar-1.png`);
      writeMedia("avatars", `waiting-${old}/avatar-1.png`, TINY.png);
    }
    await remove(ADMIN, { id: ROSA, confirm: true });
    expect(["old-rosa", "old-mia"].map((old) => existsSync(mediaFile("avatars", `waiting-${old}/avatar-1.png`)!))).toEqual([false, true]);
    expect(cal).toHaveBeenCalledWith(db, "rosa@x.test");
    expect(exists(ROSA)).toBe(false);
    expect(count("select count(*) n from session where userId = ?", ROSA)).toBe(0);
    expect(count("select count(*) n from profiles where id = ?", ROSA)).toBe(0);
    expect(count("select count(*) n from applications where lower(email) = 'rosa@x.test'")).toBe(0);
    expect(count("select count(*) n from inbox_messages where email = 'rosa@x.test'")).toBe(0);
    expect(existsSync(mediaFile("avatars", `${ROSA}/avatar-1.png`)!)).toBe(false);
    expect(count("select count(*) n from profiles where id = ?", LENA)).toBe(1);
    expect(count("select count(*) n from applications where user_id = ?", LENA)).toBe(1);
  });

  it("writes one audit_log row: the admin, the kind and her id, never her address", async () => {
    await remove(ADMIN, { id: ROSA, confirm: true });
    expect(audit()).toEqual([{ actor_id: ADMIN, kind: "member.removed", subject_type: "member", subject_id: ROSA, detail: "{}" }]);
    expect(JSON.stringify(db.prepare("select * from audit_log").all())).not.toContain("rosa@");
  });

  it("writes the log row in the removal's transaction: an erase that fails leaves her and no log row", async () => {
    run("create trigger refuse_delete before delete on profiles begin select raise(abort, 'no'); end");
    await expect(remove(ADMIN, { id: ROSA, confirm: true })).rejects.toThrow();
    expect(exists(ROSA)).toBe(true);
    expect(count("select count(*) n from applications where lower(email) = 'rosa@x.test'")).toBe(2);
    expect(audit()).toEqual([]);
  });

  it("removes nothing when Cal can't be reached (503), so a retry starts over", async () => {
    cal.mockRejectedValueOnce(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(remove(ADMIN, { id: ROSA, confirm: true })).rejects.toMatchObject({ message: CAL_NOT_REACHED, status: 503, code: "CAL_UNAVAILABLE" });
    expect(exists(ROSA)).toBe(true);
    expect(audit()).toEqual([]);
    // She was signed out first, and that is on the record.
    expect(count("select count(*) n from session where userId = ?", ROSA)).toBe(0);
    expect(db.prepare("select actor_id, kind, subject_id, detail from audit_log where kind = 'member.signed-out'").all())
      .toEqual([{ actor_id: ADMIN, kind: "member.signed-out", subject_id: ROSA, detail: JSON.stringify({ for: "removal" }) }]);
  });

  it("an unconfirmed account loses only what it holds: the records under the address it claims, and Cal, stay", async () => {
    user(MALLORY, "rosa-real@x.test", 0);
    run("insert into applications (email, full_name) values ('rosa-real@x.test', 'Rosa Real')");
    run("insert into legacy_members (legacy_id, email, full_name) values ('L1', 'rosa-real@x.test', 'Rosa Real')");
    run("insert into newsletter_subscribers (email, source, consent) values ('rosa-real@x.test', 'website', 1)");
    await remove(ADMIN, { id: MALLORY, confirm: true });
    expect(exists(MALLORY)).toBe(false);
    expect(cal).not.toHaveBeenCalled();
    expect(count("select count(*) n from applications where email = 'rosa-real@x.test'")).toBe(1);
    expect(count("select count(*) n from legacy_members where email = 'rosa-real@x.test'")).toBe(1);
    expect(count("select count(*) n from newsletter_subscribers where email = 'rosa-real@x.test'")).toBe(1);
    expect(count("select count(*) n from outbox where kind = 'unsubscribe'")).toBe(0);
  });

  it("leaves another address she only typed on an application alone: it was never proved hers", async () => {
    run("insert into applications (email, full_name, user_id) values ('reader@x.test', 'Rosa', ?)", ROSA);
    run("insert into newsletter_subscribers (email, source, consent) values ('reader@x.test', 'website', 1)");
    await remove(ADMIN, { id: ROSA, confirm: true });
    expect(count("select count(*) n from applications where user_id = ?", ROSA)).toBe(0);
    expect(count("select count(*) n from newsletter_subscribers where email = 'reader@x.test'")).toBe(1);
    expect(count("select count(*) n from outbox where kind = 'unsubscribe' and recipient = 'reader@x.test'")).toBe(0);
  });

  it("signs her out before Cal is read, so she can't RSVP while it is", async () => {
    cal.mockImplementationOnce(async () => {
      expect(count("select count(*) n from session where userId = ?", ROSA)).toBe(0);
      return 0;
    });
    await remove(ADMIN, { id: ROSA, confirm: true });
    expect(cal).toHaveBeenCalledOnce();
  });

  it("puts her photos back when the transaction fails after they were moved aside, and deletes them once it commits", async () => {
    writeMedia("avatars", `${ROSA}/avatar-1.png`, TINY.png);
    writeMedia("feed", `${ROSA}/post-1.png`, TINY.png);
    // A deferred reference to her profile fails only at the commit, after the folders were moved.
    run("create table hold (id text references profiles(id) deferrable initially deferred)");
    run("insert into hold values (?)", ROSA);
    await expect(remove(ADMIN, { id: ROSA, confirm: true })).rejects.toThrow(/FOREIGN KEY/);
    expect(exists(ROSA)).toBe(true);
    expect(audit()).toEqual([]);
    expect(existsSync(mediaFile("avatars", `${ROSA}/avatar-1.png`)!)).toBe(true);
    expect(existsSync(mediaFile("feed", `${ROSA}/post-1.png`)!)).toBe(true);
    run("delete from hold");
    await remove(ADMIN, { id: ROSA, confirm: true });
    expect(existsSync(mediaFile("avatars", `${ROSA}/avatar-1.png`)!)).toBe(false);
    expect(existsSync(mediaFile("feed", `${ROSA}/post-1.png`)!)).toBe(false);
    expect(readdirSync(join(process.env.DATA_DIR!, "uploads", "avatars")).filter((f) => f.startsWith("."))).toEqual([]);
  });

  // A permission can't stop root, so this one runs only as another user (CI and the Mac do).
  it.skipIf(process.getuid?.() === 0)("puts the avatar folder back when the feed folder can't be moved, and removes nothing", async () => {
    writeMedia("avatars", `${ROSA}/avatar-1.png`, TINY.png);
    writeMedia("feed", `${ROSA}/post-1.png`, TINY.png);
    const feed = join(process.env.DATA_DIR!, "uploads", "feed");
    chmodSync(feed, 0o500);
    try {
      await expect(remove(ADMIN, { id: ROSA, confirm: true })).rejects.toThrow();
    } finally {
      chmodSync(feed, 0o700);
    }
    expect(exists(ROSA)).toBe(true);
    expect(audit()).toEqual([]);
    expect(existsSync(mediaFile("avatars", `${ROSA}/avatar-1.png`)!)).toBe(true);
    expect(existsSync(mediaFile("feed", `${ROSA}/post-1.png`)!)).toBe(true);
  });

  it("deletes folders an earlier removal set aside and couldn't delete, but never one whose account is still there", async () => {
    const avatars = join(process.env.DATA_DIR!, "uploads", "avatars");
    const left = join(avatars, ".removing-00000000-0000-4000-8000-000000000077-abcdef12");
    const running = join(avatars, `.removing-${LENA}-abcdef12`);
    mkdirSync(left, { recursive: true });
    mkdirSync(running, { recursive: true });
    await remove(ADMIN, { id: ROSA, confirm: true });
    expect(existsSync(left)).toBe(false);
    expect(existsSync(running)).toBe(true);
    rmSync(running, { recursive: true });
  });

  it("refuses without confirm: true (400), and removes nothing", async () => {
    for (const input of [{ id: ROSA }, { id: ROSA, confirm: "true" }, null]) {
      await expect(remove(ADMIN, input)).rejects.toMatchObject({ status: 400 });
    }
    expect(exists(ROSA)).toBe(true);
    expect(cal).not.toHaveBeenCalled();
    expect(audit()).toEqual([]);
  });

  it("refuses an admin (409) and logs nothing; her role goes first", async () => {
    await expect(remove(ADMIN, { id: OTHER_ADMIN, confirm: true })).rejects.toMatchObject({ message: ADMIN_NOT_REMOVED, status: 409 });
    await expect(remove(ADMIN, { id: ADMIN, confirm: true })).rejects.toThrow(ADMIN_NOT_REMOVED);
    expect(exists(OTHER_ADMIN)).toBe(true);
    expect(cal).not.toHaveBeenCalled();
    expect(audit()).toEqual([]);
  });

  it("the members list marks admins, so the page offers no Remove it would refuse", () => {
    const admin = Object.fromEntries(adminMembers(as(ADMIN)).map((m) => [m.id, m.admin]));
    expect(admin).toMatchObject({ [ADMIN]: true, [OTHER_ADMIN]: true, [ROSA]: false, [LENA]: false });
  });

  it("answers 404 for no such member", async () => {
    await expect(remove(ADMIN, { id: "00000000-0000-4000-8000-000000000099", confirm: true })).rejects.toMatchObject({ status: 404 });
    expect(audit()).toEqual([]);
  });

  it("is an admin's only: a member is refused, and removes nothing", async () => {
    await expect(remove(LENA, { id: ROSA, confirm: true })).rejects.toThrow(/only/i);
    expect(exists(ROSA)).toBe(true);
  });
});
