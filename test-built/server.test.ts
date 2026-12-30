// The built-server suite: starts `node server.mjs` over dist/ on a scratch DATA_DIR and checks, over HTTP, what no
// unit test can see: the middleware order in server.mjs, the headers on pages and static files, the per-response
// nonce, the door that refuses a path the router would read differently, the preview PIN gate in front of everything,
// the CSRF check, a public server function by the fixed id the build gives it, a sign-up through Better Auth into a migrated database, and /media.
//
// Run with `bun run test:built`, after `bun run build`. It is not part of `bun run test`, which runs before the
// build (in CI and in the server's deploy gate) and would meet no build or a stale one.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { request as httpRequest } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nonceProblems, visitorChecks } from "../scripts/smoke-cutover";
import { APP_ORIGIN, startBuiltServer, type BuiltServer } from "./harness";

const CROSS_SITE = { "Sec-Fetch-Site": "cross-site", Origin: "https://evil.example" };
const SAME_ORIGIN = { "Sec-Fetch-Site": "same-origin" };
/** What the app's own client sends with a server-function call. */
const SERVER_FN = { ...SAME_ORIGIN, "x-tsr-serverFn": "true", Accept: "application/json" };
const JSON_BODY = { "Content-Type": "application/json" };

/** Fetches without following redirects, so a 308 or a 303 is seen as it was sent. */
const request = (server: BuiltServer, path: string, init: RequestInit = {}) => fetch(server.origin + path, { redirect: "manual", ...init });
const post = (server: BuiltServer, path: string, headers: Record<string, string>, body: unknown = {}) =>
  request(server, path, { method: "POST", headers: { ...JSON_BODY, ...headers }, body: JSON.stringify(body) });

/**
 * The status for a request line written exactly as given. `fetch` resolves `..`, `%2e%2e` and a backslash before it
 * sends anything, so those spellings only reach the server this way.
 */
const rawStatus = (server: BuiltServer, target: string) =>
  new Promise<number>((resolve, reject) => {
    const sent = httpRequest(server.origin, { path: target }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    sent.on("error", reject);
    sent.end();
  });

/** The headers server.mjs puts on every response, static files and refusals included. */
function expectSecurityHeaders(response: Response) {
  const csp = response.headers.get("content-security-policy") ?? "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("object-src 'none'");
  expect(csp).toContain("frame-ancestors 'self'");
  expect(csp).toContain("worker-src 'self'");
  expect(csp).toContain("manifest-src 'self'");
  expect(/script-src[^;]*/.exec(csp)?.[0]).not.toContain("'unsafe-inline'");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  expect(response.headers.get("strict-transport-security")).toBe("max-age=31536000");
  expect(response.headers.get("permissions-policy")).toContain("camera=()");
}

const nonceOf = (response: Response) => /'nonce-([^']+)'/.exec(response.headers.get("content-security-policy") ?? "")?.[1];
/** The first hashed script the page loads. */
const assetOf = (html: string) => /\/assets\/[\w.-]+\.js/.exec(html)?.[0];

