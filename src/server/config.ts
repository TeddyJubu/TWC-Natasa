// Server-only: the site's one origin. APP_URL (server env) is the public origin every part of the app agrees on:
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
 * The origins a browser's request may come from: APP_URL's alone in production; outside it also the same address
 * under localhost and 127.0.0.1 (a browser treats them as different origins) and the dev server.
 */
export function trustedOrigins(env: Env = process.env): string[] {
  const origin = appOrigin(env);
  if (env.NODE_ENV === "production") return origin ? [origin] : [];
  const base = origin ?? DEV_URL;
  const url = new URL(base);
  const loopback = LOOPBACK[url.hostname];
  if (loopback) url.hostname = loopback;
  return [...new Set([base, url.origin, DEV_URL])];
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
