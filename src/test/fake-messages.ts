// An in-memory messages service and a socket to go with it, for the page's tests: the REST calls and events of
// docs/agents/messages.md, with tokens the real `sign` makes. `fetch` and `io` are what the page's client takes.
import { sign, verify } from "@/features/messages/token";
import type { MessagesSite, Person, Pick } from "@/features/messages/site";
import { PAGE_SIZE, type Conversation, type Message, type ServerEvents } from "@/features/messages/wire";

const SECRET = "test-secret-test-secret-test-secret-0123";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const refuse = (status: number, code: string, error = "No.") => json(status, { error, code });

type Room = { id: string; a: string; b: string; messages: Message[]; read: Record<string, number>; blockedBy: Set<string>; openedBy: string; updatedAt: string };

export class FakeSocket {
  connected = false;
  active = true;
  readonly handlers = new Map<string, ((...a: unknown[]) => void)[]>();
  readonly volatile = { emit: (name: string, payload: unknown) => { this.service.typed.push({ name, payload, by: this.user }); } };
  user = "";
  closed = false;
  private wait = 1000;
  constructor(readonly service: FakeService, readonly opts: { auth: (cb: (d: { token: string }) => void) => void }) { void this.connect(); }
  on(name: string, fn: (...a: unknown[]) => void) { this.handlers.set(name, [...(this.handlers.get(name) ?? []), fn]); return this; }
  removeAllListeners() { this.handlers.clear(); return this; }
  fire(name: string, ...args: unknown[]) { this.handlers.get(name)?.forEach((fn) => fn(...args)); }
  connect() {
    this.closed = false;
    this.opts.auth((data) => {
      if (this.closed) return;
      const claims = verify(SECRET, data.token, "member");
      if (!claims || this.service.socketsDown) {
        this.service.refused += 1;
        // As socket.io does: a refusal by the service's middleware ends the attempts (`active` false); no road to it is retried by the client itself.
        this.active = this.service.socketsDown === "unreachable";
        this.fire("connect_error", new Error("refused"));
        if (this.active) { this.wait = Math.min(30_000, this.wait * 2); setTimeout(() => { if (!this.closed && !this.connected) this.connect(); }, this.wait / 2); }
        return;
      }
      this.user = claims.sub; this.connected = true; this.active = true; this.wait = 1000; this.service.connections += 1;
      this.fire("connect");
    });
    return this;
  }
  close() { this.closed = true; this.connected = false; return this; }
  /** The service closes it, as Vercel does after a few minutes. */
  drop(reason = "io server disconnect") { if (!this.connected) return; this.connected = false; this.fire("disconnect", reason); }
  /** The network under it goes quiet: socket.io's own reconnection takes over. */
  lose() { this.drop("transport close"); }
}

export class FakeService {
  readonly secret = SECRET;
  rooms = new Map<string, Room>();
  nextId = 1;
  calls: { method: string; path: string; body: unknown; token: string }[] = [];
  sockets: FakeSocket[] = [];
  typed: { name: string; payload: unknown; by: string }[] = [];
  /** `fetch` rejects as a browser's does with no network. */
  offline = false;
  /** `reject`: the service refuses it (a token it won't take); `unreachable`: no road to it, which socket.io retries by itself. */
  socketsDown: false | "reject" | "unreachable" = false;
  /** A connected socket that, very rarely, never hears an event: while this is on, nothing is pushed. */
  dropEvents = false;
  connections = 0;
  refused = 0;
  /** Answers to hand out, in order, instead of the real ones, for the next calls to `POST …/messages`. */
  failSends: { status: number; code: string; error?: string }[] = [];
  /** A token this old is refused with 401 whatever its claims (the clock of the service). */
  rejectTokensBefore = 0;
  clock = Date.parse("2026-12-20T15:00:00Z");
  people: Person[] = [];
  reports: { id: number; why: string }[] = [];

  constructor(people: Person[] = []) { this.people = people; }

