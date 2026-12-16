#!/usr/bin/env bun
/**
 * Smoke the apex move (TWCN-22, docs/APEX-MOVE.md) against the live hosts: the apex `thewomenscollective.club` is the
 * app, `new.thewomenscollective.club` is its old address, and the old static apex's addresses go to their pages.
 *
 * Usage: bun scripts/smoke-cutover.ts [--form <live-slug>] [--launch] [--old-calls-redirect] [--open-home]
 *   SMOKE_PIN=<the preview PIN>  while SITE_PIN is set: send the PIN cookie (to the apex and new.*), so the rows, the
 *                                nonce check, the HTML scan and the visitor checks see the app's pages instead of the PIN
 *                                page. The coming-soon rows are fetched without it, as a visitor sees them.
 *   SMOKE_CONNECT=http://127.0.0.1:8788  send each request there with the real Host header (the app's bridge address);
 *                                        the redirect hosts' rows are Caddy's alone, so they are skipped and listed.
 *   --launch              once SITE_PIN is gone: no coming-soon rows (the front is the PIN gate's), and any X-Robots-Tag on
 *                         the apex home page fails.
 *   --old-calls-redirect  once APP_OLD_CALLS=redirect: a call on new.* wants a 308 to the apex instead of an answer.
 *   --open-home           while PIN_COMING_SOON=home: a visitor without the PIN gets the app's own / and /constellations
 *                         (marked pinless, no member on them) instead of the coming-soon front (`openHomeProblems`).
 * What it checks:
 * - `checks()`: the old apex paths (`legacyRedirect` in src/server/old-host.ts, the map of migration/redirects.md as
 *   the move decided it), the app's own pages on the apex, the coming-soon front a visitor without the PIN gets at `/`
 *   and `/constellations` (with its files under `/__soon/`), new.*'s pages sent with a no-store 301 to the same path and
 *   query on the apex and its kept addresses served in place, and the redirect hosts (join.*, members.*, admin.*,
 *   crm.*, the nbwc.site family), which may still point at new.* (one more hop) until their blocks are repointed.
 * - The CSP nonce on the apex's `/`, the app's home and the coming-soon front alike: every inline script must carry the
 *   header's nonce, or the page doesn't hydrate (`nonceProblems`); the front has its one inline script and loads its
 *   files from `/__soon/` (`frontProblems`).
 * - The HTML of those pages, fetched as a browser does (`BROWSER_HEADERS`: Cloudflare injects only into a response to a
 *   client that accepts HTML), for injected markup (`injectionProblems`): an inline script that isn't the app's own (the
 *   CSP nonce, or JSON-LD data), a same-origin script outside `/assets/` (and the front's `/__soon/site.js`), or a
 *   `href`/`src`/`action` to a host outside `KNOWN_HOSTS` (add more for one run with SMOKE_ALLOW_HOSTS=a.com,b.org).
 *   Cloudflare Web Analytics' beacon (static.cloudflareinsights.com) fails it on purpose until the owner decides on it.
 * - What a visitor gets on the apex for the pages search engines must skip and the files they read (`visitorChecks`):
 *   /guest, /account/billing and /my-articles noindex, robots.txt and the sitemap.
 * Read-only: GETs only, never posts a form. Exit 1 on any mismatch.
 */
import { createHash } from "node:crypto";

/** The site's address since the apex move: APP_URL. */
export const APP = "https://thewomenscollective.club";
/** Its old address (APP_OLD_URLS): pages answered with a 301 to APP, calls and `KEPT` addresses served in place. */
export const NEW = "https://new.thewomenscollective.club";
const APEX = new URL(APP).host;
const NEW_HOST = new URL(NEW).host;
const BAD_TOKEN = "smoke-not-a-token";

/** `[tidy, .html, new path]` for each "Pages" row of redirects.md that redirects (not `/`, not 404): the 2026-11-09 map
 * to new.*, which migration/caddy-twc-redirects.caddy still holds (src/app/cutover-redirects.test.ts). */
