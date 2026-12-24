// The site's old address (APP_OLD_URLS, src/server/config.ts) after a move to APP_URL: a page read there is sent to the
// same path and query on APP_URL with a 301, while a call (anything under /api or /_serverFn, and every request that
// is not a GET or HEAD) is served in place until APP_OLD_CALLS=redirect, because Google's and Stripe's consoles, and a
// tab opened before the move, still name the old host. A few addresses are served in place for good (KEPT): emails
// already sent and calendar apps keep them for months, a mail provider's one-click unsubscribe POST and a browser's
// service-worker check follow no redirect, and an open tab's chunks and images can't cross to another origin. And once
// the site has moved, the old static apex's addresses (/apply, /about.html…) go to their pages (`legacyRedirect`).
// Runs in server.mjs before the PIN gate: a redirect shows nothing.
import { appUrl, oldAppOrigins, oldHostCalls } from "./config";

type Env = Record<string, string | undefined>;

/**
 * Served in place on an old host whatever APP_OLD_CALLS says (any case, a trailing slash or not): what something outside
 * a page keeps and fetches without following a redirect (the one-click unsubscribe in sent mail, calendar feeds, Stripe's
 * webhook, the service worker and manifest, the health checks Better Stack and the deploy read), and what a tab opened
 * on the old host before the move still loads (its lazy chunks under /assets, which a cross-origin redirect would break
 * as module scripts; its images under /media, which need the old host's cookies; the automation emails' pictures under /email, which mails already sent still fetch; the icons).
 */
const KEPT = /^\/(api\/unsubscribe|api\/calendar\/.+|api\/stripe\/webhook|calendar\.ics|sw\.js|manifest\.webmanifest|healthz|status\/mail|favicon\.ico|favicon\.png|apple-touch-icon\.png|(assets|media|email)\/.+)\/*$/i;
const CALL = /^\/(api|_serverFn)(\/|$)/i;
/**
 * The apex pages the old static site sent to the same path on new.* with a permanent 301 (2026-11-09 to 11-29,
 * migration/caddy-twc-redirects.caddy), which a browser that saw one keeps without asking again: sent back to that very
 * address it would loop. Without a query of their own they land on `?moved=1`, an address no browser has kept.
 */
const ONCE_REDIRECTED_HERE = /^\/(about|contact|fellowship|partnerships)$/i;

/**
 * The redirect to APP_URL for a request that came to an old origin's host, or null to serve it here. No-store, so a
 * browser or Cloudflare keeps none of them and an undo (APP_URL back to the old origin) takes effect at once.
 */
export function oldHostRedirect(request: Request, env: Env = process.env): Response | null {
  const url = new URL(request.url);
  const host = url.host.toLowerCase();
  if (!oldAppOrigins(env).some((origin) => new URL(origin).host === host)) return null;
  if (KEPT.test(url.pathname)) return null;
  const page = (request.method === "GET" || request.method === "HEAD") && !CALL.test(url.pathname);
  if (!page && oldHostCalls(env) !== "redirect") return null;
  return new Response(null, {
    status: page ? 301 : 308,
    headers: { Location: `${appUrl(env)}${url.pathname}${url.search || (page && ONCE_REDIRECTED_HERE.test(url.pathname) ? "?moved=1" : "")}`, "Cache-Control": "no-store" },
  });
}

/**
 * The old static site's addresses on the apex (migration/redirects.md, the decisions of #160): each `.html` page to its
 * tidy path, the old thank-you and editor pages to the nearest page, Apply to /join and sign-in to /auth. Only once the
 * site has moved (APP_OLD_URLS set): until then the apex is the static site and the app answers none of them. GET and
 * HEAD only, query dropped as redirects.md says; /404 and the legal pages' tidy paths stay the app's own answers.
 */
const LEGACY: ReadonlyArray<[RegExp, string, 301 | 302]> = [
  [/^\/index\.html$/, "/", 301],
  [/^\/(about|contact|events|directory|fellowship|partnerships|privacy|terms|code-of-conduct)\.html$/, "/$1", 301],
  [/^\/editing(\.html)?$/, "/account", 301],
  [/^\/(message-sent|thanks-contact|thanks-newsletter|subscribed)(\.html)?$/, "/contact", 301],
  [/^\/thanks-partnership(\.html)?$/, "/partnerships", 301],
  [/^\/apply(\.html)?$/, "/join", 301],
  [/^\/(login|forgot-password|set-password)(\.html)?$/, "/auth", 302],
  [/^\/apply-thank-you(\.html)?$/, "/", 302],
];

export function legacyRedirect(request: Request, env: Env = process.env): Response | null {
  if ((request.method !== "GET" && request.method !== "HEAD") || oldAppOrigins(env).length === 0) return null;
  const path = new URL(request.url).pathname.toLowerCase().replace(/(.)\/+$/, "$1");
  for (const [from, to, status] of LEGACY) {
    if (from.test(path)) return new Response(null, { status, headers: { Location: path.replace(from, to), "Cache-Control": "public, max-age=3600" } });
  }
  return null;
}

