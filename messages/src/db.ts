// What the service needs of a Postgres connection pool (pg.Pool fits; the tests' PGlite stand-in implements the same
// few calls), the one way to open a transaction, the migration runner and the address of the LISTEN connection.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

export type Row = Record<string, unknown>;
export type QueryResult = { rows: Row[]; rowCount?: number | null };
export type Queryable = { query(text: string, params?: unknown[]): Promise<QueryResult> };
export type DbClient = Queryable & { release(destroy?: boolean | Error): void };
export type DbPool = Queryable & { connect(): Promise<DbClient> };
/** A connection that stays open to hear NOTIFY: pg's Client (through a Pool) is one. */
export type ListenClient = DbClient & {
  on(event: "notification", fn: (message: { channel: string; payload?: string }) => void): unknown;
  on(event: "end" | "error", fn: (error?: Error) => void): unknown;
  removeAllListeners(event?: string): unknown;
};
export type ListenPool = { connect(): Promise<ListenClient> };

/** Runs `fn` in one transaction on one connection. Inside it, only the given client is used, never the pool. */
export async function withTx<T>(pool: DbPool, fn: (tx: Queryable) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let destroy: boolean | Error = false;
  try {
    await client.query("BEGIN");
    try {
      const out = await fn(client);
      await client.query("COMMIT");
      return out;
    } catch (error) {
      await client.query("ROLLBACK").catch((e: unknown) => { destroy = e instanceof Error ? e : true; });
      throw error;
    }
  } catch (error) {
    // A connection that failed to even begin or roll back is not handed back to the pool.
    if (!destroy && isConnectionError(error)) destroy = true;
    throw error;
  } finally {
    client.release(destroy);
  }
}

/** pg's connection-level failures: the socket is gone, not the statement wrong. */
export function isConnectionError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^(ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|57P01|57P02|57P03|08\w{3})$/.test(code);
}

// ---------------------------------------------------------------------------------------------------------------------
// Migrations: `messages/db/NNNN_name.sql`, applied in order, each once, with its checksum kept. Safe when two instances
// start at once: the whole run is one transaction that first takes a transaction-level advisory lock (a session-level
// one would not survive Neon's pooled address).

export type Migration = { name: string; sql: string };
/** Set by messages/build.mjs: the bundle has no folder to read. */
declare const __MESSAGES_MIGRATIONS__: Migration[] | undefined;
const LOCK = 7_130_001;

export function loadMigrations(): Migration[] {
  if (typeof __MESSAGES_MIGRATIONS__ !== "undefined") return __MESSAGES_MIGRATIONS__;
  const dir = new URL("../db/", import.meta.url);
  return readdirSync(dir).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort().map((name) => ({ name, sql: readFileSync(new URL(name, dir), "utf8") }));
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

export async function migrate(pool: DbPool, migrations: Migration[] = loadMigrations()): Promise<void> {
  await withTx(pool, async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [LOCK]);
    await tx.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, sha text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Map((await tx.query("SELECT name, sha FROM schema_migrations")).rows.map((r) => [String(r.name), String(r.sha)]));
    for (const { name, sql } of migrations) {
      const known = done.get(name);
      if (known !== undefined) {
        if (known !== sha(sql)) throw new Error(`migration ${name} changed after it was applied`);
        continue;
      }
      await tx.query(sql);
      await tx.query("INSERT INTO schema_migrations (name, sha) VALUES ($1, $2)", [name, sha(sql)]);
    }
  });
}

/**
 * Where LISTEN connects. LISTEN does not work through Neon's transaction pooler, so an explicit unpooled address wins;
 * with only a pooled Neon host (`-pooler` in its name) the direct host is the same name without it.
 */
export function listenUrl(databaseUrl: string, unpooled?: string): string {
  if (unpooled) return unpooled;
  try {
    const url = new URL(databaseUrl);
    if (url.hostname.includes("-pooler")) url.hostname = url.hostname.replace("-pooler", "");
    return url.toString();
  } catch {
    return databaseUrl;
  }
}