describe("the built server", () => {
  let server: BuiltServer;
  beforeAll(async () => {
    server = await startBuiltServer();
  });
  afterAll(() => server?.stop());

  // Caddy keeps its connections to the app open for 2 minutes (reverse_proxy's default keepalive) and reads no
  // Keep-Alive hint, so the app must keep an idle connection open longer than that. At Node's default (5 s, closed at
  // 6 s), a request Caddy sends on a connection the app is closing meets a reset, and anything but a GET becomes a 502.
  // The browser pass met the same reset (`route.fetch: read ECONNRESET`) when a busy CI runner let its client reuse a
  // connection as the server closed it.
  it("keeps an idle connection open longer than Caddy keeps its own, so a late request on it is answered, not reset", async () => {
    const { hostname, port } = new URL(server.origin);
    const socket = connect(Number(port), hostname);
    await new Promise((resolve) => socket.once("connect", resolve));
    const ask = () =>
      new Promise<string>((resolve) => {
        let got = "";
        const done = (result: string) => {
          socket.off("data", onData);
          resolve(result);
        };
        const onData = (chunk: Buffer) => {
          got += chunk;
          if (got.endsWith("\r\n0\r\n\r\n")) done(got);
        };
        socket.on("data", onData);
        socket.once("end", () => done(`closed after: ${got}`));
        socket.once("error", (error: NodeJS.ErrnoException) => done(`${error.code}`));
        socket.write(`GET /healthz HTTP/1.1\r\nHost: ${hostname}\r\n\r\n`);
      });
    try {
      const first = await ask();
      expect(first).toMatch(/^HTTP\/1\.1 200 /);
      expect(Number(/\r\nkeep-alive: timeout=(\d+)\r\n/i.exec(first)?.[1])).toBeGreaterThan(120);
      await new Promise((resolve) => setTimeout(resolve, 5900));
      // Busy for 0.4 s, as a loaded proxy or test runner is: a close the server sends meanwhile waits unread.
      const until = Date.now() + 400;
      while (Date.now() < until);
      expect(await ask()).toMatch(/^HTTP\/1\.1 200 /);
    } finally {
      socket.destroy();
    }
  }, 20_000);

  it("answers the deploy's health check and keeps its database in DATA_DIR", async () => {
    const response = await request(server, "/healthz");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(existsSync(join(server.dataDir, "twc.db"))).toBe(true);
  });

  it("renders a page with the security headers and a nonce on every inline script", async () => {
    const response = await request(server, "/join");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expectSecurityHeaders(response);
    const html = await response.text();
    expect(html).toContain("<h1");
    expect(nonceProblems(html, response.headers.get("content-security-policy"))).toEqual([]);
  });

  it("gives each page response its own nonce", async () => {
    const [first, second] = await Promise.all([request(server, "/join"), request(server, "/join")]);
    expect(nonceOf(first)).toBeTruthy();
    expect(nonceOf(second)).toBeTruthy();
    expect(nonceOf(first)).not.toBe(nonceOf(second));
  });

  it("serves the hashed asset a page names, cached for a year, with the security headers and no nonce", async () => {
    const asset = assetOf(await (await request(server, "/join")).text());
    expect(asset).toBeTruthy();
    const response = await request(server, asset!);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("javascript");
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expectSecurityHeaders(response);
    expect(nonceOf(response)).toBeUndefined();
  });

  it("serves the public calendar feed at /calendar.ics: with no Cal, a 503 that is never stored (audit A-33)", async () => {
    const response = await request(server, "/calendar.ics");
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("retry-after")).toBe("600");
    expectSecurityHeaders(response);
  });

  it("answers the outbox's deep check with its status only, never stored (S-14)", async () => {
    const response = await request(server, "/status/mail");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("ok");
    expectSecurityHeaders(response);
    // A mail left unsent for an hour (written straight into this server's database): the check says so, and only that.
    const db = new DatabaseSync(join(server.dataDir, "twc.db"));
    const hourAgo = Date.now() - 60 * 60_000;
    const { id } = db.prepare(
      "insert into outbox (kind, recipient, subject, body, next_at, created_at, updated_at) values ('email', 'stuck@x.test', 'S', 'B', ?, ?, ?) returning id",
    ).get(Date.now() + 86_400_000, hourAgo, hourAgo) as { id: number };
    try {
      const stuck = await request(server, "/status/mail");
      expect(stuck.status).toBe(503);
      expect(stuck.headers.get("cache-control")).toBe("no-store");
      expect(await stuck.text()).toBe("stuck");
    } finally {
      db.prepare("delete from outbox where id = ?").run(id);
      db.close();
    }
    expect((await request(server, "/status/mail")).status).toBe(200);
  });

  it("serves canonicals, JSON-LD, robots.txt and the llms files on the origin it was started with, APP_URL (A-20)", async () => {
    const about = await (await request(server, "/about")).text();
    expect(about).toContain(`<link rel="canonical" href="${APP_ORIGIN}/about"`);
    const home = await (await request(server, "/")).text();
    expect(home).toContain(`"url":"${APP_ORIGIN}/"`);
    expect((await (await request(server, "/robots.txt")).text()).split("\n")).toContain(`Sitemap: ${APP_ORIGIN}/sitemap.xml`);
    for (const path of ["/llms.txt", "/llms-full.txt"]) {
      const text = await (await request(server, path)).text();
      expect(text, path).toContain(`](${APP_ORIGIN}/`);
      expect(text, path).not.toMatch(/thewomenscollective\.club\/|\{\{APP_URL\}\}/);
    }
    for (const html of [about, home]) expect(html).not.toContain("new.thewomenscollective.club");
  });

  // Browser push (TWCN-19): the service worker is asked for again on every check, and the manifest is served as one.
  it("serves the push service worker and the web app manifest, never kept stale, with the security headers", async () => {
    const worker = await request(server, "/sw.js");
    expect(worker.status).toBe(200);
    expect(worker.headers.get("content-type")).toContain("javascript");
    expect(worker.headers.get("cache-control")).toBe("no-cache");
    expectSecurityHeaders(worker);
    expect(nonceOf(worker)).toBeUndefined();
    const body = await worker.text();
    expect(body).toContain('addEventListener("push"');
    expect(body).not.toContain('addEventListener("fetch"');
    const manifest = await request(server, "/manifest.webmanifest");
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get("content-type")).toBe("application/manifest+json; charset=utf-8");
    expectSecurityHeaders(manifest);
    expect(await manifest.json()).toMatchObject({ display: "standalone" });
    expect(await (await request(server, "/join")).text()).toContain('<link rel="manifest" href="/manifest.webmanifest"');
  });

  it("serves a text file as UTF-8 with the security headers", async () => {
    const response = await request(server, "/robots.txt");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expectSecurityHeaders(response);
    expect(await response.text()).toContain("Disallow:");
  });

  // Audit A-32 (task E-6b): this server has no Cal, as in an outage. The event pages are drawn, say so, and answer 503.
  it.each(["/events", "/events?tab=past", "/events?view=calendar", "/events/supper", "/embed/events", "/book", "/book/coffee"])("%s answers 503 in a Cal outage, with the page's own words, never stored", async (path) => {
    const response = await request(server, path);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("retry-after")).toBe("60");
    expect(await response.text()).toMatch(/We couldn’t load (the calendar|this event|the appointments|this appointment) right now/);
    expectSecurityHeaders(response);
  });

  it("the Past tab's kept events, and a flyer, are served in that outage", async () => {
    const html = await (await request(server, "/events?tab=past")).text();
    expect(html).toContain("No Sunday Scaries with North Brooklyn Women Collective");
    const src = /src="(\/assets\/sunday-scaries-[^"]+\.webp)"/.exec(html)?.[1];
    const flyer = await request(server, src!);
    expect([flyer.status, flyer.headers.get("content-type")]).toEqual([200, "image/webp"]);
  });

  it("answers an unknown page with a 404 that still carries the headers", async () => {
    const response = await request(server, "/no-such-page");
    expect(response.status).toBe(404);
    expectSecurityHeaders(response);
  });

  it("answers admin Mail's Google routes with a 404 that carries the headers and is never stored while Gmail is off (TWCN-17)", async () => {
    for (const path of ["/api/gmail/callback?state=x&code=y", "/api/gmail/attachment/m1/1"]) {
      const response = await request(server, path);
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("location")).toBeNull();
      expectSecurityHeaders(response);
    }
  });

  it("preloads the very font files its stylesheet loads, the Latin Archivo, Instrument Serif (normal and italic) and IBM Plex Mono 500 ones (A-75)", async () => {
    const html = await (await request(server, "/")).text();
    const preloads = [...html.matchAll(/<link[^>]*rel="preload"[^>]*>/g)].map((m) => m[0]).filter((tag) => tag.includes('as="font"'));
    const hrefs = preloads.map((tag) => /href="([^"]+)"/.exec(tag)?.[1]);
    expect(hrefs).toEqual([expect.stringMatching(/\/archivo-latin-wdth-normal[\w.-]*\.woff2$/), expect.stringMatching(/\/instrument-serif-latin-400-normal[\w.-]*\.woff2$/), expect.stringMatching(/\/instrument-serif-latin-400-italic[\w.-]*\.woff2$/), expect.stringMatching(/\/ibm-plex-mono-latin-500-normal[\w.-]*\.woff2$/)]);
    const stylesheet = /<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/.exec(html)?.[1];
    const css = await (await request(server, stylesheet!)).text();
    for (const href of hrefs) {
      expect(css).toContain(href);
      expect((await request(server, href!)).status).toBe(200);
    }
  });

  it("answers 404 on the showcase pages, which are a preview and not part of the site (A-54)", async () => {
    for (const path of ["/colors", "/typography", "/components"]) {
      const response = await request(server, path);
      expect(response.status, path).toBe(404);
      expectSecurityHeaders(response);
      const html = await response.text();
      expect(html, path).not.toContain("Application form specimen");
      expect(html.match(/<title>([^<]*)<\/title>/)?.[1], path).toBe("Page not found — The Women’s Collective");
    }
  });

  it("redirects a page path with a trailing slash once, keeping the query", async () => {
    const response = await request(server, "/join/?from=test");
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("/join?from=test");
    expectSecurityHeaders(response);
  });

  // Audit A-18: the checks in front of the app read the path as it was sent and the router decodes it again, so one
  // address could mean two things. The door (src/server/canonical.ts) refuses any path that is not written the one
  // way the router reads it, before anything decides on it.
  describe("the door", () => {
    it("refuses a path that is not canonical with a plain 400 that carries the headers and is never stored", async () => {
      const response = await request(server, "/join//");
      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toBe("Bad request.");
      expectSecurityHeaders(response);
    });

    it.each(["/f/..%20", "/assets/..%20", "/join%20", "/%6Aoin", "/api//contact", "//", "/robots.txt//", "/f/a%2Fb", "/f/a%5Cb", "/assets/app%2Ejs"])("refuses %s", async (path) => {
      expect((await request(server, path)).status).toBe(400);
    });

    it.each(["/f/../", "/f/../account", "/f/%2e%2e/account", "/f/./thanks", "/f\\..\\account", "http://other.test/join"])("refuses the request line %s, which a URL would have resolved", async (target) => {
      expect(await rawStatus(server, target)).toBe(400);
    });

    it("refuses a post whichever origin it names, before the app sees it", async () => {
      expect((await post(server, "/api/contact//", SAME_ORIGIN)).status).toBe(400);
      expect((await post(server, "/api/feed//", SAME_ORIGIN)).status).toBe(400);
    });

    it("leaves ordinary addresses alone: a page, a query full of encoded characters, an asset, a file, any case", async () => {
      expect((await request(server, "/join")).status).toBe(200);
      expect((await request(server, "/auth?next=%2Faccount&x=..%2F%2e%2e//")).status).toBe(200);
      expect((await request(server, assetOf(await (await request(server, "/")).text())!)).status).toBe(200);
      expect((await request(server, "/robots.txt")).status).toBe(200);
      expect((await request(server, "/.well-known/security.txt")).status).toBe(200);
      expect((await request(server, "/JOIN")).status).toBe(200);
      expect(await rawStatus(server, "/healthz")).toBe(200);
      // A name with an accent is an address like any other: not found, not refused.
      expect((await request(server, "/members/zo%C3%AB-12")).status).toBe(404);
    });
  });

  it.each(visitorChecks(APP_ORIGIN).map((c) => [c.path, c] as const))("gives a visitor what scripts/smoke-cutover.ts wants of %s", async (path, check) => {
    const response = await request(server, path);
    expect(check.problems({ status: response.status, headers: response.headers, body: await response.text() })).toEqual([]);
  });

  it.each(["/account", "/account/billing", "/my-articles"])("marks the signed-in page %s noindex in a header, since its own robots meta is never server-rendered", async (path) => {
    const response = await request(server, path);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
  });

  // UX audit GLB-01: a signed-in page's HTML was an empty body, a white screen until the app had loaded. The server now
  // draws the member frame and a loading line, the same for everyone: no member's name, email, portrait or flag.
  describe("a signed-in page's first paint", () => {
    const member = { name: "Frame Member Zinnia", email: "frame-zinnia@example.test", password: randomPassword() };
    let cookie = "";
    beforeAll(async () => {
      expect((await post(server, "/api/auth/sign-up/email", { Origin: APP_ORIGIN }, member)).status).toBe(200);
      const db = new DatabaseSync(join(server.dataDir, "twc.db"));
      try {
        db.prepare(`update "user" set emailVerified = 1 where email = ?`).run(member.email);
        db.prepare(`update profiles set status = 'approved', catalogue_number = 4242 where id = (select id from "user" where email = ?)`).run(member.email);
      } finally {
        db.close();
      }
      const signIn = await post(server, "/api/auth/sign-in/email", { Origin: APP_ORIGIN }, { email: member.email, password: member.password });
      expect(signIn.status).toBe(200);
      cookie = signIn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      expect(cookie).toContain("session_token");
    });
    /** The body without what differs per response whoever asks: the nonce and the router's timestamps. */
    const page = async (path: string, signedIn: boolean) => {
      const response = await request(server, path, signedIn ? { headers: { Cookie: cookie } } : {});
      const html = await response.text();
      const nonce = nonceOf(response);
      expect(nonce).toBeTruthy();
      return { response, html, same: html.replaceAll(nonce!, "").replace(/\bu:\d+/g, "u:0") };
    };

    it.each(["/account", "/feed", "/calendar", "/rooms", "/account/notifications"])("%s draws the frame and a loading line, and nothing of hers", async (path) => {
      const visitor = await page(path, false);
      const her = await page(path, true);
      for (const { response, html, same } of [visitor, her]) {
        expect(response.status).toBe(200);
        expect(response.headers.get("x-robots-tag")).toBe("noindex");
        expect(nonceProblems(html, response.headers.get("content-security-policy"))).toEqual([]);
        expect(html).toContain('class="air-top"');
        expect(html).toMatch(/<nav aria-label="Members" class="air-nav">/);
        // Without JavaScript the waiting line is hidden (.air-wait, @media (scripting: none)) and the <noscript> line says why.
        expect(html).toMatch(/<main id="main"[^>]*>[\s\S]*<p role="status" class="ui-loading air-wait">Loading…<\/p><noscript><p class="ui-loading">This page needs JavaScript\. Turn it on, then reload\.<\/p><\/noscript>/);
        expect(html).toContain("find your people.");
        // Read without the timestamps and the nonce: either can hold her number's digits by chance (…639424285, 2026-12-19).
        for (const fact of [member.name, member.email, "Zinnia", "4242", "Member</", "Admin</"]) expect(same).not.toContain(fact);
      }
      // The same frame for her as for a visitor: nothing in it depends on who asks.
      expect(her.same).toBe(visitor.same);
    });

    it("a booking's link says it needs JavaScript, and nothing of the booking", async () => {
      const { response, html } = await page("/booking/abc", false);
      expect(response.status).toBe(200);
      expect(html).toMatch(/<h1[^>]*>Your booking<\/h1>/);
      expect(html).toContain("This page needs JavaScript. Turn it on, then reload.");
    });

    // One address, two pages (owner's request, 2026-12-19): the cookie alone says which the server starts from, and
    // neither holds a member. The roster is read in the browser.
    it("/directory draws the visitor's page signed out, and the waiting frame for a session cookie, real or not", async () => {
      const visitor = await page("/directory", false);
      const her = await page("/directory", true);
      const stale = await (await request(server, "/directory", { headers: { Cookie: cookie.replace(/(session_token=)[^;]+/, "$1expired") } })).text();
      for (const { response, html } of [visitor, her]) {
        expect(response.status).toBe(200);
        expect(response.headers.get("x-robots-tag")).toBe("noindex");
        expect(html).toContain('<meta name="robots" content="noindex"');
        expect(nonceProblems(html, response.headers.get("content-security-policy"))).toEqual([]);
        for (const fact of [member.name, member.email, "Zinnia", "4242", "/media/roster/", "/media/avatars/", 'class="dcard-ph"']) expect(html, fact).not.toContain(fact);
      }
      expect(visitor.html).toMatch(/<h1[^>]*>[\s\S]*?Women-owned,[\s\S]*?nearby/);
      expect(visitor.html).toContain('class="twc-header"');
      expect(visitor.html).toContain("Want to be listed in the");
      expect(visitor.html).not.toContain('class="air-top"');
      for (const html of [her.html, stale]) {
        expect(html).toContain('class="air-top"');
        expect(html).toContain('class="ui-loading air-wait">Loading…');
        expect(html).not.toMatch(/Women-owned|class="twc-header"/);
      }
    });

    it("draws an admin page as the ground and the line only, without the members' header", async () => {
      const { response, html } = await page("/admin", true);
      expect(response.status).toBe(200);
      expect(response.headers.get("x-robots-tag")).toBe("noindex");
      expect(html).toMatch(/<p role="status" class="ui-loading air-wait">Loading…<\/p><noscript>/);
      expect(html).not.toContain('class="air-top"');
      expect(html).not.toContain(member.name);
    });

    // #345's review and the re-check's GLB-02: a missing address under a signed-in one was a frame that said "Loading…"
    // for ever without JavaScript, with My profile marked as where she was.
    it("says a missing page under /account is missing, with or without JavaScript, and marks no link", async () => {
      const { response, html } = await page("/account/does-not-exist", true);
      expect(response.status).toBe(404);
      expect(html).toContain('<p role="status" class="ui-loading">We couldn’t find that page.</p>');
      expect(html).not.toMatch(/Loading…|<noscript|air-wait/);
      const nav = /<nav aria-label="Members" class="air-nav">([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? "";
      expect(nav).toContain("My profile");
      expect(nav).not.toMatch(/aria-current|data-status/);
    });

    it("draws its stylesheet's rule that hides the waiting line without JavaScript", async () => {
      const css = /<link rel="stylesheet" href="(\/assets\/styles-[^"]+\.css)"/.exec((await page("/feed", false)).html)?.[1];
      expect(css).toBeTruthy();
      expect(await (await request(server, css!)).text()).toContain("@media (scripting:none){.air-wait{display:none}");
    });
  });

  // Audit A-61 (task S-7): what carries one person's data is never kept by a browser or a cache in between, and the
  // personal links' pages say noindex themselves instead of hiding behind robots.txt.
  describe("private answers", () => {
    it.each(["/review?t=not-a-real-token", "/spotlight?t=not-a-real-token"])("%s is never stored and never indexed", async (path) => {
      const response = await request(server, path);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("x-robots-tag")).toBe("noindex");
      expectSecurityHeaders(response);
    });

    it.each(["/members/nobody-12", "/booking/not-a-booking"])("%s is never stored", async (path) => {
      const response = await request(server, path);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("x-robots-tag")).toBe("noindex");
    });

    it("no server-function answer is stored: a result, and a call that names no function", async () => {
      const result = await request(server, "/_serverFn/open-applicantFn", { headers: SERVER_FN });
      expect(result.status).toBe(200);
      expect(result.headers.get("cache-control")).toBe("private, no-store");
      const failed = await request(server, "/_serverFn/not-a-function", { headers: SERVER_FN });
      expect(failed.status).toBeGreaterThanOrEqual(400);
      expect(failed.headers.get("cache-control")).toBe("private, no-store");
    });

    it("the redirect off a trailing slash keeps a link's token out of every cache", async () => {
      const response = await request(server, "/review/?t=not-a-real-token");
      expect(response.status).toBe(308);
      expect(response.headers.get("location")).toBe("/review?t=not-a-real-token");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    });

    it("an ordinary page is not made private", async () => {
      const response = await request(server, "/about");
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control") ?? "").not.toContain("private");
      expect(response.headers.get("x-robots-tag")).toBeNull();
    });

    it("robots.txt no longer hides the personal links' pages, so a crawler can read their noindex", async () => {
      const robots = await (await request(server, "/robots.txt")).text();
      expect(robots).not.toMatch(/^Disallow: \/(review|spotlight)\b/m);
      expect(robots).toMatch(/^Disallow: \/_serverFn\/$/m);
    });
  });

  it("answers 404 for media that is not there or not in a bucket", async () => {
    expect((await request(server, "/media/avatars/nobody/avatar.jpg")).status).toBe(404);
    expect((await request(server, "/media/no-such-bucket/file.png")).status).toBe(404);
  });

  // Devin on #288: with JavaScript off (or not loaded yet) the browser sends a form itself. Each one posts, so nothing
  // is in the address; the answer says it didn't send, and repeats nothing.
  it("draws its public forms to post, and tells a browser that sent one by itself that it didn't send", async () => {
    for (const path of ["/contact", "/partnerships", "/events/propose", "/events/host", "/auth", "/join"]) {
      const page = await (await request(server, path)).text();
      const forms = page.match(/<form\b[^>]*>/g) ?? [];
      expect(forms.length, path).toBeGreaterThan(0);
      for (const form of forms) expect(form, path).toMatch(/\bmethod="post"/);
      const body = new URLSearchParams({ name: "Rosa Reyes", email: "rosa@x.test", message: "Hello there" });
      const answer = await request(server, path, { method: "POST", headers: SAME_ORIGIN, body });
      expect(answer.status, path).toBe(405);
      expect(answer.headers.get("allow")).toBe("GET, HEAD");
      expect(answer.headers.get("cache-control")).toBe("private, no-store");
      expectSecurityHeaders(answer);
      const html = await answer.text();
      expect(html).toContain("That didn’t send.");
      expect(html).not.toContain("rosa@x.test");
      expect((await request(server, path, { method: "POST", headers: CROSS_SITE, body })).status, path).toBe(403);
    }
  });

  describe("CSRF", () => {
    it("refuses a cross-site post to a body route, and lets a same-origin one reach the handler", async () => {
      const refused = await post(server, "/api/contact", CROSS_SITE);
      expect(refused.status).toBe(403);
      expectSecurityHeaders(refused);
      const reached = await post(server, "/api/contact", SAME_ORIGIN);
      expect(reached.status).toBe(400);
      expect(await reached.json()).toHaveProperty("error");
    });

    // SYE-94: "Help me write it" is a body route like the others; with no AI_HELPER in this server's environment it isn't there.
    it("refuses a cross-site post to /api/lexicon/help, and answers 404 same-origin while the AI parts are off", async () => {
      const refused = await post(server, "/api/lexicon/help", CROSS_SITE, { prompt: "what_i_do", notes: "pots" });
      expect(refused.status).toBe(403);
      expectSecurityHeaders(refused);
      const off = await post(server, "/api/lexicon/help", SAME_ORIGIN, { prompt: "what_i_do", notes: "pots" });
      expect(off.status).toBe(404);
      expect(await off.json()).toEqual({ error: "Not found.", code: "NOT_FOUND" });
    });

    it("refuses a cross-site call to a server function", async () => {
      const response = await request(server, "/_serverFn/open-applicantFn", { headers: { ...SERVER_FN, ...CROSS_SITE } });
      expect(response.status).toBe(403);
    });

    // Audit A-20 (task S-10): a browser that sends no Sec-Fetch-Site (Safari before 16.4) is judged by its Origin, which
    // must be APP_URL's. The request arrives on the listener's own address, as it does behind Caddy, so Start's default
    // (Origin against the request's own origin) refused every form and function from such a browser.
    it("judges a request without Sec-Fetch-Site by APP_URL's origin, not the address it arrived on", async () => {
      const reached = await post(server, "/api/contact", { Origin: APP_ORIGIN });
      expect(reached.status).toBe(400);
      expect(await reached.json()).toHaveProperty("error");
      const fn = await request(server, "/_serverFn/open-applicantFn", { headers: { "x-tsr-serverFn": "true", Accept: "application/json", Origin: APP_ORIGIN } });
      expect(fn.status).toBe(200);
      expect((await post(server, "/api/contact", { Origin: "https://evil.example" })).status).toBe(403);
      expect((await post(server, "/api/contact", { Origin: server.origin })).status).toBe(403);
      expect((await post(server, "/api/contact", { Referer: `${APP_ORIGIN}/contact` })).status).toBe(400);
      expect((await post(server, "/api/contact", { Referer: `${server.origin}/contact` })).status).toBe(403);
    });

    // Audit A-18 (SERVER-2): the router serves `/api/feed//` as `/api/feed`, but the CSRF filter's path list did not
    // match it, so the handler ran (401 "Please sign in"). The door refuses the path now (task S-4).
    it("refuses a cross-site post to a body route written with a doubled trailing slash", async () => {
      const response = await post(server, "/api/feed//", CROSS_SITE);
      expect([400, 403, 404]).toContain(response.status);
      expect(response.status).toBe(400);
    });

    it("checks a write to any path, listed or not: a page, an address no route has, a method no form uses", async () => {
      expect((await post(server, "/join", CROSS_SITE)).status).toBe(403);
      expect((await post(server, "/api/not-written-yet", CROSS_SITE)).status).toBe(403);
      expect((await post(server, "/api/feed/", CROSS_SITE)).status).toBe(403);
      expect((await post(server, "/API/Feed", CROSS_SITE)).status).toBe(403);
      const cut = (method: string, headers: Record<string, string>) => request(server, "/api/not-written-yet", { method, headers });
      expect((await cut("DELETE", CROSS_SITE)).status).toBe(403);
      expect((await cut("PUT", CROSS_SITE)).status).toBe(403);
      expect((await cut("DELETE", SAME_ORIGIN)).status).toBe(404);
      // A caller that names no origin at all is refused too.
      expect((await request(server, "/api/not-written-yet", { method: "POST" })).status).toBe(403);
    });

    it("leaves the one-click unsubscribe to its signed link: a mail provider's POST with no origin reaches the handler (TWCN-19)", async () => {
      // RFC 8058: the provider posts this form body to the List-Unsubscribe address. A forged link is the handler's 404; a 403 would be the filter's.
      const response = await request(server, "/api/unsubscribe?t=not-a-link", {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click",
      });
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: "NOT_FOUND" });
    });

    it("leaves the Eve service's route to its own token: a call with no origin reaches the handler", async () => {
      // Eve is not configured on this server, so the handler's own answer is "not set up"; a 403 would be the filter's.
      const response = await request(server, "/api/eve-tools", { method: "POST", headers: JSON_BODY, body: "{}" });
      expect(response.status).toBe(503);
    });
  });

  it("answers a public server function at the fixed id the build gives it", async () => {
    const response = await request(server, "/_serverFn/open-applicantFn", { headers: SERVER_FN });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("x-tss-serialized")).toBe("true");
    const body = await response.text();
    // The framework's own serialised JSON; its shape is the client's business, not this suite's.
    expect(() => JSON.parse(body)).not.toThrow();
  });

  // Audit A-25 (task S-15): Start's own error plugin sends an Error's message alone; the refusal adapter registered in
  // src/start.ts carries its status and code too, through the real serializer.
  it("answers a signed-out call to a member function with the refusal's sentence, status and code", async () => {
    const built = readFileSync(new URL("../dist/server/server.js", import.meta.url), "utf8");
    const id = built.match(/"([0-9a-f]{64})":\s*\{\s*functionName:\s*"directoryFn_createServerFn_handler"/)?.[1];
    expect(id).toBeDefined();
    const response = await request(server, `/_serverFn/${id}`, { headers: SERVER_FN });
    expect(response.headers.get("x-tss-serialized")).toBe("true");
    const body = await response.text();
    expect(body).toContain("twc-refusal");
    expect(body).toContain('"Please sign in."');
    expect(body).toContain('"UNAUTHENTICATED"');
    expect(body).toMatch(/"s":401\b|:401\b/);
    expect(body).not.toMatch(/\bat \/|node_modules|\.js:\d/);
  });

  it("creates an account through Better Auth in the migrated database, unverified until the email is confirmed", async () => {
    const account = { name: "Built Suite", email: "built-suite@example.test", password: randomPassword() };
    const signUp = await post(server, "/api/auth/sign-up/email", { Origin: APP_ORIGIN }, account);
    expect(signUp.status).toBe(200);
    expect(await signUp.json()).toMatchObject({ token: null, user: { email: account.email, emailVerified: false } });
    // The row is really there: the same password now gets "not verified", where an unknown account gets 401.
    const signIn = await post(server, "/api/auth/sign-in/email", { Origin: APP_ORIGIN }, { email: account.email, password: account.password });
    expect(signIn.status).toBe(403);
    expect(await signIn.json()).toMatchObject({ code: "EMAIL_NOT_VERIFIED" });
  });
});

