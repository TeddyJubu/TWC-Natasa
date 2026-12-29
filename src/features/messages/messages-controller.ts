// Everything the messages page does that isn't drawing: it asks the service, listens to its socket, and keeps what it
// learns in the react-query cache, so a message that arrives by answer or by event lands once and in its place. Sending is
// an outbox, one conversation at a time and in order; a failure keeps her words. Browser code with no server import: it
// reaches the service through `createApi` and the site through `MessagesSite` (docs/agents/messages.md).
import type { QueryClient } from "@tanstack/react-query";
import { onAuthEvent } from "@/app/auth-events";
import { canRetry, Refusal } from "@/app/refusal";
import { byRecent, type Outgoing } from "./messages-format.ts";
import { createApi, type Api, type ApiOptions } from "./messages-client.ts";
import { createLive, type Live, type LoadIo } from "./messages-live.ts";
import type { MessagesSite, Person } from "./site.ts";
import { TYPING_MS, type Conversation, type Message, type MessagePage } from "./wire.ts";

/** One conversation as the page holds it. `synced`: she has every message up to this id. Only a page read from the service moves it: a message that arrives alone says nothing of those before it. */
export type ThreadData = MessagePage & { synced?: number };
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
/** Connected, but a read of what she missed got no answer: it is asked again after this long, not left to the next minute. */
export const CATCH_UP_RETRY_MS = 5_000;
/** After this many pages back without meeting what she had, the page keeps only what it has just read. */
const CATCH_UP_PAGES = 10;
/** A read mark that didn’t get through is sent again after this long. */
export const READ_RETRY_MS = 15_000;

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

/** A message that didn't go and may be tried again, on its way once more. */
const again = (r: Outgoing): Outgoing => (r.state === "failed" && r.retry ? { ...r, state: "sending", error: undefined } : r);

export type ControllerOptions = { site: MessagesSite; qc: QueryClient; fetch?: ApiOptions["fetch"]; loadIo?: LoadIo; visible?: () => boolean };

export class MessagesController {
  /** The latest the page was given. */
  site: MessagesSite;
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
  /** A catch-up that didn't get through, waiting to be asked again; `whole` as it was asked. */
  private missed: { timer: ReturnType<typeof setTimeout>; whole: boolean } | undefined;
  private running = false;
  private connected = false;
  private ended = false;
  /** Messages that came while a conversation's first page was on its way. */
  private loading = new Map<string, Message[]>();
  /** Goes up with each event, so a list asked for before one is asked for again. */
  private news = 0;
  private readTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor({ site, qc, fetch, loadIo, visible }: ControllerOptions) {
    this.site = site;
    this.qc = qc;
    this.visible = visible ?? (() => typeof document === "undefined" || document.visibilityState !== "hidden");
    this.api = createApi({ session: () => this.site.session() }, fetch ? { fetch } : {});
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
    if (this.running || this.ended) return;
    this.running = true;
    // What she was told on an earlier visit to the page is asked afresh.
    this.unavailable.set(new Set());
    this.asked.clear();
    this.people.update((p) => Object.fromEntries(Object.entries(p).filter(([, x]) => !x.gone)));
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
    clearTimeout(this.quiet); clearInterval(this.poll); clearInterval(this.sync); clearTimeout(this.missed?.timer);
    this.quiet = this.poll = this.sync = this.missed = undefined;
    this.typingTimers.forEach(clearTimeout);
    this.typingTimers.clear();
    this.typing.set(new Map());
    this.readTimers.forEach(clearTimeout);
    this.readTimers.clear();
    this.reading.clear();
    this.connected = false;
  }

  /** She signed out: it stops for good, and an answer still on its way is never kept. */
  end() {
    this.ended = true;
    this.stop();
    this.outbox.set(new Map());
  }

  /** The service's answer, unless she signed out while it was on its way. */
  private async ask<T>(...call: Parameters<Api["call"]>): Promise<T> {
    if (this.ended) throw new Refusal("You’re signed out.", 401, "UNAUTHENTICATED");
    const answer = await this.api.call<T>(...call);
    if (this.ended) throw new Refusal("You’re signed out.", 401, "UNAUTHENTICATED");
    return answer;
  }

  private onVisible = () => { if (this.visible()) void this.catchUp(); };