export function pageRows(md: string): [string, string, string][] {
  return [...md.matchAll(/^\| `(\/[^`]*)` \| `(\/[^`]*)` \| `(\/[^`]*)` \|/gm)].map(
    (m) => [m[1], m[2], m[3]] as [string, string, string],
  );
}

/** One request and what it must get: a status, a Location (any one of a list), Cache-Control naming or not naming a
 * value. `pin: false`: sent without the PIN cookie, as a visitor. */
export type Check = {
  host: string;
  path: string;
  status: number;
  location?: string | readonly string[];
  cacheHas?: string;
  cacheLacks?: string;
  pin?: false;
};

/** The old static apex's pages and where the apex sends them now (src/server/old-host.ts `legacyRedirect`; query dropped). */
export const LEGACY: readonly (readonly [string, string, 301 | 302])[] = (() => {
  const both = (name: string) => [`/${name}`, `/${name}.html`];
  const tidy = ["about", "contact", "events", "directory", "fellowship", "partnerships", "privacy", "terms", "code-of-conduct"];
  return [
    ["/index.html", "/", 301],
    ...tidy.map((name) => [`/${name}.html`, `/${name}`, 301] as const),
    ...both("editing").map((p) => [p, "/account", 301] as const),
    ...["message-sent", "thanks-contact", "thanks-newsletter", "subscribed"].flatMap(both).map((p) => [p, "/contact", 301] as const),
    ...both("thanks-partnership").map((p) => [p, "/partnerships", 301] as const),
    ...both("apply").map((p) => [p, "/join", 301] as const),
    ...["login", "forgot-password", "set-password"].flatMap(both).map((p) => [p, "/auth", 302] as const),
    ...both("apply-thank-you").map((p) => [p, "/", 302] as const),
  ] as const;
})();

export function checks({ formSlug, launch = false, oldCallsRedirect = false, openHome = false }: { formSlug?: string; launch?: boolean; oldCallsRedirect?: boolean; openHome?: boolean } = {}): Check[] {
  /** A redirect host's target: new.* until its Caddy block is repointed (then new.* sends it on), or the apex. */
  const either = (path: string) => [NEW + path, APP + path];
  /** A page on new.*: a 301 to the same path and query on the apex, kept by no browser or cache. */
  const moved = (path: string): Check => ({ host: NEW_HOST, path, status: 301, location: APP + path, cacheHas: "no-store" });
  const list: Check[] = [
    ...LEGACY.map(([path, to, status]) => ({ host: APEX, path, status, location: to })),
    { host: APEX, path: "/about.html?form=x", status: 301, location: "/about" }, // query dropped
    // The app itself, behind the PIN (SMOKE_PIN): its pages, its one 404, and the old portraits gone with the static site.
    ...["/", "/about", "/contact", "/partnerships", "/fellowship", "/join", "/auth"].map((path) => ({ host: APEX, path, status: 200 })),
    { host: APEX, path: "/404", status: 404 },
    { host: APEX, path: "/404.html", status: 404 },
    { host: APEX, path: "/assets/img/directory/smoke-not-a-file.jpg", status: 404 },
    // The app's own answer for a bad link: the one neutral 404 (members-links).
    { host: APEX, path: `/review?t=${BAD_TOKEN}`, status: 404 },
    { host: APEX, path: `/spotlight?t=${BAD_TOKEN}`, status: 404 },
    { host: APEX, path: "/healthz", status: 200 },
    // new.*: pages moved, query and all; what something outside a page keeps is served in place for good (KEPT), and so
    // are calls until APP_OLD_CALLS=redirect.
    moved("/"),
    moved("/about?x=1"),
    moved("/join?area=queens"),
    moved(`/review?t=${BAD_TOKEN}`),
    { host: NEW_HOST, path: "/healthz", status: 200 },
    { host: NEW_HOST, path: "/sw.js", status: 200 },
    { host: NEW_HOST, path: "/api/calendar/smoke-not-a-token.ics", status: 404 },
    { host: NEW_HOST, path: "/assets/smoke-not-a-file.js", status: 404, cacheLacks: "immutable" },
    oldCallsRedirect
      ? { host: NEW_HOST, path: "/api/auth/get-session", status: 308, location: `${APP}/api/auth/get-session` }
      : { host: NEW_HOST, path: "/api/auth/get-session", status: 200 },
    // Redirect hosts (untracked Caddy blocks on the server): new.* or, once repointed, the apex.
    { host: "join.thewomenscollective.club", path: "/join", status: 301, location: either("/join") },
    { host: "members.thewomenscollective.club", path: "/join", status: 301, location: either("/join") },
    { host: "members.thewomenscollective.club", path: `/review?t=${BAD_TOKEN}`, status: 301, location: either(`/review?t=${BAD_TOKEN}`) },
    { host: "members.nbwc.site", path: `/review?t=${BAD_TOKEN}`, status: 301, location: either(`/review?t=${BAD_TOKEN}`) },
    { host: "members.thewomenscollective.club", path: `/spotlight?t=${BAD_TOKEN}`, status: 301, location: either(`/spotlight?t=${BAD_TOKEN}`) },
    { host: "members.nbwc.site", path: `/spotlight?t=${BAD_TOKEN}`, status: 301, location: either(`/spotlight?t=${BAD_TOKEN}`) },
    { host: "join.nbwc.site", path: "/", status: 301, location: either("/join") },
    { host: "forms.nbwc.site", path: "/", status: 301, location: either("/join") },
    { host: "nbwc.site", path: "/apply", status: 301, location: either("/join") },
    { host: "admin.thewomenscollective.club", path: "/", status: 301, location: either("/admin") },
    { host: "admin.thewomenscollective.club", path: "/login", status: 301, location: either("/admin") },
    { host: "crm.thewomenscollective.club", path: "/", status: 301, location: either("/admin") },
    { host: "crm.thewomenscollective.club", path: "/v2", status: 301, location: either("/admin") },
  ];
  // While the PIN is on: what a visitor without it gets on the apex (PIN_COMING_SOON=on, or with --open-home =home: the
  // app's own two pages, and the coming-soon files behind the PIN like everything else).
  if (!launch) {
    list.push(
      { host: APEX, path: "/", status: 200, cacheHas: "no-store", pin: false },
      { host: APEX, path: "/constellations", status: 200, cacheHas: "no-store", pin: false },
      { host: APEX, path: "/__soon/site.css?v=20261210", status: openHome ? 401 : 200, pin: false },
      { host: APEX, path: "/join", status: 200, pin: false },
      { host: APEX, path: "/about", status: 401, pin: false },
    );
  }
  // A custom form the app serves (open through the PIN).
  if (formSlug) list.push({ host: APEX, path: `/f/${formSlug}`, status: 200, pin: false });
  return list;
}

/** What's wrong with an answer to a check: empty when it is what the check wants. */
export function checkProblems(c: Check, got: { status: number; location?: string; cacheControl?: string }): string[] {
  const problems: string[] = [];
  const locations = c.location === undefined ? [] : typeof c.location === "string" ? [c.location] : c.location;
  if (got.status !== c.status) problems.push(`status ${got.status}, want ${c.status}`);
  if (locations.length && !locations.includes(got.location ?? "")) problems.push(`location ${got.location ?? "none"}, want ${locations.join(" or ")}`);
  const cache = (got.cacheControl ?? "").toLowerCase();
  if (c.cacheHas && !cache.includes(c.cacheHas)) problems.push(`cache-control ${got.cacheControl ?? "none"}, want ${c.cacheHas}`);
  if (c.cacheLacks && cache.includes(c.cacheLacks)) problems.push(`cache-control ${got.cacheControl}, want no ${c.cacheLacks}`);
  return problems;
}

/**
 * What's wrong with a page's inline scripts under its CSP: no `'nonce-…'` in script-src, or an inline script (no src,
 * not JSON-LD data) whose nonce isn't it. Empty means every inline script runs.
 */
export function nonceProblems(html: string, csp: string | null): string[] {
  const nonce = /script-src[^;]*'nonce-([^']+)'/.exec(csp ?? "")?.[1];
  if (!nonce) return ["no 'nonce-…' in the Content-Security-Policy script-src"];
  const problems: string[] = [];
  for (const [, attrs] of html.matchAll(/<script\b([^>]*)>/gi)) {
    if (/\ssrc=/i.test(attrs) || /type=["']?application\/ld\+json/i.test(attrs)) continue;
    const got = /\snonce=["']?([^"'\s>]+)/i.exec(attrs)?.[1];
    if (got !== nonce) problems.push(`inline <script${attrs}> ${got ? `has nonce ${got}` : "has no nonce"}`);
  }
  return problems;
}

/** Hosts our pages may link to or load from (a subdomain of one counts as it). */
export const KNOWN_HOSTS = [
  "thewomenscollective.club",
  "thewomenscollective.nyc",
  "natasatuohy.com",
  "instagram.com",
  "doop.design",
  "openfreemap.org",
  "openmaptiles.org",
  "openstreetmap.org",
];

/** The scripts the apex's coming-soon front loads from its own origin (deploy/apex-coming-soon/site.js, which the PIN
 * gate serves under /__soon/). The app's pages load only its built `/assets/`. */
export const FRONT_SCRIPT_PATHS = ["/__soon/site.js"];

/** Request headers of a browser reading a page: Cloudflare's edge features (Web Analytics, Email Obfuscation) touch
 * only a response to a client that accepts HTML, so a scan with curl's or Bun's default `Accept: *\/*` sees none. */
export const BROWSER_HEADERS = {
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** The `twc_pin` cookie value for a PIN: the same hash `src/server/site-pin.ts` sets (checked by its test). */
export const pinCookie = (pin: string) => sha256(`twc-site-pin:${pin}`);

/**
 * Markup on a page that didn't come from us: an inline script (no src, not JSON-LD) that doesn't carry the CSP's
 * nonce (with no nonce in the CSP, any inline script whose body hash isn't in `scripts`), a `<script src>` on the
 * page's own site outside the app's `/assets/` and `ownScripts` (an edge feature's, such as Cloudflare's
 * `/cdn-cgi/…/email-decode.min.js`: same-origin, so the CSP's `'self'` lets it run), or a `href`/`src`/`action` to
 * an absolute or protocol-relative URL whose host isn't in `allowed` or under one of them. Scans the raw HTML, so a
 * link inside an injected script's string counts too.
 */
export function injectionProblems(
  html: string,
  csp: string | null,
  allowed: readonly string[] = KNOWN_HOSTS,
  scripts: readonly string[] = [],
  ownScripts: readonly string[] = [],
): string[] {
  const nonce = /script-src[^;]*'nonce-([^']+)'/.exec(csp ?? "")?.[1];
  const problems: string[] = [];
  const scriptHosts: string[] = [];
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)(?:<\/script\s*>|$)/gi)) {
    const src = /\ssrc\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1];
    if (src !== undefined) {
      let url: URL;
      try {
        url = new URL(src, "https://self.invalid/");
      } catch {
        problems.push(`<script src="${src}"> is not a URL`);
        continue;
      }
      const host = url.hostname.toLowerCase();
      const own = host === "self.invalid" || host === APEX || host.endsWith(`.${APEX}`);
      if (own && !url.pathname.startsWith("/assets/") && !ownScripts.includes(url.pathname)) {
        problems.push(`<script src="${src}"> is not the site's own script`);
      }
      if (!own) scriptHosts.push(host);
      continue;
    }
    if (/type=["']?application\/ld\+json/i.test(attrs)) continue;
    const got = /\snonce=["']?([^"'\s>]+)/i.exec(attrs)?.[1];
    if (nonce && got === nonce) continue;
    const hash = sha256(body.trim());
    if (!nonce && scripts.includes(hash)) continue;
    problems.push(`inline <script${attrs}> is not the app's bootstrap (sha256 ${hash})`);
  }
  const hosts = new Set<string>();
  for (const [, url] of html.matchAll(/\b(?:href|src|action)\s*=\s*\\?["']?((?:https?:)?\/\/[^"'\s>\\]+)/gi)) {
    let host: string;
    try {
      host = new URL(url, "https://x.invalid").hostname.toLowerCase();
    } catch {
      continue;
    }
    if (!allowed.some((h) => host === h || host.endsWith(`.${h}`))) hosts.add(host);
  }
  // A script's host as the browser reads it, so `https:\\evil.test/x.js` (which the link scan above doesn't match) counts too.
  for (const host of scriptHosts) if (!allowed.some((h) => host === h || host.endsWith(`.${h}`))) hosts.add(host);
  for (const host of hosts) problems.push(`links to unknown host ${host}`);
  return problems;
}

/** Pages whose HTML `injectionProblems` scans, all on the apex (new.* only redirects): the app's home and one other page
 * (with SMOKE_PIN), and, while the PIN is on, the coming-soon front a visitor gets (`front`, without the PIN cookie). */
export const HTML_PAGES: { host: string; path: string; front?: true }[] = [
  { host: APEX, path: "/" },
  { host: APEX, path: "/about" },
  { host: APEX, path: "/", front: true },
  { host: APEX, path: "/constellations", front: true },
];

/** What's wrong with the coming-soon front as the PIN gate serves it: it is the front (its files under /__soon/, no PIN
 * form), and its one inline script (the theme snippet) is all it has (`nonceProblems` checks that one's nonce). */
export function frontProblems(html: string): string[] {
  const problems: string[] = [];
  if (!html.includes('src="/__soon/site.js')) problems.push("no <script src=\"/__soon/site.js…\">: not the coming-soon front");
  if (html.includes("/__pin")) problems.push("a PIN form: the PIN page, not the front (PIN_COMING_SOON=on?)");
  const inline = [...html.matchAll(/<script\b([^>]*)>/gi)].filter(([, attrs]) => !/\ssrc=/i.test(attrs) && !/type=["']?application\/ld\+json/i.test(attrs));
  if (inline.length !== 1) problems.push(`${inline.length} inline scripts, want the front's one`);
  return problems;
}

/** What's wrong with the open home (PIN_COMING_SOON=home) as a visitor without the PIN gets it: the app's own page, not
 * the coming-soon front or the PIN page, marked so her browser asks nothing behind the PIN, and no member on it. */
export function openHomeProblems(html: string): string[] {
  const problems: string[] = [];
  if (html.includes("/__soon/")) problems.push("loads /__soon/: the coming-soon front, not the app's page (PIN_COMING_SOON=home?)");
  if (html.includes("/__pin")) problems.push("a PIN form: the PIN page, not the app's page (PIN_COMING_SOON=home?)");
  if (!html.includes("pinless:!0")) problems.push("not marked pinless: her browser would ask the server for what the PIN keeps shut");
  if (html.includes("/media/roster/")) problems.push("a roster portrait: a member on the page a visitor without the PIN reads");
  return problems;
}

/** A line of advice after a problem the scan reports for a known reason. */
export const hint = (problem: string) =>
  /cloudflareinsights\.com/.test(problem)
    ? "  (Cloudflare Web Analytics' beacon: the owner decides whether it stays; SMOKE_ALLOW_HOSTS=static.cloudflareinsights.com passes it for one run)"
    : "";

/** An answer as `visitorChecks` read it. */
export type Answer = { status: number; headers: Headers; body: string };

/** Pages a crawler may fetch only to be told not to index them: never in the sitemap, never disallowed in robots.txt
 * (a Disallow would keep it from ever reading their noindex). Matched with their sub-pages. */
export const NOINDEX_PATHS = ["/account", "/my-articles", "/directory", "/feed", "/rooms", "/calendar", "/admin", "/guest", "/booking", "/members", "/review", "/spotlight"];

const covers = (path: string) => NOINDEX_PATHS.find((p) => path.toLowerCase() === p || path.toLowerCase().startsWith(`${p}/`));
const statusIs = (a: Answer, want: number) => (a.status === want ? [] : [`status ${a.status}, want ${want}`]);
const typeIs = (a: Answer, want: string) => ((a.headers.get("content-type") ?? "").startsWith(want) ? [] : [`content-type ${a.headers.get("content-type") ?? "none"}, want ${want}`]);
const noindexHeader = (a: Answer) => (/\bnoindex\b/i.test(a.headers.get("x-robots-tag") ?? "") ? [] : [`X-Robots-Tag ${a.headers.get("x-robots-tag") ?? "missing"}, want noindex`]);
/** The page's own `<meta name="robots">`, for a page rendered on the server. */
const noindexMeta = (a: Answer) => {
  const metas = [...a.body.matchAll(/<meta\b[^>]*>/gi)].map(([tag]) => tag).filter((tag) => /\bname=["']?robots\b/i.test(tag));
  return metas.some((tag) => /\bcontent=["']?[^"'>]*\bnoindex\b/i.test(tag)) ? [] : ['no <meta name="robots" content="noindex">'];
};

/** RFC 9309 path matching: a prefix, `*` any run of characters, a final `$` the end of the path. */
export const ruleMatches = (rule: string, path: string) => {
  const body = rule.replace(/\$$/, "").split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${body}${rule.endsWith("$") ? "$" : ""}`).test(path);
};

/** Sub-pages of `NOINDEX_PATHS` a rule may name alone. */
const NOINDEX_CHILDREN = ["/account/billing", "/admin/forms"];
/** Public pages every crawler must be able to fetch. */
const PUBLIC_PAGES = ["/", "/about", "/events", "/membership", "/join"];

/** The rule that decides whether a group's crawler may fetch `path`: the longest that matches, Allow on a tie (RFC 9309
 * 2.2.2). None: it may. */
export function decidingRule(rules: { allow: boolean; path: string }[], path: string) {
  let best: { allow: boolean; path: string } | undefined;
  for (const rule of rules) {
    if (!rule.path || !ruleMatches(rule.path, path)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
  }
  return best;
}

/** robots.txt as RFC 9309 groups: the user agents named together and the rules after them. Comments dropped. */
function robotsGroups(lines: string[]) {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  for (const line of lines) {
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const last = groups.at(-1);
    if (key === "user-agent") {
      if (last && !last.rules.length) last.agents.push(m[2].toLowerCase());
      else groups.push({ agents: [m[2].toLowerCase()], rules: [] });
    } else if ((key === "allow" || key === "disallow") && last) last.rules.push({ allow: key === "allow", path: m[2] });
  }
  // RFC 9309 2.2.1: a crawler follows every group that names it, merged, else the * groups. Agents left with the same
  // rules are read as one group.
  const rulesOf = new Map<string, { allow: boolean; path: string }[]>();
  for (const group of groups) for (const agent of group.agents) rulesOf.set(agent, [...(rulesOf.get(agent) ?? []), ...group.rules]);
  const merged = new Map<string, { agents: string[]; rules: { allow: boolean; path: string }[] }>();
  for (const [agent, rules] of rulesOf) {
    const key = JSON.stringify(rules);
    const same = merged.get(key);
    if (same) same.agents.push(agent);
    else merged.set(key, { agents: [agent], rules });
  }
  return [...merged.values()];
}

/** robots.txt as a crawler reads it: its sitemap on `origin`, the API closed to every crawler (`User-agent: *`), and no
 * rule in any group that keeps a crawler from one of `NOINDEX_PATHS` or its sub-pages (wildcards included). */
export function robotsProblems(a: Answer, origin = APP): string[] {
  const lines = a.body.split(/\r?\n/).map((line) => line.replace(/#.*/, "").trim());
  const problems = [...statusIs(a, 200), ...typeIs(a, "text/plain")];
  if (!lines.includes(`Sitemap: ${origin}/sitemap.xml`)) problems.push(`no "Sitemap: ${origin}/sitemap.xml" line`);
  const groups = robotsGroups(lines);
  const all = groups.find((g) => g.agents.includes("*"));
  if (!all) problems.push('no "User-agent: *" group');
  else if (!all.rules.some((r) => !r.allow && r.path === "/api/")) problems.push('no "Disallow: /api/" for User-agent: *');
  for (const group of groups) {
    const who = group.agents.includes("*") ? "" : ` (User-agent: ${group.agents.join(", ")})`;
    const named = group.rules.map((r) => r.path.replace(/\*/g, "x").replace(/\$$/, "")).filter((path) => covers(path.replace(/\/$/, "")));
    const reported = new Set<string>();
    for (const path of PUBLIC_PAGES) {
      const rule = decidingRule(group.rules, path);
      if (rule && !rule.allow && !reported.has(rule.path)) {
        reported.add(rule.path);
        problems.push(`"Disallow: ${rule.path}"${who} keeps crawlers from ${path}`);
      }
    }
    for (const path of [...NOINDEX_PATHS.flatMap((p) => [p, `${p}/x`, `${p}?edit=x`]), ...NOINDEX_CHILDREN, ...named]) {
      const rule = decidingRule(group.rules, path);
      if (!rule || rule.allow || reported.has(rule.path)) continue;
      reported.add(rule.path);
      problems.push(`"Disallow: ${rule.path}"${who} hides ${path}'s noindex header from crawlers`);
    }
  }
  return problems;
}

/** The shape `sitemapXml` writes: a `<urlset>` of `<url>`s, each one `<loc>` (and at most a `<lastmod>`), closed. */
const SITEMAP_SHAPE = /^(?:<\?xml[^>]*\?>\s*)?<urlset\b[^>]*>(?:\s*<url>\s*<loc>[^<]*<\/loc>(?:\s*<lastmod>[^<]*<\/lastmod>)?\s*<\/url>)*\s*<\/urlset>\s*$/;

/** The sitemap as a crawler reads it: XML of that shape, the home page and /about, every address on `origin`, no noindex
 * page (read from the address's path, so a query doesn't hide one). */
/** The Disallow that keeps some crawler from `path` under this robots.txt, by the same precedence, with whom it binds. */
export function crawlBlock(robots: string, path: string): string | undefined {
  const lines = robots.split(/\r?\n/).map((line) => line.replace(/#.*/, "").trim());
  for (const group of robotsGroups(lines)) {
    const rule = decidingRule(group.rules, path);
    if (rule && !rule.allow) return `"Disallow: ${rule.path}"${group.agents.includes("*") ? "" : ` (User-agent: ${group.agents.join(", ")})`}`;
  }
  return undefined;
}

/** With `robots` (the site's robots.txt), every page the sitemap lists must also be one crawlers may fetch. */
export function sitemapProblems(a: Answer, origin = APP, robots?: string): string[] {
  const problems = [...statusIs(a, 200), ...typeIs(a, "application/xml")];
  if (!/<urlset\b/.test(a.body)) return [...problems, "no <urlset>"];
  if (!SITEMAP_SHAPE.test(a.body)) problems.push("not a well-formed sitemap: want <urlset> of <url><loc>…</loc></url>, closed");
  const locs = [...a.body.matchAll(/<loc>([^<]*)<\/loc>/g)].map(([, loc]) => loc.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
  for (const want of [`${origin}/`, `${origin}/about`]) if (!locs.includes(want)) problems.push(`no <loc>${want}</loc>`);
  for (const loc of locs) {
    let url: URL;
    try {
      url = new URL(loc);
    } catch {
      problems.push(`<loc>${loc}</loc> is not an address`);
      continue;
    }
    if (url.origin !== origin) problems.push(`<loc>${loc}</loc> is not on ${origin}`);
    else if (covers(url.pathname)) problems.push(`<loc>${loc}</loc> is a noindex page`);
    else {
      const block = robots === undefined ? undefined : crawlBlock(robots, url.pathname + url.search);
      if (block) problems.push(`<loc>${loc}</loc> is listed, but robots.txt's ${block} keeps crawlers from it`);
    }
  }
  return problems;
}

/** What a visitor (no session; with SMOKE_PIN while the PIN is on) must get on the site at `origin` for these. */
/** robots.txt comes before the sitemap, which is then read against it. */
export const visitorChecks = (origin = APP): { path: string; want: string; problems: (a: Answer) => string[] }[] => {
  let robots: string | undefined;
  return [
  // Rendered on the server (SYE-70's invitation, open through the PIN), so its own meta says noindex.
  { path: "/guest", want: "200 with its robots noindex meta", problems: (a) => [...statusIs(a, 200), ...noindexMeta(a)] },
  // Signed-in pages render in the browser only, so the header is all a crawler ever sees.
  { path: "/account/billing", want: "200 with X-Robots-Tag: noindex", problems: (a) => [...statusIs(a, 200), ...noindexHeader(a)] },
  { path: "/my-articles", want: "200 with X-Robots-Tag: noindex", problems: (a) => [...statusIs(a, 200), ...noindexHeader(a)] },
  { path: "/robots.txt", want: "the sitemap line, /api/ closed, no noindex page hidden", problems: (a) => ((robots = a.body), robotsProblems(a, origin)) },
  { path: "/sitemap.xml", want: "XML of the site's addresses crawlers may fetch, no noindex page", problems: (a) => sitemapProblems(a, origin, robots) },
  ];
};

async function main(): Promise<number> {
  const at = process.argv.indexOf("--form");
  const launch = process.argv.includes("--launch");
  const openHome = process.argv.includes("--open-home");
  const connect = process.env.SMOKE_CONNECT;
  const pin = process.env.SMOKE_PIN;
  /** Request headers for a host: the real Host when connecting elsewhere, and the PIN cookie for the apex and new.*
   * (`withPin` false: a visitor's request, without it). */
  const headersFor = (host: string, withPin = true): Record<string, string> => ({
    ...(connect ? { host } : {}),
    ...(pin && withPin && (host === APEX || host === NEW_HOST) ? { cookie: `twc_pin=${pinCookie(pin)}` } : {}),
  });
  const urlOf = (host: string, path: string) => (connect ? connect + path : `https://${host}${path}`);
  let bad = 0;
  const all = checks({ formSlug: at > 0 ? process.argv[at + 1] : undefined, launch, oldCallsRedirect: process.argv.includes("--old-calls-redirect"), openHome });
  for (const c of all) {
    // Straight to the app (SMOKE_CONNECT), only the app's own hosts answer: the redirect hosts are Caddy's alone.
    if (connect && c.host !== APEX && c.host !== NEW_HOST) {
      console.log(`skip  ${c.host}${c.path} (Caddy's own redirect; not seen through SMOKE_CONNECT)`);
      continue;
    }
    const res = await fetch(urlOf(c.host, c.path), { redirect: "manual", headers: headersFor(c.host, c.pin !== false) });
    await res.arrayBuffer();
    const loc = res.headers.get("location") ?? undefined;
    const found = checkProblems(c, { status: res.status, location: loc, cacheControl: res.headers.get("cache-control") ?? undefined });
    if (found.length) bad++;
    const who = c.pin === false ? " (no PIN)" : "";
    console.log(`${found.length ? "FAIL" : "ok  "} ${c.host}${c.path}${who} → ${res.status}${loc ? ` ${loc}` : ""}${found.length ? `  (${found.join("; ")})` : ""}`);
  }
  const allowed = [...KNOWN_HOSTS, ...(process.env.SMOKE_ALLOW_HOSTS ?? "").split(",").map((h) => h.trim()).filter(Boolean)];
  for (const page of HTML_PAGES) {
    if (page.front && launch) continue;
    const r = await fetch(urlOf(page.host, page.path), { headers: { ...BROWSER_HEADERS, ...headersFor(page.host, !page.front) } });
    const html = await r.text();
    const csp = r.headers.get("content-security-policy");
    const label = `${page.host}${page.path}${page.front ? (openHome ? " (no PIN: the open home)" : " (no PIN: the coming-soon front)") : ""}`;
    const found = [
      ...(page.path === "/" || page.front ? nonceProblems(html, csp).map((p) => `CSP nonce: ${p}`) : []),
      ...(page.front ? (openHome ? openHomeProblems(html) : frontProblems(html)) : []),
      ...injectionProblems(html, csp, allowed, [], page.front && !openHome ? FRONT_SCRIPT_PATHS : []),
    ];
    const robots = r.headers.get("x-robots-tag");
    if (launch && page.path === "/" && robots) found.push(`X-Robots-Tag: ${robots}`);
    bad += found.length;
    for (const p of found) console.log(`FAIL ${label} ${p}${hint(p)}`);
    if (!found.length) console.log(`ok   ${label} every inline script carries the CSP nonce; no injected scripts or unknown hosts`);
  }
  for (const c of visitorChecks()) {
    const r = await fetch(urlOf(APEX, c.path), { redirect: "manual", headers: headersFor(APEX) });
    const found = c.problems({ status: r.status, headers: r.headers, body: await r.text() });
    bad += found.length;
    for (const p of found) console.log(`FAIL ${APEX}${c.path} ${p}  (want ${c.want})`);
    if (!found.length) console.log(`ok   ${APEX}${c.path} ${c.want}`);
  }
  if (!pin && !launch) console.log("note: SMOKE_PIN unset, so the app's pages behind the PIN answer 401 and fail their rows");
  console.log(bad ? `smoke-cutover: ${bad} failed` : "smoke-cutover: ok");
  return bad ? 1 : 0;
}

if (process.argv[1]?.endsWith("smoke-cutover.ts")) process.exit(await main());
