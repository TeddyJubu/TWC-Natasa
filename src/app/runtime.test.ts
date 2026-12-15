// The app runs as a plain Node server on the VPS (server.mjs → dist/server/server.js), not a Cloudflare Worker.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const deps = { ...pkg.dependencies, ...pkg.devDependencies };

describe("node runtime", () => {
  it("has no Cloudflare Worker tooling left", () => {
    expect(Object.keys(deps).filter((d) => /wrangler|cloudflare/.test(d))).toEqual([]);
    expect(existsSync("wrangler.jsonc")).toBe(false);
    expect(readFileSync("vite.config.ts", "utf8")).not.toMatch(/cloudflare/);
  });

  it("starts the built server with srvx on HOST/PORT, default 127.0.0.1:8788, static files included", () => {
    expect(pkg.scripts.start).toMatch(/^node .*server\.mjs$/);
    const server = readFileSync("server.mjs", "utf8");
    expect(server).toContain('from "srvx"');
    // Static files are served from their build-time .br/.gz (vite.config.ts precompress), and only for a path with an
    // extension: a page path goes straight on to the app.
    expect(server).toContain('filesOnly(staticMiddleware({ dir: "dist/client", encodings: true }))');
    expect(server).toContain("/\\.[^/]*$/.test(new URL(request.url).pathname)");
    expect(server).toMatch(/process\.env\.HOST \|\| "127\.0\.0\.1"/);
    expect(server).toMatch(/process\.env\.PORT \|\| 8788/);
    // Headers wrap the static middleware, so assets get them too.
    expect(server.indexOf("withSecurityHeaders(await next())")).toBeLessThan(server.indexOf("staticMiddleware("));
    // The PIN gate answers before static files or the app, so nothing is served without it (src/server/site-pin.ts).
    expect(server.indexOf("pinGate(request)")).toBeGreaterThan(server.indexOf("withSecurityHeaders(await next())"));
    expect(server.indexOf("pinGate(request)")).toBeLessThan(server.indexOf("staticMiddleware("));
    // The body limit answers before anything that could read a body, the PIN form included, and gets the headers.
    expect(server.indexOf("bodyLimit(request)")).toBeGreaterThan(server.indexOf("withSecurityHeaders(await next())"));
    // The door answers before every check that decides on a path, so each one and the router read the same path
    // (src/server/canonical.ts), and its 400 gets the headers.
    expect(server.indexOf("canonicalPath(request)")).toBeGreaterThan(server.indexOf("withSecurityHeaders(await next())"));
    expect(server.indexOf("canonicalPath(request)")).toBeLessThan(server.indexOf("bodyLimit(request)"));
    for (const later of ["pinGate(request)", "hostOnly(request)", "renamedPageRedirect(request)", "trailingSlashRedirect(request)", "withAssetCaching(", "staticMiddleware("]) {
      expect(server.indexOf(later), later).toBeGreaterThan(server.indexOf("canonicalPath(request)"));
    }
    expect(server.indexOf("bodyLimit(request)")).toBeLessThan(server.indexOf("pinGate(request)"));
    expect(server).toContain("maxRequestBodySize: MAX_BODY");
    // The app reads every body through the per-path limit, chunked ones included (task S-2b).
    expect(server).toContain("await app.fetch(limited.request)");
    expect(server).not.toContain("app.fetch(request)");
  });
});