  private onConnected(again: boolean) {
    this.connected = true;
    clearTimeout(this.quiet); clearInterval(this.poll);
    this.quiet = this.poll = undefined;
    this.reconnecting.set(false);
    if (again || this.hasData()) void this.catchUp(true);
    // Connected, she still asks once a minute while the page is visible: the list and the newest messages.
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
    const news = this.news;
    const { conversations } = await this.ask<{ conversations: Conversation[] }>("GET", "/v1/conversations");
    const list = byRecent(conversations);
    this.qc.setQueryData(keys.list, list);
    void this.ensurePeople(list.map((c) => c.with));
    if (news !== this.news && this.running) void this.refreshList(); // something came while it was on its way, and may not be in it
    return list;
  }

  async loadThread(id: string): Promise<ThreadData> {
    const arrived: Message[] = [];
    this.loading.set(id, arrived);
    try {
      const page = await this.page(id);
      const data: ThreadData = { messages: mergeMessages(page.messages, arrived), earlier: page.earlier, synced: page.messages.at(-1)?.id ?? 0 };
      this.qc.setQueryData(keys.thread(id), data);
      return data;
    } finally { if (this.loading.get(id) === arrived) this.loading.delete(id); }
  }

  /** The newest page, or the one before a message. */
  private page(id: string, before?: number): Promise<MessagePage> {
    return this.ask<MessagePage>("GET", `/v1/conversations/${id}/messages${before === undefined ? "" : `?before=${before}`}`);
  }

  /** The page of messages before the oldest she has. */
  async loadEarlier(id: string): Promise<void> {
    const have = this.qc.getQueryData<ThreadData>(keys.thread(id));
    const oldest = have?.messages[0]?.id;
    if (!have || oldest === undefined) return;
    const page = await this.page(id, oldest);
    this.qc.setQueryData<ThreadData>(keys.thread(id), (d) => d && { ...d, messages: mergeMessages(d.messages, page.messages), earlier: page.earlier });
  }

  /** The list again, quietly: an answer replaces it, a failure leaves what she has. */
  async refreshList(): Promise<void> {
    try { await this.loadList(); } catch { /* the next event or poll tries again */ }
  }

  /** What came while she wasn't listening: the list, and each conversation she has read (`whole`: all of it again, for what was deleted meanwhile). */
  async catchUp(whole = false): Promise<void> {
    if (this.ended) return;
    if (!this.hasData() && !this.qc.getQueryCache().findAll({ queryKey: ["messages", "thread"] }).length) return;
    const threads = this.qc.getQueryCache().findAll({ queryKey: ["messages", "thread"] }).map((q) => q.queryKey[2] as string);
    if (this.missed) { clearTimeout(this.missed.timer); whole ||= this.missed.whole; this.missed = undefined; }
    const got = await Promise.allSettled([this.loadList(), ...threads.map((id) => this.fetchNew(id, whole))]);
    // Nobody answered one of them (a connection just back is a shaky one): soon again. With no socket, the poll does that.
    if (!got.some((r) => r.status === "rejected" && canRetry(r.reason)) || !this.running || !this.connected || this.missed) return;
    this.missed = { whole, timer: setTimeout(() => { if (this.connected && this.visible()) void this.catchUp(); }, CATCH_UP_RETRY_MS) };
  }

  // From the newest page back until it meets what she surely has: never "after the newest", which may have come alone, ahead
  // of one she missed. Reading the page again also brings what was deleted meanwhile.
  private async fetchNew(id: string, whole: boolean): Promise<void> {
    const have = this.qc.getQueryData<ThreadData>(keys.thread(id));
    if (!have) return;
    if (!have.messages.length) { await this.loadThread(id); return; }
    const synced = have.synced ?? have.messages.at(-1)!.id;
    const goal = whole ? Math.min(synced, have.messages[0]!.id) : synced;
    let page = await this.page(id);
    const newest = page.messages.at(-1)?.id ?? 0;
    let got = page.messages;
    for (let pages = 1; page.earlier && page.messages.length && page.messages[0]!.id > goal; pages++) {
      if (pages === CATCH_UP_PAGES) { // so much came that what she had is left behind: its place is "Earlier messages"
        const from = got[0]!.id;
        this.qc.setQueryData<ThreadData>(keys.thread(id), (d) => d && { messages: mergeMessages(d.messages.filter((m) => m.id > from), got), earlier: true, synced: newest });
        return;
      }
      page = await this.page(id, page.messages[0]!.id);
      got = [...page.messages, ...got];
    }
    const oldest = have.messages[0]!.id;
    for (const m of got) if (m.id > synced || m.id >= oldest) this.receive(m, true);
    this.qc.setQueryData<ThreadData>(keys.thread(id), (d) => d && { ...d, synced: Math.max(d.synced ?? 0, newest) });
  }

