// The service around its database: where it listens, its migrations, what it does when the database fails, what it logs.
import { afterAll, describe, expect, it } from "vitest";
import { listenUrl, migrate, withTx, type DbPool, type Migration } from "../src/db.ts";
import { LISTEN_POOL_MAX, QUERY_POOL_MAX, makePools } from "../src/pools.ts";
import { account, call, member } from "./helpers.ts";
import { startService, type Started } from "./service.ts";

const started: Started[] = [];
const start = async (options: Parameters<typeof startService>[0] = {}) => { const x = await startService(options); started.push(x); return x; };
afterAll(async () => { for (const x of started.reverse()) await x.stop(); });

describe("the test database", () => {
  it("is the one that was asked for", async () => {
    const s = await start();
    expect(s.backing.kind).toBe(process.env.MESSAGES_TEST_DATABASE_URL ? "postgres" : "pglite");
    expect((await s.backing.pool.query("SELECT current_setting('server_version_num')::int AS v")).rows[0]!.v).toBeGreaterThanOrEqual(150000);
  });
});

describe("listenUrl", () => {
  it("takes an explicit unpooled address first", () => {
    expect(listenUrl("postgres://u:p@ep-cool-123-pooler.us-east-2.aws.neon.tech/db?sslmode=require", "postgres://u:p@direct.example/db")).toBe("postgres://u:p@direct.example/db");
  });
  it("turns a pooled Neon host into the direct one by removing -pooler, and keeps the rest", () => {
    expect(listenUrl("postgres://u:p%40x@ep-cool-123-pooler.us-east-2.aws.neon.tech/db?sslmode=require")).toBe("postgres://u:p%40x@ep-cool-123.us-east-2.aws.neon.tech/db?sslmode=require");
  });
  it("leaves any other address, and anything it can't read, alone", () => {
    expect(listenUrl("postgres://u:p@db.example:5432/x")).toBe("postgres://u:p@db.example:5432/x");
    expect(listenUrl("not a url")).toBe("not a url");
    expect(listenUrl("postgres://u:p@db.example/x", "")).toBe("postgres://u:p@db.example/x");
  });
});

describe("migrations", () => {
  it("run once however many instances start at the same moment", async () => {
    const first = await start();
    const others = await Promise.all([start({ share: first }), start({ share: first }), start({ share: first })]);
    const all = [first, ...others];
    const answers = await Promise.all(all.flatMap((x) => [call(x, "GET", "/healthz"), call(x, "GET", "/healthz")]));
    expect(answers.map((r) => r.status)).toEqual(Array(answers.length).fill(200));
    expect((await first.backing.pool.query("SELECT name FROM schema_migrations")).rows).toEqual([{ name: "0001_messages.sql" }]);
  });

  it("apply a new file once even when run in parallel, and refuse a file changed after it ran", async () => {
    const s = await start();
    await call(s, "GET", "/healthz");
    const first: Migration = { name: "0001_messages.sql", sql: (await import("node:fs")).readFileSync(new URL("../db/0001_messages.sql", import.meta.url), "utf8") };
    const second: Migration = { name: "0002_extra.sql", sql: "CREATE TABLE extra_things (id int PRIMARY KEY);" };
    await Promise.all(Array.from({ length: 5 }, () => migrate(s.backing.pool, [first, second])));
    expect((await s.backing.pool.query("SELECT name FROM schema_migrations ORDER BY name")).rows.map((r) => r.name)).toEqual(["0001_messages.sql", "0002_extra.sql"]);
    await expect(migrate(s.backing.pool, [{ ...first, sql: `${first.sql}\n-- edited` }, second])).rejects.toThrow("changed after it was applied");
    // A failing file leaves nothing behind and is tried again.
    const broken: Migration = { name: "0003_broken.sql", sql: "CREATE TABLE half_made (id int); SELECT nonsense FROM nowhere;" };
    await expect(migrate(s.backing.pool, [first, second, broken])).rejects.toThrow();
    expect(Number((await s.backing.pool.query("SELECT count(*) AS n FROM schema_migrations")).rows[0]!.n)).toBe(2);
    expect((await s.backing.pool.query("SELECT to_regclass('half_made') AS t")).rows[0]!.t).toBeNull();
  });

  it("keep a conversation's pair in one order, once, and the ids of messages as bigints that never repeat", async () => {
    const s = await start();
    await call(s, "GET", "/healthz");
    const q = (sql: string, p: unknown[] = []) => s.backing.pool.query(sql, p);
    const at = new Date().toISOString();
    await expect(q("INSERT INTO conversations (a, b, opened_by, created_at, updated_at) VALUES ('b', 'a', 'a', $1, $1)", [at])).rejects.toThrow();
    await q("INSERT INTO conversations (a, b, opened_by, created_at, updated_at) VALUES ('a', 'b', 'a', $1, $1)", [at]);
    await expect(q("INSERT INTO conversations (a, b, opened_by, created_at, updated_at) VALUES ('a', 'b', 'b', $1, $1)", [at])).rejects.toThrow();
    await expect(q("INSERT INTO conversations (a, b, opened_by, created_at, updated_at) VALUES ('c', 'd', 'x', $1, $1)", [at])).rejects.toThrow();
    expect((await q("SELECT data_type FROM information_schema.columns WHERE table_name = 'messages' AND column_name = 'id'")).rows[0]!.data_type).toBe("bigint");
    expect((await q("SELECT is_identity FROM information_schema.columns WHERE table_name = 'messages' AND column_name = 'id'")).rows[0]!.is_identity).toBe("YES");
  });
});

