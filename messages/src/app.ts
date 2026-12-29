// The messages service (docs/agents/messages.md): plain node:http with a small hand-written router, and Socket.IO 4.8
// attached for the live part. `createService` returns the `http.Server`; Vercel's entry exports it (api/server.ts).
// Every answer is JSON, `Cache-Control: no-store`; every refusal is `{ error, code }` (errors.ts).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createAdapter } from "@socket.io/postgres-adapter";
import { Server as IoServer, type Socket } from "socket.io";
import { cleanBody, NOTICE_AFTER_SECONDS, TYPING_EVERY_MS, type ClientEvents, type Message, type ServerEvents } from "../../src/features/messages/wire.ts";
import { verify } from "../../src/features/messages/token.ts";
import { demoRoutes, DemoRefused, prepareDemo, type DemoRoute } from "./demo.ts";
import { migrate, type DbPool, type ListenPool } from "./db.ts";
import { Refusal, SENTENCE, refuse } from "./errors.ts";
import { MEMBER_CALLS_PER_MINUTE, MEMBER_SOCKETS, MEMBER_TYPING_PER_MINUTE, perMinute } from "./limits.ts";
import { watchListening, type Listening } from "./listen.ts";
import * as store from "./store.ts";

export type ServiceOptions = {
  pool: DbPool;
  /** An unpooled connection for LISTEN (Neon's transaction pooler can't hold one). Without it `pool` listens too. */
  listenPool?: ListenPool;
  /** The key shared with the site (MESSAGES_SECRET), at least 32 characters. */
  secret: string;
  /** Exact origins that may call from a browser. No wildcard, no credentials. */
  allowedOrigins: string[];
  /** DEMO=on: the made-up members and /demo/*. Refuses to start over a database that holds a real account. */
  demo?: boolean;
  now?: () => number;
  /** One line at a time, never with a message's words, a name or an id of a person. Default: console.error. */
  log?: (line: string) => void;
  /** Run the migrations before the first answer (default). */
  migrate?: boolean;
  /**
   * Fan-out between instances through Postgres (default). Every NOTIFY keeps a serverless database awake, so its
   * heartbeat is long. `false`: this instance alone.
   *
   * The adapter starts its LISTEN in the background, so a handshake waits (up to `listenWaitMs`, 8 s) until it has
   * completed, then is refused with FAILED so the client asks again; and when the listening connection is lost later the
   * instance's sockets are closed, so their tabs reconnect (once it listens again) and catch up.
   */
  adapter?: false | { heartbeatIntervalMs?: number; heartbeatTimeoutMs?: number; cleanupIntervalMs?: number; channelPrefix?: string; listenWaitMs?: number };
  socket?: { pingIntervalMs?: number; pingTimeoutMs?: number };
};

export type Service = Server & {
  /** Migrations and the demo's seed, once; rejects if the database can't be reached or the demo refuses. */
  ready(): Promise<void>;
  io: IoServer<ClientEvents, ServerEvents>;
  /** Whether this instance can hear the others (always true without the adapter). Not `listening`: that is http.Server's own. */
  hears(): boolean;
  /** Closes the sockets, the adapter and the server. Never the pools: they are the caller's. */
  shutdown(): Promise<void>;
};

const BODY_LIMIT = 16 * 1024;
const BIG_BODY_LIMIT = 1024 * 1024;
const ACCOUNT_MAX = 200;
const MAX_TIMER = 2 ** 31 - 1;
const room = (account: string) => `user:${account}`;
const TYPING_SLACK = 0.9;
const TYPING_GAP_MS = 250;
const TYPING_CACHE = 100;
const LISTEN_WAIT_MS = 8_000;

type Kind = "member" | "site" | "open" | "demo";
type Call = { req: IncomingMessage; me: string; params: string[]; query: URLSearchParams; body: () => Promise<Record<string, unknown>> };
type Handler = (c: Call) => Promise<{ status?: number; body: unknown; headers?: Record<string, string> }>;
type Route = { method: string; path: RegExp; kind: Kind; limit?: number; run: Handler };

