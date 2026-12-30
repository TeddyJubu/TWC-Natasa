import { afterEach, describe, expect, it, vi } from "vitest";
import { csrfMiddleware, startInstance } from "../start";
import { formPostMiddleware } from "./form-post";
import { publicError } from "@/server/request";
import { FUNCTION_FAILED, SECURITY_HEADERS, contentSecurityPolicy, createNonce, isSignedInPage, securityHeadersMiddleware, withSecurityHeaders } from "./security-headers";

// The middleware objects keep their server function on `options.server`; call it the way Start does.
type ServerFn = (opts: Record<string, unknown>) => Promise<unknown> | unknown;
const serverOf = (m: unknown) => (m as { options: { server: ServerFn } }).options.server;
const run = (m: unknown, request: Request, handlerType: "router" | "serverFn", response = new Response("ok"), seen: unknown[] = []) =>
  serverOf(m)({
    request,
    pathname: new URL(request.url).pathname,
    context: {},
    handlerType,
    next: async (opts?: unknown) => (seen.push(opts), { request, pathname: "/", context: {}, response }),
  }) as Promise<{ response: Response } | Response>;
const responseOf = (r: { response: Response } | Response) => (r instanceof Response ? r : r.response);

// The same call with a `next` of the test's own: one that throws, or one whose result carries no response.
const runWith = (request: Request, handlerType: "router" | "serverFn", next: () => Promise<unknown>) =>
  serverOf(securityHeadersMiddleware)({ request, pathname: new URL(request.url).pathname, context: {}, handlerType, next }) as Promise<{ response: Response } | Response>;

describe("a server-function request that fails outside its function", () => {
  const call = (path = "/_serverFn/abc") => new Request(`https://example.com${path}`);
  const serialized = (message: string, status: number) =>
    new Response(JSON.stringify({ error: { message } }), { status, headers: { "Content-Type": "application/json", "x-tss-serialized": "true" } });
  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});
  afterEach(() => { vi.restoreAllMocks(); });
  const fixed = async (res: Response, status: number, text: string) => {
    expect(res.status).toBe(status);
    expect(await res.text()).toBe(text);
    expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.has("x-tss-serialized")).toBe(false);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect(res.headers.get(name)).toBe(value);
  };

  it("answers 400 without throwing or logging when the call left no response (Start's header missing)", async () => {
    const log = quiet();
    for (const response of [undefined, null, 0, "text"]) {
      const res = responseOf(await runWith(call(), "serverFn", async () => ({ request: call(), pathname: "/", context: {}, response })));
      await fixed(res, 400, "Bad request.");
    }
    expect(log).not.toHaveBeenCalled();
  });

  it("answers Start's own thrown error with the fixed 500 and one log line, never its message or a stack", async () => {
    const log = quiet();
    const thrown = new Error("Server function info not found for abc\n  with a second line");
    const res = responseOf(await runWith(call(), "serverFn", async () => { throw thrown; }));
    await fixed(res, 500, FUNCTION_FAILED);
    expect(log.mock.calls).toEqual([["[server] function request failed (Error: Server function info not found for abc with a second line)"]]);
    expect(String(log.mock.calls[0][0])).not.toContain("    at ");
  });

  it("cuts a long message in that line to 200 characters", async () => {
    const log = quiet();
    await runWith(call(), "serverFn", async () => { throw new TypeError("x".repeat(5000)); });
    expect(String(log.mock.calls[0][0])).toHaveLength("[server] function request failed ()".length + 200);
  });

  it("replaces the error response Start built from its own failure, and says what publicError() says", async () => {
    for (const message of ["Expected property name or '}' in JSON at position 1", "Seroval Error (step: 3)", "Payload too large"]) {
      const res = responseOf(await runWith(call(), "serverFn", async () => ({ request: call(), pathname: "/", context: {}, response: serialized(message, 500) })));
      await fixed(res, 500, FUNCTION_FAILED);
    }
    const log = quiet();
    expect(publicError(new Error("no such table: profiles")).message).toBe(FUNCTION_FAILED);
    expect(log).toHaveBeenCalledOnce();
  });

  it("leaves a function's own answers alone: its result, its refusal, and a response it built itself", async () => {
    const own = [
      serialized("Please sign in.", 200),
      serialized("That already exists.", 400),
      new Response("expected GET method. Got POST", { status: 405 }),
      new Response("upstream is down", { status: 502, headers: { "x-tss-raw": "true" } }),
      serialized("The calendar isn’t responding right now. Please try again in a moment.", 503),
      new Response("a response a function built", { status: 500 }),
    ];
    for (const response of own) {
      const body = await response.clone().text();
      const res = responseOf(await runWith(call(), "serverFn", async () => ({ request: call(), pathname: "/", context: {}, response })));
      expect(res.status).toBe(response.status);
      expect(await res.text()).toBe(body);
    }
  });

  it("passes on what isn't Start's error: a thrown response, a client that left, and any page's failure", async () => {
    const log = quiet();
    const redirect = new Response(null, { status: 307, headers: { Location: "/auth" } });
    await expect(runWith(call(), "serverFn", async () => { throw redirect; })).rejects.toBe(redirect);
    const gone = new AbortController();
    gone.abort();
    const left = new Error("aborted");
    await expect(runWith(new Request("https://example.com/_serverFn/abc", { signal: gone.signal }), "serverFn", async () => { throw left; })).rejects.toBe(left);
    const page = new Error("render failed");
    await expect(runWith(call("/about"), "router", async () => { throw page; })).rejects.toBe(page);
    const html = serialized("a page may say what it likes", 500);
    expect(responseOf(await runWith(call("/about"), "router", async () => ({ request: call(), pathname: "/", context: {}, response: html }))).status).toBe(500);
    expect(log).not.toHaveBeenCalled();
  });
});

