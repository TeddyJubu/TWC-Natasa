// The app's one SQLite database (node:sqlite). Server-only: imported by *.server.ts modules and server routes.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export type DB = DatabaseSync;

// ponytail: resolved from the working directory (`bun run start` runs at the repo root); the bundled server
// has no stable path back to the source tree.
export const MIGRATIONS_DIR = resolve(process.cwd(), "db/migrations");
export const dataDir = () => resolve(process.env.DATA_DIR || "./data");

/** Applies every `NNNN_name.sql` newer than `PRAGMA user_version`, in order, each in its own transaction. */
export function migrate(db: DB, dir = MIGRATIONS_DIR): void {
  const current = Number((db.prepare("pragma user_version").get() as { user_version: number }).user_version);
  const files = readdirSync(dir).filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f)).sort();
  for (const file of files) {
    const version = Number(file.slice(0, 4));
    if (version <= current) continue;
    db.exec("begin");
    try {
      db.exec(readFileSync(join(dir, file), "utf8"));
      db.exec(`pragma user_version = ${version}`);
      db.exec("commit");
    } catch (error) {
      db.exec("rollback");
      throw new Error(`migration ${file} failed: ${(error as Error).message}`);
    }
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
  try {
    const result = sync(fn());
    db.exec(end);
    return result;
  } catch (error) {
    db.exec("rollback");
    throw error;
  } finally {
    ours.delete(db);
  }
}

export const now = () => new Date().toISOString();
