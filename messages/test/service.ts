// A real messages service on a random port, over a real database: for this folder's tests, the browser tests and the
// site's own tests (docs/agents/messages.md). `startService()` returns { url, secret, stop } (and the helpers below).
//
// The database is PGlite (Postgres in WebAssembly, in memory) by default. PGlite is one session, so a pg-compatible
// pool over it (`PgliteBacking`) runs one statement or one transaction at a time, which is exactly the isolation a real
// transaction gives, and `LISTEN` goes through PGlite's own `listen`, so the real @socket.io/postgres-adapter runs over
// it and two services sharing one backing hear each other. (pglite-socket was tried first and rejected: it multiplexes
// every connection onto the one session, so two pooled connections' transactions would interleave.)
//
// With MESSAGES_TEST_DATABASE_URL set, the same tests run against a real Postgres instead: each service gets a schema of
// its own (dropped on stop), and two services started with `share` use one schema, as two instances on one database.
import { EventEmitter } from "node:events";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import { sign } from "../../src/features/messages/token.ts";
import { createService, type Service, type ServiceOptions } from "../src/app.ts";
import type { DbClient, DbPool, ListenClient, ListenPool, QueryResult } from "../src/db.ts";
import { LISTEN_POOL_MAX, QUERY_POOL_MAX } from "../src/pools.ts";

class StandInClient extends EventEmitter {
  private released = false;
  constructor(private readonly run: (text: string, params?: unknown[]) => Promise<QueryResult>, private readonly db: PGlite, private readonly done: () => void) { super(); }
  async query(text: string, params?: unknown[]): Promise<QueryResult> {
    const listen = /^\s*LISTEN\s+"([^"]+)"\s*$/i.exec(text);
    if (listen) {
      const channel = listen[1]!;
      // PGlite's returned unlistener writes the channel unquoted and fails on names like these, so a released client
      // simply stops passing news on; the session keeps listening, which costs nothing.
      await this.db.listen(`"${channel}"`, (payload) => { if (!this.released) this.emit("notification", { channel, payload }); });
      return { rows: [] };
    }
    return this.run(text, params);
  }
  release(): void {
    if (this.released) return;
    this.released = true;
    this.done();
  }
}

/** One PGlite database with a pg-shaped pool over it. */
export class PgliteBacking {
  private tail: Promise<void> = Promise.resolve();
  private constructor(readonly db: PGlite) {}
  static async create(): Promise<PgliteBacking> {
    return new PgliteBacking(await PGlite.create());
  }

  private lock(): Promise<() => void> {
    let release!: () => void;
    const mine = new Promise<void>((resolve) => { release = resolve; });
    const turn = this.tail;
    this.tail = turn.then(() => mine);
    return turn.then(() => release);
  }

  private async run(text: string, params?: unknown[]): Promise<QueryResult> {
    if (!params || params.length === 0) {
      // No parameters: the simple protocol, which also takes a file of statements.
      const results = await this.db.exec(text);
      const last = results[results.length - 1];
      return { rows: (last?.rows ?? []) as QueryResult["rows"], rowCount: last?.affectedRows ?? 0 };
    }
    const r = await this.db.query(text, params as unknown[]);
    return { rows: r.rows as QueryResult["rows"], rowCount: r.affectedRows ?? r.rows.length };
  }

  readonly pool: DbPool = {
    query: async (text, params) => {
      const release = await this.lock();
      try { return await this.run(text, params); } finally { release(); }
    },
    connect: async (): Promise<DbClient> => {
      const release = await this.lock();
      let held = true;
      return {
        query: (text, params) => this.run(text, params),
        release: () => { if (held) { held = false; release(); } },
      };
    },
  };

  /** Connections that only listen take no turn: they would otherwise hold the one session forever. */
  readonly listenPool: ListenPool = {
    connect: async (): Promise<ListenClient> => new StandInClient((t, p) => this.pool.query(t, p), this.db, () => {}) as unknown as ListenClient,
  };

  close(): Promise<void> { return this.db.close(); }
}

export type Instance = { pool: DbPool; listenPool: ListenPool; end: () => Promise<void> };
export type Backing = {
  /** The test's own connection to the database (not an instance's). */
  pool: DbPool;
  listenPool: ListenPool;
  /** The pools of one more instance: each has its own, as in production, so two on one database hold two of each. */
  instance: () => Instance;
  channelPrefix: string;
  close: () => Promise<void>;
  kind: "pglite" | "postgres";
  pglite?: PgliteBacking;
  refs: number;
};

