import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// deploy/caddy/ holds copies of the rules pasted into the server's shared Caddyfile (O-8: A-02, A-05, A-40, A-59), so a
// rebuilt server gets them back. This checks the copies' shape and the README's pointers, never the server's file.
const read = (name: string) => readFileSync(`deploy/caddy/${name}`, "utf8");
const lines = (text: string) => text.split("\n").filter((line) => line.trim() && !line.startsWith("#"));
const readme = readFileSync("README.md", "utf8");

describe("the app's block admits only Cloudflare", () => {
  const rule = lines(read("app-cloudflare-only.caddy"));
  const ranges = rule[0].match(/^\t@direct not remote_ip (.+)$/)?.[1].split(" ") ?? [];

  it("is one matcher of Cloudflare's ranges, answered with a 403 and nothing else", () => {
    expect(rule).toEqual([expect.stringMatching(/^\t@direct not remote_ip /), "\trespond @direct 403"]);
  });

  it("lists every range once, each a well-formed v4 or v6 block, with both families present", () => {
    const v4 = ranges.filter((r) => /^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/.test(r));
    const v6 = ranges.filter((r) => /^[0-9a-f:]+::\/\d{2,3}$/.test(r));
    expect(new Set(ranges).size).toBe(ranges.length);
    expect(v4.length + v6.length).toBe(ranges.length);
    expect(v4.length).toBeGreaterThan(0);
    expect(v6.length).toBeGreaterThan(0);
    for (const r of v4) expect(r.split("/")[0].split(".").every((o) => Number(o) <= 255)).toBe(true);
  });

  it("never admits a private or loopback range, which would let a direct request through", () => {
    expect(ranges.filter((r) => /^(10\.|127\.|172\.1[6-9]\.|172\.2\d\.|172\.3[01]\.|192\.168\.|0\.)|^::|^f[cd]/.test(r))).toEqual([]);
  });

  it("is in the README with the date its ranges were read", () => {
    expect(read("app-cloudflare-only.caddy")).toContain("read on 2026-12-05");
    expect(readme).toContain("deploy/caddy/app-cloudflare-only.caddy");
  });
});

describe("the Cal host closes Cal's own event pages and community-events API", () => {
  const rule = lines(read("cal-host-closed-paths.caddy"));

  it("matches the pages and the API with and without a trailing path, and answers 404", () => {
    expect(rule).toEqual([
      "\t@calevents path /events /events/* /api/community-events /api/community-events/*",
      "\thandle @calevents {",
      "\t\trespond 404",
      "\t}",
    ]);
  });

  it("is in the README, with the private RSVP address the site needs while it holds", () => {
    expect(readme).toContain("deploy/caddy/cal-host-closed-paths.caddy");
    expect(readme).toMatch(/`CAL_WEB_PRIVATE_URL` must stay\s+set/);
  });
});
