// Everything the messages page does that isn't drawing: it asks the service, listens to its socket, and keeps what it
// learns in the react-query cache, so a message that arrives by answer or by event lands once and in its place. Sending is
// an outbox, one conversation at a time and in order; a failure keeps her words. Browser code with no server import: it
// reaches the service through `createApi` and the site through `MessagesSite` (docs/agents/messages.md).
import type { QueryClient } from "@tanstack/react-query";
import { canRetry, Refusal } from "@/app/refusal";
import { byRecent, type Outgoing } from "./messages-format.ts";
import { createApi, type Api, type ApiOptions } from "./messages-client.ts";
import { createLive, type Live, type LoadIo } from "./messages-live.ts";
import type { MessagesSite, Person } from "./site.ts";
import { PAGE_SIZE, TYPING_MS, type Conversation, type Message, type MessagePage } from "./wire.ts";

export type ThreadData = MessagePage;
export const keys = {
  list: ["messages", "conversations"] as const,
  thread: (id: string) => ["messages", "thread", id] as const,
  draft: (id: string) => ["messages", "draft", id] as const,
};

/** A value React reads with `useSyncExternalStore`: replaced, never changed in place. */
export class Store<T> {
  private listeners = new Set<() => void>();
  constructor(private value: T) {}
  get = () => this.value;
  set(next: T) { if (!Object.is(next, this.value)) { this.value = next; this.listeners.forEach((l) => l()); } }
  update(fn: (v: T) => T) { this.set(fn(this.value)); }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
}

/** No socket for this long and the page says it is reconnecting. A close every few minutes is normal and shows nothing. */
export const QUIET_MS = 10_000;
/** With no socket, how often the page asks. */
export const POLL_MS = 10_000;
/** With a socket, how often the page asks anyway: a socket can, very rarely, be connected and still miss an event. */
export const SYNC_MS = 60_000;
/** After this many full pages of what was missed, the page reads the newest page afresh instead. */
const CATCH_UP_PAGES = 10;

