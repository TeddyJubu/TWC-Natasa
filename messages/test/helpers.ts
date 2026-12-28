/* eslint-disable @typescript-eslint/no-explicit-any -- test helpers: an answer's body is read loosely, as JSON */
// Small helpers for this folder's tests: an HTTP client for one member and a Socket.IO listener that keeps what it heard.
import { randomUUID } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { vi } from "vitest";
import type { Conversation, Message, MessagePage } from "../../src/features/messages/wire.ts";
import type { Started } from "./service.ts";

// Each test starts a real Postgres (PGlite) of its own, about 2 to 4 seconds of it on the VPS: Vitest's 5 seconds is no limit for that.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

/** What a refusal's body adds to any answer's type. */
export type Refused = { error?: string; code?: string };
export type Reply<T = any> = { status: number; body: T & Refused; headers: Headers };

/** A fresh account id: tests never share one, so they never see each other's rows. */
export const account = (label = "acct") => `${label}-${randomUUID().slice(0, 8)}`;

export async function call<T = any>(s: Started, method: string, path: string, options: { token?: string | null; body?: unknown; headers?: Record<string, string> } = {}): Promise<Reply<T>> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const r = await fetch(`${s.url}${path}`, { method, headers, body: options.body === undefined ? undefined : typeof options.body === "string" ? options.body : JSON.stringify(options.body) });
  const text = await r.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: r.status, body: body as T & Refused, headers: r.headers };
}

/** One member's calls. */
export function member(s: Started, who: string) {
  const token = () => s.token(who);
  const as = <T = any>(method: string, path: string, body?: unknown) => call<T>(s, method, path, { token: token(), body });
  return {
    id: who,
    call: as,
    list: () => as<{ conversations: Conversation[] }>("GET", "/v1/conversations"),
    open: (other: string) => as<Conversation>("POST", "/v1/conversations", { grant: s.grant(who, other) }),
    messages: (id: string, query = "") => as<MessagePage>("GET", `/v1/conversations/${id}/messages${query}`),
    send: (id: string, body: string, clientId: string = randomUUID()) => as<Message>("POST", `/v1/conversations/${id}/messages`, { clientId, body }),
    read: (id: string, messageId: number) => as<{ myRead: number }>("POST", `/v1/conversations/${id}/read`, { messageId }),
    block: (id: string) => as<Conversation>("PUT", `/v1/conversations/${id}/block`),
    unblock: (id: string) => as<Conversation>("DELETE", `/v1/conversations/${id}/block`),
    remove: (messageId: number) => as<Message>("DELETE", `/v1/messages/${messageId}`),
    unread: () => as<{ count: number }>("GET", "/v1/unread"),
    /** The conversation as she sees it in her list. */
    view: async (id: string) => (await as<{ conversations: Conversation[] }>("GET", "/v1/conversations")).body.conversations.find((c) => c.id === id),
  };
}
export type Member = ReturnType<typeof member>;

/** The site's calls. */
export function site(s: Started) {
  const as = <T = any>(method: string, path: string, body?: unknown) => call<T>(s, method, path, { token: s.siteToken(), body });
  return {
    call: as,
    notices: () => as<{ notices: { id: string; to: string; from: string; conversationId: string }[] }>("GET", "/internal/notices"),
    ack: (ids: string[]) => as<{ acked: number }>("POST", "/internal/notices/ack", { ids }),
    users: (after = "") => as<{ ids: string[]; next: string | null }>("GET", `/internal/users?after=${encodeURIComponent(after)}`),
    inactive: (ids: string[]) => as<{ ids: string[] }>("PUT", "/internal/inactive", { ids }),
    erase: (id: string) => as<{ erased: number }>("DELETE", `/internal/users/${encodeURIComponent(id)}`),
    message: (id: number, reader: string) => as<Message>("GET", `/internal/messages/${id}?reader=${encodeURIComponent(reader)}`),
  };
}

export type Heard = { name: string; args: any[] };

/** A socket that keeps every event it hears, in order. */
export type Listener = {
  socket: Socket;
  heard: Heard[];
  /** Resolves with the first event (from where this listener last looked) that is `name` and passes `where`. */
  next: (name: string, where?: (arg: any) => boolean, ms?: number) => Promise<any>;
  /** Every event of this name heard so far. */
  all: (name: string) => any[];
  /** Why the socket was disconnected, each time. */
  reasons: string[];
  close: () => void;
};

export async function until<T>(fn: () => T | undefined | false | null, what: string, ms = 4000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Only for what must NOT happen: nothing can be waited on, so a short pause lets it have happened. */
export const quiet = (ms = 350) => new Promise<void>((r) => setTimeout(r, ms));

export async function listen(s: Started, token: string | (() => string), options: { origin?: string; reconnection?: boolean } = {}): Promise<Listener> {
  const socket = io(s.url, {
    transports: ["websocket"],
    auth: (cb) => cb({ token: typeof token === "function" ? token() : token }),
    reconnection: options.reconnection ?? false,
    forceNew: true,
    extraHeaders: options.origin ? { Origin: options.origin } : undefined,
  });
  const heard: Heard[] = [];
  const cursors = new Map<string, number>();
  const reasons: string[] = [];
  socket.onAny((name: string, ...args: any[]) => heard.push({ name, args }));
  socket.on("disconnect", (reason) => reasons.push(reason));
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", () => resolve());
    socket.once("connect_error", (e) => { socket.close(); reject(e); });
  });
  return {
    socket,
    heard,
    reasons,
    all: (name) => heard.filter((h) => h.name === name).map((h) => h.args[0]),
    next: (name, where = () => true, ms = 4000) => until(() => {
      for (let i = cursors.get(name) ?? 0; i < heard.length; i++) {
        const h = heard[i]!;
        if (h.name === name && where(h.args[0])) { cursors.set(name, i + 1); return { v: h.args[0] }; }
      }
      return undefined;
    }, `a '${name}' event`, ms).then((r) => r.v),
    close: () => { socket.close(); },
  };
}

/** The connect error's message for a token the service refuses. */
export async function refusedSocket(s: Started, token: unknown, origin?: string): Promise<string> {
  const socket = io(s.url, { transports: ["websocket"], auth: { token }, reconnection: false, forceNew: true, extraHeaders: origin ? { Origin: origin } : undefined });
  try {
    return await new Promise<string>((resolve, reject) => {
      socket.once("connect", () => reject(new Error("connected")));
      socket.once("connect_error", (e) => resolve(e.message));
      // A packet over the buffer limit closes the connection before any answer.
      // (The client closes its connection right after a refusal too, so the refusal's own word gets a moment first.)
      socket.io.once("close", () => setTimeout(() => resolve("closed"), 100));
    });
  } finally {
    socket.close();
  }
}
