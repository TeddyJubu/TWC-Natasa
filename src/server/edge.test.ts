// server.mjs's edge helpers (edge.ts): the body limit, the permanent trailing-slash redirect, immutable caching for hashed assets only,
// and gzip for the app's own HTML/JSON/XML when the client takes it.
import { gunzipSync } from "node:zlib";
import { serve } from "srvx";
import { describe, expect, it, vi } from "vitest";
import { MAX_FEED_REQUEST } from "@/features/feed/feed.server";
import { MAX_ARTICLE_REQUEST } from "@/features/articles/articles.server";
import { MAX_UPLOAD_REQUEST } from "@/features/members/members.server";
import { BODY_LIMIT, IMMUTABLE, MAX_BODY, UPLOAD_LIMITS, acceptsGzip, bodyLimit, compressResponse, renamedPageRedirect, trailingSlashRedirect, withAppFiles, withAssetCaching, withBodyLimit, withTextCharset } from "./edge";

const req = (path: string, init: RequestInit = {}) => new Request(`http://club.test${path}`, init);

describe("bodyLimit", () => {
  const post = (path: string, headers: Record<string, string>) => bodyLimit(req(path, { method: "POST", headers }));
  const MB = 1024 * 1024;

  it("refuses a body longer than a megabyte from its Content-Length alone, on server functions and sign-in too", async () => {
    for (const path of ["/_serverFn/abc", "/api/auth/sign-in/email", "/api/applications", "/__pin", "/"]) {
      const res = post(path, { "content-length": String(60 * MB) })!;
      expect(res.status, path).toBe(413);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(post(path, { "content-length": String(BODY_LIMIT + 1) })?.status, path).toBe(413);
      expect(post(path, { "content-length": String(BODY_LIMIT) }), path).toBeNull();
    }
    expect(BODY_LIMIT).toBe(MB);
  });

  it("gives each upload route its own limit, never less than the route itself allows, and only on its own path, in any case", () => {
    expect(UPLOAD_LIMITS["/api/images"]).toBeGreaterThanOrEqual(MAX_UPLOAD_REQUEST);
    expect(UPLOAD_LIMITS["/api/neighborhood-logos"]).toBeGreaterThanOrEqual(6 * MB); // neighborhoodLogoRequest in admin.server.ts
    expect(UPLOAD_LIMITS["/api/feed"]).toBeGreaterThanOrEqual(MAX_FEED_REQUEST);
    expect(UPLOAD_LIMITS["/api/articles"]).toBeGreaterThanOrEqual(MAX_ARTICLE_REQUEST);
    for (const [path, max] of Object.entries(UPLOAD_LIMITS)) {
      expect(post(path, { "content-length": String(max) }), path).toBeNull();
      expect(post(path, { "content-length": String(max + 1) })?.status, path).toBe(413);
      // The router serves the path with a trailing slash as the same route, so it gets the same limit.
      expect(post(`${path}/`, { "content-length": String(max) }), path).toBeNull();
      expect(post(`${path}/`, { "content-length": String(max + 1) })?.status, path).toBe(413);
      expect(post(`${path.toUpperCase()}/`, { "content-length": String(max) }), path).toBeNull();
      expect(post(`${path}/x`, { "content-length": String(max) })?.status, path).toBe(413);
      expect(post(`${path}?x=1`, { "content-length": String(max) }), path).toBeNull();
      expect(post(path.toUpperCase(), { "content-length": String(max) }), path).toBeNull();
      expect(post(path.toUpperCase(), { "content-length": String(max + 1) })?.status, path).toBe(413);
      expect(post(`${path}x`, { "content-length": String(max) })?.status, path).toBe(413);
      expect(path, "a key in another case would never match").toBe(path.toLowerCase());
    }
    expect(MAX_BODY).toBe(Math.max(...Object.values(UPLOAD_LIMITS)));
  });

  it("lets a body of undeclared length and a request without a body through, and refuses a length that isn't a number", () => {
    expect(post("/_serverFn/abc", { "transfer-encoding": "chunked" })).toBeNull();
    expect(post("/api/feed", { "transfer-encoding": "chunked" })).toBeNull();
    expect(post("/_serverFn/abc", { "content-length": "ten" })?.status).toBe(413);
    expect(bodyLimit(req("/events"))).toBeNull();
    expect(post("/api/auth/sign-out", {})).toBeNull();
    expect(post("/api/auth/sign-out", { "content-length": "0" })).toBeNull();
  });

  it("answers over real HTTP before the handler runs, so an oversized body is never read", async () => {
    let handled = 0;
    const server = serve({
      hostname: "127.0.0.1", port: 0, silent: true, maxRequestBodySize: MAX_BODY,
      middleware: [(request, next) => bodyLimit(request) ?? next()],
      fetch: async (request) => (handled++, new Response(String((await request.text()).length))),
    });
    await server.ready();
    try {
      const send = (bytes: number) => fetch(new URL("/_serverFn/abc", server.url), { method: "POST", body: "x".repeat(bytes) });
      const ok = await send(1000);
      expect([ok.status, await ok.text()]).toEqual([200, "1000"]);
      const big = await send(2 * MB);
      expect(big.status).toBe(413);
      expect(handled).toBe(1);
    } finally {
      await server.close(true);
    }
  });

  // The known gap: a chunked body states no length, so only srvx's ceiling holds it.
  it("lets a chunked body past a path's own limit, up to the ceiling, where the read fails as too large", async () => {
    const reads: unknown[] = [];
    const server = serve({
      hostname: "127.0.0.1", port: 0, silent: true, maxRequestBodySize: MAX_BODY,
      middleware: [(request, next) => bodyLimit(request) ?? next()],
      fetch: async (request) => {
        expect(request.headers.get("content-length")).toBeNull();
        expect(request.headers.get("transfer-encoding")).toBe("chunked");
        const read = await request.arrayBuffer().then((body) => body.byteLength, (error: { status?: number }) => error.status);
        reads.push(read);
        return new Response(null, { status: typeof read === "number" && read < 1000 ? 413 : 200 });
      },
    });
    await server.ready();
    try {
      const chunk = new Uint8Array(64 * 1024).fill(120);
      const chunked = (bytes: number) => new ReadableStream<Uint8Array>({
        start(stream) {
          for (let sent = 0; sent < bytes; sent += chunk.length) stream.enqueue(chunk);
          stream.close();
        },
      });
      const send = (bytes: number) =>
        fetch(new URL("/_serverFn/abc", server.url), { method: "POST", body: chunked(bytes), duplex: "half" } as RequestInit).then((res) => res.status, () => "cut off");
      expect(await send(2 * MB)).toBe(200);
      expect(reads).toEqual([2 * MB]);
      expect(2 * MB).toBeGreaterThan(BODY_LIMIT);
      expect([413, "cut off"]).toContain(await send(MAX_BODY + MB));
      expect(reads).toEqual([2 * MB, 413]);
    } finally {
      await server.close(true);
    }
  });
});