async function createBacking(): Promise<Backing> {
  const channelPrefix = `t${randomBytes(4).toString("hex")}`;
  const url = process.env.MESSAGES_TEST_DATABASE_URL;
  if (!url) {
    const b = await PgliteBacking.create();
    return { pool: b.pool, listenPool: b.listenPool, instance: () => ({ pool: b.pool, listenPool: b.listenPool, end: async () => {} }), channelPrefix, close: () => b.close(), kind: "pglite", pglite: b, refs: 1 };
  }
  const schema = `messages_test_${randomBytes(6).toString("hex")}`;
  const admin = new pg.Pool({ connectionString: url, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  // The connections an instance holds in production (src/pools.ts): the whole suite must work on two for queries and one
  // for LISTEN, so a path that took a third connection while holding one would show up here as a hang.
  const config = { connectionString: url, options: `-c search_path=${schema}` };
  const make = () => {
    const pool = new pg.Pool({ ...config, max: QUERY_POOL_MAX, idleTimeoutMillis: 5_000 });
    const listenPool = new pg.Pool({ ...config, max: LISTEN_POOL_MAX });
    for (const p of [pool, listenPool]) p.on("error", () => {});
    return { pool, listenPool };
  };
  const own = make();
  admin.on("error", () => {});
  return {
    pool: own.pool as unknown as DbPool,
    listenPool: own.listenPool as unknown as ListenPool,
    instance: () => {
      const one = make();
      return { pool: one.pool as unknown as DbPool, listenPool: one.listenPool as unknown as ListenPool, end: async () => { await one.pool.end(); await one.listenPool.end(); } };
    },
    channelPrefix,
    kind: "postgres",
    refs: 1,
    close: async () => {
      await own.pool.end();
      await own.listenPool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    },
  };
}

export type StartOptions = Partial<Pick<ServiceOptions, "secret" | "allowedOrigins" | "demo" | "now" | "socket" | "adapter" | "migrate">> & {
  /** The port to listen on (default: a free one). */
  port?: number;
  /** Another running service: this one is a second instance on the same database. */
  share?: Started;
  /** Puts something between the service and its database (a test that makes the database fail). */
  wrapPool?: (pool: DbPool) => DbPool;
  /** Puts something between the adapter and its listening connection (a LISTEN that is slow, a listener that drops). */
  wrapListenPool?: (pool: ListenPool) => ListenPool;
};

export type Started = {
  url: string;
  secret: string;
  stop: () => Promise<void>;
  service: Service;
  backing: Backing;
  /** The one origin the service allows by default. */
  origin: string;
  /** What the service logged, one line each. */
  lines: string[];
  /** A member token for `account` (issued at `issuedAt`, ms; default now). */
  token: (account: string, issuedAt?: number) => string;
  /** A grant for `account` to open a conversation with `other`. */
  grant: (account: string, other: string, issuedAt?: number) => string;
  /** The site's own token. */
  siteToken: (issuedAt?: number) => string;
};

const SECRET_LENGTH = 48;
export const ORIGIN = "https://site.example";

export async function startService(options: StartOptions = {}): Promise<Started> {
  const backing = options.share ? options.share.backing : await createBacking();
  if (options.share) backing.refs += 1;
  const secret = options.secret ?? options.share?.secret ?? randomBytes(SECRET_LENGTH / 2).toString("hex");
  const lines: string[] = [];
  const clock = options.now ?? Date.now;
  const adapter = options.adapter === false ? false : { channelPrefix: backing.channelPrefix, ...(options.adapter ?? {}) };
  const mine = backing.instance();
  const service = createService({
    pool: options.wrapPool ? options.wrapPool(mine.pool) : mine.pool,
    listenPool: options.wrapListenPool ? options.wrapListenPool(mine.listenPool) : mine.listenPool,
    secret,
    allowedOrigins: options.allowedOrigins ?? [ORIGIN],
    demo: options.demo,
    now: options.now,
    migrate: options.migrate,
    socket: options.socket,
    adapter,
    log: (line) => lines.push(line),
  });
  await new Promise<void>((resolve) => service.listen(options.port ?? 0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  let stopped = false;
  return {
    url, secret, service, backing, lines, origin: ORIGIN,
    token: (account, issuedAt = clock()) => sign(secret, { scope: "member", sub: account }, issuedAt),
    grant: (account, other, issuedAt = clock()) => sign(secret, { scope: "open", sub: account, with: other }, issuedAt),
    siteToken: (issuedAt = clock()) => sign(secret, { scope: "site", sub: "site" }, issuedAt),
    stop: async () => {
      if (stopped) return;
      stopped = true;
      await service.shutdown();
      await mine.end();
      backing.refs -= 1;
      if (backing.refs === 0) await backing.close();
    },
  };
}
