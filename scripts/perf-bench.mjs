// The performance benchmark: the built app (bun run build) as production runs it (server.mjs, NODE_ENV=production) on a
// scratch database with no member in it, measured two ways. docs/PERFORMANCE.md has the method and the results.
//
//   node scripts/perf-bench.mjs server  [--out f.json] [--seconds 15] [--concurrency 16]
//       Resource use, on this machine: boot time, idle and peak memory (RSS), and the server's CPU time per page view
//       while workers replay cold page views (the HTML and every asset it links, as a browser with an empty cache asks
//       for them) and then warm ones (the HTML alone), with throughput and latency percentiles.
//   node scripts/perf-bench.mjs browser [--out f.json] [--runs 5] [--pages /,/membership] [--region us-east-1]
//       Speed, in a real cloud browser (Browserbase): the same server behind a short-lived cloudflared address, each page
//       loaded --runs times with an empty cache on a desktop profile and on a throttled phone profile (4x CPU, 9 Mbit/s,
//       60 ms), reporting medians of TTFB, FCP, LCP, TBT, CLS, load, bytes and requests, JS heap and main-thread time.
//       Needs BROWSERBASE_API_KEY in the environment, only there.
//   Both run the server as production does, on 4 CPUs (--cpus 0-3, or all) under its memory budget (--budget 320M/384M,
//   MemoryHigh/MemoryMax through systemd-run, or none), and take --node-args "--flag ..." (passed to its node) and
//   --server-env "NAME=value ..." (added to its environment). Run the load itself on other CPUs: taskset -c 4-7 node ...
//   node scripts/perf-bench.mjs compare before.json after.json
//       The change between two runs of the same mode, metric by metric.
//
// The server sees PATH, HOME and the variables set here, never a key this shell holds, and its database is a temporary
// folder removed afterwards, so the public address shows an empty club and nothing private.
import { execFileSync, spawn } from "node:child_process";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [command, ...rest] = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = rest.indexOf("--" + name);
  return i === -1 ? fallback : rest[i + 1];
};
const DEFAULT_PAGES = ["/", "/membership", "/constellations", "/partnerships", "/leadership", "/join", "/auth"];
const PAGES = flag("pages", DEFAULT_PAGES.join(",")).split(",");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : null;
};
const round = (x, d = 1) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);

function meta() {
  const git = (...a) => { try { return execFileSync("git", a, { encoding: "utf8" }).trim(); } catch { return null; } };
  return { commit: git("rev-parse", "--short", "HEAD"), dirty: Boolean(git("status", "--porcelain")), date: new Date().toISOString(), node: process.version };
}

/** The built server on a scratch database, pinned to the first --cpus CPUs when given (the VPS gives the app 4). */
async function startServer({ port, appUrl }) {
  if (!existsSync("dist/server/server.js")) throw new Error("Run bun run build first.");
  const data = mkdtempSync(join(tmpdir(), "twc-perf-"));
  const env = Object.fromEntries([["PATH", process.env.PATH], ["HOME", process.env.HOME], ["NODE_ENV", "production"], ["HOST", "127.0.0.1"], ["PORT", String(port)], ["DATA_DIR", data], ["APP_URL", appUrl], ["BETTER_AUTH_SECRET", randomBytes(32).toString("base64")]]);
  for (const pair of (flag("server-env") ?? "").split(" ").filter(Boolean)) { const [k, ...v] = pair.split("="); env[k] = v.join("="); }
  // As production runs it: 4 CPUs, and the memory budget of deploy/twc-natasa/twc-natasa.service.d/90-vps-budget.conf
  // (Node sizes its heap from it: 259 MB under MemoryHigh=320M, 4 GB on an unconstrained machine).
  const cpus = flag("cpus", "0-3");
  const budget = flag("budget", "320M/384M");
  const nodeArgs = (flag("node-args") ?? "").split(" ").filter(Boolean);
  let [cmd, args] = [process.execPath, [...nodeArgs, "server.mjs"]];
  if (cpus !== "all") [cmd, args] = ["taskset", ["-c", cpus, cmd, ...args]];
  if (budget !== "none") {
    const [high, max] = budget.split("/");
    [cmd, args] = ["systemd-run", ["--user", "--scope", "--quiet", "-p", `MemoryHigh=${high}`, "-p", `MemoryMax=${max}`, "--", cmd, ...args]];
    // systemd-run finds the user's manager through these two (no secret in either).
    for (const name of ["XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"]) if (process.env[name]) env[name] = process.env[name];
  }
  await assertPortFree(port);
  const started = performance.now();
  const child = spawn(cmd, args, { env, stdio: ["ignore", "ignore", "pipe"] });
  let log = "";
  child.stderr.on("data", (c) => { log += c; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) throw new Error("The server stopped:\n" + log);
    const ok = await fetch(base + "/healthz").then((r) => r.ok, () => false);
    if (ok) break;
    if (i > 600) throw new Error("The server never answered /healthz:\n" + log);
    await sleep(50);
  }
  const bootMs = performance.now() - started;
  // systemd-run --scope and taskset each exec the next, so the pid is the server's.
  const pid = child.pid;
  return {
    base, bootMs, pid, log: () => log,
    stop: async () => { child.kill("SIGTERM"); await new Promise((done) => (child.exitCode !== null ? done() : child.once("exit", done))); rmSync(data, { recursive: true, force: true }); },
  };
}

