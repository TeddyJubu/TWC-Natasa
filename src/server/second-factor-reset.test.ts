// Recovering an admin who lost her authenticator and backup codes (audit A-23): scripts/reset-second-factor.ts.
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb, type DB } from "./db";
import { resetSecondFactor } from "./second-factor-reset";

function enrolledAdmin(db: DB) {
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt, twoFactorEnabled) values ('a1', 'Ada', 'ada@x.test', 1, '2026-12-06', '2026-12-06', 1)`).run();
  db.prepare("insert into user_roles (user_id, role) values ('a1', 'admin')").run();
  db.prepare("insert into twoFactor (id, secret, backupCodes, userId) values ('t1', 'enc', 'enc', 'a1')").run();
  for (const id of ["s1", "s2"]) db.prepare("insert into session (id, expiresAt, token, createdAt, updatedAt, userId, secondFactor) values (?, '2099-01-01', ?, '2026-12-06', '2026-12-06', 'a1', 1)").run(id, `tok-${id}`);
}
const state = (db: DB) => ({
  on: (db.prepare(`select twoFactorEnabled as on_ from "user" where id = 'a1'`).get() as { on_: number }).on_,
  secrets: (db.prepare("select count(*) as n from twoFactor").get() as { n: number }).n,
  sessions: (db.prepare("select count(*) as n from session").get() as { n: number }).n,
  audit: db.prepare("select kind, subject_type, subject_id, detail from audit_log").all().map((r) => ({ ...r })),
});

describe("resetSecondFactor", () => {
  it("a dry run reports and writes nothing", () => {
    const db = openDb(":memory:");
    enrolledAdmin(db);
    expect(resetSecondFactor(db, "ADA@x.test", { dryRun: true })).toEqual({ found: true, wasOn: true, sessionsEnded: 2 });
    expect(state(db)).toEqual({ on: 1, secrets: 1, sessions: 2, audit: [] });
  });

  it("applied: removes her second factor, ends every session of hers and records it; the admin role stays", () => {
    const db = openDb(":memory:");
    enrolledAdmin(db);
    expect(resetSecondFactor(db, " ada@x.test ", { dryRun: false })).toEqual({ found: true, wasOn: true, sessionsEnded: 2 });
    expect(state(db)).toEqual({ on: 0, secrets: 0, sessions: 0, audit: [{ kind: "account.second_factor_reset", subject_type: "user", subject_id: "a1", detail: JSON.stringify({ sessions_ended: 2 }) }] });
    expect(db.prepare("select role from user_roles where user_id = 'a1' and role = 'admin'").get()).toEqual({ role: "admin" });
  });

  it("two resets at once: the one that read \"on\" after the other wrote finds it off inside its transaction, and writes nothing", () => {
    const db = openDb(":memory:");
    enrolledAdmin(db);
    expect(resetSecondFactor(db, "ada@x.test", { dryRun: false })).toMatchObject({ wasOn: true });
    // The second run's first read happened before the first run wrote: it still sees "on".
    const stale = new Proxy(db, {
      get(target, key) {
        const value = Reflect.get(target, key) as unknown;
        if (key !== "prepare") return typeof value === "function" ? value.bind(target) : value;
        return (sql: string) => sql.startsWith("select id, twoFactorEnabled") ? { get: () => ({ id: "a1", twoFactorEnabled: 1 }) } : target.prepare(sql);
      },
    });
    db.prepare("insert into session (id, expiresAt, token, createdAt, updatedAt, userId) values ('s3', '2099-01-01', 'tok-s3', '2026-12-06', '2026-12-06', 'a1')").run();
    expect(resetSecondFactor(stale, "ada@x.test", { dryRun: false })).toEqual({ found: true, wasOn: false, sessionsEnded: 0 });
    expect(state(db)).toMatchObject({ sessions: 1 });
    expect(state(db).audit).toHaveLength(1);
  });

  it("an unknown address, or an account without two-step sign-in, changes nothing", () => {
    const db = openDb(":memory:");
    enrolledAdmin(db);
    expect(resetSecondFactor(db, "nobody@x.test", { dryRun: false })).toEqual({ found: false, wasOn: false, sessionsEnded: 0 });
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('m1', 'Mia', 'mia@x.test', 1, '2026-12-06', '2026-12-06')`).run();
    db.prepare("insert into session (id, expiresAt, token, createdAt, updatedAt, userId) values ('s9', '2099-01-01', 'tok-s9', '2026-12-06', '2026-12-06', 'm1')").run();
    expect(resetSecondFactor(db, "mia@x.test", { dryRun: false })).toEqual({ found: true, wasOn: false, sessionsEnded: 0 });
    expect(state(db)).toMatchObject({ on: 1, secrets: 1, sessions: 3, audit: [] });
  });

  it("the script: a dry run by default, --apply writes, an unknown address exits 1", () => {
    const dir = mkdtempSync(join(tmpdir(), "twc-2fa-reset-"));
    try {
      const path = join(dir, "twc.db");
      const db = openDb(path);
      enrolledAdmin(db);
      db.close();
      const run = (...args: string[]) => execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "scripts/reset-second-factor.ts", "--db", path, ...args], { encoding: "utf8" });
      const stateAt = () => { const at = openDb(path); try { return state(at); } finally { at.close(); } };
      expect(run("--email", "ada@x.test")).toMatch(/DRY RUN/);
      expect(stateAt()).toMatchObject({ on: 1, sessions: 2 });
      expect(run("--email", "ada@x.test", "--apply")).toMatch(/applied/);
      expect(stateAt()).toMatchObject({ on: 0, secrets: 0, sessions: 0 });
      expect(() => run("--email", "ada@x.test", "--apply")).toThrow(/doesn’t have two-step sign-in on|doesn't have two-step sign-in on/);
      expect(() => run("--email", "nobody@x.test", "--apply")).toThrow(/No account has that address/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
