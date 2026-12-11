// The coming-soon front (PIN_COMING_SOON=on, config.ts): while the PIN is on, a visitor without it who reads `/` or
// `/constellations` gets the apex's two coming-soon pages instead of the PIN page, and every file they load under
// `/__soon/`. Served only by the PIN gate (site-pin.ts), never by the router, so with the PIN the same addresses are the
// app's own pages, and once the PIN is lifted none of this answers. The pages are deploy/apex-coming-soon's, read from
// the release's own checkout, so the static site and this front are one copy: only their addresses are rewritten here
// (the files under /__soon/, Log in to /admin and Apply to /join on this origin, the canonical to APP_URL) and their one
// inline script given the response's nonce.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { contentSecurityPolicy } from "@/app/security-headers";
import { appUrl } from "./config";

export const SOON_PREFIX = "/__soon/";
/** The coming-soon pages, by the path the gate reads (`gatePath`). */
const PAGES: Readonly<Record<string, string>> = { "/": "index.html", "/constellations": "constellations/index.html" };
/** The files the two pages load, served under /__soon/ by their own name. */
export const SOON_FILES: Readonly<Record<string, string>> = {
  "site.css": "text/css; charset=utf-8",
  "site.js": "text/javascript; charset=utf-8",
  "the-womens-collective-club-lockup-ink.webp": "image/webp",
  "archivo-latin-wdth-normal.woff2": "font/woff2",
  "instrument-serif-latin-400-normal.woff2": "font/woff2",
  "instrument-serif-latin-400-italic.woff2": "font/woff2",
  "ibm-plex-mono-latin-500-normal.woff2": "font/woff2",
  "ibm-plex-mono-latin-600-normal.woff2": "font/woff2",
};

/** Where the pages live: the release's checkout (the app runs from its root, deploy/twc-natasa/twc-natasa.service). */
export const soonDir = () => join(process.cwd(), "deploy", "apex-coming-soon");

const read = (file: string) => readFileSync(join(soonDir(), file));
const files = new Map<string, Buffer>();
/** A file of the front, read once; null when the checkout lacks it (the gate then shows the PIN page). */
function file(name: string): Buffer | null {
  if (!files.has(name)) {
    try {
      files.set(name, read(name));
    } catch {
      console.error(`[coming-soon] ${name} is missing from ${soonDir()}`);
      return null;
    }
  }
  return files.get(name)!;
}

const assetRef = new RegExp(`(href|src)="/(${Object.keys(SOON_FILES).map((n) => n.replace(/[.-]/g, "\\$&")).join("|")})((?:\\?[^"]*)?)"`, "g");

/** A page as this origin serves it: its addresses rewritten, its inline script given `nonce`. */
export function rewritePage(html: string, nonce: string, origin = appUrl()): string {
  return html
    .replace(assetRef, (_m, attr: string, name: string, query: string) => `${attr}="${SOON_PREFIX}${name}${query}"`)
    .replaceAll("https://new.thewomenscollective.club/admin", "/admin")
    .replaceAll("https://join.thewomenscollective.club/join?", "/join?")
    .replaceAll("https://thewomenscollective.club/", `${origin}/`)
    .replaceAll("<script>", `<script nonce="${nonce}">`);
}

/** The front's answer for a visitor without the PIN at `path` (as `gatePath` reads it), or null when it has none. */
export function comingSoon(path: string, request: Request): Response | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  if (path.startsWith(SOON_PREFIX)) {
    const name = path.slice(SOON_PREFIX.length);
    const type = Object.hasOwn(SOON_FILES, name) ? SOON_FILES[name] : null;
    const body = type ? file(name) : null;
    if (!type || !body) return null;
    return new Response(new Uint8Array(body), {
      headers: { "Content-Type": type, "Cache-Control": "public, max-age=86400", "X-Robots-Tag": "noindex, nofollow" },
    });
  }
  const page = Object.hasOwn(PAGES, path) ? file(PAGES[path]) : null;
  if (!page) return null;
  const nonce = randomBytes(16).toString("base64");
  return new Response(rewritePage(page.toString("utf8"), nonce), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      // The same address is the app's own page once she has the PIN: never kept by a browser or Cloudflare.
      "Cache-Control": "no-store",
      Vary: "Cookie",
      "X-Robots-Tag": "noindex, nofollow",
      "Content-Security-Policy": contentSecurityPolicy({ nonce }),
    },
  });
}