const TICK = 100; // USER_HZ on Linux
function cpuMs(pid) {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return ((Number(fields[11]) + Number(fields[12])) * 1000) / TICK;
}
function rssMb(pid) {
  const line = readFileSync(`/proc/${pid}/status`, "utf8").split("\n").find((l) => l.startsWith("VmRSS:"));
  return Number(line.split(/\s+/)[1]) / 1024;
}

/** Every same-origin file a page's HTML links: stylesheets, scripts, preloaded fonts and images, icons. */
// Refused before anything is started on the port, the public tunnel included, so it never relays another local service.
async function assertPortFree(port) {
  if (await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false)) throw new Error(`Something already answers on port ${port}.`);
}

// A page's own path after redirects (/neighborhoods is a 301 to /constellations): views are timed on the page that
// answers, never on a redirect, and its assets are that page's.
async function finalPath(base, path) {
  const response = await fetch(base + path);
  if (!response.ok) throw new Error(`${path} answered ${response.status}.`);
  const url = new URL(response.url);
  if (url.origin !== base) throw new Error(`${path} redirects off the site, to ${url.origin}.`);
  return url.pathname + url.search;
}

async function assetsOf(base, path) {
  const html = await (await fetch(base + path)).text();
  const found = new Set();
  for (const m of html.matchAll(/(?:href|src)="(\/(?:assets\/|[a-z-]+\.(?:png|ico|webp|svg|jpg))[^"]*)"/g)) found.add(m[1]);
  return [...found];
}

