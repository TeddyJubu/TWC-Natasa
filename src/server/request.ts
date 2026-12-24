// Helpers for the server routes that take a request body (src/routes/api/{images,neighborhood-logos,applications,contact}.ts).
import { PUBLIC } from "@/app/refusal";
import { clientIpHeader } from "./config";
import { codeFor } from "./errors";
import { AccessError } from "./guard";

/**
 * The visitor's address, from the one header the proxy in front sets (`clientIpHeader()`, config.ts:
 * `cf-connecting-ip` unless CLIENT_IP_HEADER names another). No other header is read, so a sender can't pick the
 * address they are counted under (audit A-05); without it, "unknown" (one shared bucket).
 */
export function clientIp(headers: Headers): string {
  return headers.get(clientIpHeader())?.trim() || "unknown";
}

/**
 * A limit's counts: `allow(client, resource?)` counts one request (or `count`, atomically, when no resource is named);
 * `size` is how many keys it is holding; `opensIn(client)` is how many milliseconds until that client's own limit takes
 * another, 0 when it would now; `giveBack(client, resource?)` uncounts the last one, for a request that came to nothing.
 */
export type Limiter = ((client: string, resource?: string, now?: number, count?: number) => boolean) & { readonly size: number; readonly opensIn: (client: string, now?: number) => number; readonly giveBack: (client: string, resource?: string) => void };

export type LimitOptions = {
  /** Requests one client may make to any one resource in the window (`allow(client, resource)`); `limit` if unset. */
  perResource?: number;
  /** Keys held at most (clients and client-resource pairs together). */
  maxKeys?: number;
  /**
   * What a full map does once the expired keys are gone: `evict` drops the key heard from longest ago (an attacker
   * filling the map frees an old count), `refuse` counts no new key until one expires (nobody new gets in).
   */
  whenFull?: "evict" | "refuse";
};

/** The longest client or resource a limiter keeps; anything longer is cut, so a key can't be made to hold a body. */
const MAX_KEY = 200;

/**
 * The one rate limit (audit A-13). `allow(client)` is true while the client has made fewer than `limit` requests in
 * the last `windowMs` (and counts this one). `allow(client, resource)` counts against that same per-client limit
 * first, so changing the resource (an event id, a form) never earns more tries, then against `perResource` for
 * that client and resource. Each endpoint makes its own, so counts are separate. Validate a resource before it is
 * counted; a malformed one should be refused before it reaches here.
 */
export function rateLimit(limit: number, windowMs: number, options: LimitOptions = {}): Limiter {
  // ponytail: in-memory, per process — the server is one process. Restarting it resets the counts; the ceilings that
  // must outlive a restart (wrong PINs, failed sign-ins) are in SQLite (ceilings.ts).
  const { perResource = limit, maxKeys = 10_000, whenFull = "evict" } = options;
  // A request with a resource holds two keys at once; fewer would let one evict the other in the same call.
  if (maxKeys < 2) throw new Error("rateLimit: maxKeys must be at least 2");
  // Insertion order is last-heard order: a key is deleted and set again on every request.
  const recent = new Map<string, number[]>();
  // The next size that triggers a sweep: at least maxKeys, and twice what a sweep kept, so a full window of live
  // keys isn't swept on every request.
  let sweepAt = maxKeys;
  const room = (now: number): boolean => {
    // A limiter that refuses when full sweeps every time it is, so an expired key never keeps someone out.
    if (recent.size >= sweepAt || (whenFull === "refuse" && recent.size >= maxKeys)) {
      for (const [key, times] of recent) if (now - times[times.length - 1] >= windowMs) recent.delete(key);
      sweepAt = Math.max(maxKeys, recent.size * 2);
    }
    if (recent.size < maxKeys) return true;
    if (whenFull === "refuse") return false;
    recent.delete(recent.keys().next().value as string);
    return true;
  };
  const count = (key: string, max: number, now: number, n = 1): boolean => {
    const kept = (recent.get(key) ?? []).filter((t) => now - t < windowMs);
    if (!recent.has(key) && !room(now)) return false;
    recent.delete(key);
    if (kept.length + n > max) {
      recent.set(key, kept);
      return false;
    }
    recent.set(key, [...kept, ...Array.from({ length: n }, () => now)]);
    return true;
  };
  const allow = (client: string, resource?: string, now = Date.now(), n = 1) => {
    const who = client.slice(0, MAX_KEY);
    if (!Number.isInteger(n) || n < 1) return false;
    if (resource !== undefined && n !== 1) throw new Error("rateLimit: a resource request counts one at a time.");
    if (!count(who, limit, now, n)) return false;
    return resource === undefined || count(`${who}\n${resource.slice(0, MAX_KEY)}`, perResource, now);
  };
  const opensIn = (client: string, now = Date.now()): number => {
    const kept = (recent.get(client.slice(0, MAX_KEY)) ?? []).filter((t) => now - t < windowMs);
    return kept.length < limit ? 0 : kept[kept.length - limit]! + windowMs - now;
  };
  const giveBack = (client: string, resource?: string) => {
    const who = client.slice(0, MAX_KEY);
    for (const key of resource === undefined ? [who] : [who, `${who}\n${resource.slice(0, MAX_KEY)}`]) {
      const times = recent.get(key);
      if (times && times.length > 1) recent.set(key, times.slice(0, -1));
      else recent.delete(key);
    }
  };
  return Object.defineProperties(allow, { size: { get: () => recent.size }, opensIn: { value: opensIn }, giveBack: { value: giveBack } }) as Limiter;
}