const json = (body: unknown, status = 200) => ({ status, body });
const uuid = "([0-9a-f-]{36})";
const digits = /^\d{1,15}$/;
const isAccount = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= ACCOUNT_MAX;

function originAllowed(origin: string | undefined, list: Set<string>, host: string | undefined, sameOrigin: boolean): boolean {
  if (origin === undefined) return true;
  if (list.has(origin)) return true;
  // The demo's own page is served from the same host: its Origin is that host's.
  if (sameOrigin && host) {
    try { return new URL(origin).host === host; } catch { return false; }
  }
  return false;
}

/** Only what a log line may say about a failure: its kind and a database code, never its message. */
function describe(error: unknown): string {
  const e = error as { name?: unknown; code?: unknown } | null;
  const name = typeof e?.name === "string" ? e.name.replace(/[^\w.-]/g, "").slice(0, 40) : "unknown";
  const code = typeof e?.code === "string" ? ` code=${e.code.replace(/[^\w.-]/g, "").slice(0, 20)}` : "";
  return `${name}${code}`;
}

function int(v: unknown): number | null {
  if (typeof v === "number" && Number.isSafeInteger(v) && v > 0) return v;
  if (typeof v === "string" && digits.test(v) && Number(v) > 0) return Number(v);
  return null;
}