describe("withTx", () => {
  it("commits, rolls back on an error, and gives a broken connection back as broken", async () => {
    const s = await start();
    await call(s, "GET", "/healthz");
    const pool = s.backing.pool;
    await withTx(pool, async (tx) => { await tx.query("INSERT INTO inactive (account) VALUES ('kept')"); });
    await expect(withTx(pool, async (tx) => { await tx.query("INSERT INTO inactive (account) VALUES ('lost')"); throw new Error("boom"); })).rejects.toThrow("boom");
    expect((await pool.query("SELECT account FROM inactive ORDER BY 1")).rows.map((r) => r.account)).toEqual(["kept"]);

    const releases: unknown[] = [];
    const broken: DbPool = {
      query: async () => ({ rows: [] }),
      connect: async () => ({
        query: async () => { throw Object.assign(new Error("gone"), { code: "ECONNRESET" }); },
        release: (destroy) => { releases.push(destroy); },
      }),
    };
    await expect(withTx(broken, async () => 1)).rejects.toThrow("gone");
    expect(releases).toEqual([true]);
  });
});

describe("when the database fails", () => {
  const words = "secret words alice and bob wrote";
  const failing = (armed: { on: boolean }) => (pool: DbPool): DbPool => ({
    query: (t, p) => (armed.on ? Promise.reject(Object.assign(new Error(`duplicate key (alice,bob) ${words}`), { code: "23505" })) : pool.query(t, p)),
    connect: () => (armed.on ? Promise.reject(Object.assign(new Error(`connection to alice's database ${words}`), { code: "ECONNREFUSED" })) : pool.connect()),
  });

  it("answers FAILED with a fixed sentence and logs one line without a name, an id or a word, then recovers", async () => {
    const armed = { on: true };
    const s = await start({ wrapPool: failing(armed) });
    const me = account("alice");
    // The first request needs the migrations, which fail with the database; the next one tries again.
    const first = await call(s, "GET", "/v1/unread", { token: s.token(me) });
    expect([first.status, first.body]).toEqual([500, { error: "Something went wrong. Try again.", code: "FAILED" }]);
    armed.on = false;
    expect((await call(s, "GET", "/v1/unread", { token: s.token(me) })).status).toBe(200);
    // Failing after it is up: a read, a write in a transaction, the health check, a site call.
    armed.on = true;
    const other = account("bob");
    const failures = [
      await call(s, "GET", "/v1/conversations", { token: s.token(me) }),
      await call(s, "POST", "/v1/conversations", { token: s.token(me), body: { grant: s.grant(me, other) } }),
      await call(s, "POST", `/v1/conversations/${crypto.randomUUID()}/messages`, { token: s.token(me), body: { clientId: crypto.randomUUID(), body: words } }),
      await call(s, "GET", "/healthz"),
      await call(s, "GET", "/internal/notices", { token: s.siteToken() }),
    ];
    for (const r of failures) expect([r.status, r.body.code]).toEqual([500, "FAILED"]);
    armed.on = false;
    expect((await call(s, "GET", "/healthz")).status).toBe(200);
    // One line for each failure, kind and database code only (the adapter, which publishes through the same pool, may add its own).
    expect(s.lines.filter((l) => !l.startsWith("[messages] adapter"))).toHaveLength(1 + failures.length);
    for (const line of s.lines) {
      expect(line).toMatch(/^\[messages\] ([A-Z]+|adapter) failed \w+( code=[\w.-]+)?$/);
      for (const leak of ["alice", "bob", "secret", "words", "duplicate", me, other]) expect(line).not.toContain(leak);
    }
    expect(s.lines.some((l) => l.includes("code=23505") || l.includes("code=ECONNREFUSED"))).toBe(true);
  });

  it("never puts what someone wrote into a log, even when it is the thing that made the statement fail", async () => {
    const s = await start();
    const a = member(s, account("a")), b = member(s, account("b"));
    const id = (await a.open(b.id)).body.id;
    // A body that is valid JSON but a conversation that isn't there, and a body that isn't JSON at all.
    await a.call("POST", `/v1/conversations/${id}/messages`, { clientId: "not-a-uuid", body: "words that must not be logged" });
    await call(s, "POST", `/v1/conversations/${id}/messages`, { token: s.token(a.id), body: '{"body": "words that must not be logged"' });
    expect(s.lines).toEqual([]);
  });
});