async function serverBench() {
  const seconds = Number(flag("seconds", 15));
  const concurrency = Number(flag("concurrency", 16));
  const server = await startServer({ port: Number(flag("port", 18731)), appUrl: "https://perf.invalid" });
  const out = { mode: "server", meta: meta(), options: { seconds, concurrency, cpus: flag("cpus", "0-3"), budget: flag("budget", "320M/384M"), nodeArgs: flag("node-args") ?? null, serverEnv: flag("server-env") ?? null, pages: PAGES } };
  try {
    await sleep(1500);
    out.bootMs = round(server.bootMs);
    out.idleRssMb = round(rssMb(server.pid));
    const views = [];
    for (const asked of PAGES) { const path = await finalPath(server.base, asked); views.push({ path, assets: await assetsOf(server.base, path) }); }
    out.requestsPerColdView = round(views.reduce((n, v) => n + 1 + v.assets.length, 0) / views.length);
    // Plain http rather than fetch, which would decompress: the bytes counted are the bytes sent.
    const agent = new http.Agent({ keepAlive: true, maxSockets: concurrency * 6 });
    const headers = { "accept-encoding": flag("accept-encoding", "gzip, deflate, br"), "user-agent": "perf-bench" };
    const get = (url) => new Promise((resolve, reject) => {
      const t = performance.now();
      http.get(url, { agent, headers }, (res) => {
        let bytes = 0;
        res.on("data", (chunk) => { bytes += chunk.length; });
        res.on("end", () => resolve({ ms: performance.now() - t, bytes, status: res.statusCode }));
        res.on("error", reject);
      }).on("error", reject);
    });
    // One pass first, so every lazy import and first-request cost is behind us and both runs compare steady states.
    for (const v of views) { await get(server.base + v.path); for (const a of v.assets) await get(server.base + a); }
    const phase = async (name, cold) => {
      let peak = rssMb(server.pid);
      const sampler = setInterval(() => { peak = Math.max(peak, rssMb(server.pid)); }, 200);
      const cpu0 = cpuMs(server.pid);
      const t0 = performance.now();
      const until = t0 + seconds * 1000;
      const html = [], all = [];
      let count = 0, bytes = 0, errors = 0, i = 0;
      await Promise.all(Array.from({ length: concurrency }, async () => {
        while (performance.now() < until) {
          const v = views[i++ % views.length];
          const page = await get(server.base + v.path).catch(() => null);
          if (!page || page.status >= 300) { errors++; continue; }
          html.push(page.ms); all.push(page.ms); bytes += page.bytes;
          if (cold) {
            // A browser fetches a page's files six at a time over HTTP/1.1.
            for (let k = 0; k < v.assets.length; k += 6) {
              const got = await Promise.all(v.assets.slice(k, k + 6).map((a) => get(server.base + a).catch(() => null)));
              for (const g of got) { if (!g || g.status >= 400) errors++; else { all.push(g.ms); bytes += g.bytes; } }
            }
          }
          count++;
        }
      }));
      clearInterval(sampler);
      const wall = (performance.now() - t0) / 1000;
      const cpu = cpuMs(server.pid) - cpu0;
      out[name] = {
        views: count, viewsPerSec: round(count / wall), requestsPerSec: round(all.length / wall), errors,
        cpuMsPerView: round(cpu / count, 2), cpuUtilisation: round(cpu / 1000 / wall, 2),
        htmlP50Ms: round(pct(html, 50)), htmlP95Ms: round(pct(html, 95)), requestP95Ms: round(pct(all, 95)),
        mbPerView: round(bytes / count / 1e6, 3), peakRssMb: round(peak),
      };
    };
    await phase("cold", true);
    await sleep(1000);
    await phase("warm", false);
    out.endRssMb = round(rssMb(server.pid));
    agent.destroy();
  } finally {
    await server.stop();
  }
  return out;
}

/** A cloudflared quick tunnel to the port, and its https address; trycloudflare.com refuses bursts (429), so it retries. */
async function openTunnel(port) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await openTunnelOnce(port);
    } catch (error) {
      if (attempt === 5) throw error;
      console.error(`No tunnel yet (attempt ${attempt}); trying again in ${attempt * 30} s.`);
      await sleep(attempt * 30_000);
    }
  }
}
async function openTunnelOnce(port) {
  const tunnel = spawn("cloudflared", ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], { stdio: ["ignore", "ignore", "pipe"] });
  const url = await new Promise((resolve, reject) => {
    let log = "";
    tunnel.stderr.on("data", (chunk) => {
      log += chunk;
      const found = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(log);
      if (found) resolve(found[0]);
    });
    tunnel.on("error", reject);
    tunnel.on("exit", () => reject(new Error(log)));
  });
  return { url, close: () => tunnel.kill() };
}

// Runs in the page before any of its scripts: what the browser reports about paint, layout shifts and long tasks.
const OBSERVE = () => {
  const p = (window.__perf = { lcp: 0, cls: 0, longTasks: [] });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) p.lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
  // CLS is the largest session window: shifts less than 1 s apart, at most 5 s from the window's first one.
  let window0 = 0, last = -Infinity, sum = 0;
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) {
      if (e.hadRecentInput) continue;
      if (e.startTime - last >= 1000 || e.startTime - window0 >= 5000) { window0 = e.startTime; sum = 0; }
      last = e.startTime;
      sum += e.value;
      p.cls = Math.max(p.cls, sum);
    }
  }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) p.longTasks.push([e.startTime, e.duration]); }).observe({ type: "longtask", buffered: true });
};

const PROFILES = {
  desktop: { viewport: { width: 1366, height: 900 }, cpu: 1, network: null },
  mobile: { viewport: { width: 390, height: 844 }, cpu: 4, network: { offline: false, latency: 60, downloadThroughput: (9 * 1e6) / 8, uploadThroughput: (1.5 * 1e6) / 8 }, mobile: true },
};

