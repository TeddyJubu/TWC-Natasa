// The private-preview gate: while SITE_PIN is set in the server's environment, every request (pages, /api, /media and
// static files; server.mjs runs it first) except the form pages of pin-open.ts needs the PIN cookie or gets the PIN page
// (or, with PIN_COMING_SOON=on, the coming-soon pages at / and /constellations: coming-soon.ts). The PIN itself never leaves the
// environment: the cookie holds its hash, and a new PIN signs everyone out of the preview. Unset, the site is open.
import { createHash, timingSafeEqual } from "node:crypto";
import { gatePath, isPinOpen } from "./pin-open";

export { gatePath };
import { clientIp, rateLimit } from "./request";
import { sameSitePath } from "@/app/same-site-path";
import { comingSoon } from "./coming-soon";
import { comingSoonOn, pinOpenHome } from "./config";
import { PIN_FRONT_PAGES } from "./pin-open";

export const PIN_COOKIE = "twc_pin";
/** Every page's og:image (`OG_IMAGE`, src/app/seo.ts), `public/og-image.jpg`: open with the open home's two pages. */
const SHARE_IMAGE = "/og-image.jpg";
export const PIN_PATH = "/__pin";
/**
 * Answered without the PIN: the icons the PIN page shows, the deploy's health check and the outbox's deep check (status
 * only), and the push service worker and web app manifest (public files a browser fetches on its own; TWCN-19).
 */
const OPEN = new Set(["/favicon.ico", "/favicon.png", "/apple-touch-icon.png", "/healthz", "/status/mail", "/sw.js", "/manifest.webmanifest"]);
const MAX_AGE = 60 * 60 * 24 * 30;
// 10 tries per client IP per 10 minutes, in memory (see rateLimit); and 50 wrong PINs an hour from everyone together,
// in SQLite (ceilings.ts), so new addresses or a restart earn no more guesses.
const tries = rateLimit(10, 10 * 60 * 1000);

const token = (pin: string) => createHash("sha256").update(`twc-site-pin:${pin}`).digest("hex");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cookieOf = (request: Request, name: string) =>
  request.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
/** Where to go after the PIN: a path on this site, never another origin (`//x`, `/\x`) or the PIN form itself. */
const safeNext = (v: unknown) => (sameSitePath(v) && !v.startsWith(PIN_PATH) ? v : "/");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** What a closed function or API call gets instead of the PIN page: one fixed code, never HTML (audit A-10). */
export const PIN_REQUIRED = "PIN_REQUIRED";
/** The header that says the refusal is the gate's, so a client can tell "PIN needed" from "signed out" by status plus header. */
export const GATE_HEADER = "X-TWC-Gate";
const SERVER_FN_BASE = "/_serverFn/";
/** A call, not a page: a server function or anything under /api. */
const isCall = (path: string) => path.startsWith(SERVER_FN_BASE) || /^\/api(\/|$)/.test(path);


const refusal = () =>
  new Response(PIN_REQUIRED, {
    status: 401,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", [GATE_HEADER]: "pin", "X-Robots-Tag": "noindex, nofollow" },
  });

/** The PIN page's response, or null to let the request through. */
/** Where wrong PINs are counted: SQLite (ceilings.ts) unless a caller passes its own. */
export type PinCeiling = { atCeiling(target: string): boolean; recordFailure(target: string): void };

// Loaded only for a PIN post, so the router suite can run this gate in a browser environment, where node:sqlite
// can't be bundled (it passes its own ceiling).
async function sqliteCeiling(): Promise<PinCeiling> {
  const [{ atCeiling, recordFailure }, { getDb }] = await Promise.all([import("./ceilings"), import("./db")]);
  return { atCeiling: (target) => atCeiling(getDb(), "pin", target), recordFailure: (target) => recordFailure(getDb(), "pin", target) };
}