export const newId = (): string => {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  b[6] = (b[6]! & 0x0f) | 0x40; b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

/** Messages by id, each once, oldest first; one already there is replaced (a deleted message keeps its place). */
export function mergeMessages(have: readonly Message[], more: readonly Message[]): Message[] {
  const byId = new Map<number, Message>();
  for (const m of have) byId.set(m.id, m);
  for (const m of more) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

export type ControllerOptions = { site: MessagesSite; qc: QueryClient; fetch?: ApiOptions["fetch"]; loadIo?: LoadIo; visible?: () => boolean };

export class MessagesController {
  readonly site: MessagesSite;
  readonly qc: QueryClient;
  readonly api: Api;
  /** Reconnecting… is shown. */
  readonly reconnecting = new Store(false);
  readonly outbox = new Store<ReadonlyMap<string, readonly Outgoing[]>>(new Map());
  readonly typing = new Store<ReadonlyMap<string, string>>(new Map());
  /** Conversations she was told she can't write in any more (the other left, or blocked her). */
  readonly unavailable = new Store<ReadonlySet<string>>(new Set());
  readonly people = new Store<Readonly<Record<string, Person>>>({});
  private live: Live;
  private visible: () => boolean;
  private asked = new Set<string>();
  private sending = new Set<string>();
  private reading = new Map<string, number>();
  private typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private quiet: ReturnType<typeof setTimeout> | undefined;
  private poll: ReturnType<typeof setInterval> | undefined;
  private sync: ReturnType<typeof setInterval> | undefined;
  private running = false;
  private connected = false;

  constructor({ site, qc, fetch, loadIo, visible }: ControllerOptions) {
    this.site = site;
    this.qc = qc;
    this.visible = visible ?? (() => typeof document === "undefined" || document.visibilityState !== "hidden");
    this.api = createApi(site, fetch ? { fetch } : {});
    this.live = createLive(this.api, {
      connected: (again) => this.onConnected(again),
      down: () => this.onDown(),
      events: {
        message: (m) => this.receive(m),
        deleted: (m) => this.receive(m),
        read: (r) => this.onRead(r),
        typing: (t) => this.onTyping(t),
        changed: () => void this.refreshList(),
      },
    }, loadIo ? { loadIo } : {});
  }

  /** Whose account this is, once the first session has come. */
  me = () => this.api.me() ?? "";

  start() {
    if (this.running) return;
    this.running = true;
    this.api.start();
    this.live.start();
    document.addEventListener("visibilitychange", this.onVisible);
    this.onDown(); // until the socket opens, it asks every ten seconds
  }

  stop() {
    this.running = false;
    this.api.stop();
    this.live.stop();
    document.removeEventListener("visibilitychange", this.onVisible);
    clearTimeout(this.quiet); clearInterval(this.poll); clearInterval(this.sync);
    this.quiet = this.poll = this.sync = undefined;
    this.typingTimers.forEach(clearTimeout);
    this.typingTimers.clear();
    this.connected = false;
  }

  private onVisible = () => { if (this.visible()) void this.catchUp(); };

  private onConnected(again: boolean) {
    this.connected = true;
    clearTimeout(this.quiet); clearInterval(this.poll);
    this.quiet = this.poll = undefined;
    this.reconnecting.set(false);
    if (again || this.hasData()) void this.catchUp();
    // Connected, she still asks once a minute while the page is visible: the list and what is newer than the newest message she has.
    clearInterval(this.sync);
    this.sync = setInterval(() => { if (this.connected && this.visible()) void this.catchUp(); }, SYNC_MS);
  }

  private onDown() {
    this.connected = false;
    clearInterval(this.sync); this.sync = undefined;
    if (!this.running) return;
    this.quiet ??= setTimeout(() => { if (!this.connected) this.reconnecting.set(true); }, QUIET_MS);
    this.poll ??= setInterval(() => { if (!this.connected && this.visible()) void this.catchUp(); }, POLL_MS);
  }

  private hasData() { return this.qc.getQueryData(keys.list) !== undefined; }

  // ── Reading ────────────────────────────────────────────────────────────────────────────────────────────────

  async loadList(): Promise<Conversation[]> {
    const { conversations } = await this.api.call<{ conversations: Conversation[] }>("GET", "/v1/conversations");
    const list = byRecent(conversations);
    this.qc.setQueryData(keys.list, list);
    void this.ensurePeople(list.map((c) => c.with));
    return list;
  }

  async loadThread(id: string): Promise<ThreadData> {
    const page = await this.api.call<MessagePage>("GET", `/v1/conversations/${id}/messages`);
    const data = { messages: mergeMessages([], page.messages), earlier: page.earlier };
    this.qc.setQueryData(keys.thread(id), data);
    return data;
  }

  /** The page of messages before the oldest she has. */
  async loadEarlier(id: string): Promise<void> {
    const have = this.qc.getQueryData<ThreadData>(keys.thread(id));
    const oldest = have?.messages[0]?.id;
    if (!have || oldest === undefined) return;
    const page = await this.api.call<MessagePage>("GET", `/v1/conversations/${id}/messages?before=${oldest}`);
    this.qc.setQueryData<ThreadData>(keys.thread(id), (d) => d && { messages: mergeMessages(d.messages, page.messages), earlier: page.earlier });
  }

  /** The list again, quietly: an answer replaces it, a failure leaves what she has. */
  async refreshList(): Promise<void> {
    try { await this.loadList(); } catch { /* the next event or poll tries again */ }
  }

  /** What came while she wasn't listening: the list, and every open conversation's messages after its newest. */
  async catchUp(): Promise<void> {
    if (!this.hasData() && !this.qc.getQueryCache().findAll({ queryKey: ["messages", "thread"] }).length) return;
    const threads = this.qc.getQueryCache().findAll({ queryKey: ["messages", "thread"] }).map((q) => q.queryKey[2] as string);
    await Promise.all([this.refreshList(), ...threads.map((id) => this.fetchAfter(id).catch(() => {}))]);
  }

  private async fetchAfter(id: string): Promise<void> {
    for (let pages = 0; pages < CATCH_UP_PAGES; pages++) {
      const have = this.qc.getQueryData<ThreadData>(keys.thread(id));
      if (!have) return;
      const newest = have.messages.at(-1)?.id;
      if (newest === undefined) { await this.loadThread(id); return; }
      const page = await this.api.call<MessagePage>("GET", `/v1/conversations/${id}/messages?after=${newest}`);
      for (const m of page.messages) this.receive(m, true);
      if (page.messages.length < PAGE_SIZE) return;
    }
    await this.loadThread(id); // so much came that the newest page is the honest answer
  }

  /** The people behind these account ids, asked for once; one the site can't name comes back as gone. */
  async ensurePeople(ids: string[]): Promise<void> {
    const missing = [...new Set(ids)].filter((id) => !this.people.get()[id] && !this.asked.has(id));
    if (!missing.length) return;
    missing.forEach((id) => this.asked.add(id));
    try {
      const got = await this.site.people(missing);
      this.people.update((p) => ({ ...p, ...Object.fromEntries(got.map((x) => [x.id, x])) }));
      const named = new Set(got.map((x) => x.id));
      for (const id of missing) if (!named.has(id)) this.people.update((p) => ({ ...p, [id]: { id, name: "A member", area: "", gone: true } }));
    } catch {
      missing.forEach((id) => this.asked.delete(id)); // asked again with the next list
    }
  }

  // ── What arrives ──────────────────────────────────────────────────────────────────────────────────────────

  /** A message, from an answer, an event or a catch-up: put where it belongs, once. */
  receive(m: Message, quiet = false) {
    const me = this.me();
    if (this.qc.getQueryData(keys.thread(m.conversationId))) {
      this.qc.setQueryData<ThreadData>(keys.thread(m.conversationId), (d) => d && { ...d, messages: mergeMessages(d.messages, [m]) });
    }
    if (m.from === me && m.clientId) this.settle(m.conversationId, m.clientId);
    const list = this.qc.getQueryData<Conversation[]>(keys.list);
    const c = list?.find((x) => x.id === m.conversationId);
    if (list && !c) { void this.refreshList(); return; } // a conversation she hasn't seen yet
    if (list && c) {
      const next: Conversation = m.id > (c.last?.id ?? 0)
        ? { ...c, last: m, updatedAt: m.createdAt, unread: m.from !== me && !m.deleted ? c.unread + 1 : c.unread }
        : c.last?.id === m.id ? { ...c, last: m } : c;
      if (next !== c) this.qc.setQueryData(keys.list, byRecent(list.map((x) => (x === c ? next : x))));
    }
    if (m.from !== me && !quiet) this.clearTyping(m.conversationId);
  }

  private onRead({ conversationId, by, messageId }: { conversationId: string; by: string; messageId: number }) {
    const list = this.qc.getQueryData<Conversation[]>(keys.list);
    const c = list?.find((x) => x.id === conversationId);
    if (!list || !c) return;
    const mine = by === this.me();
    const next: Conversation = mine
      ? { ...c, myRead: Math.max(c.myRead, messageId), unread: messageId >= (c.last?.id ?? 0) ? 0 : c.unread }
      : { ...c, theirRead: Math.max(c.theirRead, messageId) };
    if (next.myRead !== c.myRead || next.theirRead !== c.theirRead) this.qc.setQueryData(keys.list, list.map((x) => (x === c ? next : x)));
    if (mine && next.unread !== 0 && messageId < (c.last?.id ?? 0)) void this.refreshList(); // read up to a message that wasn't the last: the count is the service's
  }

  private onTyping({ conversationId, from }: { conversationId: string; from: string }) {
    if (from === this.me()) return;
    this.typing.update((t) => new Map(t).set(conversationId, from));
    clearTimeout(this.typingTimers.get(conversationId));
    this.typingTimers.set(conversationId, setTimeout(() => this.clearTyping(conversationId), TYPING_MS));
  }

  private clearTyping(conversationId: string) {
    clearTimeout(this.typingTimers.get(conversationId));
    this.typingTimers.delete(conversationId);
    if (this.typing.get().has(conversationId)) this.typing.update((t) => { const n = new Map(t); n.delete(conversationId); return n; });
  }

  /** She is typing in this conversation (sent at most every 2.5 seconds, and only with a socket). */
  noteTyping(conversationId: string) { this.live.typing(conversationId); }

  // ── Writing ───────────────────────────────────────────────────────────────────────────────────────────────

  /** Shows her words at once as sending, and sends them after any before them in this conversation. */
  send(conversationId: string, body: string): string {
    const clientId = newId();
    this.setRows(conversationId, (rows) => [...rows, { clientId, body, createdAt: new Date().toISOString(), state: "sending", retry: true }]);
    void this.pump(conversationId);
    return clientId;
  }

  private setRows(conversationId: string, fn: (rows: readonly Outgoing[]) => readonly Outgoing[]) {
    this.outbox.update((all) => {
      const rows = fn(all.get(conversationId) ?? []);
      const next = new Map(all);
      if (rows.length) next.set(conversationId, rows); else next.delete(conversationId);
      return next;
    });
  }

  /** Its answer or event arrived: the row is the message now. */
  private settle(conversationId: string, clientId: string) {
    if (this.outbox.get().get(conversationId)?.some((r) => r.clientId === clientId)) this.setRows(conversationId, (rows) => rows.filter((r) => r.clientId !== clientId));
  }

  private async pump(conversationId: string) {
    if (this.sending.has(conversationId)) return;
    this.sending.add(conversationId);
    try {
      for (;;) {
        const row = this.outbox.get().get(conversationId)?.find((r) => r.state === "sending");
        if (!row) return;
        try {
          const m = await this.api.call<Message>("POST", `/v1/conversations/${conversationId}/messages`, { clientId: row.clientId, body: row.body });
          this.receive(m);
          this.settle(conversationId, row.clientId); // an answer with no clientId still settles its own row
        } catch (e) {
          this.fail(conversationId, row.clientId, e);
        }
      }
    } finally { this.sending.delete(conversationId); }
  }

  // The one that failed, and every one waiting behind it (sent after it, they'd arrive before it), stay as she wrote them.
  private fail(conversationId: string, clientId: string, e: unknown) {
    const retry = canRetry(e);
    const error = e instanceof Refusal ? e.message : "That didn’t send.";
    this.setRows(conversationId, (rows) => {
      const at = rows.findIndex((r) => r.clientId === clientId);
      return rows.map((r, i) => (i >= at && r.state === "sending" ? { ...r, state: "failed" as const, retry, error } : r));
    });
    if (e instanceof Refusal && (e.code === "NOT_AVAILABLE" || e.code === "BLOCKED_BY_ME")) {
      this.unavailable.update((s) => new Set(s).add(conversationId));
      void this.refreshList();
    }
  }

  /** Sends every one that failed, from the first, with the keys they had (so one that did arrive isn't sent twice). */
  retry(conversationId: string) {
    this.setRows(conversationId, (rows) => rows.map((r) => (r.state === "failed" && r.retry ? { ...r, state: "sending" as const, error: undefined } : r)));
    void this.pump(conversationId);
  }

  /** Takes a failed one off, and gives her words back. */
  discard(conversationId: string, clientId: string): string {
    const row = this.outbox.get().get(conversationId)?.find((r) => r.clientId === clientId);
    this.setRows(conversationId, (rows) => rows.filter((r) => r.clientId !== clientId));
    return row?.body ?? "";
  }

  /** Marks everything up to `messageId` read, once, and only forward. */
  async markRead(conversationId: string, messageId: number): Promise<void> {
    const list = this.qc.getQueryData<Conversation[]>(keys.list);
    const c = list?.find((x) => x.id === conversationId);
    if (!list || !c || messageId <= c.myRead || (this.reading.get(conversationId) ?? 0) >= messageId) return;
    this.reading.set(conversationId, messageId);
    this.onRead({ conversationId, by: this.me(), messageId });
    try {
      const { myRead } = await this.api.call<{ myRead: number }>("POST", `/v1/conversations/${conversationId}/read`, { messageId });
      this.onRead({ conversationId, by: this.me(), messageId: myRead });
    } catch {
      this.reading.delete(conversationId); // not marked: the next look at the foot tries again
      void this.refreshList();
    }
  }

  async setBlocked(conversationId: string, blocked: boolean): Promise<void> {
    const c = await this.api.call<Conversation>(blocked ? "PUT" : "DELETE", `/v1/conversations/${conversationId}/block`);
    this.qc.setQueryData<Conversation[]>(keys.list, (list) => list && byRecent(list.map((x) => (x.id === c.id ? c : x))));
    if (!blocked) this.unavailable.update((s) => { const n = new Set(s); n.delete(conversationId); return n; });
  }

  async deleteMessage(id: number): Promise<void> {
    this.receive(await this.api.call<Message>("DELETE", `/v1/messages/${id}`));
  }

  /** Begins a conversation with a member, by her catalogue number, and says which it is. */
  async open(number: number): Promise<string> {
    const { grant } = await this.site.grant(number);
    const c = await this.api.call<Conversation>("POST", "/v1/conversations", { grant });
    await this.ensurePeople([c.with]);
    this.qc.setQueryData<Conversation[]>(keys.list, (list) => (list?.some((x) => x.id === c.id) ? list.map((x) => (x.id === c.id ? c : x)) : byRecent([c, ...(list ?? [])])));
    return c.id;
  }

  // ── Drafts: what she has typed and not sent, per conversation, for as long as the session's cache lives ────

  draft(id: string): string { return this.qc.getQueryData<string>(keys.draft(id)) ?? ""; }
  setDraft(id: string, text: string) {
    this.qc.setQueryDefaults(["messages", "draft"], { gcTime: Infinity, staleTime: Infinity });
    this.qc.setQueryData(keys.draft(id), text);
  }
}