async function browserBench() {
  const key = process.env.BROWSERBASE_API_KEY;
  if (!key) throw new Error("Needs BROWSERBASE_API_KEY in the environment.");
  const runs = Number(flag("runs", 5));
  const { chromium } = await import("playwright-core");
  const port = Number(flag("port", 18732));
  await assertPortFree(port);
  const tunnel = await openTunnel(port);
  let server;
  try {
    server = await startServer({ port, appUrl: tunnel.url });
  } catch (error) {
    tunnel.close();
    throw error;
  }
  // The quick tunnel's address takes a moment to resolve everywhere.
  for (let i = 0; i < 60; i++) { if (await fetch(tunnel.url + "/healthz").then((r) => r.ok, () => false)) break; await sleep(1000); }
  const api = (path, body) => fetch(`https://api.browserbase.com/v1/sessions${path}`, { method: "POST", headers: { "X-BB-API-Key": key, "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
  const session = await api("", { timeout: 1800, region: flag("region", "us-east-1") });
  if (!session.connectUrl) { tunnel.close(); await server.stop(); throw new Error(`Browserbase opened no session: ${JSON.stringify(session)}`); }
  const browser = await chromium.connectOverCDP(session.connectUrl);
  const out = { mode: "browser", meta: { ...meta(), region: flag("region", "us-east-1"), sessionId: session.id }, options: { runs, pages: PAGES, profiles: PROFILES }, pages: {} };
  try {
    const context = browser.contexts()[0];
    // Warm the tunnel and the server's lazy imports, so the first measured load isn't paying for them.
    {
      const page = await context.newPage();
      for (const path of PAGES) await page.goto(tunnel.url + path, { waitUntil: "load", timeout: 90_000 }).catch(() => undefined);
      await page.close();
    }
    for (const path of PAGES) {
      out.pages[path] = {};
      for (const [name, profile] of Object.entries(PROFILES)) {
        const samples = [];
        for (let r = 0; r < runs; r++) {
          const page = await context.newPage();
          // A tab opened over CDP starts in the background, where Chrome doesn't paint: no FCP or LCP at all.
          await page.bringToFront();
          const cdp = await context.newCDPSession(page);
          if (profile.mobile) {
            // A phone, not a narrow desktop: touch and no hover, so pages take their phone paths (no pointer trail).
            await cdp.send("Emulation.setDeviceMetricsOverride", { ...profile.viewport, deviceScaleFactor: 3, mobile: true });
            await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
          } else await page.setViewportSize(profile.viewport);
          await cdp.send("Network.enable");
          await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
          await cdp.send("Network.clearBrowserCache");
          await cdp.send("Network.clearBrowserCookies");
          await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });
          if (profile.network) await cdp.send("Network.emulateNetworkConditions", profile.network);
          await cdp.send("Performance.enable");
          await page.addInitScript(OBSERVE);
          await page.goto(tunnel.url + path, { waitUntil: "load", timeout: 120_000 });
          await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
          await sleep(1500);
          const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches && !matchMedia("(hover: hover)").matches);
          if (coarse !== Boolean(profile.mobile)) throw new Error(`The ${name} profile reports ${coarse ? "a touch" : "a mouse"} pointer.`);
          const metrics = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
          const sample = await page.evaluate(() => {
            const nav = performance.getEntriesByType("navigation")[0];
            const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null;
            const resources = performance.getEntriesByType("resource");
            const kind = (r) => /\.(js|mjs)(\?|$)/.test(r.name) ? "js" : /\.css(\?|$)/.test(r.name) ? "css" : /\.(woff2?|ttf|otf)(\?|$)/.test(r.name) ? "font" : /\.(png|jpe?g|webp|avif|gif|svg|ico)(\?|$)/.test(r.name) ? "img" : "other";
            const bytes = { doc: nav.transferSize, js: 0, css: 0, font: 0, img: 0, other: 0 };
            for (const r of resources) bytes[kind(r)] += r.transferSize;
            const p = window.__perf;
            // Blocking time after the first contentful paint; none without one (left out of the median, as FCP is).
            const tbt = fcp == null ? null : p.longTasks.filter(([start]) => start >= fcp).reduce((s, [, d]) => s + Math.max(0, d - 50), 0);
            return {
              ttfb: nav.responseStart, fcp, lcp: p.lcp || null, cls: p.cls, tbt, dcl: nav.domContentLoadedEventEnd, load: nav.loadEventEnd,
              requests: resources.length + 1, kb: Object.values(bytes).reduce((a, b) => a + b, 0) / 1024,
              jsKb: bytes.js / 1024, cssKb: bytes.css / 1024, fontKb: bytes.font / 1024, imgKb: bytes.img / 1024, docKb: bytes.doc / 1024,
              domNodes: document.getElementsByTagName("*").length,
            };
          });
          sample.heapMb = metrics.JSHeapUsedSize / 1e6;
          sample.scriptMs = metrics.ScriptDuration * 1000;
          sample.taskMs = metrics.TaskDuration * 1000;
          sample.layoutMs = (metrics.LayoutDuration + metrics.RecalcStyleDuration) * 1000;
          samples.push(sample);
          await cdp.detach().catch(() => undefined);
          await page.close();
        }
        const keys = Object.keys(samples[0]);
        out.pages[path][name] = Object.fromEntries(keys.map((k) => [k, round(median(samples.map((s) => s[k])), k === "cls" ? 4 : 1)]));
        console.log(path, name, JSON.stringify(out.pages[path][name]));
      }
    }
  } finally {
    await browser.close().catch(() => undefined);
    await api(`/${session.id}`, { status: "REQUEST_RELEASE" }).catch(() => undefined);
    tunnel.close();
    await server.stop();
  }
  // The headline: each metric's mean across pages, per profile.
  out.summary = {};
  for (const name of Object.keys(PROFILES)) {
    const rows = Object.values(out.pages).map((p) => p[name]);
    const mean = (k) => { const xs = rows.map((r) => r[k]).filter((x) => x != null); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; };
    out.summary[name] = Object.fromEntries(Object.keys(rows[0]).map((k) => [k, round(mean(k), k === "cls" ? 4 : 1)]));
  }
  return out;
}