export async function pinGate(request: Request, pin = process.env.SITE_PIN, ceiling?: PinCeiling): Promise<Response | null> {
  if (!pin) return null;
  const url = new URL(request.url);
  const path = gatePath(url.pathname);
  if (OPEN.has(path) || isPinOpen(path)) return null;
  const cookie = cookieOf(request, PIN_COOKIE);
  const known = !!cookie && same(cookie, token(pin));
  const entering = path === PIN_PATH && request.method === "POST";
  if (known && !entering) return null;

  if (entering) {
    // A PIN form is tiny: refuse anything bigger, or of unknown size, before reading it.
    const length = Number(request.headers.get("content-length") ?? NaN);
    if (!(length <= 4096)) return page("/", "Please try again.", 413);
    const form = await request.formData().catch(() => null);
    const next = safeNext(form?.get("next"));
    // Entered in another tab, or sent twice: she is in already, so whatever this one says she goes on.
    if (known) return new Response(null, { status: 303, headers: { Location: next, "Cache-Control": "no-store" } });
    const wrong = ceiling ?? (await sqliteCeiling());
    // At the ceiling the right PIN is refused too: letting it through would tell a guesser which guess was right.
    if (!tries(clientIp(request.headers)) || wrong.atCeiling(token(pin))) return page(next, "Too many tries. Please wait a few minutes.", 429);
    const given = form?.get("pin");
    if (typeof given !== "string" || !same(token(given.trim()), token(pin))) {
      wrong.recordFailure(token(pin));
      return page(next, "That PIN isn’t right.", 401);
    }
    const secure = url.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";
    return new Response(null, {
      status: 303,
      headers: {
        Location: next,
        "Set-Cookie": `${PIN_COOKIE}=${token(pin)}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`,
        "Cache-Control": "no-store",
      },
    });
  }
  // The coming-soon front (PIN_COMING_SOON=on): `/` and `/constellations` are the apex's coming-soon pages, with their
  // files under /__soon/; every other page still gets the PIN page, so Log in (/admin) leads to it.
  const soon = comingSoonOn() ? comingSoon(path, request) : null;
  if (soon) return soon;
  // The open home (PIN_COMING_SOON=home): the app's own `/` and `/constellations`, read like any page; the page
  // middleware keeps them out of every cache and search, and their links to pages behind the PIN load from here.
  // Their share image too, which a link preview fetches without the PIN after reading either page.
  if (pinOpenHome() && (PIN_FRONT_PAGES.has(path) || path === SHARE_IMAGE) && (request.method === "GET" || request.method === "HEAD")) return null;
  // A function or API call, or anything that is not a page being read, gets the fixed code: Start's client turns a
  // plain-text 401 into a thrown error, where the HTML page would be read as an answer.
  if (isCall(path) || (request.method !== "GET" && request.method !== "HEAD")) return refusal();
  return page(url.pathname + url.search, null, 401);
}

/** A self-contained page (no scripts, no app assets) that posts the PIN and returns to `next`. */
function page(next: string, error: string | null, status: number): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>Private preview — The Women’s Collective</title>
<link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" href="/favicon.png" type="image/png" sizes="192x192"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<style>
*{box-sizing:border-box;margin:0}
body{min-height:100vh;display:grid;place-items:center;padding:24px 16px;background:#fff;color:#111;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
body::before{content:"";position:fixed;inset:0 0 auto;height:8px;background:repeating-linear-gradient(-45deg,#d23b2e 0 14px,#fff 14px 22px,#111 22px 36px,#fff 36px 44px)}
main{width:min(380px,100%);padding:32px 28px;border:1px solid #111;border-radius:14px;background:#fff;box-shadow:0 24px 40px -28px rgb(17 17 17/.6),0 1px 2px rgb(17 17 17/.12);text-align:center}
img{width:64px;height:64px;border-radius:14px}
h1{margin-top:16px;font:800 28px/1.1 system-ui,-apple-system,"Segoe UI",sans-serif;letter-spacing:-.02em}
p{margin-top:8px;font-size:14.5px;color:#595959}
form{display:grid;gap:10px;margin-top:22px}
label{font:500 11px/1 ui-monospace,Menlo,monospace;letter-spacing:.14em;text-transform:uppercase;color:#595959;text-align:left}
input{width:100%;min-height:46px;padding:0 14px;border:0;border-radius:12px;background:#fff;box-shadow:inset 0 0 0 1px rgb(17 17 17/.3);font:inherit;color:inherit}
input:focus{outline:2px solid #111;outline-offset:2px}
button{min-height:46px;border:0;border-radius:999px;background:#d23b2e;color:#fff;font:600 15px/1 inherit;cursor:pointer}
button:focus-visible{outline:2px solid #111;outline-offset:2px}
.err{margin-top:14px;color:#b3261e;font-weight:600}
</style>
</head>
<body>
<main>
<img src="/favicon.png" alt="The Women’s Collective">
<h1>Private preview</h1>
<p>The Women’s Collective’s new site isn’t open yet. Enter the PIN to come in.</p>
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ""}
<form method="post" action="${PIN_PATH}">
<input type="hidden" name="next" value="${esc(next)}">
<label for="pin">PIN</label>
<input id="pin" name="pin" type="password" autocomplete="current-password" required autofocus${error ? ' aria-invalid="true"' : ""}>
<button type="submit">Enter</button>
</form>
</main>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" },
  });
}
