// What server.mjs does at the HTTP edge besides the security headers and the PIN gate: a size limit on every request
// body before anything reads it, a permanent redirect off a trailing slash, a year's immutable caching for the content-hashed files under /assets/, a UTF-8 charset on plain
// text files, and gzip for the app's own HTML, JSON and XML (static files are compressed once, at build time:
// precompress in vite.config.ts). Web APIs and node:zlib only, no secrets.

import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { createBodyTooLargeError } from "srvx/body-limit";

const KB = 1024;
const MB = 1024 * KB;
/** The most a request may send: server functions, sign-in and every route without a line below. */
export const BODY_LIMIT = MB;
/** The upload routes (lower case: the router matches a path in any case), each at least what the route itself allows
 * (it checks its own, tighter, limit after this one). */
export const UPLOAD_LIMITS: Record<string, number> = {
  "/api/images": 6 * MB,
  "/api/neighborhood-logos": 6 * MB,
  "/api/feed": 4 * 5 * MB + 64 * KB,
  // One cover and the words (articles.server.ts MAX_ARTICLE_REQUEST).
  "/api/articles": 5 * MB + 128 * KB,
};
/** The largest of them: srvx's own ceiling on any body stream, whatever its headers said (`maxRequestBodySize`). A body
 * that states no length is held to its path's limit by `withBodyLimit`. */
export const MAX_BODY = Math.max(BODY_LIMIT, ...Object.values(UPLOAD_LIMITS));
/** The most this request's path may send. The router serves `/API/Feed/` as `/api/feed`, so both get its limit. */
export function limitFor(request: Request): number {
  return UPLOAD_LIMITS[new URL(request.url).pathname.toLowerCase().replace(/(.)\/+$/, "$1")] ?? BODY_LIMIT;
}

const BODY_READS = new Set(["arrayBuffer", "blob", "bytes", "formData", "json", "text"]);

/**
 * The request handed to the app (server.mjs), its body held to its path's limit as it is read (`limitStream`): a body that states no length (chunked) is cut off at the limit instead of at `MAX_BODY`, the read
 * past it fails, and `tooLarge()` says so, so server.mjs answers 413 whatever the reader made of the failure. The body is
 * not touched until the app asks for it: even asking for `request.body` holds the stream, and Node can no longer discard
 * a body nobody reads, so the next request on that connection would wait behind it (`test-built/body-limit.test.ts`).
 *
 * Not srvx's `limitRequestBody`, which this follows: it reads the limited stream through a `Response` made without the
 * request's headers, so `formData()` loses the multipart boundary and every upload fails as "Invalid upload."
 * (measured on the built server). Here that `Response` carries the request's Content-Type.
 */
export function withBodyLimit(request: Request): { request: Request; tooLarge: () => boolean } {
  const state = { exceeded: false };
  return { request: limited(request, limitFor(request), state), tooLarge: () => state.exceeded };
}