describe("renamedPageRedirect", () => {
  it("sends every old gatherings page to its events address with a 301, query kept", () => {
    for (const [from, to] of [["/gatherings?tab=past", "/events?tab=past"], ["/gatherings/supper-club?business=x", "/events/supper-club?business=x"], ["/embed/gatherings?category=a", "/embed/events?category=a"], ["/admin/gatherings", "/admin/events"], ["/admin/gatherings/new", "/admin/events/new"], ["/Gatherings", "/events"]]) {
      const res = renamedPageRedirect(req(from));
      expect(res?.status).toBe(301);
      expect(res?.headers.get("Location")).toBe(to);
    }
  });

  it("leaves the RSVP API, other pages and other methods alone", () => {
    for (const path of ["/api/gatherings/abc/rsvp", "/events", "/gatherings-old", "//gatherings"]) expect(renamedPageRedirect(req(path))).toBeNull();
    expect(renamedPageRedirect(req("/gatherings", { method: "POST" }))).toBeNull();
  });
});

describe("trailingSlashRedirect", () => {
  it("answers a page path with a trailing slash with a 308 to the path without it, query kept", () => {
    const res = trailingSlashRedirect(req("/about/?x=1"));
    expect(res?.status).toBe(308);
    expect(res?.headers.get("Location")).toBe("/about?x=1");
    expect(trailingSlashRedirect(req("/members/ada-1//"))?.headers.get("Location")).toBe("/members/ada-1");
    expect(trailingSlashRedirect(req("/faq/", { method: "HEAD" }))?.status).toBe(308);
  });

  it("lets no one keep a redirect whose query may hold a personal link's token", () => {
    const token = trailingSlashRedirect(req("/review/?t=secret-token"))!;
    expect(token.headers.get("Location")).toBe("/review?t=secret-token");
    expect(token.headers.get("Cache-Control")).toBe("private, no-store");
    expect(trailingSlashRedirect(req("/about/?x=1"))?.headers.get("Cache-Control")).toBe("private, no-store");
    expect(trailingSlashRedirect(req("/about/"))?.headers.get("Cache-Control")).toBe("public, max-age=3600");
  });

  it("leaves the root, slash-less paths, other methods, /api, /media and protocol-relative paths alone", () => {
    for (const path of ["/", "/about", "/api/auth/", "/media/avatars/", "/api/", "//evil.test/", "///"]) {
      expect(trailingSlashRedirect(req(path))).toBeNull();
    }
    expect(trailingSlashRedirect(req("/about/", { method: "POST" }))).toBeNull();
  });
});

