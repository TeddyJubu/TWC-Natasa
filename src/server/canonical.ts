// The door (server.mjs runs it right after the security headers, before the body limit, the PIN gate, the redirects,
// static files and the app): a request is refused unless its path is written the one way the router reads it. The PIN
// gate, the CSRF filter and the upload limits all decide on the path as it was sent; the router decodes and re-reads it
// first, so `/f/..%20` passed the gate as a form page and was served as `/`, and `/api/feed//` skipped the CSRF check
// and ran as `/api/feed` (audit A-18). Refused here, every later check and the router see the same path.
import { getNormalizedURL } from "@tanstack/react-router/ssr/server";

/** An empty segment, a backslash, or an encoded dot, slash or backslash: no address this site hands out has one. */
const NEVER = /\/\/|\\|%2e|%2f|%5c/i;
const escapesUpper = (path: string) => path.replace(/%[0-9a-f]{2}/gi, (escape) => escape.toUpperCase());

/**
 * The path as it was sent. `target` is the request line's own target when the server has it (srvx on Node: by the time
 * `request.url` is read, a `..` or a backslash in it has already been resolved); a target that is not a path
 * (`http://other.test/x`, `*`) has none. Without one, what follows the host in the URL.
 */
function sentPath(href: string, target: string | undefined): string | null {
  if (target !== undefined) return target.startsWith("/") ? target.replace(/[?#][^]*$/, "") : null;
  const match = /^[a-z][a-z0-9+.-]*:\/\/[^/?#\\]*([^?#]*)/i.exec(href);
  return match ? match[1] || "/" : null;
}

/**
 * True when the path of this URL is canonical: parsing it changes nothing (no `.` or `..` segment, no tab or
 * newline), it has none of `NEVER`, and the router's own normaliser (the function Start calls on every request)
 * returns the same path, so a path it would decode or trim is refused instead of being read two ways. Only the case of
 * a percent-escape's hex digits may differ. A single trailing slash is canonical: a page redirects off it
 * (edge.ts) and the router serves `/api/feed/` as `/api/feed`.
 */
export function isCanonical(href: string, target?: string): boolean {
  try {
    const url = new URL(href);
    const { pathname } = url;
    if (sentPath(href, target) !== pathname || NEVER.test(pathname)) return false;
    return escapesUpper(getNormalizedURL(url).url.pathname) === escapesUpper(pathname);
  } catch {
    return false;
  }
}

/** server.mjs: a plain 400 for a path that is not canonical, null to go on. The query is never looked at. */
export function canonicalPath(request: Request): Response | null {
  const target = (request as { runtime?: { node?: { req?: { url?: string } } } }).runtime?.node?.req?.url;
  if (isCanonical(request.url, target)) return null;
  return new Response("Bad request.", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