/** The Proxy itself; a clone (Better Auth reads one) shares its original's `exceeded`. */
function limited(request: Request, max: number, state: { exceeded: boolean }, opened?: Response): Request {
  const createError = (limit: number) => {
    state.exceeded = true;
    return createBodyTooLargeError(limit);
  };
  let reader = opened;
  const body = () => {
    const type = request.headers.get("content-type");
    if (!reader) {
      const source = request.body;
      if (!source) return undefined;
      reader = new Response(limitStream(source, max, createError), type ? { headers: { "content-type": type } } : undefined);
    }
    return reader;
  };
  const initiallyUsed = request.bodyUsed;
  return new Proxy(request, {
    get(target, prop) {
      if (prop === "body") return body()?.body ?? null;
      if (prop === "bodyUsed") return initiallyUsed || (reader?.bodyUsed ?? false);
      if (typeof prop === "string" && BODY_READS.has(prop)) return () => ((body() ?? target) as unknown as Record<string, () => unknown>)[prop]();
      // Once the body is open the original's stream is held, so a clone tees the limited one, as Request.clone() would.
      if (prop === "clone") return () => (reader ? limited(target, max, state, reader.clone()) : limited(target.clone(), max, state));
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/**
 * srvx's `limitBodyStream`, except at the limit: the read fails there, but the rest of the body is read and dropped
 * rather than cancelled. Cancelling destroys the connection, and the 413 then raced the reset, so a client saw it or a
 * closed connection depending on timing; drained, the 413 always arrives and the connection stays usable. srvx's
 * `maxRequestBodySize` (`MAX_BODY`) still closes a connection that sends more than that in all.
 */
function limitStream(source: ReadableStream<Uint8Array>, max: number, createError: (limit: number) => Error): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  let size = 0;
  let over = false;
  const discard = async () => {
    try {
      while (!(await reader.read()).done);
    } catch {
      // The connection went first; nothing is left to read.
    }
  };
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) return controller.close();
      size += value.byteLength;
      if (size <= max) return controller.enqueue(value);
      over = true;
      controller.error(createError(max));
      void discard();
    },
    cancel(reason) {
      return over ? undefined : reader.cancel(reason);
    },
  });
}

/** What a body over its limit gets, from Content-Length here or from the stream in server.mjs. */
export const tooLargeResponse = () => refusal(413, "That’s too large to send.");
const refusal = (status: number, text: string) =>
  new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/**
 * A 413 for a body longer than its path allows, decided from Content-Length alone, so nothing is read or buffered; or
 * null. Server functions and Better Auth's routes have no limit of their own. A body that states no length (chunked) is
 * let through: what the proxies in front send for a member's upload hasn't been measured, and refusing one would be
 * the worse failure. `withBodyLimit` holds it to the same limit as it is read; the body-taking routes refuse it
 * themselves (`checkSize`).
 */
export function bodyLimit(request: Request): Response | null {
  const stated = request.headers.get("content-length");
  if (stated === null) return null;
  const max = limitFor(request);
  return /^\d+$/.test(stated) && Number(stated) <= max ? null : tooLargeResponse();
}

/** A 308 from `/about/?x=1` to `/about?x=1` for GET/HEAD page paths, or null. Never for /api or /media, and never a
 * path that would turn into a protocol-relative `//host` Location. */
export function trailingSlashRedirect(request: Request): Response | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const url = new URL(request.url);
  const { pathname } = url;
  if (pathname.length < 2 || !pathname.endsWith("/") || pathname.startsWith("//")) return null;
  if (/^\/(api|media)(\/|$)/.test(pathname)) return null;
  // A query can hold a personal link's token (`/review/?t=…`): that redirect is kept by no one.
  const cache = url.search ? "private, no-store" : "public, max-age=3600";
  return new Response(null, { status: 308, headers: { Location: pathname.replace(/\/+$/, "") + url.search, "Cache-Control": cache } });
}

/** A 301 from the old /gatherings, /embed/gatherings and /admin/gatherings addresses to /events, path and query kept.
 * Never the RSVP API, which keeps its address so a page already open can still post. */
export function renamedPageRedirect(request: Request): Response | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const url = new URL(request.url);
  const moved = url.pathname.replace(/^\/((?:embed\/|admin\/)?)gatherings(?=\/|$)/i, "/$1events");
  if (moved === url.pathname) return null;
  return new Response(null, { status: 301, headers: { Location: moved + url.search, "Cache-Control": "public, max-age=3600" } });
}

export const IMMUTABLE = "public, max-age=31536000, immutable";

/** Every file Vite writes under /assets/ has its content hash in its name, so a found one may be cached for a year. */
export function withAssetCaching(pathname: string, response: Response): Response {
  if (!pathname.startsWith("/assets/") || (response.status !== 200 && response.status !== 304)) return response;
  return setHeaders(response, { "Cache-Control": IMMUTABLE });
}

/**
 * The push service worker and the web app manifest (TWCN-19): the worker is asked for again on every check
 * (`no-cache`), so a new release's reaches her browser at once, and the manifest is served as one (srvx knows no
 * .webmanifest type).
 */
