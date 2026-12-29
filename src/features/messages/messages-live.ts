// The page's one Socket.IO connection (docs/agents/messages.md): websocket only, a fresh token each time it connects,
// reconnecting for as long as the page is open, closed once the tab has been hidden for five minutes and opened again on
// return. The service closes every socket after about five minutes on Vercel, and when a new version starts on either
// host, so a close is normal: this only says when it has been down long enough to mention. socket.io-client is loaded
// only here, and only when a page of messages is shown.
import type { Socket } from "socket.io-client";
import type { Api } from "./messages-client.ts";
import { TYPING_EVERY_MS, type ClientEvents, type ServerEvents } from "./wire.ts";

export type LoadIo = () => Promise<{ io: (url: string, options: Record<string, unknown>) => unknown }>;
/** What the connection tells the page. */
export type LiveHandlers = {
  /** The socket is open (again): ask for what came while it wasn't. */
  connected: (again: boolean) => void;
  /** The socket is closed and not about to come back by itself, or it is trying. */
  down: () => void;
  events: Partial<ServerEvents>;
};
export type Live = { start: () => void; stop: () => void; typing: (conversationId: string) => void; open: () => boolean };

/** A tab hidden this long lets its socket go. */
export const HIDDEN_MS = 5 * 60_000;
const RETRY_FIRST_MS = 1000, RETRY_MAX_MS = 30_000;

export type LiveOptions = { loadIo?: LoadIo; hidden?: () => boolean; now?: () => number };

export function createLive(api: Api, handlers: LiveHandlers, options: LiveOptions = {}): Live {
  const loadIo: LoadIo = options.loadIo ?? (() => import("socket.io-client") as unknown as ReturnType<LoadIo>);
  const hidden = options.hidden ?? (() => typeof document !== "undefined" && document.visibilityState === "hidden");
  const now = options.now ?? Date.now;
  let socket: Socket<ServerEvents, ClientEvents> | null = null;
  let running = false, pausedForHidden = false, everOpen = false;
  let retry: ReturnType<typeof setTimeout> | undefined, hide: ReturnType<typeof setTimeout> | undefined;
  let failures = 0, lastTyping = 0, turn = 0;

  const later = (ms: number, fn: () => void) => { clearTimeout(retry); retry = setTimeout(fn, ms); };
  // Our own backoff, for the closes socket.io won't retry: the service ending a socket, a token refused.
  const again = () => {
    if (!running || pausedForHidden) return;
    failures += 1;
    later(Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** Math.min(failures - 1, 6)) * (0.75 + Math.random() / 2), () => {
      if (!running || pausedForHidden) return;
      if (socket) socket.connect(); else void begin();
    });
  };

  async function begin() {
    const mine = ++turn;
    try {
      const [{ io }, session] = await Promise.all([loadIo(), api.session()]);
      if (!running || mine !== turn || socket) return;
      const s = io(session.url, {
        path: "/socket.io", transports: ["websocket"], reconnection: true, reconnectionAttempts: Infinity,
        reconnectionDelay: RETRY_FIRST_MS, reconnectionDelayMax: RETRY_MAX_MS, randomizationFactor: 0.5,
        // A function: asked again on every attempt, so a reconnect after the token ran out carries a fresh one.
        auth: (give: (data: { token: string }) => void) => { api.token().then((token) => give({ token }), () => give({ token: "" })); },
      }) as Socket<ServerEvents, ClientEvents>;
      socket = s;
      s.on("connect", () => { failures = 0; const was = everOpen; everOpen = true; handlers.connected(was); });
      s.on("disconnect", (reason) => {
        if (socket !== s) return;
        handlers.down();
        if (reason === "io server disconnect") again(); // the service closed it: the client doesn't try again by itself
      });
      s.on("connect_error", () => { if (socket === s) { handlers.down(); if (!s.active) again(); } });
      for (const name of ["message", "deleted", "read", "typing", "changed"] as const) {
        s.on(name, ((...args: unknown[]) => (handlers.events[name] as ((...a: unknown[]) => void) | undefined)?.(...args)) as never);
      }
    } catch {
      handlers.down(); // no socket library or no session yet: asking every few seconds covers it, and so does this
      again();
    }
  }

  function close() {
    turn += 1;
    clearTimeout(retry);
    const s = socket;
    socket = null;
    s?.removeAllListeners();
    s?.close();
  }

  function seen() {
    if (!running) return;
    if (hidden()) {
      clearTimeout(hide);
      hide = setTimeout(() => { if (running && hidden()) { pausedForHidden = true; close(); } }, HIDDEN_MS);
      return;
    }
    clearTimeout(hide);
    if (pausedForHidden) { pausedForHidden = false; failures = 0; void begin(); handlers.down(); } // down() until it opens: the page asks meanwhile
  }
  const onVisibility = () => seen();

  return {
    start() {
      if (running) return;
      running = true; pausedForHidden = false; everOpen = false; failures = 0;
      document.addEventListener("visibilitychange", onVisibility);
      void begin();
      seen();
    },
    stop() {
      running = false;
      document.removeEventListener("visibilitychange", onVisibility);
      clearTimeout(hide);
      close();
    },
    typing(conversationId) {
      if (!socket?.connected || now() - lastTyping < TYPING_EVERY_MS) return;
      lastTyping = now();
      socket.volatile.emit("typing", { conversationId });
    },
    open: () => socket?.connected === true,
  };
}