describe("a page drawn in an outage (audit A-32)", () => {
  // The route's loader marks the page through `context.page` (loadedOrUnavailable); the answer is applied here.
  const drawn = (status: number | undefined, response: Response) =>
    runWith(new Request("https://example.com/events"), "router", async (opts?: unknown) => {
      const page = (opts as { context: { page: { status?: number } } }).context.page;
      if (status) page.status = status;
      return { request: new Request("https://example.com/events"), pathname: "/events", context: {}, response };
    });

  it("answers 503 with the page as drawn, kept by no cache, with a hint when to ask again", async () => {
    vi.stubEnv("DEV", false);
    const res = responseOf(await drawn(503, new Response("<html>We couldn’t load the calendar right now.</html>", { headers: { "Content-Type": "text/html", "Cache-Control": "public, max-age=60" } })));
    expect(res.status).toBe(503);
    expect(await res.text()).toContain("couldn’t load the calendar");
    expect(res.headers.get("Content-Type")).toBe("text/html");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("Retry-After")).toBe("60");
    expect(res.headers.get("Content-Security-Policy")).toMatch(/script-src 'self' 'nonce-/); // a page's own policy
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) if (name !== "Content-Security-Policy") expect(res.headers.get(name)).toBe(value);
    vi.unstubAllEnvs();
  });

  it("leaves an unmarked page, and another answer the router chose, as they are", async () => {
    expect(responseOf(await drawn(undefined, new Response("ok"))).status).toBe(200);
    expect(responseOf(await drawn(503, new Response("gone", { status: 404 }))).status).toBe(404);
  });
});