  at(minutes = 0) { return new Date(this.clock + minutes * 60_000).toISOString(); }
  /** Opens (or finds) the conversation of two accounts. */
  room(a: string, b: string, openedBy = a): Room {
    const id = [a, b].sort().join("~");
    let r = this.rooms.get(id);
    if (!r) { r = { id, a, b, messages: [], read: {}, blockedBy: new Set(), openedBy, updatedAt: this.at() }; this.rooms.set(id, r); }
    return r;
  }
  /** One account's words in a conversation, delivered to both sockets as the service would. */
  say(from: string, to: string, body: string, minutes = 0, clientId?: string): Message {
    const r = this.room(from, to, from);
    const m: Message = { id: this.nextId++, conversationId: r.id, from, body, createdAt: this.at(minutes), ...(clientId ? { clientId } : {}) };
    r.messages.push(m); r.updatedAt = m.createdAt;
    this.emit([from, to], "message", m);
    return m;
  }
  emit(users: string[], name: keyof ServerEvents, ...args: unknown[]) {
    if (this.dropEvents) return;
    for (const s of this.sockets) if (s.connected && users.includes(s.user)) s.fire(name, ...args);
  }
  /** The newest socket of an account. */
  socketOf(user: string) { return [...this.sockets].reverse().find((s) => s.user === user && !s.closed) ?? null; }

  private view(r: Room, me: string): Conversation {
    const other = r.a === me ? r.b : r.a;
    const mine = r.read[me] ?? 0;
    return {
      id: r.id, with: other, last: r.messages.at(-1) ?? null, unread: r.messages.filter((m) => m.from !== me && !m.deleted && m.id > mine).length,
      myRead: mine, theirRead: r.read[other] ?? 0, blocked: r.blockedBy.has(me), updatedAt: r.updatedAt,
    };
  }

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (this.offline) throw new TypeError("Failed to fetch");
    const url = new URL(String(input), "https://messages.test");
    const method = init?.method ?? "GET";
    const token = String((init?.headers as Record<string, string> | undefined)?.Authorization ?? "").replace(/^Bearer /, "");
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined;
    this.calls.push({ method, path: url.pathname + url.search, body, token });
    const claims = verify(SECRET, token, "member");
    if (!claims || (this.rejectTokensBefore && claims.exp * 1000 - 600_000 < this.rejectTokensBefore)) return refuse(401, "UNAUTHENTICATED", "Sign in again.");
    const me = claims.sub;
    const p = url.pathname;
    let m: RegExpExecArray | null;