describe("withAssetCaching", () => {
  it("marks found /assets/ files immutable for a year, over srvx's own max-age", () => {
    const ok = withAssetCaching("/assets/index-C16lSipR.js", new Response("x", { headers: { "Cache-Control": "max-age=0" } }));
    expect(ok.headers.get("Cache-Control")).toBe(IMMUTABLE);
    expect(withAssetCaching("/assets/a-1.css", new Response(null, { status: 304 })).headers.get("Cache-Control")).toBe(IMMUTABLE);
  });

  it("leaves un-hashed root files and missing assets alone", () => {
    for (const path of ["/favicon.png", "/robots.txt", "/og-image.jpg", "/about"]) {
      expect(withAssetCaching(path, new Response("x")).headers.get("Cache-Control")).toBeNull();
    }
    const missing = withAssetCaching("/assets/gone-abc.js", new Response("no", { status: 404, headers: { "Cache-Control": "no-store" } }));
    expect(missing.headers.get("Cache-Control")).toBe("no-store");
  });

  it("works on a response whose headers are immutable", () => {
    const res = withAssetCaching("/assets/x-1.js", Response.redirect("http://club.test/assets/y-2.js", 301));
    expect(res.status).toBe(301);
    expect(withAssetCaching("/assets/x-1.js", Response.json({}, { status: 200 })).headers.get("Cache-Control")).toBe(IMMUTABLE);
  });
});