export function withAppFiles(pathname: string, response: Response): Response {
  if (response.status !== 200 && response.status !== 304) return response;
  if (pathname === "/sw.js") return setHeaders(response, { "Cache-Control": "no-cache" });
  if (pathname === "/manifest.webmanifest") return setHeaders(response, { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "no-cache" });
  return response;
}

/** srvx serves a static .txt as bare `text/plain`; ours are UTF-8 (curly quotes, "Nataša"), so say so. */
export function withTextCharset(response: Response): Response {
  if ((response.headers.get("Content-Type") ?? "").trim().toLowerCase() !== "text/plain") return response;
  return setHeaders(response, { "Content-Type": "text/plain; charset=utf-8" });
}

const COMPRESSIBLE = /^(text\/html|application\/json|application\/(?:[\w.+-]+\+)?xml|text\/xml)\b/i;
const MIN_BYTES = 1024;

/** Whether `Accept-Encoding` takes gzip (explicitly, or through `*`) with a q above 0. */
export function acceptsGzip(header: string | null): boolean {
  if (!header) return false;
  let gzip: number | undefined;
  let star: number | undefined;
  for (const part of header.split(",")) {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    const weight = q ? Number(q.slice(2)) : 1;
    if (name === "gzip" || name === "x-gzip") gzip = weight;
    else if (name === "*") star = weight;
  }
  return (gzip ?? star ?? 0) > 0;
}

/**
 * Gzips an app response when the client takes it and it's HTML, JSON or XML that nobody encoded yet. Only a stated
 * Content-Length under 1 KB skips it: a streamed body's size isn't known without buffering it, so it's compressed.
 */
export function compressResponse(request: Request, response: Response): Response {
  const type = response.headers.get("Content-Type") ?? "";
  const length = Number(response.headers.get("Content-Length") ?? NaN);
  if (
    request.method === "HEAD" || !response.body || response.status === 204 || response.status === 206 || response.status === 304 ||
    response.headers.has("Content-Encoding") || /\bno-transform\b/i.test(response.headers.get("Cache-Control") ?? "") ||
    !COMPRESSIBLE.test(type) || length < MIN_BYTES || !acceptsGzip(request.headers.get("Accept-Encoding"))
  ) return response;
  const headers = new Headers(response.headers);
  headers.set("Content-Encoding", "gzip");
  headers.delete("Content-Length");
  const vary = headers.get("Vary");
  if (!vary) headers.set("Vary", "Accept-Encoding");
  else if (!/(^|,)\s*(accept-encoding|\*)\s*(,|$)/i.test(vary)) headers.set("Vary", `${vary}, Accept-Encoding`);
  const etag = headers.get("ETag");
  if (etag && !etag.startsWith("W/")) headers.set("ETag", `W/${etag}`);
  // A page is gzipped whole, once: React writes it in hundreds of small chunks, and a stream compresses each on its own
  // (a third of the server's time per page). No page streams on purpose (no Suspense or deferred data), so its HTML is
  // complete moments after the first chunk. JSON and XML keep the stream, which a server function may hold open.
  const body = /^text\/html\b/i.test(type) ? gzipWhole(response.body) : response.body.pipeThrough(new CompressionStream("gzip"));
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}

const gzipAsync = promisify(gzip);
function gzipWhole(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream({
    async start(controller) {
      try {
        controller.enqueue(new Uint8Array(await gzipAsync(new Uint8Array(await new Response(body).arrayBuffer()))));
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
}

/** Sets headers, copying the response first when its headers are immutable (e.g. Response.redirect). */
function setHeaders(response: Response, values: Record<string, string>): Response {
  try {
    for (const [name, value] of Object.entries(values)) response.headers.set(name, value);
    return response;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    const copy = new Response(response.body, response);
    for (const [name, value] of Object.entries(values)) copy.headers.set(name, value);
    return copy;
  }
}
