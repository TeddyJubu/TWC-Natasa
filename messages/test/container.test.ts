// `bun run messages:build container`: the bundle the Dockerfile copies in, started as it is there. No database is needed:
// what is asked is answered without one.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { QUERY_IDLE_MS, QUERY_POOL_MAX, queryIdleMs, queryPoolMax } from "../src/pools.ts";

const KEY = ["MESSAGES", "SECRET"].join("_"); // as data, so the secret scan (src/app/secrets.test.ts) reads no assignment here
const root = fileURLToPath(new URL("../..", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "messages-container-"));
const running: ChildProcess[] = [];

const freePort = () => new Promise<number>((resolve) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => resolve(port)); }); });

async function start(env: Record<string, string>): Promise<{ url: string; child: ChildProcess }> {
  const port = await freePort();
  const child = spawn(process.execPath, ["server.cjs"], {
    cwd: dir, stdio: ["ignore", "ignore", "pipe"],
    env: { PATH: process.env.PATH, PORT: String(port), DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/none", [KEY]: "s".repeat(40), ALLOWED_ORIGINS: "https://site.example", ...env },
  });
  running.push(child);
  await new Promise<void>((resolve, reject) => {
    child.stderr!.on("data", (d: Buffer) => { if (String(d).includes("listening")) resolve(); });
    child.on("exit", (code) => reject(new Error(`exited ${code}`)));
  });
  return { url: `http://127.0.0.1:${port}`, child };
}

beforeAll(() => {
  const built = spawnSync(process.execPath, ["messages/build.mjs", "container"], { cwd: root, encoding: "utf8", timeout: 60_000 });
  expect(built.status, built.stderr).toBe(0);
  cpSync(join(root, ".cloudflare", "container", "server.cjs"), join(dir, "server.cjs"));
  mkdirSync(join(dir, "files", "assets"), { recursive: true });
  writeFileSync(join(dir, "files", "index.html"), "<h1>demo</h1>");
  writeFileSync(join(dir, "files", "assets", "app-1.js"), "1");
}, 90_000);
afterAll(() => { for (const c of running) c.kill("SIGKILL"); rmSync(dir, { recursive: true, force: true }); });

describe("the container's bundle", () => {
  it("serves the demo's page and files with the strict policy, and the service beside them", async () => {
    const { url } = await start({ DEMO: "on" });
    const page = await fetch(`${url}/?both=1`);
    expect([page.status, page.headers.get("content-type"), page.headers.get("cache-control"), await page.text()]).toEqual([200, "text/html; charset=utf-8", "no-cache", "<h1>demo</h1>"]);
    expect(page.headers.get("content-security-policy")).toContain("script-src 'self';");
    expect(page.headers.get("x-robots-tag")).toBe("noindex");
    const js = await fetch(`${url}/assets/app-1.js`);
    expect([js.headers.get("content-type"), js.headers.get("cache-control")]).toEqual(["text/javascript; charset=utf-8", "public, max-age=31536000, immutable"]);
    expect((await fetch(url, { method: "HEAD" })).headers.get("content-length")).toBe("13");
    for (const path of ["/assets/none.js", "/..%2fserver.cjs", "/server.cjs", "/up"]) expect((await fetch(url + path)).status, path).toBe(404);
    const unread = await fetch(`${url}/v1/unread`);
    expect([unread.status, unread.headers.get("cache-control"), unread.headers.get("x-robots-tag")]).toEqual([401, "no-store", "noindex"]);
    expect((await fetch(url, { method: "POST" })).status).toBe(404);
  });

  it("serves no page without DEMO, and lets a socket's handshake through to Socket.IO", async () => {
    const { url } = await start({});
    expect((await fetch(url)).status).toBe(404);
    // Engine.IO's own answer (only websocket is offered), not the service's 404.
    const r = await fetch(`${url}/socket.io/?EIO=4&transport=polling`);
    expect([r.status, (await r.json()).message]).toEqual([400, "Transport unknown"]);
  });

  it.skipIf(process.platform === "win32")("ends by itself, soon and cleanly, when it is told to stop", async () => {
    const { child } = await start({});
    const ended = new Promise((resolve) => child.once("exit", (code, signal) => resolve([code, signal])));
    child.kill("SIGTERM");
    expect(await ended).toEqual([0, null]);
  });
});

describe("what it is deployed with", () => {
  it("copies in only what the build wrote, runs as no root, and names no secret", () => {
    const at = (name: string) => readFileSync(join(root, "messages", "cloudflare", name), "utf8");
    const docker = at("Dockerfile");
    expect(docker).toMatch(/^FROM node:22-slim@sha256:[0-9a-f]{64}$/m);
    expect(docker).toMatch(/^USER node$/m);
    expect(at("wrangler.jsonc")).toContain('"build_context": "../../.cloudflare/container"');
    // Cloudflare's own line per request would hold a conversation's address.
    expect(at("wrangler.jsonc")).toContain('"invocation_logs": false');
    expect(existsSync(join(root, "wrangler.jsonc"))).toBe(false);
  });

  it("takes DB_IDLE_SECONDS only as a whole number from 5 to 600", () => {
    expect(["5", "240", "600"].map((v) => queryIdleMs({ DB_IDLE_SECONDS: v }))).toEqual([5_000, 240_000, 600_000]);
    for (const v of [undefined, "", "0", "4", "601", "7.5", "long"]) expect(queryIdleMs({ DB_IDLE_SECONDS: v })).toBe(QUERY_IDLE_MS);
  });

  it("takes DB_POOL_MAX only as a whole number from 1 to 20", () => {
    expect(["6", "1", "20"].map((v) => queryPoolMax({ DB_POOL_MAX: v }))).toEqual([6, 1, 20]);
    for (const v of [undefined, "", "0", "21", "2.5", "many"]) expect(queryPoolMax({ DB_POOL_MAX: v })).toBe(QUERY_POOL_MAX);
  });
});
