import { createMiddleware } from "@tanstack/react-start";
import { DOOP_ORIGIN, doopSyncOn } from "./doop-sync";
import type { PageAnswer } from "./loader-outcome";
import { appUrl, googleSignInOn, messagesOrigins, pinOpenHome, sitePinOn } from "@/server/config";
import { ACCOUNT_PAGES, PIN_FRONT_PAGES, gatePath } from "@/server/pin-open";
import { hasPinCookie } from "@/server/pin-token";
import { isSignedInPage } from "./signed-in-pages";

/**
 * The enforced CSP. Everything the app loads or fetches is same-origin: pages, server functions, /api/auth and
 * /media images, except the map's tiles, Luma's RSVP form in a frame and, only in a VITE_DOOP_SYNC=true build, the
 * /f/<slug> design-sync script, which also posts its capture to `https://doop.design`, and, only while private messages are on,
 * the messages service's own https and wss origins for `connect-src`. Inline scripts run only with the page's `nonce`: SSR
 * hydration's inline scripts carry it (the router's `ssr.nonce`, src/router.tsx), so an inline script injected into
 * the HTML on the way out doesn't run. Without a nonce (static files, the PIN page, API and server-function
 * responses) no inline script runs at all; `inline` (the dev server only, whose inline preamble has no nonce) allows
 * them. Styles stay 'unsafe-inline': components set inline `style` (e.g. `--hood`). A new external origin goes here,
 * with a test.
 */