/** Refuses a body over `max` bytes, or of unknown size, from its Content-Length alone (nothing is read). */
export function checkSize(request: Request, max: number): void {
  const length = request.headers.get("content-length");
  if (length === null || !/^\d+$/.test(length)) throw new HttpError("Please send the upload again.", 411);
  if (Number(length) > max) throw new HttpError("That’s too large to send.", 413);
}

/** A refusal with an HTTP status outside AccessError's set. */
export class HttpError extends Error {
  /** A fixed code for the client (errors.ts); the status's own unless given. */
  readonly code: string;
  constructor(message: string, readonly status: number, code: string = codeFor(status)) {
    super(message);
    this.code = code;
  }
}

/**
 * Any error as a refusal the browser may see: a refusal as it was thrown, a database constraint as one of three
 * fixed ones, anything else logged here and answered 500 INTERNAL; never SQL or internals.
 */
export function publicError(error: unknown): AccessError | HttpError {
  return Object.assign(safeError(error), { [PUBLIC]: true as const });
}

function safeError(error: unknown): AccessError | HttpError {
  if (error instanceof AccessError || error instanceof HttpError) return error;
  const message = (error as Error | null)?.message ?? "";
  if (/FOREIGN KEY constraint/.test(message)) return new AccessError("That neighborhood isn’t one we know.", 400, "UNKNOWN_REFERENCE");
  if (/UNIQUE constraint/.test(message)) return new AccessError("That already exists.", 400, "DUPLICATE");
  if (/CHECK constraint/.test(message)) return new AccessError("Some details aren’t valid. Check the lengths and the website (http:// or https://).", 400, "INVALID");
  console.error("[server]", error);
  return new HttpError("Something went wrong. Please try again.", 500);
}

/** A body-taking route's answer to any error: `{ error, code }` with the refusal's status. */
export function refusal(error: unknown): Response {
  const { message, status, code } = publicError(error);
  return Response.json({ error: message, code }, { status });
}

/** Runs an endpoint: its result as JSON (204 when there is none), any error as `refusal()` answers it. */
export async function respond(run: () => unknown): Promise<Response> {
  try {
    const result = await run();
    return result === undefined ? new Response(null, { status: 204 }) : Response.json(result);
  } catch (error) {
    return refusal(error);
  }
}

/** Reads a multipart body (call only after checkSize and the guard). */
export async function readForm(request: Request): Promise<FormData> {
  try {
    return await request.formData();
  } catch {
    throw new AccessError("Invalid upload.", 400);
  }
}

/** A file field's bytes. */
export async function fileBytes(form: FormData, name = "file"): Promise<Uint8Array> {
  const file = form.get(name);
  if (!(file instanceof Blob)) throw new AccessError("Invalid upload.", 400);
  return new Uint8Array(await file.arrayBuffer());
}