function flatten(obj, prefix = "", into = {}) {
  for (const [k, v] of Object.entries(obj)) {
    if (["meta", "options", "mode"].includes(k)) continue;
    if (v && typeof v === "object") flatten(v, prefix + k + ".", into);
    else if (typeof v === "number") into[prefix + k] = v;
  }
  return into;
}

function compare(a, b) {
  const [x, y] = [a, b].map((f) => JSON.parse(readFileSync(f, "utf8")));
  const row = (k, a, b, note = "") => {
    const change = a === 0 ? (b === 0 ? 0 : Infinity) : ((b - a) / a) * 100;
    return `${k.padEnd(44)} ${String(a).padStart(10)} → ${String(b).padEnd(10)} ${Number.isFinite(change) ? (change > 0 ? "+" : "") + change.toFixed(1) + "%" : "n/a"}${note}`;
  };
  // Each run's own summary averages the pages that had a value in that run (a page with no paint has no FCP, LCP or
  // TBT), so two summaries can average different pages. The headline here is the mean over the pages that have the
  // metric in both runs, with how many they are; a metric no page has in both is left out.
  const skip = x.mode === "browser" ? (k) => k.startsWith("summary.") : () => false;
  const fx = flatten(x), fy = flatten(y);
  const rows = Object.keys(fx).filter((k) => k in fy && !skip(k)).map((k) => row(k, fx[k], fy[k]));
  if (x.mode === "browser" && y.mode === "browser") {
    const pages = Object.keys(x.pages).filter((p) => p in y.pages);
    for (const profile of Object.keys(PROFILES)) {
      const metrics = Object.keys(x.pages[pages[0]]?.[profile] ?? {});
      for (const m of metrics) {
        const both = pages.filter((p) => Number.isFinite(x.pages[p][profile]?.[m]) && Number.isFinite(y.pages[p][profile]?.[m]));
        if (!both.length) continue;
        const mean = (f) => round(both.reduce((s, p) => s + f.pages[p][profile][m], 0) / both.length, m === "cls" ? 4 : 1);
        rows.push(row(`matched.${profile}.${m}`, mean(x), mean(y), both.length < pages.length ? `  (${both.length} of ${pages.length} pages)` : ""));
      }
    }
  }
  console.log(`${x.meta.commit} → ${y.meta.commit}\n` + rows.join("\n"));
}

const run = { server: serverBench, browser: browserBench };
if (command === "compare") compare(rest[0], rest[1]);
else if (run[command]) {
  const result = await run[command]();
  const out = flag("out", `perf-${command}-${result.meta.commit}.json`);
  writeFileSync(out, JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(command === "browser" ? result.summary : result, null, 2));
  console.log("Saved " + out);
} else {
  console.error("Usage: node scripts/perf-bench.mjs server|browser [--out f.json] | compare a.json b.json");
  process.exit(1);
}
