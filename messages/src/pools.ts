// The connections one instance holds to Postgres, and no more. Vercel starts many instances (20 sockets landed on 7 to 9,
// 24 at once on 22), and the database counts connections, not instances; so each takes exactly
//   - ONE direct connection, for LISTEN: Neon's transaction pooler can't hold one, and the adapter keeps just one;
//   - a query pool on the pooled address with at most TWO connections, closed after a short idle time.
// Where one instance serves everyone (a Cloudflare Container), DB_POOL_MAX (1 to 20) gives its query pool more, and
// DB_IDLE_SECONDS (5 to 600) keeps them longer: a new connection is several trips to the database, and with 5 seconds
// every message after a pause paid for one (0.4 s of the 0.9 it took from one page to the other, 2026-12-29).
// Nothing else opens a connection: a transaction takes one and uses only that one (db.ts `withTx`), so two at a time
// can't wait on each other.
import pg from "pg";
import { listenUrl, type DbPool, type ListenPool } from "./db.ts";

export const QUERY_POOL_MAX = 2;
export const LISTEN_POOL_MAX = 1;
export const QUERY_IDLE_MS = 5_000;

/** DB_POOL_MAX when it is a whole number from 1 to 20, else QUERY_POOL_MAX. */
export function queryPoolMax(env: Record<string, string | undefined>): number {
  const n = Number(env.DB_POOL_MAX);
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : QUERY_POOL_MAX;
}

/** DB_IDLE_SECONDS in milliseconds when it is a whole number from 5 to 600, else QUERY_IDLE_MS. */
export function queryIdleMs(env: Record<string, string | undefined>): number {
  const n = Number(env.DB_IDLE_SECONDS);
  return Number.isInteger(n) && n >= 5 && n <= 600 ? n * 1000 : QUERY_IDLE_MS;
}

export type Pools = { pool: DbPool; listenPool: ListenPool; raw: { query: pg.Pool; listen: pg.Pool } };

export function makePools(env: Record<string, string | undefined>, log: (line: string) => void): Pools {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");
  const common = { keepAlive: true, keepAliveInitialDelayMillis: 10_000, connectionTimeoutMillis: 15_000 };

  // A pool must survive the database sleeping or a deploy dropping its idle connections: pg emits `error` on the pool for
  // an idle client that dies, and an unhandled one would end the process.
  const query = new pg.Pool({ ...common, connectionString: databaseUrl, max: queryPoolMax(env), idleTimeoutMillis: queryIdleMs(env) });
  query.on("error", () => log("[messages] an idle database connection was dropped"));
  const listen = new pg.Pool({ ...common, connectionString: listenUrl(databaseUrl, env.DATABASE_URL_UNPOOLED || undefined), max: LISTEN_POOL_MAX });
  listen.on("error", () => log("[messages] the listening connection was dropped"));
  return { pool: query as unknown as DbPool, listenPool: listen as unknown as ListenPool, raw: { query, listen } };
}
