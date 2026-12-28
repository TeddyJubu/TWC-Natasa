// Vercel's entry (docs/agents/messages.md): the http.Server made from the function's environment. Vercel Functions hold
// WebSockets (https://vercel.com/docs/functions/websockets), so one default export answers both the requests and the sockets.
// The build (messages/build.mjs) turns this into a CommonJS `index.js` that sets `module.exports` to this server.
//   DATABASE_URL            the Postgres address (Neon's pooled one is fine for queries)
//   DATABASE_URL_UNPOOLED   optional: a direct address for LISTEN, which Neon's transaction pooler can't hold; without it a
//                           `-pooler` host name is turned into the direct one
//   MESSAGES_SECRET         the secret shared with the site (32 characters or more)
//   ALLOWED_ORIGINS         the site's origins, comma separated
//   DEMO                    `on` turns on the demo's made-up members and /demo/*
// The connections per instance are fixed (pools.ts): one direct for LISTEN, at most two pooled for queries.
// Migrations run once, before the first answer (createService's `ready`).
import { createService } from "../src/app.ts";
import { makePools } from "../src/pools.ts";

const env = process.env;

function need(name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const log = (line: string) => console.error(line);
const secret = need("MESSAGES_SECRET");
need("DATABASE_URL");
const { pool, listenPool } = makePools(env, log);

export default createService({
  pool,
  listenPool,
  secret,
  allowedOrigins: (env.ALLOWED_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean),
  demo: env.DEMO === "on",
  log,
});
