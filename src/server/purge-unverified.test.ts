// Unconfirmed accounts are removed after 30 days by a rule of their own (audit A-09, task S-17, question 36).
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { UNVERIFIED_DAYS, purgeUnverified, startUnverifiedPurge, stopUnverifiedPurge } from "./purge-unverified";

const NOW = Date.parse("2026-12-06T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW - days * 24 * 60 * 60_000).toISOString();

/** An account as Better Auth makes it (the user_created trigger gives her a pending profile and the member role). */
function account(db: DB, id: string, { verified = false, age = UNVERIFIED_DAYS + 1 } = {}) {
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, ?, ?, ?)`)
    .run(id, id, `${id}@example.test`, verified ? 1 : 0, daysAgo(age), daysAgo(age));
  db.prepare("insert into session (id, expiresAt, token, createdAt, updatedAt, userId) values (?, '2099-01-01', ?, ?, ?, ?)").run(`s-${id}`, `t-${id}`, daysAgo(age), daysAgo(age), id);
  db.prepare("insert into account (id, accountId, providerId, userId, password, createdAt, updatedAt) values (?, ?, 'credential', ?, 'hash', ?, ?)").run(`a-${id}`, id, id, daysAgo(age), daysAgo(age));
}
const ids = (db: DB) => (db.prepare(`select id from "user" order by id`).all() as { id: string }[]).map((r) => r.id);

afterEach(() => stopUnverifiedPurge());

describe("purgeUnverified", () => {
  it("removes an account never confirmed, still pending, older than 30 days, with its profile and sessions", () => {
    const db = openDb(":memory:");
    account(db, "old");
    expect(purgeUnverified(db, NOW)).toBe(1);
    expect(ids(db)).toEqual([]);
    expect(db.prepare("select count(*) as n from profiles").get()).toEqual({ n: 0 });
    expect(db.prepare("select count(*) as n from session").get()).toEqual({ n: 0 });
    expect(db.prepare("select count(*) as n from account").get()).toEqual({ n: 0 });
  });

  it("never removes an approved, noted, admin, applied, confirmed or recent account", () => {
    const db = openDb(":memory:");
    for (const id of ["approved", "declined", "noted", "logged", "corrected", "admin", "applied"]) account(db, id);
    account(db, "confirmed", { verified: true });
    account(db, "recent", { age: UNVERIFIED_DAYS - 1 });
    db.prepare("update profiles set status = 'approved' where id = 'approved'").run();
    db.prepare("update profiles set status = 'declined' where id = 'declined'").run();
    db.prepare("insert into admin_notes (member_id, body) values ('noted', 'Called her; she will confirm this week.')").run();
    db.prepare("insert into logged_actions (member_id, kind, action_date, note) values ('logged', 'call', '2026-11-01', 'Left a message.')").run();
    db.prepare("insert into admin_actions (action, member_id, detail) values ('neighborhood', 'corrected', 'Harlem')").run();
    db.prepare("insert into user_roles (user_id, role) values ('admin', 'admin')").run();
    db.prepare("insert into applications (email, full_name, status, user_id) values ('applied@example.test', 'Applied', 'pending', 'applied')").run();
    expect(purgeUnverified(db, NOW)).toBe(0);
    expect(ids(db)).toEqual(["admin", "applied", "approved", "confirmed", "corrected", "declined", "logged", "noted", "recent"]);
  });

  it("leaves her application and imported record for the next account with her address, and records only a count", () => {
    const db = openDb(":memory:");
    account(db, "rosa");
    db.prepare("insert into applications (email, full_name, status) values ('rosa@example.test', 'Rosa', 'approved')").run();
    db.prepare("insert into legacy_members (legacy_id, email) values ('L-1', 'rosa@example.test')").run();
    expect(purgeUnverified(db, NOW)).toBe(1);
    expect(db.prepare("select email, user_id from applications").all().map((r) => ({ ...r }))).toEqual([{ email: "rosa@example.test", user_id: null }]);
    expect(db.prepare("select email, user_id from legacy_members").all().map((r) => ({ ...r }))).toEqual([{ email: "rosa@example.test", user_id: null }]);
    expect(db.prepare("select kind, subject_type, detail from audit_log").all().map((r) => ({ ...r }))).toEqual([
      { kind: "account.unverified_purged", subject_type: null, detail: JSON.stringify({ accounts: 1 }) },
    ]);
    expect(purgeUnverified(db, NOW)).toBe(0);
    expect(db.prepare("select count(*) as n from audit_log").get()).toEqual({ n: 1 });
  });

  it("is exactly 30 days: one a minute short stays", () => {
    const db = openDb(":memory:");
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('edge', 'e', 'e@example.test', 0, ?, ?)`)
      .run(new Date(NOW - UNVERIFIED_DAYS * 86_400_000 + 60_000).toISOString(), daysAgo(0));
    expect(purgeUnverified(db, NOW)).toBe(0);
    expect(purgeUnverified(db, NOW + 120_000)).toBe(1);
  });

  it("runs at start and then once a day; a second start adds no second timer", () => {
    vi.useFakeTimers({ now: NOW });
    try {
      const db = openDb(":memory:");
      account(db, "old");
      startUnverifiedPurge(db);
      startUnverifiedPurge(db);
      expect(ids(db)).toEqual([]);
      account(db, "later", { age: UNVERIFIED_DAYS - 0.5 });
      vi.advanceTimersByTime(24 * 60 * 60_000);
      expect(ids(db)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