export function contentSecurityPolicy({ doop = doopSyncOn(), nonce, inline = false, messages = messagesOrigins() }: { doop?: boolean; nonce?: string; inline?: boolean; messages?: readonly string[] } = {}): string {
  const sync = doop ? ` ${DOOP_ORIGIN}` : "";
  // Private messages (docs/agents/messages.md): the service's address and its socket, only while MESSAGES_URL and MESSAGES_SECRET
  // are set. On every page, not only the signed-in ones: a single-page navigation keeps the first page's CSP, and a member
  // reaches /messages by signing in on /auth and moving on without a reload.
  const service = messages.map((origin) => ` ${origin}`).join("");
  const scripts = nonce ? ` 'nonce-${nonce}'` : inline ? " 'unsafe-inline'" : "";
  return [
    "default-src 'self'",
    `script-src 'self'${scripts}${sync}`,
    "style-src 'self' 'unsafe-inline'",
    // Every page, the events pages too: an event's cover comes from our own /media/covers (src/server/covers.ts).
    "img-src 'self' data: blob:",
    // OpenFreeMap: the /account neighborhood map's style, vector tiles, glyphs and sprites (NeighborhoodMap.tsx), and the
    // streets of the directory's map (ConstellationMap.tsx).
    `connect-src 'self'${sync}${service} https://tiles.openfreemap.org`,
    "font-src 'self'",
    // Luma's RSVP form on an event page, only after someone taps for it (rsvp.tsx).
    "frame-src https://luma.com",
    "frame-ancestors 'self'",
    // The push service worker (public/sw.js) and the web app manifest, both this site's own files (TWCN-19).
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

export const SECURITY_HEADERS = {
  "Content-Security-Policy": contentSecurityPolicy(),
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  // A year of https-only for this host only: no includeSubDomains (or preload) until every subdomain of the zone is
  // confirmed to serve https. Browsers ignore it over plain http, so local dev is unaffected.
  "Strict-Transport-Security": "max-age=31536000",
} as const;

/** Adds any of `extra` the response doesn't already set, or with `replace`, sets them whatever it set. */
function addHeaders(response: Response, extra: Record<string, string>, replace = false): Response {
  const apply = (headers: Headers) => {
    for (const [name, value] of Object.entries(extra)) if (replace || !headers.has(name)) headers.set(name, value);
  };
  try {
    apply(response.headers);
    return response;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    // Immutable headers (e.g. Response.redirect): copy the response, then add them.
    const copy = new Response(response.body, response);
    apply(copy.headers);
    return copy;
  }
}

/** Adds any security header the response doesn't already set. */
export function withSecurityHeaders(response: Response): Response {
  return addHeaders(response, SECURITY_HEADERS);
}

// The signed-in pages render client-side only (`_authenticated` is ssr: false), so their own robots meta never
// reaches a crawler; the header does. /directory draws a visitor's page on the server, with the meta and the header both. Not a robots.txt Disallow, which would hide this header from Google.
// Case-insensitive like the router, so /Account is noindex too (src/app/signed-in-pages.ts).
export { isSignedInPage };

// A manage link holds a private booking id, member pages are members-only (owner decision, 2026-11-24), a review or
// Spotlight link's token opens one member's prefilled form, and a post its writer made public is for whoever has its link
// (/posts/<id>), hers to close again at any time: never indexed. The header, not a robots.txt Disallow, which
// would keep a crawler from ever reading it (audit A-61).
const PRIVATE_PAGES = /^\/(booking|members|posts|review|spotlight)(\/|$)/i;

/**
 * Never kept by a browser or anything between: every server-function answer (each can carry one person's data and is
 * read by a GET a cache could keep) and the pages above, whose HTML holds one person's record or a token's form.
 * Set over whatever the response said, so no default and no later edit makes one of them cacheable.
 */
export const PRIVATE_NO_STORE = "private, no-store";
export const isNoStore = (pathname: string, handlerType: string) => handlerType === "serverFn" || PRIVATE_PAGES.test(pathname);

/** A fresh base64 nonce: 128 random bits. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/** What a server-function request that failed outside its function says: the words publicError() gives a failed one. */
export const FUNCTION_FAILED = "Something went wrong. Please try again.";
const plain = (status: number, text: string) =>
  new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": PRIVATE_NO_STORE } });
const oneLine = (error: Error) => `${error.name}: ${error.message}`.replace(/\s+/g, " ").slice(0, 200);

/**
 * Request middleware: every page and server-function response Start produces gets the headers. A page (router)
 * request gets its own nonce, passed on as `context.nonce` for the router's SSR scripts and named in its CSP; the dev
 * server keeps 'unsafe-inline' instead. It also gets the site's origin, APP_URL, as `context.site` (src/app/site-url.ts), whether the private-preview PIN is on as `context.preview` (src/app/site-preview.ts), and whether Google sign-in is configured as `context.google` (src/app/google-sign-in.ts).
 *
 * A server-function request can also fail outside its function, where publicError() never sees it: an address that
 * names no function, a body Start can't read. Start answers those with its own error text, and a call made without
 * Start's own header whose function returns no object leaves no response at all. Here the first get one fixed 500 and
 * the second a 400, so nothing of the framework's reaches a browser and neither writes a stack trace of ours. Only
 * Start's plain 500 is replaced: an error a function throws comes back as a serialized result (a 200 unless the
 * function set a status itself), and any other status is somebody's deliberate answer.
 */
export const securityHeadersMiddleware = createMiddleware().server(async ({ request, pathname, handlerType, next }) => {
  const nonce = handlerType === "router" && !import.meta.env.DEV ? createNonce() : undefined;
  const isFunction = handlerType === "serverFn";
  const page: PageAnswer = {};
  let result;
  try {
    // Whoever reads a page the gate leaves open without the PIN's cookie (a form, sign-in, her account, a shared post, the
    // open home) reads it as `pinless`, so the browser asks nothing behind the PIN and sends every link to a page the PIN
    // keeps shut through the gate (site-preview.ts), instead of drawing that page with every call refused.
    const pinless = handlerType === "router" && sitePinOn() && !(await hasPinCookie(request));
    result = await next({ context: { nonce, page, ...(handlerType === "router" ? { site: appUrl(), preview: sitePinOn(), google: googleSignInOn(), pinless } : {}) } });
  } catch (error) {
    if (!isFunction || !(error instanceof Error) || request.signal.aborted) throw error;
    console.error(`[server] function request failed (${oneLine(error)})`);
    return withSecurityHeaders(plain(500, FUNCTION_FAILED));
  }
  let response: Response | null | undefined = result.response;
  if (!(response instanceof Response)) response = plain(400, "Bad request.");
  else if (isFunction && response.status === 500 && response.headers.has("x-tss-serialized")) {
    void response.body?.cancel().catch(() => undefined);
    response = plain(500, FUNCTION_FAILED);
  }
  // A page drawn in an outage (`loadedOrUnavailable`): a 503 that no cache keeps, and a hint when to ask again.
  if (handlerType === "router" && page.status && response.status === 200) {
    response = new Response(response.body, { status: page.status, headers: response.headers });
    response = addHeaders(response, { "Cache-Control": PRIVATE_NO_STORE, "Retry-After": "60" }, true);
  }
  if (handlerType === "router") response = addHeaders(response, { "Content-Security-Policy": contentSecurityPolicy({ nonce, inline: import.meta.env.DEV }) });
  response = withSecurityHeaders(response);
  if (isNoStore(pathname, handlerType)) response = addHeaders(response, { "Cache-Control": PRIVATE_NO_STORE }, true);
  // The pages the open home lets through while the PIN is on: the same address is a PIN holder's page too, and the site
  // is not open to search, so no cache keeps it and no crawler indexes it. Her account's two pages are the same.
  const path = gatePath(pathname);
  if (handlerType === "router" && sitePinOn() && ((pinOpenHome() && PIN_FRONT_PAGES.has(path)) || ACCOUNT_PAGES.has(path))) {
    response = addHeaders(response, { "Cache-Control": PRIVATE_NO_STORE, "X-Robots-Tag": "noindex, nofollow" }, true);
  }
  return { ...result, response: isSignedInPage(pathname) || PRIVATE_PAGES.test(pathname) ? addHeaders(response, { "X-Robots-Tag": "noindex" }) : response };
});
