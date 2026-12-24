import { createCsrfMiddleware, createServerOnlyFn, createStart } from "@tanstack/react-start";
import { formPostMiddleware } from "@/app/form-post";
import { functionFetch } from "@/app/function-fetch";
import { refusalAdapter } from "@/app/refusal";
import { securityHeadersMiddleware } from "@/app/security-headers";
import { trustedOrigins } from "@/server/config";

// Defining a start instance replaces Start's default request middleware, so its CSRF check for server
// functions is restated here, extended to every request that can change something: any method other than GET, HEAD
// and OPTIONS, on any path, so a new body-taking route is covered without being listed (src/app/route-walk.test.ts
// walks the route tree to prove it). `API_ROUTES` stays for the GET requests it has always checked too (the admin's
// Eve proxy answers GET). Case-insensitive like the router, which serves /API/Feed too; a path the router would read
// differently from how it was sent never gets here (the door, src/server/canonical.ts).
const API_ROUTES = /^\/api\/(images|feed|neighborhood-logos|applications|contact|partnerships|event-requests|newsletter|review|spotlight|forms\/[^/]+|book|booking\/[^/]+|gatherings\/[^/]+\/(?:rsvp|waitlist)|eve\/.+|eve-proposals|lexicon\/help)\/?$/i;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** Not checked here: Better Auth's `/api/auth/*` checks origins itself, `/api/eve-tools` is called by the Eve service on this machine, which is no browser (no cookie, no Origin) and sends a signed token with every call, and `/api/stripe/webhook` is Stripe, which sends no Origin and no cookie and signs every event (the signature is its authentication; decided by the Captain, 2026-12-07, membership payments), and `/api/unsubscribe` is a mail provider's RFC 8058 one-click POST, which carries no Origin and no cookie: the signed link in it is the credential and no session is read (TWCN-19, the Captain's brief). */
export const CSRF_EXEMPT = /^\/api\/(auth(\/.*)?|eve-tools\/*|stripe\/webhook\/*|unsubscribe\/*)$/i;

/** True when this request must pass the CSRF check. */
export const csrfChecked = ({ handlerType, pathname, request }: { handlerType: string; pathname: string; request: Request }): boolean =>
  handlerType === "serverFn" || API_ROUTES.test(pathname) || (!SAFE_METHODS.has(request.method.toUpperCase()) && !CSRF_EXEMPT.test(pathname));

/**
 * An Origin the CSRF check accepts when the browser sent no `Sec-Fetch-Site` (Safari before 16.4): APP_URL's
 * (src/server/config.ts), not the request's own. Behind Cloudflare and Caddy a request arrives on the bridge
 * listener's `http://172.18.0.1:8788`, which no browser sends as its Origin, so Start's default refused every form and
 * function from such a browser. Never srvx's `trustProxy` instead: any container on the bridge could then name the host.
 */
export const trustedOrigin = createServerOnlyFn((origin: string) => trustedOrigins().includes(origin));

export const csrfMiddleware = createCsrfMiddleware({ filter: csrfChecked, origin: (origin: string) => trustedOrigin(origin) });

// Headers first, so they also land on a CSRF 403; then a form the browser sent by itself to a page (form-post.ts).
export const startInstance = createStart(() => ({
  requestMiddleware: [securityHeadersMiddleware, csrfMiddleware, formPostMiddleware],
  // A refusal crosses with its status and code; Start's own plugin would send its message alone.
  serializationAdapters: [refusalAdapter],
  // An answer that isn't the app's (a proxy's error page) is a refusal in our words, never its HTML.
  serverFns: { fetch: functionFetch },
}));
