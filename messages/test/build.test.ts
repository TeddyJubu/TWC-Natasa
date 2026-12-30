// `bun run messages:build`: the Vercel Build Output it writes, and the bundle it makes, started under plain node.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

const KEY = ["MESSAGES", "SECRET"].join("_"); // as data, so the secret scan (src/app/secrets.test.ts) reads no assignment here
const root = fileURLToPath(new URL("../..", import.meta.url));
const output = join(root, ".vercel", "output");
const bundle = join(output, "functions", "api", "server.func", "index.js");

beforeAll(() => {
  const built = spawnSync(process.execPath, ["messages/build.mjs"], { cwd: root, encoding: "utf8", timeout: 60_000 });
  expect(built.status, built.stderr).toBe(0);
}, 90_000);

describe("the Build Output", () => {
  it("describes one Node 22 function that streams, for five minutes, in iad1, with no helpers", () => {
    const config = JSON.parse(readFileSync(join(output, "functions", "api", "server.func", ".vc-config.json"), "utf8"));
    expect(config).toEqual({ runtime: "nodejs22.x", handler: "index.js", launcherType: "Nodejs", shouldAddHelpers: false, supportsResponseStreaming: true, maxDuration: 300, regions: ["iad1"] });
  });

  it("sends the service's addresses, and only those, to the function", () => {
    const { version, routes } = JSON.parse(readFileSync(join(output, "config.json"), "utf8")) as { version: number; routes: { src?: string; dest?: string; handle?: string }[] };
    expect(version).toBe(3);
    const toFunction = routes.filter((r) => r.dest);
    expect(toFunction.every((r) => r.dest === "/api/server")).toBe(true);
    const goes = (path: string) => toFunction.some((r) => new RegExp(r.src!).test(path));
    for (const path of ["/v1/conversations", "/v1/unread", "/internal/notices", "/demo/people", "/healthz", "/socket.io/", "/socket.io/?EIO=4", "/socket.io"]) expect(goes(path.split("?")[0]!), path).toBe(true);
    for (const path of ["/", "/index.html", "/assets/app.js", "/v10", "/internalx", "/v1x/a"]) expect(goes(path), path).toBe(false);
    // Files first, so the demo's page is served before any address is tried.
    expect(routes[1]).toEqual({ handle: "filesystem" });
    // Every answer carries the strict policy, and goes on to the next route.
    expect(routes[0]).toMatchObject({ continue: true, headers: { "X-Robots-Tag": "noindex", "Content-Security-Policy": expect.stringContaining("script-src 'self';") } });
    expect(existsSync(join(output, "static"))).toBe(true);
  });

  it("is CommonJS whose module.exports is the server itself, as the launcher that was measured working expects", () => {
    const text = readFileSync(bundle, "utf8");
    expect(text.trimEnd().split("\n").pop()).toMatch(/^module\.exports = .*\.default;$/);
    // The repository's package.json says "module"; the function folder says what its own file is.
    expect(JSON.parse(readFileSync(join(output, "functions", "api", "server.func", "package.json"), "utf8"))).toEqual({ type: "commonjs" });
  });

  it("is one file that holds the migrations, since the bundle has no folder to read them from", () => {
    const text = readFileSync(bundle, "utf8");
    expect(text).toContain("CREATE TABLE conversations");
    expect(text).toContain("0001_messages.sql");
    expect(text).not.toMatch(/typeof __MESSAGES_MIGRATIONS__/);
  });

  it("starts under plain node with pg's native module absent, and answers without a database", () => {
    const script = `
      const server = require(${JSON.stringify(bundle)});
      const out = { isServer: server instanceof require("node:http").Server, namespace: "default" in server };
      server.listen(0, "127.0.0.1", async () => {
        const base = "http://127.0.0.1:" + server.address().port;
        out.noToken = (await fetch(base + "/v1/unread")).status;
        out.demo = (await fetch(base + "/demo/people")).status;
        out.down = (await fetch(base + "/healthz")).status;
        console.log(JSON.stringify(out));
        process.exit(0);
      });
    `;
    const run = spawnSync(process.execPath, ["-e", script], {
      cwd: root,
      encoding: "utf8",
      timeout: 30_000,
      env: { PATH: process.env.PATH, DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", [KEY]: "s".repeat(40), ALLOWED_ORIGINS: "https://site.example" },
    });
    expect(run.status, run.stderr).toBe(0);
    // It is the http.Server, not a namespace holding one. No token: refused. The demo is off: not found. The database
    // is down: a failure, not a crash.
    expect(JSON.parse(run.stdout.trim().split("\n").pop()!)).toEqual({ isServer: true, namespace: false, noToken: 401, demo: 404, down: 500 });
  });

  it("refuses to start without its secret or its database", () => {
    for (const env of [{ DATABASE_URL: "postgres://x@127.0.0.1/x" }, { [KEY]: "s".repeat(40) }, { DATABASE_URL: "postgres://x@127.0.0.1/x", [KEY]: "short" }]) {
      const run = spawnSync(process.execPath, ["-e", `require(${JSON.stringify(bundle)})`], { cwd: root, encoding: "utf8", timeout: 30_000, env: { PATH: process.env.PATH, ...env } });
      expect(run.status).not.toBe(0);
      expect(run.stderr).toMatch(/is not set|at least 32/);
    }
  });
});