describe("the built server behind the preview PIN", () => {
  let server: BuiltServer;
  beforeAll(async () => {
    server = await startBuiltServer({ withPin: true });
  });
  afterAll(() => server?.stop());

  it("answers a closed page with the PIN page: no app script, never cached, never indexed", async () => {
    const response = await request(server, "/");
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toContain("noindex");
    expectSecurityHeaders(response);
    const html = await response.text();
    expect(html).toContain("Private preview");
    expect(html).not.toContain("<script");
  });

  it("stands in front of static files, media, the API and server functions", async () => {
    expect((await request(server, "/robots.txt")).status).toBe(401);
    expect((await request(server, "/calendar.ics")).status).toBe(401); // the public feed is the preview's, like its pages (A-33)
    expect((await request(server, "/media/roster/nobody.webp")).status).toBe(401);
    expect((await request(server, "/_serverFn/not-an-open-function", { headers: SERVER_FN })).status).toBe(401);
    // The visitors' directory's six members (2026-12-21) are asked for by a function the PIN keeps shut, as it keeps the page.
    expect((await request(server, "/_serverFn/open-directoryPreviewFn", { headers: SERVER_FN })).status).toBe(401);
    const refused = await post(server, "/api/feed", SAME_ORIGIN);
    expect(refused.status).toBe(401);
    expect(await refused.text()).toBe("PIN_REQUIRED");
  });

  it("leaves the health check, the form pages, their assets, sign-in and the forms' own functions open", async () => {
    expect((await request(server, "/healthz")).status).toBe(200);
    // The push service worker and the manifest: a browser fetches them on its own (TWCN-19).
    expect((await request(server, "/sw.js")).status).toBe(200);
    expect((await request(server, "/manifest.webmanifest")).status).toBe(200);
    expect((await request(server, "/email/logo-white.png")).status).toBe(200); // the automation emails' pictures, fetched by a mail client with no PIN cookie
    expect((await request(server, "/status/mail")).status).toBe(200); // the outbox's deep check, for an outside monitor (S-14)
    const join = await request(server, "/join");
    expect(join.status).toBe(200);
    const asset = assetOf(await join.text());
    expect(asset).toBeTruthy();
    expect((await request(server, asset!)).status).toBe(200);
    expect((await request(server, "/auth")).status).toBe(200);
    // Every open page names it as its og:image, and a link preview fetches it with no cookie.
    const share = await request(server, "/og-image.jpg?v=3");
    expect([share.status, share.headers.get("content-type")]).toEqual([200, "image/jpeg"]);
    // Admin Mail's Google data page: the consent screen's privacy-policy URL, read by Google without the PIN (SYE-102).
    const google = await request(server, "/google-data");
    expect(google.status).toBe(200);
    const page = await google.text();
    expect(page).toContain("including the Limited Use requirements");
    expect(page).toMatch(/name="robots" content="noindex"/);
    // The legal pages, which the open forms and /join/pay link.
    for (const path of ["/privacy", "/terms", "/code-of-conduct"]) expect((await request(server, path)).status, path).toBe(200);
    expect((await request(server, "/api/auth/get-session")).status).toBe(200);
    expect((await request(server, "/_serverFn/open-applicantFn", { headers: SERVER_FN })).status).toBe(200);
    expect((await post(server, "/api/contact", SAME_ORIGIN)).status).toBe(400);
    expect((await post(server, "/api/newsletter", SAME_ORIGIN)).status).toBe(400); // /join's Guest plan is its sign-up
    // An email's one-click unsubscribe (TWCN-19): the page and the provider's POST, with no PIN cookie.
    expect((await request(server, "/unsubscribe")).status).toBe(200);
    // The header's link opened in a browser goes to that page, the link in its fragment, and changes nothing.
    const opened = await request(server, "/api/unsubscribe?t=a.events.b", { redirect: "manual" });
    expect([opened.status, opened.headers.get("location")]).toEqual([303, "/unsubscribe#t=a.events.b"]);
    const unsubscribe = await request(server, "/api/unsubscribe?t=not-a-link", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" });
    expect([unsubscribe.status, unsubscribe.headers.get("x-twc-gate")]).toEqual([404, null]);
  });

  it("refuses a wrong PIN, and the right one sets a cookie that opens the site", async () => {
    const form = (pin: string) => ({
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ pin, next: "/about" }).toString(),
    });
    const wrong = await request(server, "/__pin", form("not-the-pin"));
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("set-cookie")).toBeNull();

    const right = await request(server, "/__pin", form(server.pin!));
    expect(right.status).toBe(303);
    expect(right.headers.get("location")).toBe("/about");
    const setCookie = right.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");

    const opened = await request(server, "/about", { headers: { Cookie: setCookie.split(";")[0] } });
    expect(opened.status).toBe(200);
    expect(nonceProblems(await opened.text(), opened.headers.get("content-security-policy"))).toEqual([]);
  });

  // Audit A-10 (task S-6): a function or API call is answered with a fixed code the client reads as an error, never
  // with the PIN page's HTML, which Start's client would take for the function's answer.
  it("answers a closed function call without the cookie with the fixed code and the gate's header, never the PIN page", async () => {
    for (const init of [{ headers: SERVER_FN }, { method: "POST", headers: { ...SERVER_FN, ...JSON_BODY }, body: "{}" }]) {
      const response = await request(server, "/_serverFn/not-an-open-function", init);
      expect(response.status).toBe(401);
      expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-twc-gate")).toBe("pin");
      const body = await response.text();
      expect(body).toBe("PIN_REQUIRED");
      expect(body).not.toContain("<");
      expectSecurityHeaders(response);
    }
    const api = await request(server, "/api/eve-proposals");
    expect([api.status, api.headers.get("x-twc-gate"), await api.text()]).toEqual([401, "pin", "PIN_REQUIRED"]);
    // A page being read still gets the page she can type the PIN into.
    const page = await request(server, "/about");
    expect(page.headers.get("x-twc-gate")).toBeNull();
    expect(await page.text()).toContain("Private preview");
  });

  it("decides the PIN on the path as the router reads it", async () => {
    expect((await request(server, "/JOIN")).status).toBe(200);
    expect((await request(server, "/Join/")).status).toBe(308);
    expect((await request(server, "/_serverFn/OPEN-applicantFn", { headers: SERVER_FN })).status).toBe(401);
    expect((await request(server, "/ABOUT")).status).toBe(401);
    expect((await request(server, "/API/Feed", { method: "POST", headers: { ...SAME_ORIGIN, ...JSON_BODY }, body: "{}" })).status).toBe(401);
  });

  // Audit A-18 (SERVER-3): the gate opens everything under `/f/` on the path as sent, and the router then read
  // `/f/..%20` as `/`, so the home page was served without the PIN. The door refuses the path now (task S-4).
  it("does not serve a closed page through an open prefix (/f/..%20)", async () => {
    const response = await request(server, "/f/..%20");
    expect([400, 401, 404]).toContain(response.status);
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain("<title>");
  });

  it.each(["/assets/..%20", "/api/auth/..%20", "/api/forms/..%20", "/api/calendar/..%20", "/f/x/..%20"])("refuses %s too, whichever open prefix it borrows", async (path) => {
    expect((await request(server, path)).status).toBe(400);
  });

  it.each(["/f/../account", "/f/%2e%2e/account", "/assets/../", "/assets\\..\\account"])("refuses the request line %s", async (target) => {
    expect(await rawStatus(server, target)).toBe(400);
  });
});

/** A throwaway password, random per run, so no credential is written in this file. */
function randomPassword(): string {
  return `pw-${crypto.randomUUID()}`;
}

// Private messages (docs/agents/messages.md) open one more address to the browser, and only while they are on.
describe("the built server's policy with messages off and on", () => {
  const connectOf = async (env: Record<string, string>) => {
    const server = await startBuiltServer({ env });
    try {
      const page = await fetch(`${server.origin}/`);
      expectSecurityHeaders(page);
      return /connect-src[^;]*/.exec(page.headers.get("content-security-policy") ?? "")![0].split(" ");
    } finally { await server.stop(); }
  };

  it("names the messages service, https and wss, only when both settings are there", async () => {
    const key = ["MESSAGES", "SECRET"].join("_");
    const off = await connectOf({});
    const on = await connectOf({ MESSAGES_URL: "https://messages.example.org", [key]: randomBytes(32).toString("hex") });
    expect(off.some((x) => x.includes("messages.example.org"))).toBe(false);
    expect(on.filter((x) => !off.includes(x)).sort()).toEqual(["https://messages.example.org", "wss://messages.example.org"]);
  });
});