export function createService(options: ServiceOptions): Service {
  const { pool, secret } = options;
  if (typeof secret !== "string" || secret.length < 32) throw new Error("MESSAGES_SECRET must be at least 32 characters");
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => console.error(line));
  const origins = new Set(options.allowedOrigins.map((o) => o.replace(/\/+$/, "")));
  const ctx: store.Ctx = { pool, now };
  const mayCall = perMinute(MEMBER_CALLS_PER_MINUTE, now), mayType = perMinute(MEMBER_TYPING_PER_MINUTE, now);
  const demo = options.demo ? demoRoutes({ ctx, secret, now }) : null;

  // ---------------------------------------------------------------------------------------------------------------
  // Sockets.

  const server = createServer((req, res) => { void handle(req, res); });
  const io = new IoServer<ClientEvents, ServerEvents>(server, {
    path: "/socket.io",
    transports: ["websocket"],
    serveClient: false,
    cors: { origin: [...origins], credentials: false },
    allowRequest: (req, cb) => cb(null, originAllowed(req.headers.origin, origins, req.headers.host, !!options.demo)),
    pingInterval: options.socket?.pingIntervalMs ?? 25_000,
    pingTimeout: options.socket?.pingTimeoutMs ?? 20_000,
    maxHttpBufferSize: 2048,
    connectTimeout: 10_000,
  });

  const listenWaitMs = options.adapter === false ? 0 : options.adapter?.listenWaitMs ?? LISTEN_WAIT_MS;
  let hearing: Listening | null = null;
  if (options.adapter !== false) {
    const a = options.adapter ?? {};
    const channelPrefix = a.channelPrefix ?? "socket.io";
    // The adapter takes one pool; its publishes use the ordinary one and its one listening connection comes from the
    // unpooled pool, through a wrapper that notes when its LISTEN has completed and when that connection goes (listen.ts).
    hearing = watchListening({
      query: (text, params) => pool.query(text, params),
      from: options.listenPool ?? (pool as unknown as ListenPool),
      channel: `${channelPrefix}#/`,
      log,
      describe,
      onLost: () => {
        // Deaf from here: close this instance's sockets, so each tab reconnects and asks for what it missed. The
        // connection itself is closed (the client reads "transport close" and reconnects on its own, with its backoff
        // and jitter), not `disconnect(true)`, which it reads as "io server disconnect" and never retries by itself. A
        // handshake meanwhile waits for the adapter's own reconnection (below).
        let closed = 0;
        for (const socket of io.sockets.sockets.values()) { socket.conn.close(); closed += 1; }
        log(`[messages] listening connection lost; closed ${closed} socket${closed === 1 ? "" : "s"}`);
      },
    });
    const heartbeatIntervalMs = a.heartbeatIntervalMs ?? 60_000;
    io.adapter(createAdapter(hearing.facade as never, {
      channelPrefix,
      heartbeatInterval: heartbeatIntervalMs,
      heartbeatTimeout: a.heartbeatTimeoutMs ?? Math.round(heartbeatIntervalMs * 2.5),
      cleanupInterval: a.cleanupIntervalMs ?? 600_000,
      errorHandler: (e: unknown) => log(`[messages] adapter failed ${describe(e)}`),
    }));
  }

  io.use((socket, next) => {
    const claims = verify(secret, (socket.handshake.auth as { token?: unknown } | undefined)?.token, "member", now());
    if (!claims) return next(new Error("UNAUTHENTICATED"));
    socket.data.me = claims.sub;
    socket.data.exp = claims.exp;
    const enter = (heard: boolean) => {
      if (!heard) return next(new Error("FAILED"));
      let hers = 0;
      for (const s of io.sockets.sockets.values()) if (s.data.me === claims.sub) hers += 1;
      next(hers >= MEMBER_SOCKETS ? new Error("RATE_LIMITED") : undefined);
    };
    if (!hearing) return enter(true);
    // A token is checked first (cheap, and a forged one is never made to wait). Then the handshake waits until this
    // instance can hear the others: a message sent meanwhile would not reach her. Past the limit it is refused, and the
    // client asks again.
    void hearing.until(listenWaitMs).then(enter);
  });

  io.on("connection", (socket: Socket<ClientEvents, ServerEvents>) => {
    // Lost between the wait and here: the same as lost a moment later.
    if (hearing && !hearing.listening()) { socket.conn.close(); return; }
    const me = String(socket.data.me);
    void socket.join(room(me));
    // The token's time is the socket's: she reconnects with a fresh one.
    const left = Math.max(0, Number(socket.data.exp) * 1000 - now());
    const timer = setTimeout(() => socket.disconnect(true), Math.min(left, MAX_TIMER));
    timer.unref?.();
    socket.on("disconnect", () => clearTimeout(timer));

    // Typing: membership is asked once per conversation for this socket; a block or a departure is asked each time.
    const peers = new Map<string, string | null>();
    const lastTyping = new Map<string, number>();
    let lastAny = 0;
    socket.on("typing", (payload) => {
      void (async () => {
        const id = (payload as { conversationId?: unknown } | null)?.conversationId;
        if (typeof id !== "string" || id.length > 64) return;
        const t = now();
        if (t - lastAny < TYPING_GAP_MS) return;
        lastAny = t;
        if (!mayType(me)) return;
        const last = lastTyping.get(id);
        if (last !== undefined && t - last < TYPING_EVERY_MS * TYPING_SLACK) return;
        if (!peers.has(id)) {
          if (peers.size >= TYPING_CACHE) peers.clear();
          peers.set(id, await store.peerOf(ctx, me, id));
        }
        const peer = peers.get(id);
        if (!peer) return;
        if (lastTyping.size >= TYPING_CACHE) lastTyping.clear();
        lastTyping.set(id, t);
        if (!(await store.mayPass(ctx, me, peer))) return;
        io.to(room(peer)).emit("typing", { conversationId: id, from: me });
      })().catch((e: unknown) => log(`[messages] typing failed ${describe(e)}`));
    });
  });

  // News goes out only after the commit, to rooms named by the database's own rows, never by what a browser sent.
  const tell = (fn: () => void) => { try { fn(); } catch (e) { log(`[messages] emit failed ${describe(e)}`); } };
  const withoutKey = (m: Message): Message => { const { clientId: _clientId, ...rest } = m; return rest; };

  // ---------------------------------------------------------------------------------------------------------------
  // The routes.

  let pinging: Promise<void> | null = null;
  const routes: Route[] = [
    {
      method: "GET", path: /^\/v1\/conversations$/, kind: "member",
      run: async ({ me }) => json({ conversations: await store.listConversations(ctx, me) }),
    },
    {
      method: "POST", path: /^\/v1\/conversations$/, kind: "member",
      run: async ({ me, body }) => {
        const { grant } = await body();
        if (typeof grant !== "string") return refuse("INVALID");
        const claims = verify(secret, grant, "open", now());
        // A grant is her own, for one other member, for a minute.
        if (!claims || claims.sub !== me) return refuse("FORBIDDEN");
        const { conversation, created } = await store.openConversation(ctx, me, claims.with);
        if (created) tell(() => io.to(room(me)).emit("changed"));
        return json(conversation);
      },
    },
    {
      method: "GET", path: new RegExp(`^/v1/conversations/${uuid}/messages$`), kind: "member",
      run: async ({ me, params, query }) => {
        const cursor: { before?: number; after?: number } = {};
        for (const key of ["before", "after"] as const) {
          const raw = query.get(key);
          if (raw === null) continue;
          if (!digits.test(raw)) return refuse("INVALID");
          cursor[key] = Number(raw);
        }
        return json(await store.getMessages(ctx, me, params[0]!, cursor));
      },
    },
    {
      method: "POST", path: new RegExp(`^/v1/conversations/${uuid}/messages$`), kind: "member",
      run: async ({ me, params, body }) => {
        const { clientId, body: words } = await body();
        const clean = cleanBody(words);
        if (clean === null || typeof clientId !== "string" || !store.isUuid(clientId)) return refuse("INVALID");
        const sent = await store.sendMessage(ctx, me, params[0]!, clientId, clean);
        if (!sent.replay) {
          tell(() => {
            io.to(room(me)).emit("message", sent.message);
            io.to(room(sent.other)).emit("message", withoutKey(sent.message));
          });
        }
        return json(sent.message, sent.replay ? 200 : 201);
      },
    },
    {
      method: "POST", path: new RegExp(`^/v1/conversations/${uuid}/read$`), kind: "member",
      run: async ({ me, params, body }) => {
        const id = int((await body()).messageId);
        if (id === null) return refuse("INVALID");
        const done = await store.markRead(ctx, me, params[0]!, id);
        if (done.advanced || done.tell) {
          tell(() => {
            const news = { conversationId: params[0]!, by: me, messageId: done.myRead };
            // Her own tabs hear it when it moved; the other member only when no block or departure stands between them.
            if (done.advanced) io.to(room(me)).emit("read", news);
            if (done.tell) io.to(room(done.other)).emit("read", news);
          });
        }
        return json({ myRead: done.myRead });
      },
    },
    {
      method: "PUT", path: new RegExp(`^/v1/conversations/${uuid}/block$`), kind: "member",
      run: async ({ me, params }) => {
        const done = await store.setBlock(ctx, me, params[0]!, true);
        // Only her own tabs hear of it; the other member is never told.
        tell(() => io.to(room(me)).emit("changed"));
        return json(done.conversation);
      },
    },
    {
      method: "DELETE", path: new RegExp(`^/v1/conversations/${uuid}/block$`), kind: "member",
      run: async ({ me, params }) => {
        const done = await store.setBlock(ctx, me, params[0]!, false);
        tell(() => io.to(room(me)).emit("changed"));
        return json(done.conversation);
      },
    },
    {
      method: "DELETE", path: /^\/v1\/messages\/(\d{1,15})$/, kind: "member",
      run: async ({ me, params }) => {
        const done = await store.deleteMessage(ctx, me, Number(params[0]));
        tell(() => {
          io.to(room(me)).emit("deleted", done.message);
          io.to(room(done.other)).emit("deleted", withoutKey(done.message));
        });
        return json(done.message);
      },
    },
    {
      method: "GET", path: /^\/v1\/unread$/, kind: "member",
      run: async ({ me }) => json({ count: await store.unreadCount(ctx, me) }),
    },

    // The site's own calls.
    {
      method: "GET", path: /^\/internal\/notices$/, kind: "site",
      run: async () => json({ notices: await store.dueNotices(ctx, NOTICE_AFTER_SECONDS) }),
    },
    {
      method: "POST", path: /^\/internal\/notices\/ack$/, kind: "site", limit: BIG_BODY_LIMIT, // 500 notices' ids are about 60 KB
      run: async ({ body }) => {
        const { ids } = await body();
        if (!Array.isArray(ids) || ids.length > 500) return refuse("INVALID");
        return json({ acked: await store.ackNotices(ctx, ids) });
      },
    },
    {
      method: "GET", path: /^\/internal\/users$/, kind: "site",
      run: async ({ query }) => {
        const after = query.get("after") ?? "";
        if (after.length > ACCOUNT_MAX) return refuse("INVALID");
        return json(await store.listUsers(ctx, after));
      },
    },
    {
      method: "PUT", path: /^\/internal\/inactive$/, kind: "site", limit: BIG_BODY_LIMIT,
      run: async ({ body }) => {
        const { ids } = await body();
        if (!Array.isArray(ids) || ids.length > 100_000 || !ids.every(isAccount)) return refuse("INVALID");
        return json({ ids: await store.setInactive(ctx, ids) });
      },
    },
    {
      method: "DELETE", path: /^\/internal\/users\/([^/]+)$/, kind: "site",
      run: async ({ params }) => {
        let id: string;
        try { id = decodeURIComponent(params[0]!); } catch { return refuse("INVALID"); }
        if (!isAccount(id)) return refuse("INVALID");
        const done = await store.eraseUser(ctx, id);
        tell(() => {
          for (const other of done.others) io.to(room(other)).emit("changed");
          io.in(room(id)).disconnectSockets(true);
        });
        return json({ erased: done.erased });
      },
    },
    {
      method: "GET", path: /^\/internal\/messages\/(\d{1,15})$/, kind: "site",
      run: async ({ params, query }) => {
        const reader = query.get("reader");
        if (!isAccount(reader)) return refuse("INVALID");
        return json(await store.messageForReport(ctx, Number(params[0]), reader));
      },
    },
    {
      method: "GET", path: /^\/healthz$/, kind: "open",
      run: async () => {
        // Open to anyone, so asked together they are one question to the database.
        await (pinging ??= store.ping(ctx).finally(() => { pinging = null; }));
        return json({ ok: true });
      },
    },
  ];

  const demoTable: Route[] = (demo ?? []).map((d: DemoRoute) => ({
    method: d.method, path: d.path, kind: "demo" as const,
    run: async (c: Call) => json(await d.run({ params: c.params, body: c.body })),
  }));

  // ---------------------------------------------------------------------------------------------------------------
  // The request.

  let readyOnce: Promise<void> | null = null;
  let refused: Error | null = null;
  const ready = (): Promise<void> => {
    if (refused) return Promise.reject(refused);
    readyOnce ??= (async () => {
      if (options.migrate !== false) await migrate(pool);
      if (options.demo) await prepareDemo(ctx);
    })().catch((e: unknown) => {
      readyOnce = null;
      if (e instanceof DemoRefused) refused = e;
      throw e;
    });
    return readyOnce;
  };

  function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
    if (res.headersSent) return;
    const text = JSON.stringify(body);
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(text), ...headers });
    res.end(text);
  }

  async function readJson(req: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > limit) return refuse("INVALID", 413);
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > limit) return refuse("INVALID", 413);
      chunks.push(chunk);
    }
    if (size === 0) return {};
    let value: unknown;
    try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return refuse("INVALID"); }
    if (typeof value !== "object" || value === null || Array.isArray(value)) return refuse("INVALID");
    return value as Record<string, unknown>;
  }

  function bearer(req: IncomingMessage): string | null {
    const h = req.headers.authorization;
    const m = typeof h === "string" ? /^Bearer ([\w.-]{1,2000})$/i.exec(h) : null;
    return m ? m[1]! : null;
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const sameOrigin = !!options.demo;
    const origin = req.headers.origin;
    try {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (origin !== undefined) {
        if (!originAllowed(origin, origins, req.headers.host, sameOrigin)) return send(res, 403, { error: SENTENCE.FORBIDDEN, code: "FORBIDDEN" });
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
      }
      if (req.method === "OPTIONS") {
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
        res.setHeader("Access-Control-Max-Age", "600");
        res.writeHead(204);
        return void res.end();
      }
      // The target is read as it was sent: one leading slash, no host in it (`//x/v1/unread` is no address of ours).
      const target = req.url ?? "/";
      const mark = target.indexOf("?");
      const path = mark < 0 ? target : target.slice(0, mark);
      if (!path.startsWith("/") || path.startsWith("//")) return send(res, 404, { error: SENTENCE.NOT_FOUND, code: "NOT_FOUND" });
      const query = new URLSearchParams(mark < 0 ? "" : target.slice(mark + 1));
      const all = demo ? [...routes, ...demoTable] : routes;
      const here = all.filter((r) => r.path.test(path));
      if (here.length === 0) return send(res, 404, { error: SENTENCE.NOT_FOUND, code: "NOT_FOUND" });
      const route = here.find((r) => r.method === req.method);
      if (!route) return send(res, 405, { error: SENTENCE.INVALID, code: "INVALID" }, { Allow: [...new Set(here.map((r) => r.method))].join(", ") });

      let me = "";
      if (route.kind === "member" || route.kind === "site") {
        const token = bearer(req);
        const claims = token === null ? null : route.kind === "site" ? verify(secret, token, "site", now()) : verify(secret, token, "member", now());
        if (!claims) return send(res, 401, { error: SENTENCE.UNAUTHENTICATED, code: "UNAUTHENTICATED" });
        me = claims.sub;
        if (route.kind === "member" && !mayCall(me)) return refuse("RATE_LIMITED", undefined, { "Retry-After": "60" });
      }
      await ready();
      const match = route.path.exec(path)!;
      let parsed: Promise<Record<string, unknown>> | null = null;
      const answer = await route.run({
        req, me,
        params: match.slice(1),
        query,
        body: () => (parsed ??= readJson(req, route.limit ?? BODY_LIMIT)),
      });
      send(res, answer.status ?? 200, answer.body, answer.headers);
    } catch (error) {
      if (error instanceof Refusal) {
        if (error.status === 413) {
          // The rest of an oversized body is not read: close once the answer is out.
          res.setHeader("Connection", "close");
          const socket = req.socket;
          res.once("finish", () => socket?.destroy());
        }
        return send(res, error.status, { error: error.message, code: error.code }, error.headers);
      }
      log(`[messages] ${req.method ?? "?"} failed ${describe(error)}`);
      send(res, 500, { error: SENTENCE.FAILED, code: "FAILED" });
    }
  }

  const service: Service = Object.assign(server, {
    ready,
    io,
    hears: () => hearing?.listening() ?? true,
    shutdown: () => new Promise<void>((resolve) => {
      // First: connections the adapter had not finished setting up are freed, and a handshake still waiting is let go of
      // now rather than after its limit. (The adapter's own close can only release the connection it already has.)
      hearing?.close();
      void io.close(() => resolve());
      server.closeAllConnections?.();
    }),
  });
  return service;
}
