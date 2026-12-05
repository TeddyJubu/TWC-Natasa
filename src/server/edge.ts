// What server.mjs does at the HTTP edge besides the security headers and the PIN gate: a size limit on every request
// body before anything reads it, a permanent redirect off a trailing slash, a year's immutable caching for the content-hashed files under /assets/, a UTF-8 charset on plain
// text files, and gzip for the app's own HTML, JSON and XML (srvx's static middleware already compresses static
// files). Web APIs only, no secrets.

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
};
/** The largest of them: srvx's own ceiling on any body stream, whatever its headers said (`maxRequestBodySize`), and
 * the only limit on a body that states no length. */
export const MAX_BODY = Math.max(BODY_LIMIT, ...Object.values(UPLOAD_LIMITS));
const refusal = (status: number, text: string) =>
  new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/**
 * A 413 for a body longer than its path allows, decided from Content-Length alone, so nothing is read or buffered; or
 * null. Server functions and Better Auth's routes have no limit of their own. A body that states no length (chunked) is
 * let through: what the proxies in front send for a member's upload hasn't been measured, and refusing one would be
 * the worse failure. Only `MAX_BODY` holds it, so on those two it can be read up to that ceiling, past this function's
 * megabyte; the body-taking routes refuse it themselves (`checkSize`).
 */
export function bodyLimit(request: Request): Response | null {
  const stated = request.headers.get("content-length");
  if (stated === null) return null;
  // The router serves `/API/Feed/` as `/api/feed`, so both get its limit.
  const max = UPLOAD_LIMITS[new URL(request.url).pathname.toLowerCase().replace(/(.)\/+$/, "$1")] ?? BODY_LIMIT;
  return /^\d+$/.test(stated) && Number(stated) <= max ? null : refusal(413, "That’s too large to send.");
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

/** srvx serves .txt as bare `text/plain`; robots.txt and llms.txt are UTF-8 (curly quotes, "Nataša"), so say so. */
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
  return new Response(response.body.pipeThrough(new CompressionStream("gzip")), { status: response.status, statusText: response.statusText, headers });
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