describe("withAppFiles", () => {
  it("has the push service worker asked for again on every check, and serves the manifest as one (TWCN-19)", () => {
    expect(withAppFiles("/sw.js", new Response("x", { headers: { "Cache-Control": "max-age=3600" } })).headers.get("Cache-Control")).toBe("no-cache");
    const manifest = withAppFiles("/manifest.webmanifest", new Response("{}", { headers: { "Content-Type": "application/octet-stream" } }));
    expect([manifest.headers.get("Content-Type"), manifest.headers.get("Cache-Control")]).toEqual(["application/manifest+json; charset=utf-8", "no-cache"]);
  });

  it("leaves every other file, and a missing one, alone", () => {
    expect(withAppFiles("/favicon.png", new Response("x")).headers.get("Cache-Control")).toBeNull();
    expect(withAppFiles("/sw.js", new Response("no", { status: 404, headers: { "Cache-Control": "no-store" } })).headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("acceptsGzip", () => {
  it.each([
    ["gzip, deflate, br", true],
    ["br;q=1.0, gzip;q=0.8", true],
    ["*", true],
    ["br", false],
    ["gzip;q=0", false],
    ["*;q=0.5, gzip;q=0", false],
    ["", false],
    [null, false],
  ])("%s -> %s", (header, expected) => expect(acceptsGzip(header)).toBe(expected));
});

describe("compressResponse", () => {
  const html = "<!doctype html><title>Hi</title>" + "<p>scrapbook</p>".repeat(200);
  const page = (headers: Record<string, string> = {}, body: string | null = html, status = 200) =>
    new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", ...headers } });
  const gz = { headers: { "Accept-Encoding": "gzip, br" } };

  it("gzips HTML for a client that takes gzip, and the bytes round-trip", async () => {
    const res = compressResponse(req("/", gz), page({ "Content-Length": String(html.length), ETag: '"abc"', Vary: "Cookie" }));
    expect(res.headers.get("Content-Encoding")).toBe("gzip");
    expect(res.headers.get("Content-Length")).toBeNull();
    expect(res.headers.get("Vary")).toBe("Cookie, Accept-Encoding");
    expect(res.headers.get("ETag")).toBe('W/"abc"');
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.byteLength).toBeLessThan(html.length);
    expect(gunzipSync(bytes).toString()).toBe(html);
  });

  it("also gzips JSON and the sitemap's XML, keeping the status", async () => {
    const json = JSON.stringify({ rows: Array.from({ length: 200 }, (_, i) => ({ i })) });
    const res = compressResponse(req("/_serverFn/x", gz), new Response(json, { status: 404, headers: { "Content-Type": "application/json" } }));
    expect([res.status, res.headers.get("Content-Encoding")]).toEqual([404, "gzip"]);
    expect(gunzipSync(new Uint8Array(await res.arrayBuffer())).toString()).toBe(json);
    const xml = compressResponse(req("/sitemap.xml", gz), new Response("<urlset/>".repeat(200), { headers: { "Content-Type": "application/xml" } }));
    expect(xml.headers.get("Content-Encoding")).toBe("gzip");
  });

  it("leaves alone what can't or shouldn't be gzipped", () => {
    const cases: [Request, Response][] = [
      [req("/"), page()], // no Accept-Encoding
      [req("/", { headers: { "Accept-Encoding": "br" } }), page()],
      [req("/", { ...gz, method: "HEAD" }), page()],
      [req("/", gz), page({ "Content-Encoding": "br" })],
      [req("/", gz), page({ "Cache-Control": "no-transform" })],
      [req("/", gz), page({ "Content-Length": "100" }, "<p>small</p>")],
      [req("/", gz), page({}, null, 304)],
      [req("/", gz), new Response("x".repeat(5000), { headers: { "Content-Type": "image/png" } })],
      [req("/", gz), new Response("x".repeat(5000), { headers: { "Content-Type": "text/event-stream" } })],
    ];
    for (const [request, response] of cases) expect(compressResponse(request, response)).toBe(response);
  });
});

describe("withTextCharset", () => {
  it("marks bare text/plain as UTF-8 and leaves other types and explicit charsets alone", () => {
    expect(withTextCharset(new Response("x", { headers: { "Content-Type": "text/plain" } })).headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(withTextCharset(new Response("x", { headers: { "Content-Type": "text/plain; charset=iso-8859-1" } })).headers.get("Content-Type")).toBe("text/plain; charset=iso-8859-1");
    expect(withTextCharset(new Response("x", { headers: { "Content-Type": "text/html" } })).headers.get("Content-Type")).toBe("text/html");
    expect(withTextCharset(Response.redirect("http://club.test/", 302)).headers.get("Content-Type")).toBeNull();
  });
});

describe("withBodyLimit", () => {
  const MB = 1024 * 1024;
  const stream = (size: number) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (let sent = 0; sent < size; sent += 64 * 1024) controller.enqueue(new Uint8Array(Math.min(64 * 1024, size - sent)));
        controller.close();
      },
    });
  const chunkedPost = (path: string, size: number, headers: Record<string, string> = {}) =>
    new Request(`https://club.test${path}`, { method: "POST", body: stream(size), headers, duplex: "half" } as RequestInit);

  it("reads the rest of a body past its limit and drops it, never cancelling it, so the 413 is not raced by a reset", async () => {
    const chunk = new Uint8Array(64 * 1024);
    let sent = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 2 * MB) return controller.close();
        sent += chunk.length;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const limited = withBodyLimit(new Request("https://club.test/api/auth/sign-in/email", { method: "POST", body, duplex: "half" } as RequestInit));
    await expect(limited.request.arrayBuffer()).rejects.toMatchObject({ status: 413 });
    expect(limited.tooLarge()).toBe(true);
    await vi.waitFor(() => expect(sent).toBe(2 * MB));
    expect(cancelled).toBe(false);
  });

  it("reads a request without a body as one without a body", async () => {
    const limited = withBodyLimit(new Request("https://club.test/about"));
    expect(limited.request.body).toBeNull();
    expect(await limited.request.text()).toBe("");
    expect(limited.tooLarge()).toBe(false);
  });

  it("asks for nothing of the body until the app does, so Node can still discard one nobody reads", () => {
    const request = chunkedPost("/api/feed", BODY_LIMIT);
    const asked = vi.spyOn(request, "body", "get");
    const limited = withBodyLimit(request);
    void limited.request.headers.get("content-type");
    void limited.request.url;
    expect(asked).not.toHaveBeenCalled();
    expect(limited.request.body).not.toBeNull();
    expect(asked).toHaveBeenCalled();
  });

  it("reads a body that states no length up to its path's limit", async () => {
    const limited = withBodyLimit(chunkedPost("/api/auth/sign-in/email", BODY_LIMIT));
    expect((await limited.request.arrayBuffer()).byteLength).toBe(BODY_LIMIT);
    expect(limited.tooLarge()).toBe(false);
  });

  it("cuts it off one byte past, and says so, however it is read", async () => {
    for (const read of ["arrayBuffer", "text", "json", "bytes", "blob"] as const) {
      const limited = withBodyLimit(chunkedPost("/_serverFn/abc", BODY_LIMIT + 1));
      await expect((limited.request[read] as () => Promise<unknown>)()).rejects.toMatchObject({ status: 413 });
      expect(limited.tooLarge(), read).toBe(true);
    }
    const viaStream = withBodyLimit(chunkedPost("/api/auth/sign-in/email", 2 * MB));
    await expect(new Response(viaStream.request.body).arrayBuffer()).rejects.toMatchObject({ status: 413 });
    expect(viaStream.tooLarge()).toBe(true);
  });

  it.each(Object.entries(UPLOAD_LIMITS))("gives %s its own limit, in any case and with a trailing slash", async (route, limit) => {
    for (const path of [route, `${route.toUpperCase()}/`]) {
      const limited = withBodyLimit(chunkedPost(path, limit));
      expect((await limited.request.arrayBuffer()).byteLength, path).toBe(limit);
    }
    const over = withBodyLimit(chunkedPost(route, limit + 1));
    await expect(over.request.arrayBuffer()).rejects.toMatchObject({ status: 413 });
  });

  it("keeps the multipart boundary, so an upload's form still reads", async () => {
    const form = new FormData();
    form.set("kind", "avatar");
    form.set("file", new Blob([new Uint8Array(10)], { type: "image/png" }), "a.png");
    const original = new Request("https://club.test/api/images", { method: "POST", body: form });
    const read = await withBodyLimit(original).request.formData();
    expect(read.get("kind")).toBe("avatar");
    expect((read.get("file") as Blob).size).toBe(10);
  });

  it("holds a clone to the same limit, and a clone's overrun counts", async () => {
    const limited = withBodyLimit(chunkedPost("/api/auth/sign-in/email", 2 * MB));
    await expect(limited.request.clone().text()).rejects.toMatchObject({ status: 413 });
    expect(limited.tooLarge()).toBe(true);
  });

  it("clones after the body is opened, as a Request does, and the clone keeps the limit", async () => {
    const under = withBodyLimit(chunkedPost("/api/auth/sign-in/email", 10));
    void under.request.body;
    const copy = under.request.clone();
    expect((await copy.arrayBuffer()).byteLength).toBe(10);
    expect((await under.request.arrayBuffer()).byteLength).toBe(10);
    const over = withBodyLimit(chunkedPost("/api/auth/sign-in/email", 2 * MB));
    void over.request.body;
    await expect(over.request.clone().text()).rejects.toMatchObject({ status: 413 });
    expect(over.tooLarge()).toBe(true);
  });

  it("leaves everything else on the request as it was", () => {
    const original = chunkedPost("/api/feed?x=1", 10, { cookie: "a=b" });
    const { request } = withBodyLimit(original);
    expect(request.url).toBe(original.url);
    expect(request.method).toBe("POST");
    expect(request.headers.get("cookie")).toBe("a=b");
    expect(request.signal).toBe(original.signal);
    expect(request.bodyUsed).toBe(false);
  });
});