  /** The people behind these account ids, asked for once; one the site can't name comes back as gone. */
  async ensurePeople(ids: string[]): Promise<void> {
    const missing = [...new Set(ids)].filter((id) => !this.people.get()[id] && !this.asked.has(id));
    if (!missing.length) return;
    missing.forEach((id) => this.asked.add(id));
    try {
      const got = await this.site.people(missing);
      if (this.ended) return;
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
    if (this.ended) return;
    const me = this.me();
    if (!quiet) this.news += 1;
    this.loading.get(m.conversationId)?.push(m);
    if (this.qc.getQueryData(keys.thread(m.conversationId))) {
      this.qc.setQueryData<ThreadData>(keys.thread(m.conversationId), (d) => {
        // One from before what she has read back to (deleted just now, say) stays with the earlier ones: put in alone, it would leave a hole after it.
        if (!d || (d.earlier && d.messages[0] && m.id < d.messages[0].id)) return d;
        return { ...d, messages: mergeMessages(d.messages, [m]) };
      });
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
    this.news += 1;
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

  /** Shows her words at once as sending, and sends them after any before them in this conversation: one that failed goes again first, never after. */
  send(conversationId: string, body: string): string {
    const clientId = newId();
    this.setRows(conversationId, (rows) => [...rows.map(again), { clientId, body, createdAt: new Date().toISOString(), state: "sending", retry: true }]);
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
          const m = await this.ask<Message>("POST", `/v1/conversations/${conversationId}/messages`, { clientId: row.clientId, body: row.body });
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
    this.setRows(conversationId, (rows) => rows.map(again));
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
    await this.postRead(conversationId, messageId);
  }

  // One that doesn't get through is sent again later by itself, not each time the page is drawn.
  private async postRead(conversationId: string, messageId: number): Promise<void> {
    clearTimeout(this.readTimers.get(conversationId));
    this.readTimers.delete(conversationId);
    try {
      const { myRead } = await this.ask<{ myRead: number }>("POST", `/v1/conversations/${conversationId}/read`, { messageId });
      this.onRead({ conversationId, by: this.me(), messageId: myRead });
    } catch (e) {
      if (!this.running || !canRetry(e) || this.reading.get(conversationId) !== messageId) return;
      this.readTimers.set(conversationId, setTimeout(() => void this.postRead(conversationId, messageId), READ_RETRY_MS));
    }
  }

  async setBlocked(conversationId: string, blocked: boolean): Promise<void> {
    const c = await this.ask<Conversation>(blocked ? "PUT" : "DELETE", `/v1/conversations/${conversationId}/block`);
    this.qc.setQueryData<Conversation[]>(keys.list, (list) => list && byRecent(list.map((x) => (x.id === c.id ? c : x))));
    if (!blocked) this.unavailable.update((s) => { const n = new Set(s); n.delete(conversationId); return n; });
  }

  async deleteMessage(id: number): Promise<void> {
    this.receive(await this.ask<Message>("DELETE", `/v1/messages/${id}`));
  }

  /** Begins a conversation with a member, by her catalogue number, and says which it is. */
  async open(number: number): Promise<string> {
    const { grant } = await this.site.grant(number);
    const c = await this.ask<Conversation>("POST", "/v1/conversations", { grant });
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

const controllers = new WeakMap<QueryClient, MessagesController>();
/** The session's one controller: leaving the page and coming back keeps what she wrote and hasn't been sent, and a message on its way still goes. A sign-out, here or in another tab, ends it. */
export function controllerFor(qc: QueryClient, options: Omit<ControllerOptions, "qc">): MessagesController {
  const had = controllers.get(qc);
  if (had) return had;
  const c = new MessagesController({ ...options, qc });
  controllers.set(qc, c);
  const off = onAuthEvent((event) => {
    if (event !== "SIGNED_OUT") return;
    off();
    if (controllers.get(qc) === c) controllers.delete(qc);
    c.end();
  });
  return c;
}
