// Admins from ADMIN_EMAILS (owner's decision, 2026-12-15): only a confirmed account on the list, never taken away here.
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