describe("content security policy", () => {
  it("is the full enforced policy: same origin, no inline scripts, data:/blob: images and the map tiles", () => {
    expect(contentSecurityPolicy()).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob:; connect-src 'self' https://tiles.openfreemap.org; font-src 'self'; " +
        "frame-src https://luma.com; frame-ancestors 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'self'; form-action 'self'; object-src 'none'",
    );
  });

  it("frames Luma and nothing else, on every page: moving around the site keeps the first page's policy", () => {
    for (const csp of [contentSecurityPolicy(), contentSecurityPolicy({ nonce: "abc" }), contentSecurityPolicy({ inline: true })]) {
      expect(csp.split("; ").filter((d) => d.startsWith("frame-src"))).toEqual(["frame-src https://luma.com"]);
      expect(csp.split("; ").find((d) => d.startsWith("script-src"))).not.toContain("luma");
    }
  });

  it("allows the doop design-sync host only in a VITE_DOOP_SYNC=true build", () => {
    for (const value of [undefined, "", "false", "1", "TRUE"]) {
      vi.stubEnv("VITE_DOOP_SYNC", value as string);
      expect(contentSecurityPolicy(), String(value)).not.toContain("doop.design");
    }
    vi.stubEnv("VITE_DOOP_SYNC", "true");
    const csp = contentSecurityPolicy();
    expect(csp).toMatch(/script-src 'self' https:\/\/doop\.design;/);
    expect(contentSecurityPolicy({ nonce: "abc" })).toMatch(/script-src 'self' 'nonce-abc' https:\/\/doop\.design;/);
    expect(csp).toMatch(/connect-src 'self' https:\/\/doop\.design https:\/\/tiles\.openfreemap\.org;/);
    vi.unstubAllEnvs();
  });

  it("adds the messages service's https and wss origins to connect-src only while messages are on, on every page", () => {
    const connect = (csp: string) => csp.split("; ").find((d) => d.startsWith("connect-src"));
    expect(connect(contentSecurityPolicy())).toBe("connect-src 'self' https://tiles.openfreemap.org");
    vi.stubEnv("MESSAGES_URL", "https://m.test");
    expect(connect(contentSecurityPolicy())).toBe("connect-src 'self' https://tiles.openfreemap.org");
    vi.stubEnv("MESSAGES_SECRET", "a-secret-of-at-least-thirty-two-characters");
    for (const csp of [contentSecurityPolicy(), contentSecurityPolicy({ nonce: "abc" }), contentSecurityPolicy({ inline: true })]) {
      expect(connect(csp)).toBe("connect-src 'self' https://m.test wss://m.test https://tiles.openfreemap.org");
    }
    // Nothing else changes: no other directive names the service.
    expect(contentSecurityPolicy().replace(" https://m.test wss://m.test", "")).toBe(contentSecurityPolicy({ messages: [] }));
    vi.stubEnv("MESSAGES_URL", "");
    expect(connect(contentSecurityPolicy())).toBe("connect-src 'self' https://tiles.openfreemap.org");
    vi.unstubAllEnvs();
  });

  it("lets inline scripts run only with the page's nonce, or on the dev server", () => {
    expect(contentSecurityPolicy({ nonce: "abc" })).toMatch(/script-src 'self' 'nonce-abc';/);
    // A nonce wins: 'unsafe-inline' would be ignored next to it anyway.
    expect(contentSecurityPolicy({ nonce: "abc", inline: true })).toMatch(/script-src 'self' 'nonce-abc';/);
    expect(contentSecurityPolicy({ inline: true })).toMatch(/script-src 'self' 'unsafe-inline';/);
    // Styles keep 'unsafe-inline' (inline `style` attributes), with or without a script nonce.
    expect(contentSecurityPolicy({ nonce: "abc" })).toMatch(/style-src 'self' 'unsafe-inline';/);
  });

  it("makes a fresh 128-bit base64 nonce each time", () => {
    const nonces = new Set(Array.from({ length: 50 }, createNonce));
    expect(nonces.size).toBe(50);
    for (const n of nonces) expect(atob(n)).toHaveLength(16);
  });

  it("is what SECURITY_HEADERS sends; the map's tiles and Luma's frame are the only third-party origins", () => {
    const csp = SECURITY_HEADERS["Content-Security-Policy"];
    expect(csp).toBe(contentSecurityPolicy());
    // Tiles are fetched, never scripted: the map's host is in connect-src only.
    expect(csp).toMatch(/connect-src [^;]*https:\/\/tiles\.openfreemap\.org/);
    expect(csp).not.toMatch(/script-src [^;]*openfreemap/);
    expect(csp).not.toMatch(/supabase|lovable|gptengineer|wss?:|\*|http:\/\//);
    expect(csp.match(/https:\/\/[^;\s]+/g)).toEqual(["https://tiles.openfreemap.org", "https://luma.com"]);
  });
});

