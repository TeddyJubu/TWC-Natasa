// Vercel's entry (docs/agents/messages.md): the http.Server made from the function's environment. Vercel Functions hold
// WebSockets (https://vercel.com/docs/functions/websockets), so one default export answers both the requests and the sockets.
//   DATABASE_URL            the Postgres address (Neon's pooled one is fine for queries)
//   DATABASE_URL_UNPOOLED   optional: a direct address for LISTEN, which Neon's transaction pooler can't hold; without it a
//                           `-pooler` host name is turned into the direct one
//   MESSAGES_SECRET         the secret shared with the site (32 characters or more)
//   ALLOWED_ORIGINS         the site's origins, comma separated
//   DEMO                    `on` turns on the demo's made-up members and /demo/*
// Migrations run once, before the first answer (createService's `ready`).
import pg from "pg";
import { createService } from "../src/app.ts";
import { listenUrl, type DbPool, type ListenPool } from "../src/db.ts";

const env = process.env;

function need(name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const log = (line: string) => console.error(line);
const databaseUrl = need("DATABASE_URL");
const common = { keepAlive: true, keepAliveInitialDelayMillis: 10_000, connectionTimeoutMillis: 15_000 };

// A pool must survive the database sleeping or a deploy dropping its idle connections: pg emits `error` on the pool for
// an idle client that dies, and an unhandled one would end the process.
const pool = new pg.Pool({ ...common, connectionString: databaseUrl, max: Number(env.POOL_MAX) || 5, idleTimeoutMillis: 10_000 });
pool.on("error", () => log("[messages] an idle database connection was dropped"));
const listenPool = new pg.Pool({ ...common, connectionString: listenUrl(databaseUrl, env.DATABASE_URL_UNPOOLED || undefined), max: 2 });
listenPool.on("error", () => log("[messages] the listening connection was dropped"));

export default createService({
  pool: pool as unknown as DbPool,
  listenPool: listenPool as unknown as ListenPool,
  secret: need("MESSAGES_SECRET"),
  allowedOrigins: (env.ALLOWED_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean),
  demo: env.DEMO === "on",
  log,
});
