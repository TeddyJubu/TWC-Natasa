// Admins from ADMIN_EMAILS (owner's decision, 2026-12-15): only a confirmed account on the list, never taken away here.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { adminEmails, grantListedAdmin, grantListedAdmins } from "./admin-emails";
import { hasAdminRole } from "./guard";

function account(db: DB, id: string, email: string, verified = true) {
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, ?, '2026-12-01', '2026-12-01')`)
    .run(id, id, email, verified ? 1 : 0);
}

describe("adminEmails", () => {
  it("reads a comma-, space- or semicolon-separated list, lower-cased, without blanks or repeats", () => {
    expect(adminEmails({ ADMIN_EMAILS: " Natasa@Example.com, two@example.com;two@example.com  three@example.com,, " }))
      .toEqual(["natasa@example.com", "two@example.com", "three@example.com"]);
  });
  it("is empty when unset or holding no address", () => {
    expect(adminEmails({})).toEqual([]);
    expect(adminEmails({ ADMIN_EMAILS: " , not-an-address " })).toEqual([]);
  });
});

describe("grantListedAdmins", () => {
  const env = { ADMIN_EMAILS: "natasa@example.com, second@example.com" };

  it("makes each confirmed account on the list an admin, whatever the address's case, and nobody else", () => {
    const db = openDb(":memory:");
    account(db, "natasa", "Natasa@Example.com");
    account(db, "member", "member@example.com");
    expect(grantListedAdmins(db, env)).toBe(1);
    expect(hasAdminRole(db, "natasa")).toBe(true);
    expect(hasAdminRole(db, "member")).toBe(false);
    // Again: nothing new.
    expect(grantListedAdmins(db, env)).toBe(0);
  });

  it("never grants an address that hasn't been confirmed: anyone could sign up with it", () => {
    const db = openDb(":memory:");
    account(db, "squatter", "second@example.com", false);
    expect(grantListedAdmins(db, env)).toBe(0);
    expect(hasAdminRole(db, "squatter")).toBe(false);
    db.prepare(`update "user" set emailVerified = 1 where id = 'squatter'`).run();
    expect(grantListedAdmins(db, env)).toBe(1);
  });

  it("does nothing without the setting, and never takes a role away", () => {
    const db = openDb(":memory:");
    account(db, "admin", "old-admin@example.com");
    db.prepare("insert into user_roles (user_id, role) values ('admin', 'admin')").run();
    expect(grantListedAdmins(db, {})).toBe(0);
    expect(grantListedAdmins(db, env)).toBe(0);
    expect(hasAdminRole(db, "admin")).toBe(true);
  });
});

describe("grantListedAdmin", () => {
  it("grants only the account signing in, and says when it just did", () => {
    const db = openDb(":memory:");
    account(db, "natasa", "natasa@example.com");
    account(db, "second", "second@example.com");
    const env = { ADMIN_EMAILS: "natasa@example.com second@example.com" };
    expect(grantListedAdmin(db, "natasa", env)).toBe(true);
    expect(hasAdminRole(db, "second")).toBe(false);
    expect(grantListedAdmin(db, "natasa", env)).toBe(false);
    expect(grantListedAdmin(db, "natasa", {})).toBe(false);
  });
});

describe("an admin is a member", () => {
  const env = { ADMIN_EMAILS: "natasa@example.com" };
  const profile = (db: DB, id: string) =>
    db.prepare("select status, directory_visible as listed, catalogue_number as n, member_since as since from profiles where id = ?").get(id) as
      { status: string; listed: number; n: number | null; since: string | null };

  it("gets an approved, listed profile with a catalogue number when the role is granted, at startup and at sign-in", () => {
    const db = openDb(":memory:");
    account(db, "natasa", "natasa@example.com");
    expect(profile(db, "natasa")).toMatchObject({ status: "pending", listed: 0, n: null });
    grantListedAdmins(db, env);
    expect(profile(db, "natasa")).toMatchObject({ status: "approved", listed: 1 });
    expect(profile(db, "natasa").n).toBeGreaterThan(0);
    expect(profile(db, "natasa").since).toBeTruthy();

    account(db, "second", "second@example.com");
    expect(grantListedAdmin(db, "second", { ADMIN_EMAILS: "second@example.com" })).toBe(true);
    expect(profile(db, "second")).toMatchObject({ status: "approved", listed: 1 });
    expect(profile(db, "second").n).not.toBe(profile(db, "natasa").n);
  });

  it("keeps the club's own mailbox an admin with no number and no listing, at startup and at sign-in", () => {
    const db = openDb(":memory:");
    const club = { ADMIN_EMAILS: "Support@TheWomensCollective.club" };
    account(db, "support", "Support@TheWomensCollective.club");
    expect(grantListedAdmin(db, "support", club)).toBe(true);
    grantListedAdmins(db, club);
    expect(hasAdminRole(db, "support")).toBe(true);
    expect(profile(db, "support")).toMatchObject({ status: "pending", listed: 0, n: null });
  });

  it("migration 0092 lists the admins already there, bar the club's own mailbox", () => {
    const db = openDb(":memory:");
    const sql = readFileSync("db/migrations/0092_admins_are_members.sql", "utf8");
    for (const [id, email] of [["natasa", "natasa@example.com"], ["support", "support@thewomenscollective.club"], ["member", "member@example.com"]] as const) account(db, id, email);
    db.exec("insert into user_roles (user_id, role) values ('natasa', 'admin'), ('support', 'admin'); create table twoFactor (id text)");
    db.exec(sql);
    expect(profile(db, "natasa")).toMatchObject({ status: "approved", listed: 1 });
    for (const id of ["support", "member"]) expect(profile(db, id), id).toMatchObject({ status: "pending", listed: 0, n: null });
  });

  it("leaves an approved admin's own choice to hide her card alone, and every member who is not an admin pending", () => {
    const db = openDb(":memory:");
    account(db, "natasa", "natasa@example.com");
    account(db, "member", "member@example.com");
    grantListedAdmins(db, env);
    db.prepare("update profiles set directory_visible = 0 where id = 'natasa'").run();
    grantListedAdmins(db, env);
    expect(profile(db, "natasa")).toMatchObject({ status: "approved", listed: 0 });
    expect(profile(db, "member")).toMatchObject({ status: "pending", listed: 0, n: null });
  });
});

describe("an admin's membership after the grant", () => {
  const env = { ADMIN_EMAILS: "natasa@example.com" };
  it("is not brought back at the next startup once someone has declined it", () => {
    const db = openDb(":memory:");
    account(db, "natasa", "natasa@example.com");
    grantListedAdmins(db, env);
    db.prepare("update profiles set status = 'declined' where id = 'natasa'").run();
    grantListedAdmins(db, env);
    expect(db.prepare("select status from profiles where id = 'natasa'").get()).toEqual({ status: "declined" });
  });
  it("writes one audit row saying how many, never who", () => {
    const db = openDb(":memory:");
    account(db, "natasa", "natasa@example.com");
    grantListedAdmins(db, env);
    const rows = db.prepare("select kind, detail from audit_log where kind = 'member.admins_approved'").all() as { kind: string; detail: string }[];
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.detail)).toEqual({ profiles: 1 });
  });
});

