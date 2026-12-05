import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { FOREIGN_KEYS_OFF, MIGRATIONS_DIR, migrate, openDb, readMigrations, sha256 } from "./db";

const version = (db: DatabaseSync) => (db.prepare("pragma user_version").get() as { user_version: number }).user_version;
const ledger = (db: DatabaseSync) => db.prepare("select version, name, sha256 from schema_migrations order by version").all().map((r) => ({ ...r }));
const tables = (db: DatabaseSync) => db.prepare("select name from sqlite_master where type = 'table' order by name").all().map((r) => (r as { name: string }).name);

/** A scratch folder holding the repository's migrations, to add to or change. */
const scratch: string[] = [];
function folder() {
  const dir = mkdtempSync(join(tmpdir(), "twc-migrations-"));
  scratch.push(dir);
  for (const name of readdirSync(MIGRATIONS_DIR)) copyFileSync(join(MIGRATIONS_DIR, name), join(dir, name));
  return dir;
}
const LAST = readMigrations().length;
const next = (n = 1) => String(LAST + n).padStart(4, "0");

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("the migration folder (no database: the deploy gate's tests stop a bad set before a restart)", () => {
  const listed = readFileSync(new URL("../../db/migrations.sha256", import.meta.url), "utf8").trim().split("\n").map((line) => {
    const [hash, name] = line.split(/\s+/);
    return { name, hash };
  });

  it("has no duplicate number and no gap", () => {
    expect(() => readMigrations()).not.toThrow();
  });

  it("matches db/migrations.sha256 file for file: none added without a line, none changed after it was listed", () => {
    expect(readMigrations().map((m) => ({ name: m.name, hash: m.sha256 }))).toEqual(listed);
  });
});

