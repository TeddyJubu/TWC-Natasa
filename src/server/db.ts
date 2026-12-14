// The app's one SQLite database (node:sqlite). Server-only: imported by *.server.ts modules and server routes.
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export type DB = DatabaseSync;

// ponytail: resolved from the working directory (`bun run start` runs at the repo root); the bundled server
// has no stable path back to the source tree.
export const MIGRATIONS_DIR = resolve(process.cwd(), "db/migrations");
export const dataDir = () => resolve(process.env.DATA_DIR || "./data");

export type Migration = { version: number; name: string; sha256: string; sql: string };

/** A migration that rebuilds a table starts with this line: it runs with foreign keys off, then must pass `foreign_key_check`. */
export const FOREIGN_KEYS_OFF = "-- migrate: foreign_keys off";

const MIGRATION_FILE = /^(\d{4})_[\w-]+\.sql$/;

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * The folder's migrations in order, refused as a set when two files share a number or a number is missing:
 * either would leave a database that skipped a file while its version says it has it.
 */
export function readMigrations(dir = MIGRATIONS_DIR): Migration[] {
  const migrations = readdirSync(dir)
    .filter((name) => MIGRATION_FILE.test(name))
    .sort()
    .map((name) => {
      const sql = readFileSync(join(dir, name), "utf8");
      return { version: Number(name.slice(0, 4)), name, sha256: sha256(sql), sql };
    });
  migrations.forEach((m, i) => {
    if (i > 0 && m.version === migrations[i - 1].version) {
      throw new Error(`migrations: ${migrations[i - 1].name} and ${m.name} share the number ${m.version}`);
    }
    if (m.version !== i + 1) throw new Error(`migrations: ${m.name} follows a gap (expected ${String(i + 1).padStart(4, "0")})`);
  });
  return migrations;
}

type LedgerRow = { version: number; name: string; sha256: string };

/**
 * Brings the database up to the folder. The ledger (`schema_migrations`: number, file name, SHA-256, when) records
 * every file the database has; a file whose name or hash differs from its row, or a ledger row with no file, is
 * refused before anything runs. The first start with an empty ledger records every file up to `user_version` as it
 * is now (the baseline) and runs only what is newer. A database newer than the folder (a rollback) is logged
 * loudly and left alone. Each new file runs in its own transaction with its ledger row and `user_version`.
 */
export function migrate(db: DB, dir = MIGRATIONS_DIR): void {
  const migrations = readMigrations(dir);
  db.exec(`create table if not exists schema_migrations (
    version integer primary key, name text not null unique, sha256 text not null, applied_at text not null
  ) strict`);
  const current = Number((db.prepare("pragma user_version").get() as { user_version: number }).user_version);
  const readLedger = () => db.prepare("select version, name, sha256 from schema_migrations order by version").all() as LedgerRow[];
  let ledger = readLedger();
  const record = db.prepare("insert into schema_migrations (version, name, sha256, applied_at) values (?, ?, ?, ?)");

  if (ledger.length === 0 && current > 0) {
    const known = migrations.filter((m) => m.version <= current);
    tx(db, () => {
      for (const m of known) record.run(m.version, m.name, m.sha256, now());
    });
    console.warn(`[migrate] baseline: recorded ${known.length} migrations up to user_version ${current}`);
    ledger = readLedger();
  }

  const newest = migrations.at(-1)?.version ?? 0;

  const ahead = ledger.find((row) => row.version > current);
  if (ahead) throw new Error(`migrations: ${ahead.name} is in the database's ledger above its user_version ${current}`);
  const byVersion = new Map(migrations.map((m) => [m.version, m]));
  for (const row of ledger) {
    const file = byVersion.get(row.version);
    if (!file) {
      if (row.version > newest && row.version <= current) continue;
      throw new Error(`migrations: ${row.name} is in the database's ledger but not in the folder`);
    }
    if (file.name !== row.name) throw new Error(`migrations: ${file.name} has the number of ${row.name}, which the database already ran`);
    if (file.sha256 !== row.sha256) throw new Error(`migrations: ${file.name} changed after the database ran it`);
  }
  const applied = new Set(ledger.map((row) => row.version));
  const missed = migrations.find((m) => m.version <= current && !applied.has(m.version));
  if (missed) throw new Error(`migrations: ${missed.name} is at or below user_version ${current} but the database never ran it`);

  if (current > newest) {
    console.error(`[migrate] the database is at user_version ${current}, newer than this code's last migration ${newest}: running nothing`);
    return;
  }
  for (const m of migrations) if (m.version > current) apply(db, m);
}

