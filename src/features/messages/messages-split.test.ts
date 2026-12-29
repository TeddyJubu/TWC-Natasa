import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const dir = new URL("./", import.meta.url);
const files = readdirSync(dir).filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\./.test(f));
const read = (f: string) => readFileSync(new URL(f, dir), "utf8");
// What runs in the browser: the page and its client. wire.ts, site.ts (types) are shared with the server; token.ts, *.server.ts, fns.ts, queries.ts and site-client.ts are the site's.
const browser = files.filter((f) => /\.(tsx?)$/.test(f) && !/^(token|fns|queries|site-client)\.ts$/.test(f) && !/\.server\.ts$/.test(f));

describe("the page loads socket.io-client only when a page of messages is shown", () => {
  it("imports it only through a dynamic import, and only in messages-live.ts", () => {
    for (const f of files.filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"))) {
      const src = read(f);
      const staticImport = /^\s*import\s(?!type\b)[^;]*from\s+["']socket\.io-client["']/m.test(src);
      expect(staticImport, `${f} imports socket.io-client at the top`).toBe(false);
      if (f !== "messages-live.ts") expect(/import\(\s*["']socket\.io-client["']\s*\)/.test(src), `${f} loads it`).toBe(false);
    }
    expect(read("messages-live.ts")).toMatch(/import\(\s*["']socket\.io-client["']\s*\)/);
  });
});

describe("the page is the site's and the demo's alike", () => {
  it("imports nothing of the site's server, no server function and no router", () => {
    for (const f of browser) {
      const imports = [...read(f).matchAll(/^\s*(?:import|export)\s[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]!);
      for (const from of imports) {
        expect(from, `${f} imports ${from}`).not.toMatch(/(^|\/)(server|fns|site-client|token)(\.server)?(\.ts)?$|\.server|^@\/server|^node:|@tanstack\/react-(router|start)/);
      }
    }
  });
});
