// Server-only: the site's one origin. APP_URL (server env) is the public origin every part of the app agrees on (the
// origins it used to have, APP_OLD_URLS, are only trusted and redirected; oldAppOrigins below):
// links in emails, Better Auth's trusted origin, uploaded covers' addresses and the CSRF check (src/start.ts), which
// compares a request's Origin with it rather than with the address the request arrived on, since behind
// Cloudflare and Caddy that is the bridge listener's `http://172.18.0.1:8788`, never what a browser sends. Read at
// each call (a test or a script can set it), checked once at startup (`checkProductionEnv` in secret.ts).

type Env = Record<string, string | undefined>;

/** The other name of the same loopback address, which a browser treats as another origin. */
const LOOPBACK: Readonly<Record<string, string>> = { localhost: "127.0.0.1", "127.0.0.1": "localhost" };

/**
 * The one request header that names the visitor's address: the proxy in front sets it and nothing else may
 * (Caddy admits only Cloudflare's ranges, deploy/caddy/app-cloudflare-only.caddy), so never `x-forwarded-for`,
 * which a sender writes. CLIENT_IP_HEADER, lower case;
 * `cf-connecting-ip` unless set. Read by `clientIp()` and Better Auth's limits.
 */
export const clientIpHeader = (env: Env = process.env) => env.CLIENT_IP_HEADER?.trim().toLowerCase() || "cf-connecting-ip";

/** Outside production, APP_URL's default: the dev server. */
const DEV_URL = "http://localhost:8080";

/** True while the private-preview PIN is on (`SITE_PIN` set, src/server/site-pin.ts): what pages show changes with it at run time, never at build. */
export const sitePinOn = (env: Env = process.env) => !!env.SITE_PIN;