    if (method === "GET" && p === "/v1/conversations") {
      return json(200, { conversations: [...this.rooms.values()].filter((r) => (r.a === me || r.b === me) && (r.messages.length || r.openedBy === me)).map((r) => this.view(r, me)).sort((x, y) => Date.parse(y.updatedAt) - Date.parse(x.updatedAt)) });
    }
    if (method === "POST" && p === "/v1/conversations") {
      const other = String(body?.grant ?? "").replace(/^grant:/, "");
      return json(200, this.view(this.room(me, other, me), me));
    }
    if ((m = /^\/v1\/conversations\/([^/]+)\/messages$/.exec(p)) && method === "GET") {
      const r = this.rooms.get(decodeURIComponent(m[1]!));
      if (!r || (r.a !== me && r.b !== me)) return refuse(404, "NOT_FOUND");
      const before = Number(url.searchParams.get("before")) || Infinity, after = Number(url.searchParams.get("after")) || 0;
      let list = r.messages.filter((x) => x.id < before && x.id > after);
      const earlier = after ? false : list.length > PAGE_SIZE;
      list = after ? list.slice(0, PAGE_SIZE) : list.slice(-PAGE_SIZE);
      return json(200, { messages: list, earlier });
    }
    if ((m = /^\/v1\/conversations\/([^/]+)\/messages$/.exec(p)) && method === "POST") {
      const r = this.rooms.get(decodeURIComponent(m[1]!));
      if (!r || (r.a !== me && r.b !== me)) return refuse(404, "NOT_FOUND");
      const fail = this.failSends.shift();
      if (fail) return refuse(fail.status, fail.code, fail.error);
      const other = r.a === me ? r.b : r.a;
      if (r.blockedBy.has(other) || r.blockedBy.has(me)) return refuse(409, "NOT_AVAILABLE", "You can’t write to her right now.");
      const clientId = String(body?.clientId ?? "");
      const same = r.messages.find((x) => x.from === me && x.clientId === clientId);
      if (same) return json(200, same);
      return json(200, this.say(me, other, String(body?.body ?? ""), 0, clientId));
    }
    if ((m = /^\/v1\/conversations\/([^/]+)\/read$/.exec(p)) && method === "POST") {
      const r = this.rooms.get(decodeURIComponent(m[1]!));
      if (!r) return refuse(404, "NOT_FOUND");
      r.read[me] = Math.max(r.read[me] ?? 0, Number(body?.messageId) || 0);
      this.emit([r.a, r.b], "read", { conversationId: r.id, by: me, messageId: r.read[me] });
      return json(200, { myRead: r.read[me] });
    }
    if ((m = /^\/v1\/conversations\/([^/]+)\/block$/.exec(p))) {
      const r = this.rooms.get(decodeURIComponent(m[1]!));
      if (!r) return refuse(404, "NOT_FOUND");
      if (method === "PUT") r.blockedBy.add(me); else r.blockedBy.delete(me);
      return json(200, this.view(r, me));
    }
    if ((m = /^\/v1\/messages\/(\d+)$/.exec(p)) && method === "DELETE") {
      for (const r of this.rooms.values()) {
        const msg = r.messages.find((x) => x.id === Number(m![1]));
        if (!msg) continue;
        if (msg.from !== me) return refuse(403, "FORBIDDEN");
        const gone: Message = { ...msg, body: "", deleted: true };
        r.messages[r.messages.indexOf(msg)] = gone;
        this.emit([r.a, r.b], "deleted", gone);
        return json(200, gone);
      }
      return refuse(404, "NOT_FOUND");
    }
    return refuse(404, "NOT_FOUND");
  };

  /** What `io(url, options)` returns. */
  io = (_url: string, options: Record<string, unknown>) => {
    const s = new FakeSocket(this, options as { auth: (cb: (d: { token: string }) => void) => void });
    this.sockets.push(s);
    return s;
  };

  tokenFor(me: string, now = Date.now()) { return sign(SECRET, { scope: "member", sub: me }, now); }

  /** The `MessagesSite` of one signed-in member. */
  site(me: string): MessagesSite & { sessions: number } {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the methods below are the site's own, each with its own `this`
    const service = this;
    return {
      sessions: 0,
      async session() { this.sessions += 1; return { url: "https://messages.test", token: service.tokenFor(me), me }; },
      async people(ids) { return service.people.filter((p) => ids.includes(p.id)); },
      async search(words) { return service.people.filter((p) => p.id !== me && p.name.toLowerCase().includes(words.toLowerCase())).slice(0, 20).map((p): Pick => ({ number: 100 + service.people.indexOf(p), name: p.name, area: p.area })); },
      async grant(number) { const p = service.people[number - 100]; if (!p) throw new Error("none"); return { grant: `grant:${p.id}` }; },
      async report(id, why) { service.reports.push({ id, why }); },
    };
  }
}

export const PEOPLE: Person[] = [
  { id: "me", name: "Maya Okafor", area: "Brownstone Brooklyn" },
  { id: "ines", name: "Ines Moreau", area: "Western Queens", slug: "ines-moreau" },
  { id: "cara", name: "Cara Lindqvist", area: "North Brooklyn" },
  { id: "hana", name: "Hana Volkova", area: "" },
];
