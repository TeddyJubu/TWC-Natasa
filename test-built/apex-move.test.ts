// The move to the apex, as the built server answers it (src/server/old-host.ts, src/server/coming-soon.ts): APP_URL is
// the new origin and APP_OLD_URLS the old one, which the server tells apart by the Host header Caddy passes on. The old
// host's pages go to APP_URL path for path, its calls stay served in place, the one-click unsubscribe and calendar feeds
// are never moved, and on the new host a visitor without the PIN sees the coming-soon pages at / and /constellations.
import { request as httpRequest } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startBuiltServer, type BuiltServer } from "./harness";

const NEW = "https://apex.test";
const OLD = "https://old.apex.test";
const MOVED = { APP_URL: NEW, APP_OLD_URLS: OLD, PIN_COMING_SOON: "on" };

type Answer = { status: number; headers: Record<string, string | string[] | undefined>; body: string };
/** One request with the Host header Caddy would pass on (fetch can't set Host), never following a redirect. */
const ask = (server: BuiltServer, host: string, path: string, { method = "GET", headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
  new Promise<Answer>((resolve, reject) => {
    const sent = httpRequest(server.origin, { path, method, headers: { Host: host, ...(body ? { "Content-Length": String(Buffer.byteLength(body)) } : {}), ...headers } }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => (text += chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: text }));
    });
    sent.on("error", reject);
    sent.end(body);
  });
const host = (origin: string) => new URL(origin).host;