/** True when the server can sign in with Google (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET both set, as auth.server.ts needs). */
export const googleSignInOn = (env: Env = process.env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

/** APP_URL without a trailing slash, or the dev server's address when it is unset. */
export const appUrl = (env: Env = process.env) => (env.APP_URL || DEV_URL).replace(/\/+$/, "");

/** APP_URL's origin, or null when it is no http(s) URL (an opaque one's origin is the string "null"). */
export function appOrigin(env: Env = process.env): string | null {
  try {
    const url = new URL(appUrl(env));
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * The origins the site used to be served at (APP_OLD_URLS, separated by spaces or commas, e.g.
 * `https://new.thewomenscollective.club` once APP_URL is the apex): still trusted, so a tab opened there before the move
 * keeps working, and the host answers with redirects to APP_URL (src/server/old-host.ts). Only http(s) origins, never
 * APP_URL's own; `checkProductionEnv` refuses anything else in production.
 */
export function oldAppOrigins(env: Env = process.env): string[] {
  const own = appOrigin(env);
  const origins = (env.APP_OLD_URLS ?? "").split(/[\s,]+/).filter(Boolean).flatMap((entry) => {
    try {
      const url = new URL(entry);
      return (url.protocol === "https:" || url.protocol === "http:") && url.origin !== own ? [url.origin] : [];
    } catch {
      return [];
    }
  });
  return [...new Set(origins)];
}

/**
 * What an old origin's host does with a call (anything under /api or /_serverFn, and every request that is not a GET or
 * HEAD): `serve` it in place (the default, while Google, Stripe and the other consoles still name the old host) or
 * `redirect` it to APP_URL with a 308 (APP_OLD_CALLS=redirect, once every console names APP_URL).
 */
export const oldHostCalls = (env: Env = process.env): "serve" | "redirect" => (env.APP_OLD_CALLS?.trim() === "redirect" ? "redirect" : "serve");

/**
 * While the PIN is on, a visitor without it sees the coming-soon pages at `/` and `/constellations` instead of the PIN
 * page (PIN_COMING_SOON=on; src/server/coming-soon.ts). Off unless set, so the PIN page stays the gate's only answer.
 */
export const comingSoonOn = (env: Env = process.env) => env.PIN_COMING_SOON?.trim() === "on";

/**
 * While the PIN is on, a visitor without it sees the app's own home page at `/` and its `/constellations` page
 * (PIN_COMING_SOON=home; the gate lets those two through, `PIN_FRONT_PAGES` in pin-open.ts), with no member on them:
 * the browser asks the server nothing those pages would ask, and every link to a page behind the PIN loads from the
 * server, so it meets the gate (`pinlessOn`, src/app/site-preview.ts). Off unless set.
 */
export const pinOpenHome = (env: Env = process.env) => env.PIN_COMING_SOON?.trim() === "home";

/**
 * The origins a browser's request may come from: APP_URL's and the old ones (`oldAppOrigins`) in production; outside it
 * also the same address under localhost and 127.0.0.1 (a browser treats them as different origins) and the dev server.
 */
export function trustedOrigins(env: Env = process.env): string[] {
  const origin = appOrigin(env);
  const old = oldAppOrigins(env);
  if (env.NODE_ENV === "production") return origin ? [origin, ...old] : [];
  const base = origin ?? DEV_URL;
  const url = new URL(base);
  const loopback = LOOPBACK[url.hostname];
  if (loopback) url.hostname = loopback;
  return [...new Set([base, url.origin, DEV_URL, ...old])];
}

/**
 * The Lexicon's "Everyone" visibility (Nataša's spec §3): off unless LEXICON_EVERYONE is "on", and while it is off a
 * tab set to "everyone" is read as "members" (owner decision, 2026-11-24: no member's card or profile reaches anyone
 * who is not an approved member or admin). Read at each call, so a test or a restart flips it.
 */
export const lexiconEveryoneOn = (env: Env = process.env) => env.LEXICON_EVERYONE === "on";

/**
 * The Monday email for the weekly question (src/features/weekly/weekly-email.server.ts): off unless WEEKLY_EMAIL is
 * "on". Read at each sweep, so a restart flips it.
 */
export const weeklyEmailOn = (env: Env = process.env) => env.WEEKLY_EMAIL === "on";

/**
 * True while approving someone sends no welcome email (owner's decision, 2026-12-17, until the owner lifts it):
 * WELCOME_EMAIL is "off". Unset, every approval queues its welcome. Only the automatic one (approveAndWelcome) stops;
 * an admin's own Send it again still goes. Read at each approval, so a restart flips it.
 */
export const welcomeEmailPaused = (env: Env = process.env) => env.WELCOME_EMAIL?.trim().toLowerCase() === "off";

/**
 * Whether Eve may prepare and run changes at all (EVE_ADMIN_WRITES=on). Off, the default, she only reads: the catalogue
 * lists no write, a proposal is refused, and so is Confirm (a waiting change can still be cancelled).
 */
export const eveWritesOn = (env: Env = process.env): boolean => env.EVE_ADMIN_WRITES?.trim() === "on";

/**
 * Private messages (docs/agents/messages.md): on only while both MESSAGES_URL (the service's address on Vercel) and
 * MESSAGES_SECRET (the key the site signs its notes with, `src/features/messages/token.ts`) are set. Off, there is no
 * link, no button, no request, no CSP origin, and /messages is the not-found page. Read at each call.
 */
export const messagesOn = (env: Env = process.env): boolean => messagesUrl(env) !== null && !!messagesSecret(env);

/** The service's origin (MESSAGES_URL without a trailing slash), or null when it is unset or not an http(s) address. */
export function messagesUrl(env: Env = process.env): string | null {
  const raw = env.MESSAGES_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

/** The key the site and the service share (MESSAGES_SECRET), or "" when it is unset or too short to sign with. */
export const messagesSecret = (env: Env = process.env): string => {
  const secret = env.MESSAGES_SECRET ?? "";
  return secret.length >= 32 ? secret : "";
};

/** The service's two origins for a page's `connect-src` (requests and the socket), only while messages are on; else none. */
export function messagesOrigins(env: Env = process.env): string[] {
  const url = messagesUrl(env);
  if (!url || !messagesOn(env)) return [];
  return [url, url.replace(/^http/, "ws")];
}