describe("security headers", () => {
  it("are the CSP plus the headers that can't break the site", () => {
    expect(Object.keys(SECURITY_HEADERS)).toEqual([
      "Content-Security-Policy", "X-Content-Type-Options", "Referrer-Policy", "Permissions-Policy", "Strict-Transport-Security",
    ]);
    expect(SECURITY_HEADERS["Strict-Transport-Security"]).toBe("max-age=31536000");
    expect(SECURITY_HEADERS["X-Content-Type-Options"]).toBe("nosniff");
    expect(SECURITY_HEADERS["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(SECURITY_HEADERS["Permissions-Policy"]).toBe("camera=(), microphone=(), geolocation=(), payment=()");
  });

  it("are added to page responses by the middleware, each page with its own nonce passed on to the router", async () => {
    vi.stubEnv("DEV", false);
    try {
      const seen: unknown[] = [];
      const page = async () => responseOf(await run(securityHeadersMiddleware, new Request("https://example.com/"), "router", new Response("ok"), seen));
      const [a, b] = [await page(), await page()];
      const nonces = seen.map((opts) => (opts as { context: { nonce: string } }).context.nonce);
      expect(nonces[0]).toMatch(/^[A-Za-z0-9+/]{22}==$/);
      expect(nonces[1]).not.toBe(nonces[0]);
      expect(a.headers.get("Content-Security-Policy")).toBe(contentSecurityPolicy({ nonce: nonces[0] }));
      expect(b.headers.get("Content-Security-Policy")).toBe(contentSecurityPolicy({ nonce: nonces[1] }));
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) if (name !== "Content-Security-Policy") expect(a.headers.get(name)).toBe(value);
      expect(await a.text()).toBe("ok");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("give server-function responses the nonce-less policy, and the dev server's pages 'unsafe-inline'", async () => {
    const seen: unknown[] = [];
    vi.stubEnv("DEV", false);
    const fn = responseOf(await run(securityHeadersMiddleware, new Request("https://example.com/_serverFn/x"), "serverFn", new Response("ok"), seen));
    expect(fn.headers.get("Content-Security-Policy")).toBe(SECURITY_HEADERS["Content-Security-Policy"]);
    vi.stubEnv("DEV", true);
    vi.stubEnv("APP_URL", "https://club.test/");
    vi.stubEnv("SITE_PIN", "");
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "");
    const dev = responseOf(await run(securityHeadersMiddleware, new Request("https://example.com/"), "router", new Response("ok"), seen));
    expect(dev.headers.get("Content-Security-Policy")).toBe(contentSecurityPolicy({ inline: true }));
    vi.stubEnv("SITE_PIN", "1234");
    vi.stubEnv("GOOGLE_CLIENT_ID", "id");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
    await run(securityHeadersMiddleware, new Request("https://example.com/"), "router", new Response("ok"), seen);
    // A page also gets the site's origin, APP_URL, for its canonicals (src/app/site-url.ts, audit A-20), whether the
    // PIN is on (src/app/site-preview.ts), read per request, so unsetting SITE_PIN needs no rebuild, and whether Google
    // sign-in is configured (src/app/google-sign-in.ts, PUB-10). While the PIN is on, a request without its cookie is `pinless`.
    expect(seen).toEqual([
      { context: { nonce: undefined, page: {} } },
      { context: { nonce: undefined, page: {}, site: "https://club.test", preview: false, google: false, pinless: false } },
      { context: { nonce: undefined, page: {}, site: "https://club.test", preview: true, google: true, pinless: true } },
    ]);
    vi.unstubAllEnvs();
  });

  it("mark the client-rendered signed-in pages noindex, and no public page", async () => {
    for (const path of ["/account", "/account/billing", "/directory", "/feed", "/rooms", "/calendar", "/zoom", "/my-articles", "/admin", "/admin/forms", "/admin/forms/application", "/Account", "/ADMIN/forms"]) {
      expect(isSignedInPage(path), path).toBe(true);
      const res = responseOf(await run(securityHeadersMiddleware, new Request(`https://example.com${path}`), "router"));
      expect(res.headers.get("X-Robots-Tag"), path).toBe("noindex");
    }
    for (const path of ["/", "/membership", "/administer", "/feeds", "/accounts", "/faq", "/calendars", "/zooms", "/my-article", "/articles/x"]) {
      expect(isSignedInPage(path), path).toBe(false);
      const res = responseOf(await run(securityHeadersMiddleware, new Request(`https://example.com${path}`), "router"));
      expect(res.headers.get("X-Robots-Tag"), path).toBeNull();
    }
  });

  it("allow only same-origin, data: and blob: images on every page, the events pages included", async () => {
    const img = async (path: string) => responseOf(await run(securityHeadersMiddleware, new Request(`https://example.com${path}`), "router"))
      .headers.get("Content-Security-Policy")!.split("; ").filter((d) => d.startsWith("img-src"));
    for (const path of [
      "/events", "/events/supper-club", "/embed/events", "/admin/events", "/admin/events/new", "/admin/events/abc", "/Events",
      "/", "/about", "/members", "/account", "/admin", "/admin/appointments", "/book", "/booking/abc", "/events-old",
    ]) {
      expect(await img(path), path).toEqual(["img-src 'self' data: blob:"]);
    }
    expect(SECURITY_HEADERS["Content-Security-Policy"]).not.toContain("https:;");
  });

  it("mark a private booking link noindex", async () => {
    const res = responseOf(await run(securityHeadersMiddleware, new Request("https://example.com/booking/abc?seat=s1"), "router"));
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
  });

  it("mark the members-only member pages noindex", async () => {
    for (const path of ["/members", "/members/rosa-diaz-12", "/Members/rosa-diaz-12"]) {
      const res = responseOf(await run(securityHeadersMiddleware, new Request(`https://example.com${path}`), "router"));
      expect(res.headers.get("X-Robots-Tag"), path).toBe("noindex");
    }
  });

  it("mark the personal links' pages noindex in a header, since robots.txt no longer hides them", async () => {
    for (const path of ["/review", "/spotlight", "/Review", "/spotlight/"]) {
      const res = responseOf(await run(securityHeadersMiddleware, new Request(`https://example.com${path}?t=abc`), "router"));
      expect(res.headers.get("X-Robots-Tag"), path).toBe("noindex");
    }
    for (const path of ["/reviews", "/spotlights", "/about"]) {
      expect(responseOf(await run(securityHeadersMiddleware, new Request(`https://example.com${path}`), "router")).headers.get("X-Robots-Tag"), path).toBeNull();
    }
  });

  it("let nothing keep a server-function answer, a token page or a member's page, whatever the response said", async () => {
    const cacheable = () => new Response("{}", { headers: { "Cache-Control": "public, max-age=600" } });
    const fn = responseOf(await run(securityHeadersMiddleware, new Request("https://example.com/_serverFn/abc"), "serverFn", cacheable()));
    expect(fn.headers.get("Cache-Control")).toBe("private, no-store");
    expect(responseOf(await run(securityHeadersMiddleware, new Request("https://example.com/_serverFn/abc"), "serverFn")).headers.get("Cache-Control")).toBe("private, no-store");
    for (const path of ["/review?t=abc", "/spotlight?t=abc", "/members/rosa-diaz-12", "/Members/rosa-diaz-12", "/booking/abc123"]) {
      const res = responseOf(await run(securityHeadersMiddleware, new Request(`https://example.com${path}`), "router", cacheable()));
      expect(res.headers.get("Cache-Control"), path).toBe("private, no-store");
    }
    // An ordinary page keeps whatever its route said.
    const page = responseOf(await run(securityHeadersMiddleware, new Request("https://example.com/events"), "router", cacheable()));
    expect(page.headers.get("Cache-Control")).toBe("public, max-age=600");
    expect(responseOf(await run(securityHeadersMiddleware, new Request("https://example.com/about"), "router")).headers.get("Cache-Control")).toBeNull();
  });

  it("keep a header a route already set", () => {
    const res = withSecurityHeaders(new Response("", { headers: { "Referrer-Policy": "no-referrer" } }));
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("work on responses with immutable headers (Response.redirect)", () => {
    const res = withSecurityHeaders(Response.redirect("https://example.com/auth", 302));
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://example.com/auth");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });
});

describe("start instance", () => {
  it("registers the headers middleware first and keeps Start's CSRF check before anything that answers a post", async () => {
    const { requestMiddleware } = await startInstance.getOptions();
    expect(requestMiddleware).toEqual([securityHeadersMiddleware, csrfMiddleware, formPostMiddleware]);
  });

  it("CSRF middleware rejects a cross-site server-function call, by GET too, and ignores a page being read", async () => {
    const headers = { "Sec-Fetch-Site": "cross-site", Origin: "https://evil.example" };
    const crossSite = (method: string, path = "/_serverFn/abc") => new Request(`https://example.com${path}`, { method, headers });
    expect(responseOf(await run(csrfMiddleware, crossSite("POST"), "serverFn")).status).toBe(403);
    expect(responseOf(await run(csrfMiddleware, crossSite("GET"), "serverFn")).status).toBe(403);
    for (const method of ["GET", "HEAD", "OPTIONS"]) expect(responseOf(await run(csrfMiddleware, crossSite(method, "/about"), "router")).status, method).toBe(200);
  });

  it("CSRF middleware rejects a cross-site write to any path, listed or not, and one that names no origin at all", async () => {
    const headers = { "Sec-Fetch-Site": "cross-site", Origin: "https://evil.example" };
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      for (const path of ["/about", "/api/not-written-yet", "/api/feed", "/media/avatars/x/y.webp"]) {
        expect(responseOf(await run(csrfMiddleware, new Request(`https://example.com${path}`, { method, headers }), "router")).status, `${method} ${path}`).toBe(403);
      }
    }
    expect(responseOf(await run(csrfMiddleware, new Request("https://example.com/api/not-written-yet", { method: "POST" }), "router")).status).toBe(403);
    const sameOrigin = new Request("https://example.com/api/not-written-yet", { method: "POST", headers: { "Sec-Fetch-Site": "same-origin" } });
    expect(responseOf(await run(csrfMiddleware, sameOrigin, "router")).status).toBe(200);
  });

  it("CSRF middleware judges a request without Sec-Fetch-Site by APP_URL's origin, not the address it arrived on", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_URL", "https://club.test");
    try {
      // Behind Caddy a request arrives on the bridge listener: Start's default compared Origin with that and refused.
      const call = async (headers: Record<string, string>) =>
        responseOf(await run(csrfMiddleware, new Request("http://172.18.0.1:8788/_serverFn/abc", { method: "POST", headers }), "serverFn"));
      expect((await call({ Origin: "https://club.test" })).status).toBe(200);
      expect((await call({ Referer: "https://club.test/join" })).status).toBe(200);
      expect((await call({ Origin: "https://evil.example" })).status).toBe(403);
      expect((await call({ Origin: "http://172.18.0.1:8788" })).status).toBe(403);
      expect((await call({ Referer: "http://172.18.0.1:8788/join" })).status).toBe(403);
      expect((await call({ "Sec-Fetch-Site": "cross-site", Origin: "https://club.test" })).status).toBe(403);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("CSRF middleware leaves Better Auth's routes, the Eve service's route, Stripe's webhook and the one-click unsubscribe to their own checks", async () => {
    // Better Auth compares the origin with its trusted ones; the Eve service, Stripe and a mail provider are no browser and send none.
    for (const path of ["/api/auth/sign-in/email", "/api/auth/sign-up/email", "/api/eve-tools", "/api/stripe/webhook", "/api/unsubscribe"]) {
      expect(responseOf(await run(csrfMiddleware, new Request(`https://example.com${path}`, { method: "POST" }), "router")).status, path).toBe(200);
    }
  });

  it.each(["/api/images", "/api/feed", "/api/neighborhood-logos", "/api/applications", "/api/contact", "/api/partnerships", "/api/event-requests", "/api/newsletter", "/api/review", "/api/spotlight", "/api/forms/salon-rsvp", "/api/book", "/api/booking/abc123", "/api/gatherings/abc123/rsvp", "/api/gatherings/abc123/waitlist", "/api/lexicon/help", "/api/Feed", "/API/CONTACT", "/api/Newsletter/", "/Api/Forms/salon-rsvp/"])("CSRF middleware also guards the POST route %s", async (path) => {
    const crossSite = new Request(`https://example.com${path}`, {
      method: "POST", headers: { "Sec-Fetch-Site": "cross-site", Origin: "https://evil.example" },
    });
    expect(responseOf(await run(csrfMiddleware, crossSite, "router")).status).toBe(403);
  });
});