function apply(db: DB, m: Migration): void {
  const keysOff = m.sql.trimStart().startsWith(FOREIGN_KEYS_OFF);
  const keysWereOn = (db.prepare("pragma foreign_keys").get() as { foreign_keys: number }).foreign_keys === 1;
  if (keysOff) db.exec("pragma foreign_keys = off");
  try {
    tx(db, () => {
      db.exec(m.sql);
      if (keysOff) {
        const broken = db.prepare("pragma foreign_key_check").all() as { table: string }[];
        if (broken.length) throw new Error(`foreign_key_check: ${broken.length} rows break a foreign key (${[...new Set(broken.map((r) => r.table))].join(", ")})`);
      }
      db.prepare("insert into schema_migrations (version, name, sha256, applied_at) values (?, ?, ?, ?)").run(m.version, m.name, m.sha256, now());
      db.exec(`pragma user_version = ${m.version}`);
    });
  } catch (error) {
    throw new Error(`migration ${m.name} failed: ${(error as Error).message}`);
  } finally {
    if (keysOff && keysWereOn) db.exec("pragma foreign_keys = on");
  }
}

/** Opens (and migrates) a database: a file path, or ":memory:" for tests. */
export function openDb(path: string): DB {
  const db = new DatabaseSync(path);
  if (path !== ":memory:") db.exec("pragma journal_mode = wal");
  db.exec("pragma foreign_keys = on; pragma busy_timeout = 5000");
  migrate(db);
  return db;
}

let shared: DB | undefined;

/** The server's database at `${DATA_DIR ?? "./data"}/twc.db`, opened on first use. */
export function getDb(): DB {
  if (!shared) {
    mkdirSync(dataDir(), { recursive: true });
    shared = openDb(join(dataDir(), "twc.db"));
  }
  return shared;
}

// Connections on which tx() itself holds the open transaction.
const ours = new WeakSet<DB>();
// What waits for the transaction tx() holds open on a connection to commit (afterCommit).
const waiting = new WeakMap<DB, (() => void)[]>();

/** Makes an async callback a type error: its return type becomes `never`. */
type Sync<T> = T & (T extends PromiseLike<unknown> ? never : unknown);

// The type refuses an async callback; this refuses one that got past it (a cast, plain JS). Its rejection is
// handled here, so what it does after its first `await` can't end the process as an unhandled rejection.
function sync<T>(result: T): T {
  if (!(result instanceof Promise)) return result;
  result.catch(() => undefined);
  throw new TypeError("tx(): fn must be synchronous; an awaited callback would commit before its writes");
}

/**
 * Runs `fn` in one transaction: the one way the app opens one. `fn` is synchronous, so no other request runs
 * inside it (one that returns a promise is a type error, and refused if it runs: it would commit at its first
 * `await`), and a nested call joins it. A transaction tx() did not open is never joined: it belongs to code that
 * holds it across an `await` (a library on this connection), and a write that joined it would be committed or rolled
 * back with someone else's work. `end: "rollback"` runs everything and keeps nothing (an import's dry run).
 */
export function tx<T>(db: DB, fn: () => Sync<T>, end: "commit" | "rollback" = "commit"): T {
  if (ours.has(db)) {
    if (end === "rollback") throw new Error("tx(): a dry run can't be nested in another transaction");
    return sync(fn());
  }
  if (db.isTransaction) throw new Error("tx(): a transaction it did not open is already open on this connection");
  db.exec("begin immediate");
  ours.add(db);
  let result: T;
  let after: (() => void)[] = [];
  try {
    result = sync(fn());
    db.exec(end);
    if (end === "commit") after = waiting.get(db) ?? [];
  } catch (error) {
    db.exec("rollback");
    throw error;
  } finally {
    ours.delete(db);
    waiting.delete(db);
  }
  for (const run of after) settle(run);
  return result;
}

/**
 * Runs `fn` once the change it belongs to is in: after the outermost `tx()` on this connection commits, at once when
 * none is open, never when it rolls back. For what a rollback can't put back, deleting a file above all: the function
 * asking for it may itself be running inside another's transaction (Eve rehearses a write in one it rolls back). The
 * change stands whatever `fn` does, so one that fails is a log line, not an error.
 */
export function afterCommit(db: DB, fn: () => void): void {
  if (!ours.has(db)) return settle(fn);
  waiting.set(db, [...(waiting.get(db) ?? []), fn]);
}
function settle(fn: () => void): void {
  try {
    fn();
  } catch (error) {
    console.error("[db] a step after a commit failed:", (error as NodeJS.ErrnoException)?.code ?? (error instanceof Error ? error.name : "error"));
  }
}

export const now = () => new Date().toISOString();