describe("the connections one instance holds", () => {
  const pooled = "postgres://user:secret@ep-cool-morning-123456-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require";

  it("are one direct connection for LISTEN and at most two pooled ones for queries, closed after a short idle time", async () => {
    const lines: string[] = [];
    const { raw } = makePools({ DATABASE_URL: pooled }, (l) => lines.push(l));
    try {
      expect(raw.query.options.max).toBe(2);
      expect(raw.query.options.idleTimeoutMillis).toBeLessThanOrEqual(10_000);
      expect(raw.query.options.idleTimeoutMillis).toBeGreaterThan(0);
      expect(String(raw.query.options.connectionString)).toContain("-pooler.");
      expect(raw.listen.options.max).toBe(1);
      expect(String(raw.listen.options.connectionString)).not.toContain("-pooler");
      expect(String(raw.listen.options.connectionString)).toContain("ep-cool-morning-123456.us-east-2.aws.neon.tech");
    } finally {
      await raw.query.end();
      await raw.listen.end();
    }
  });

  it("have no setting that raises them, and take the direct address from DATABASE_URL_UNPOOLED when it is given", async () => {
    const { raw } = makePools({ DATABASE_URL: pooled, DATABASE_URL_UNPOOLED: "postgres://u:p@direct.example/db", POOL_MAX: "50", PGPOOLSIZE: "50" }, () => {});
    try {
      expect(raw.query.options.max).toBe(QUERY_POOL_MAX);
      expect(raw.listen.options.max).toBe(LISTEN_POOL_MAX);
      expect(String(raw.listen.options.connectionString)).toContain("direct.example");
    } finally {
      await raw.query.end();
      await raw.listen.end();
    }
  });

  it("survive a dropped idle connection without ending the process, and say so in one line without the address", async () => {
    const lines: string[] = [];
    const { raw } = makePools({ DATABASE_URL: pooled }, (l) => lines.push(l));
    try {
      raw.query.emit("error", new Error(`connection to ${pooled} lost`));
      raw.listen.emit("error", new Error("terminating connection"));
      expect(lines).toHaveLength(2);
      expect(lines.join("\n")).not.toMatch(/secret|neon\.tech|terminating/);
    } finally {
      await raw.query.end();
      await raw.listen.end();
    }
  });
});