describe("migrate", () => {
  it("records every file it runs in schema_migrations, with its name and hash", () => {
    const db = openDb(":memory:");
    expect(version(db)).toBe(LAST);
    expect(ledger(db)).toEqual(readMigrations().map(({ version, name, sha256 }) => ({ version, name, sha256 })));
  });

  it("refuses two files with one number before running either", () => {
    const db = openDb(":memory:");
    const dir = folder();
    writeFileSync(join(dir, `${next()}_one.sql`), "create table one (id integer);");
    writeFileSync(join(dir, `${next()}_two.sql`), "create table two (id integer);");
    expect(() => migrate(db, dir)).toThrow(/share the number/);
    expect(tables(db)).not.toContain("one");
    expect(version(db)).toBe(LAST);
  });

  it("refuses a gap in the numbers", () => {
    const db = openDb(":memory:");
    const dir = folder();
    writeFileSync(join(dir, `${next(2)}_later.sql`), "create table later (id integer);");
    expect(() => migrate(db, dir)).toThrow(/follows a gap/);
    expect(tables(db)).not.toContain("later");
  });

  it("refuses a file changed after the database ran it", () => {
    const db = openDb(":memory:");
    const dir = folder();
    const first = readMigrations(dir)[0].name;
    writeFileSync(join(dir, first), readFileSync(join(dir, first), "utf8") + "\n-- edited\n");
    writeFileSync(join(dir, `${next()}_new.sql`), "create table fresh (id integer);");
    expect(() => migrate(db, dir)).toThrow(new RegExp(`${first} changed after the database ran it`));
    expect(tables(db)).not.toContain("fresh");
  });

  it("refuses a new file under a number the database already ran with another name", () => {
    const db = openDb(":memory:");
    const dir = folder();
    const last = readMigrations(dir).at(-1)!.name;
    rmSync(join(dir, last));
    writeFileSync(join(dir, `${last.slice(0, 4)}_other.sql`), "select 1;");
    expect(() => migrate(db, dir)).toThrow(/which the database already ran/);
  });

  it("refuses a file at or below user_version that the database never ran", () => {
    const db = openDb(":memory:");
    db.prepare("delete from schema_migrations where version = 3").run();
    expect(() => migrate(db)).toThrow(/0003_\w+\.sql is at or below user_version \d+ but the database never ran it/);
  });

  it("logs loudly and runs nothing when the database is newer than the folder (a rollback)", () => {
    const db = openDb(":memory:");
    db.exec(`pragma user_version = ${LAST + 2}`);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => migrate(db)).not.toThrow();
    expect(error).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`user_version ${LAST + 2}, newer than this code's last migration ${LAST}`)));
    expect(version(db)).toBe(LAST + 2);
  });

  it("refuses a ledger row with no file when the database is not newer than the folder", () => {
    const db = openDb(":memory:");
    db.prepare("insert into schema_migrations (version, name, sha256, applied_at) values (?, ?, ?, ?)").run(LAST + 1, `${next()}_gone.sql`, "0".repeat(64), "2026-12-05");
    expect(() => migrate(db)).toThrow(`${next()}_gone.sql is in the database's ledger above its user_version ${LAST}`);
  });

  it("baseline with an empty folder: records nothing, logs the rollback and returns", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("pragma user_version = 3");
    const dir = mkdtempSync(join(tmpdir(), "twc-migrations-"));
    scratch.push(dir);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => migrate(db, dir)).not.toThrow();
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/user_version 3, newer than this code's last migration 0/));
    expect(ledger(db)).toEqual([]);
  });

  it("baseline: with an empty ledger, records every file up to user_version as it is and runs none of them", () => {
    const db = openDb(":memory:");
    db.exec("drop table schema_migrations");
    const before = tables(db);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    migrate(db);
    expect(ledger(db)).toEqual(readMigrations().map(({ version, name, sha256 }) => ({ version, name, sha256 })));
    expect(tables(db)).toEqual([...before, "schema_migrations"].sort());
    expect(version(db)).toBe(LAST);
  });

  it("baseline at an older version: records the files up to it and runs only the newer ones", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("pragma foreign_keys = on");
    const dir = mkdtempSync(join(tmpdir(), "twc-migrations-"));
    scratch.push(dir);
    for (const m of readMigrations().slice(0, 25)) copyFileSync(join(MIGRATIONS_DIR, m.name), join(dir, m.name));
    migrate(db, dir);
    db.exec("drop table schema_migrations");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    migrate(db);
    expect(version(db)).toBe(LAST);
    expect(ledger(db).map((r) => (r as { version: number }).version)).toEqual(readMigrations().map((m) => m.version));
  });

  it("runs a file marked foreign keys off without deleting child rows, and checks the keys before it commits", () => {
    const db = openDb(":memory:");
    const dir = folder();
    db.exec("create table parent (id integer primary key); create table child (parent_id integer not null references parent (id) on delete cascade); insert into parent values (1); insert into child values (1);");
    writeFileSync(join(dir, `${next()}_rebuild.sql`), `${FOREIGN_KEYS_OFF}
create table parent_new (id integer primary key, note text);
insert into parent_new (id) select id from parent;
drop table parent;
alter table parent_new rename to parent;`);
    migrate(db, dir);
    expect(db.prepare("select count(*) as n from child").get()).toEqual({ n: 1 });
    expect(db.prepare("pragma foreign_keys").get()).toEqual({ foreign_keys: 1 });
    expect(version(db)).toBe(LAST + 1);
  });

  it("refuses a ledger row above user_version before running anything", () => {
    const db = openDb(":memory:");
    const dir = folder();
    writeFileSync(join(dir, `${next()}_one.sql`), "create table one (id integer primary key);");
    writeFileSync(join(dir, `${next(2)}_two.sql`), "create table two (id integer primary key);");
    db.prepare("insert into schema_migrations (version, name, sha256, applied_at) values (?, ?, ?, ?)").run(LAST + 2, `${next(2)}_two.sql`, sha256("create table two (id integer primary key);"), "2026-12-05");
    expect(() => migrate(db, dir)).toThrow(`${next(2)}_two.sql is in the database's ledger above its user_version ${LAST}`);
    expect(version(db)).toBe(LAST);
    expect(tables(db)).not.toContain("one");
  });

  it("reads the foreign-keys-off line after blank lines too", () => {
    const db = openDb(":memory:");
    const dir = folder();
    db.exec("create table parent (id integer primary key); create table child (parent_id integer not null references parent (id) on delete cascade); insert into parent values (1); insert into child values (1);");
    writeFileSync(join(dir, `${next()}_rebuild.sql`), `\n  ${FOREIGN_KEYS_OFF}
create table parent_new (id integer primary key);
insert into parent_new (id) select id from parent;
drop table parent;
alter table parent_new rename to parent;`);
    migrate(db, dir);
    expect(db.prepare("select count(*) as n from child").get()).toEqual({ n: 1 });
  });

  it("reads the foreign-keys-off line after a byte-order mark too", () => {
    const db = openDb(":memory:");
    const dir = folder();
    db.exec("create table parent (id integer primary key); create table child (parent_id integer not null references parent (id) on delete cascade); insert into parent values (1); insert into child values (1);");
    writeFileSync(join(dir, `${next()}_rebuild.sql`), `\uFEFF${FOREIGN_KEYS_OFF}
create table parent_new (id integer primary key);
insert into parent_new (id) select id from parent;
drop table parent;
alter table parent_new rename to parent;`);
    migrate(db, dir);
    expect(db.prepare("select count(*) as n from child").get()).toEqual({ n: 1 });
  });

  it("rolls back a foreign-keys-off file that leaves a broken key, and turns the keys back on", () => {
    const db = openDb(":memory:");
    const dir = folder();
    db.exec("create table parent (id integer primary key); create table child (parent_id integer not null references parent (id)); insert into parent values (1); insert into child values (1);");
    writeFileSync(join(dir, `${next()}_orphan.sql`), `${FOREIGN_KEYS_OFF}
delete from parent;`);
    expect(() => migrate(db, dir)).toThrow(/foreign_key_check: 1 rows/);
    expect(db.prepare("select count(*) as n from parent").get()).toEqual({ n: 1 });
    expect(db.prepare("pragma foreign_keys").get()).toEqual({ foreign_keys: 1 });
    expect(version(db)).toBe(LAST);
  });

  it("hashes the file's bytes as read", () => {
    const m = readMigrations()[0];
    expect(m.sha256).toBe(sha256(readFileSync(join(MIGRATIONS_DIR, m.name), "utf8")));
  });
});
