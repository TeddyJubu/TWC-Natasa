// The built-server suite: starts `node server.mjs` over dist/ on a scratch DATA_DIR and checks, over HTTP, what no
// unit test can see: the middleware order in server.mjs, the headers on pages and static files, the per-response
// nonce, the preview PIN gate in front of everything, the CSRF check, a public server function by the fixed id the
// build gives it, a sign-up through Better Auth into a migrated database, and /media.
//
// Run with `bun run test:built`, after `bun run build`. It is not part of `bun run test`, which runs before the
// build (in CI and in the server's deploy gate) and would meet no build or a stale one.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nonceProblems } from "../scripts/smoke-cutover";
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

/** The headers server.mjs puts on every response, static files and refusals included. */
function expectSecurityHeaders(response: Response) {
  const csp = response.headers.get("content-security-policy") ?? "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("object-src 'none'");
  expect(csp).toContain("frame-ancestors 'self'");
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

  it("serves a static text file as UTF-8 with the security headers", async () => {
    const response = await request(server, "/robots.txt");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expectSecurityHeaders(response);
    expect(await response.text()).toContain("Disallow:");
  });

  it("answers an unknown page with a 404 that still carries the headers", async () => {
    const response = await request(server, "/no-such-page");
    expect(response.status).toBe(404);
    expectSecurityHeaders(response);
  });

  it("redirects a page path with a trailing slash once, keeping the query", async () => {
    const response = await request(server, "/join/?from=test");
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("/join?from=test");
    expectSecurityHeaders(response);
  });

  it("marks a signed-in page noindex in a header, since its own robots meta is never server-rendered", async () => {
    const response = await request(server, "/account");
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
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

  describe("CSRF", () => {
    it("refuses a cross-site post to a body route, and lets a same-origin one reach the handler", async () => {
      const refused = await post(server, "/api/contact", CROSS_SITE);
      expect(refused.status).toBe(403);
      expectSecurityHeaders(refused);
      const reached = await post(server, "/api/contact", SAME_ORIGIN);
      expect(reached.status).toBe(400);
      expect(await reached.json()).toHaveProperty("error");
    });

    it("refuses a cross-site call to a server function", async () => {
      const response = await request(server, "/_serverFn/open-applicantFn", { headers: { ...SERVER_FN, ...CROSS_SITE } });
      expect(response.status).toBe(403);
    });

    // Audit A-18 (SERVER-2): the router serves `/api/feed//` as `/api/feed`, but the CSRF filter's path list does not
    // match it, so today the handler runs (401 "Please sign in"). Task S-4 refuses it; S-4 turns this into `it`.
    it.fails("refuses a cross-site post to a body route written with a doubled trailing slash", async () => {
      const response = await post(server, "/api/feed//", CROSS_SITE);
      expect([400, 403, 404]).toContain(response.status);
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
    expect((await request(server, "/media/avatars/nobody/avatar.jpg")).status).toBe(401);
    expect((await request(server, "/_serverFn/not-an-open-function", { headers: SERVER_FN })).status).toBe(401);
    const refused = await post(server, "/api/newsletter", SAME_ORIGIN);
    expect(refused.status).toBe(401);
    expect(await refused.text()).toBe("This site is private.");
  });

  it("leaves the health check, the form pages, their assets, sign-in and the forms' own functions open", async () => {
    expect((await request(server, "/healthz")).status).toBe(200);
    const join = await request(server, "/join");
    expect(join.status).toBe(200);
    const asset = assetOf(await join.text());
    expect(asset).toBeTruthy();
    expect((await request(server, asset!)).status).toBe(200);
    expect((await request(server, "/auth")).status).toBe(200);
    expect((await request(server, "/api/auth/get-session")).status).toBe(200);
    expect((await request(server, "/_serverFn/open-applicantFn", { headers: SERVER_FN })).status).toBe(200);
    expect((await post(server, "/api/contact", SAME_ORIGIN)).status).toBe(400);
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

  // Audit A-18 (SERVER-3): the gate opens everything under `/f/` on the raw path, and the router then reads
  // `/f/..%20` as `/`, so today the home page is served without the PIN. Task S-4 refuses the path at the door
  // (and S-6 decides the PIN on the canonical path); the task that fixes it turns this into `it`.
  it.fails("does not serve a closed page through an open prefix (/f/..%20)", async () => {
    const response = await request(server, "/f/..%20");
    expect([400, 401, 404]).toContain(response.status);
  });
});

/** A throwaway password, random per run, so no credential is written in this file. */
function randomPassword(): string {
  return `pw-${crypto.randomUUID()}`;
}
