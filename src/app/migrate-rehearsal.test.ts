// scripts/migrate-rehearsal.ts, as the deploy runs it on a copy of the pre-deploy snapshot (README "Hosting and
// deploy"): it brings an older copy up to this code's migrations and exits 0, and exits non-zero, leaving the copy's
// version where it was, when the runner refuses the copy's ledger. Prints a version, never a row.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, migrate, readMigrations } from "@/server/db";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "twc-rehearsal-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const rehearse = (path: string) => {
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", resolve("scripts/migrate-rehearsal.ts"), path], { encoding: "utf8" });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};
const version = (path: string) => {
  const db = new DatabaseSync(path);
  const v = (db.prepare("pragma user_version").get() as { user_version: number }).user_version;
  db.close();
  return v;
};
/** A database as an older release left it: migrated by the first `n` files only. */
function older(n: number) {
  const files = mkdtempSync(join(dir, "m-"));
  for (const m of readMigrations().slice(0, n)) copyFileSync(join(MIGRATIONS_DIR, m.name), join(files, m.name));
  const path = join(dir, "copy.db");
  const db = new DatabaseSync(path);
  db.exec("pragma foreign_keys = on");
  migrate(db, files);
  db.exec("insert into \"user\" (id, name, email, emailVerified, createdAt, updatedAt) values ('u1', 'Ada', 'ada@example.com', 1, '2026-01-01', '2026-01-01')");
  db.close();
  return path;
}

describe("scripts/migrate-rehearsal.ts", { timeout: 30_000 }, () => {
  it("runs this code's newer migrations on the copy and prints only the version", () => {
    const path = older(readMigrations().length - 2);
    const r = rehearse(path);
    expect(r.status, r.out).toBe(0);
    expect(r.out.trim()).toBe(`[rehearsal] migrations ran on the copy: user_version ${readMigrations().length - 2} -> ${readMigrations().length}`);
    expect(r.out).not.toContain("ada@example.com");
    expect(version(path)).toBe(readMigrations().length);
  });

  it("says nothing ran when the copy is already at this code's version, or newer (a rollback)", () => {
    const path = older(readMigrations().length);
    expect(rehearse(path).out.trim()).toBe(`[rehearsal] nothing to run on the copy: user_version ${readMigrations().length}`);
    const db = new DatabaseSync(path);
    db.exec(`pragma user_version = ${readMigrations().length + 1}`);
    db.close();
    const r = rehearse(path);
    expect(r.status).toBe(0);
    expect(r.out).toContain(`[rehearsal] nothing to run on the copy: user_version ${readMigrations().length + 1}`);
    expect(version(path)).toBe(readMigrations().length + 1);
  });

  it("fails, running nothing, when the copy's ledger says an applied file changed", () => {
    const path = older(readMigrations().length - 2);
    const db = new DatabaseSync(path);
    db.exec("update schema_migrations set sha256 = 'changed' where version = 1");
    db.close();
    const r = rehearse(path);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("changed after the database ran it");
    expect(version(path)).toBe(readMigrations().length - 2);
  });

  it("refuses a missing file rather than make an empty database", () => {
    const r = rehearse(join(dir, "missing.db"));
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("usage: migrate-rehearsal.ts");
  });
});
