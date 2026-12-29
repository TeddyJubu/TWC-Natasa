// The page's one way to the messages service: a fresh member token, and JSON requests that end as a `Refusal` when they
// fail (status 0, code NETWORK, when nobody answered), as the site's own do (src/app/refusal.ts). Browser code only: it
// imports nothing server-side, and gets its token from the site it is shown in (`MessagesSite.session`).
import { Refusal } from "@/app/refusal";
import type { MessagesSite } from "./site.ts";
import { TOKEN_SECONDS, type RefusalCode } from "./wire.ts";

export type Session = { url: string; token: string; me: string; /** When the token runs out, in ms. */ exp: number };

/** A fresh token is asked for this long before the old one runs out. */
export const REFRESH_BEFORE_MS = 60_000;
/** A request that gets no answer in this long is a network failure. */
export const REQUEST_TIMEOUT_MS = 20_000;

const STATUS_CODE: Record<number, RefusalCode> = { 400: "INVALID", 401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND", 409: "NOT_AVAILABLE", 429: "RATE_LIMITED" };
const FALLBACK = "That didn’t work. Please try again.";

/** When a token runs out: its own `exp`, else the least it is ever good for from now. */
export function expiry(token: string, now: number): number {
  try {
    const payload = JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as { exp?: unknown };
    if (typeof payload.exp === "number") return payload.exp * 1000;
  } catch { /* not a token we can read: assume the shortest life */ }
  return now + TOKEN_SECONDS * 1000;
}

const network = () => new Refusal("We couldn’t reach messages. Check your connection and try again.", 0, "NETWORK");
/** What went wrong asking the site for a token, as a refusal. */
const asRefusal = (e: unknown): Refusal => (e instanceof Refusal ? e : network());

export type Api = {
  /** The signed-in member's account id (known after the first session). */
  me: () => string | null;
  /** A session good for more than a minute, asked for now when there isn't one. */
  session: () => Promise<Session>;
  /** A token good for more than a minute. */
  token: () => Promise<string>;
  call: <T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown) => Promise<T>;
  /** Starts, or after a stop starts again, the timer that asks for a new token ahead of time. */
  start: () => void;
  /** Stops that timer. */
  stop: () => void;
};

export type ApiOptions = { fetch?: typeof fetch; now?: () => number; setTimer?: typeof setTimeout; clearTimer?: typeof clearTimeout };

export function createApi(site: Pick<MessagesSite, "session">, options: ApiOptions = {}): Api {
  const doFetch = (...args: Parameters<typeof fetch>) => (options.fetch ?? fetch)(...args);
  const now = options.now ?? Date.now;
  const setTimer = options.setTimer ?? setTimeout, clearTimer = options.clearTimer ?? clearTimeout;
  let current: Session | null = null;
  let asking: Promise<Session> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function plan(s: Session) {
    clearTimer(timer);
    if (stopped) return;
    timer = setTimer(() => { asking ??= fetchSession(); asking.catch(() => {}); }, Math.max(1000, s.exp - REFRESH_BEFORE_MS - now()));
  }

  // One question at a time: everything that needs a token while it is out waits for the same answer.
  function fetchSession(): Promise<Session> {
    const p = site.session().then((got) => {
      current = { ...got, exp: expiry(got.token, now()) };
      plan(current);
      return current;
    }, (e: unknown) => { throw asRefusal(e); });
    asking = p;
    const clear = () => { if (asking === p) asking = null; };
    p.then(clear, clear);
    return p;
  }

  const session = () => (current && current.exp - now() > REFRESH_BEFORE_MS ? Promise.resolve(current) : asking ?? fetchSession());

  async function once(method: string, path: string, body: unknown, s: Session): Promise<Response> {
    const abort = new AbortController();
    const timeout = setTimer(() => abort.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await doFetch(`${s.url}${path}`, {
        method, signal: abort.signal, headers: { Authorization: `Bearer ${s.token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch { throw network(); } finally { clearTimer(timeout); }
  }

  async function call<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
    let s = await session();
    let res = await once(method, path, body, s);
    if (res.status === 401) { // her token ran out under us: a new one, and the request once more
      current = null;
      s = await fetchSession();
      res = await once(method, path, body, s);
    }
    const text = await res.text().catch(() => "");
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok) {
      const refusal = (data ?? {}) as { error?: unknown; code?: unknown };
      throw new Refusal(typeof refusal.error === "string" && refusal.error ? refusal.error : FALLBACK, res.status, typeof refusal.code === "string" ? refusal.code : STATUS_CODE[res.status] ?? "FAILED");
    }
    return data as T;
  }

  return {
    me: () => current?.me ?? null,
    session,
    token: () => session().then((s) => s.token),
    call,
    start: () => { stopped = false; if (current) plan(current); },
    stop: () => { stopped = true; clearTimer(timer); },
  };
}
