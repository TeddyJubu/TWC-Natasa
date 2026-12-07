import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { describe, expect, it } from "vitest";
import { MAX_BODY, UPLOAD_LIMITS } from "@/server/edge";
import { NEW, pageRows } from "../../scripts/smoke-cutover";

// deploy/caddy/ holds copies of the rules pasted into the server's shared Caddyfile (O-8: A-02, A-05, A-40, A-59), so a
// rebuilt server gets them back. This checks the copies' shape and the README's pointers, never the server's file.
const read = (name: string) => readFileSync(`deploy/caddy/${name}`, "utf8");
const lines = (text: string) => text.split("\n").filter((line) => line.trim() && !line.startsWith("#"));
const readme = readFileSync("README.md", "utf8");
const CLOUDFLARE_2026_12_05 = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18", "108.162.192.0/18",
  "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
  "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
];

describe("the app's block admits only Cloudflare", () => {
  const rule = lines(read("app-cloudflare-only.caddy"));
  const ranges = rule[0].match(/^\t@direct not remote_ip (.+)$/)?.[1].split(" ") ?? [];

  it("is one matcher of Cloudflare's ranges, answered with a 403 and nothing else", () => {
    expect(rule).toEqual([expect.stringMatching(/^\t@direct not remote_ip /), "\trespond @direct 403"]);
  });

  it("is exactly Cloudflare's published list as read on 2026-12-05: none missing, none added", () => {
    // https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6. When Cloudflare changes the list,
    // change this, the rule file and the server's block together.
    expect([...ranges].sort()).toEqual([...CLOUDFLARE_2026_12_05].sort());
    expect(new Set(ranges).size).toBe(ranges.length);
  });

  it("writes every range as a valid block: each address parses, each prefix fits its family", () => {
    for (const r of ranges) {
      const [address, bits] = r.split("/");
      const family = isIP(address);
      expect(family, r).not.toBe(0);
      expect(/^\d{1,3}$/.test(bits) && Number(bits) >= 8 && Number(bits) <= (family === 4 ? 32 : 128), r).toBe(true);
    }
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

describe("the site blocks as the server has them (README \"Drift check\" compares the server's with these)", () => {
  /** Whether `rule`'s lines appear in `block` one after another, in order. */
  const inside = (rule: string[], block: string[]) => block.some((_, i) => rule.every((line, j) => block[i + j] === line));
  const block = (host: string) => read(`${host}.caddy`).split("\n").filter((line) => line.trim() && !line.trimStart().startsWith("#"));

  for (const [host, rule] of [
    ["new.thewomenscollective.club", "app-cloudflare-only.caddy"],
    ["cal.thewomenscollective.club", "cal-host-closed-paths.caddy"],
  ]) {
    it(`${host}: one whole block, opened by its host and closed by a lone brace, holding ${rule}`, () => {
      const text = read(`${host}.caddy`);
      expect(text.startsWith(`${host} {\n`)).toBe(true);
      expect(text.endsWith("\n}\n")).toBe(true);
      expect(text.split("\n").filter((line) => line === "}")).toHaveLength(1);
      expect(inside(lines(read(rule)), block(host)), rule).toBe(true);
    });
  }

  it("thewomenscollective.club: the apex's whole block, forwarding to the app and serving no file", () => {
    const text = read("thewomenscollective.club.caddy");
    expect(text.startsWith("thewomenscollective.club {\n")).toBe(true);
    expect(text.endsWith("\n}\n")).toBe(true);
    expect(text.split("\n").filter((line) => line === "}")).toHaveLength(1);
    const apex = block("thewomenscollective.club");
    expect(apex.filter((line) => /^\s*(root|file_server|try_files|reverse_proxy|php_fastcgi|import)\b/.test(line)), "no file and no proxy").toEqual([]);
    expect(apex).toContain('\t\tStrict-Transport-Security "max-age=31536000"');
    expect(apex.join("\n")).not.toMatch(/unsafe-inline|includeSubDomains|preload|X-Robots-Tag/i);
    // The catch-all is the last redirect and keeps path and query; what it skips is answered 404.
    const redirs = apex.filter((line) => line.startsWith("\tredir "));
    expect(redirs.at(-1)).toBe(`\tredir @elsewhere ${NEW}{uri} 301`);
    expect(apex).toContain("\t@gone path /404 /404.html /assets/img/directory /assets/img/directory/*");
    expect(apex).toContain("\t@elsewhere not path /404 /404.html /assets/img/directory /assets/img/directory/*");
  });

  it("thewomenscollective.club: every old page of migration/redirects.md, tidy and .html, is one 301 to its page on the app", () => {
    const apex = block("thewomenscollective.club");
    const paths = new Map(apex.flatMap((line) => [...line.matchAll(/^\t@(\w+) path (.+)$/g)]).map((m) => [m[1], m[2].split(" ")]));
    const to = new Map<string, string>();
    for (const line of apex) {
      const m = /^\tredir @(\w+) (\S+) (\d+)$/.exec(line);
      if (m) for (const p of paths.get(m[1]) ?? []) to.set(p, `${m[2]} ${m[3]}`);
    }
    const rows = pageRows(readFileSync("migration/redirects.md", "utf8"));
    expect(rows).toHaveLength(12);
    for (const [tidy, html, path] of rows) for (const p of [tidy, html]) expect(to.get(p), p).toBe(`${NEW}${path} 301`);
    expect(to.get("/")).toBe(`${NEW}/ 301`);
  });

  it("lets the app's own body limits apply: the app block's max_size is at least the largest, and not far over it", () => {
    // Caddy reads a size as go-humanize does: kB/MB are powers of 1000, KiB/MiB powers of 1024.
    const UNITS: Record<string, number> = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3 };
    const sizes = block("new.thewomenscollective.club").flatMap((line) => line.match(/^\t\tmax_size (\d+)([A-Za-z]+)$/) ?? []);
    expect(sizes, "one max_size line").toHaveLength(3);
    const bytes = Number(sizes[1]) * (UNITS[sizes[2].toUpperCase()] ?? Number.NaN);
    expect(MAX_BODY).toBe(UPLOAD_LIMITS["/api/feed"]);
    expect(bytes).toBeGreaterThanOrEqual(MAX_BODY);
    expect(bytes).toBeLessThan(2 * MAX_BODY);
  });

  it("sends the app to its bridge address and Cal's web and API to theirs", () => {
    expect(block("new.thewomenscollective.club")).toContain("\treverse_proxy 172.18.0.1:8788");
    expect(block("cal.thewomenscollective.club")).toEqual(expect.arrayContaining(["\t\treverse_proxy 172.18.0.1:3181", "\t\treverse_proxy 172.18.0.1:3180"]));
  });
});