describe("the built server after the move, PIN on", () => {
  let server: BuiltServer;
  beforeAll(async () => {
    server = await startBuiltServer({ withPin: true, env: MOVED });
  });
  afterAll(() => server?.stop());

  it("shows a visitor without the PIN the coming-soon page at /, nonced, never stored or indexed", async () => {
    const answer = await ask(server, host(NEW), "/");
    expect(answer.status).toBe(200);
    expect(answer.headers["cache-control"]).toBe("no-store");
    expect(answer.headers["x-robots-tag"]).toContain("noindex");
    const nonce = /'nonce-([^']+)'/.exec(String(answer.headers["content-security-policy"]))![1];
    expect(answer.body).toContain(`<script nonce="${nonce}">`);
    expect(answer.body).toContain('href="/admin"');
    expect(answer.body).toContain(`<link rel="canonical" href="${NEW}/">`);
    expect(answer.headers["strict-transport-security"]).toBe("max-age=31536000");
  });

  it("serves the constellations page and every file the pages load", async () => {
    const page = await ask(server, host(NEW), "/constellations/");
    expect(page.status).toBe(200);
    expect(page.body).toContain('href="/join?area=queens"');
    const files = [...page.body.matchAll(/(?:href|src)="(\/__soon\/[^"]+)"/g)].map((m) => m[1]!);
    files.push("/__soon/ibm-plex-mono-latin-500-normal.woff2");
    for (const path of files) expect((await ask(server, host(NEW), path)).status, path).toBe(200);
  });

  it("still leads Log in (/admin) and every other closed page to the PIN page", async () => {
    for (const path of ["/admin", "/events", "/about"]) {
      const answer = await ask(server, host(NEW), path);
      expect(answer.status).toBe(401);
      expect(answer.body).toContain('action="/__pin"');
    }
    expect((await ask(server, host(NEW), "/join")).status).toBe(200);
  });

  it("shows the app's own home page once she has the PIN", async () => {
    const body = new URLSearchParams({ pin: server.pin!, next: "/" }).toString();
    const entered = await ask(server, host(NEW), "/__pin", { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded", "Sec-Fetch-Site": "same-origin" } });
    expect(entered.status).toBe(303);
    const cookie = String(entered.headers["set-cookie"]).split(";")[0]!;
    const home = await ask(server, host(NEW), "/", { headers: { Cookie: cookie } });
    expect(home.status).toBe(200);
    expect(home.body).toMatch(/\/assets\/[\w.-]+\.js/);
    expect(home.body).not.toContain("/__soon/");
  });

  it("sends the old host's pages to the same path and query on APP_URL, before the PIN gate", async () => {
    for (const path of ["/", "/events?category=talks", "/f/some-form", "/review?t=abc", "/admin"]) {
      const answer = await ask(server, host(OLD), path);
      expect(answer.status, path).toBe(301);
      expect(answer.headers.location).toBe(`${NEW}${path}`);
      expect(answer.headers["cache-control"]).toBe("no-store");
    }
  });

  it("serves the old host's calls in place: functions, the API, the PIN form", async () => {
    expect((await ask(server, host(OLD), "/_serverFn/abc", { method: "POST", body: "{}" })).status).toBe(401);
    expect((await ask(server, host(OLD), "/api/feed")).status).toBe(401);
    const pin = await ask(server, host(OLD), "/__pin", { method: "POST", body: "pin=wrong&next=%2F", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    expect(pin.status).toBe(401);
  });

  it("answers the one-click unsubscribe on the old host itself, as already-sent emails name it", async () => {
    const answer = await ask(server, host(OLD), "/api/unsubscribe?t=not-a-token", { method: "POST", body: "List-Unsubscribe=One-Click", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    expect(answer.status).not.toBe(301);
    expect(answer.status).not.toBe(308);
    expect(answer.status).not.toBe(403);
  });

  it("trusts the old origin for a browser that sends no Sec-Fetch-Site, so a tab opened there before the move still posts", async () => {
    const body = JSON.stringify({});
    const fromOld = await ask(server, host(OLD), "/api/contact", { method: "POST", body, headers: { "Content-Type": "application/json", Origin: OLD } });
    expect(fromOld.status).not.toBe(403);
    const fromElsewhere = await ask(server, host(OLD), "/api/contact", { method: "POST", body, headers: { "Content-Type": "application/json", Origin: "https://evil.example" } });
    expect(fromElsewhere.status).toBe(403);
  });
});

describe("the built server after the consoles are switched (APP_OLD_CALLS=redirect)", () => {
  let server: BuiltServer;
  beforeAll(async () => {
    server = await startBuiltServer({ withPin: true, env: { ...MOVED, APP_OLD_CALLS: "redirect" } });
  });
  afterAll(() => server?.stop());

  it("sends the old host's calls on with a 308, but never the one-click unsubscribe or a calendar feed", async () => {
    const post = await ask(server, host(OLD), "/api/contact", { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } });
    expect(post.status).toBe(308);
    expect(post.headers.location).toBe(`${NEW}/api/contact`);
    const unsubscribe = await ask(server, host(OLD), "/api/unsubscribe?t=x", { method: "POST", body: "List-Unsubscribe=One-Click", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    expect([301, 308]).not.toContain(unsubscribe.status);
    expect([301, 308]).not.toContain((await ask(server, host(OLD), "/api/calendar/abc.ics")).status);
  });
});

describe("the built server with today's settings (no APP_OLD_URLS, no PIN_COMING_SOON)", () => {
  let server: BuiltServer;
  beforeAll(async () => {
    server = await startBuiltServer({ withPin: true, env: { APP_URL: OLD } });
  });
  afterAll(() => server?.stop());

  it("answers both hosts as it always has: the PIN page, and no redirect", async () => {
    for (const name of [host(OLD), host(NEW)]) {
      const answer = await ask(server, name, "/");
      expect(answer.status).toBe(401);
      expect(answer.body).toContain('action="/__pin"');
      expect((await ask(server, name, "/__soon/site.css")).status).toBe(401);
    }
  });
});

describe("the built server with the open home (PIN_COMING_SOON=home), PIN on", () => {
  let server: BuiltServer;
  beforeAll(async () => {
    server = await startBuiltServer({ withPin: true, env: { APP_URL: NEW, APP_OLD_URLS: OLD, PIN_COMING_SOON: "home" } });
  });
  afterAll(() => server?.stop());

  it("shows a visitor without the PIN the app's own home page, never stored or indexed, with no member on it", async () => {
    const answer = await ask(server, host(NEW), "/");
    expect(answer.status).toBe(200);
    expect(answer.headers["cache-control"]).toBe("private, no-store");
    expect(answer.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(answer.body).toMatch(/<script[^>]+src="\/assets\/[\w.-]+\.js"/);
    expect(answer.body).not.toContain("/__soon/");
    expect(answer.body).not.toContain('action="/__pin"');
    // The page's own data: she has no PIN, so the browser asks nothing behind it; the server put no roster in the page.
    expect(answer.body).toContain("pinless:!0");
    expect(answer.body).not.toContain("/media/roster/");
    expect(answer.body).not.toMatch(/queryKey:\[\s*"roster"/);
    const nonce = /'nonce-([^']+)'/.exec(String(answer.headers["content-security-policy"]))![1];
    for (const tag of answer.body.match(/<script(?![^>]*\bsrc=)[^>]*>/g) ?? []) expect(tag).toContain(`nonce="${nonce}"`);
  });

  it("serves every file the home page loads without the PIN", async () => {
    const { body } = await ask(server, host(NEW), "/");
    const files = new Set([...body.matchAll(/\b(?:src|href)="(\/(?:assets\/[^"]+|favicon\.ico|favicon\.png|apple-touch-icon\.png|manifest\.webmanifest))"/g)].map((m) => m[1]!));
    expect(files.size).toBeGreaterThan(5);
    // And the share image both pages name, which a link preview fetches without the PIN.
    for (const page of ["/", "/constellations"]) {
      const image = /<meta property="og:image" content="([^"]+)"/.exec((await ask(server, host(NEW), page)).body)?.[1];
      expect(image, page).toBe(`${NEW}/og-image.jpg?v=2`);
      files.add(new URL(image!).pathname);
    }
    for (const path of files) expect((await ask(server, host(NEW), path)).status, path).toBe(200);
  });

  it("shows /constellations too, and keeps every other page, function and API behind the PIN", async () => {
    expect((await ask(server, host(NEW), "/constellations")).status).toBe(200);
    expect((await ask(server, host(NEW), "/", { method: "HEAD" })).status).toBe(200);
    for (const path of ["/about", "/admin", "/events", "/directory", "/members", "/sitemap.xml", "/robots.txt", "/__soon/site.css"]) {
      const answer = await ask(server, host(NEW), path);
      expect(answer.status, path).toBe(401);
      expect(answer.body, path).toContain('action="/__pin"');
    }
    expect((await ask(server, host(NEW), "/api/feed")).body).toBe("PIN_REQUIRED");
    expect((await ask(server, host(NEW), "/", { method: "POST", body: "x" })).status).toBe(401);
    expect((await ask(server, host(NEW), "/join")).status).toBe(200);
  });

  it("marks a PIN holder's same page as hers: not pinless, so her browser asks as always", async () => {
    const body = new URLSearchParams({ pin: server.pin!, next: "/" }).toString();
    const entered = await ask(server, host(NEW), "/__pin", { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded", "Sec-Fetch-Site": "same-origin" } });
    const cookie = String(entered.headers["set-cookie"]).split(";")[0]!;
    const home = await ask(server, host(NEW), "/", { headers: { Cookie: cookie } });
    expect(home.status).toBe(200);
    expect(home.body).toContain("pinless:!1");
    expect((await ask(server, host(NEW), "/about", { headers: { Cookie: cookie } })).status).toBe(200);
  });

  it("still sends the old host's pages to the apex", async () => {
    expect((await ask(server, host(OLD), "/events?x=1")).headers.location).toBe(`${NEW}/events?x=1`);
  });
});
