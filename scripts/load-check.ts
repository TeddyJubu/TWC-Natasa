// The load check (SYE-97): how the built app holds up when many members use it at once. It starts the build the way
// production runs it (test-built/harness.ts) on a scratch database seeded with the demo community (the preview's own
// seed, as e2e/demo-world.ts seeds it), against a stand-in Cal (e2e/fake-cal.ts, plus Cal's web RSVP endpoint here,
// answering after --cal-ms). Never against a live site: it signs members in and writes.
//
// 1. Pages. Each page is opened once per member in Chromium and every request it makes to the app is recorded: the HTML
//    and each server function and /api read it fires (assets aside, which Cloudflare and the browser cache). A "view"
//    replays one member's recording with fetch: the HTML, then its reads together, all with her session. Views run in a
//    closed loop at rising concurrency for --seconds each, until errors or timeouts pass 1% or the 95th percentile
//    passes --give-up-ms.
// 2. Writes. The body-taking routes at --rates per minute for --write-minutes, beside page views at --background
//    concurrency, with every rate limit on: each visitor her own client IP (cf-connecting-ip, the header the server
//    trusts), each member her own session. A 429 (or a refusal coded RATE_LIMITED) is a limit doing its job, counted
//    apart from errors.
// Throughout, the server's resident memory is sampled every second, and its log is searched for SQLITE_BUSY.
//
// Run after bun run build: node --experimental-strip-types scripts/load-check.ts [--cpus 0-3] [--out load-check-out]
// --cpus pins the server to those CPUs with taskset (Linux), as the VPS gives the app 4. docs/LAUNCH.md "Load check".
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword } from "better-auth/crypto";
import { toJSONAsync } from "seroval";
import { APP_ORIGIN, startBuiltServer, type BuiltServer } from "../test-built/harness.ts";
import { startFakeCal } from "../e2e/fake-cal.ts";

const PASSWORD = "a long load-check password";
const PIXEL = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
const EVENT = "supper-club";

export type WriteKind = "rsvp" | "feedPost" | "application" | "contact" | "guestbookNote" | "bookCoffee" | "leadForm";
export const WRITES: WriteKind[] = ["rsvp", "feedPost", "application", "contact", "guestbookNote", "bookCoffee", "leadForm"];
export type Options = {
  levels: number[]; seconds: number; giveUpMs: number; timeoutMs: number; members: number; background: number;
  writeMinutes: number; rates: Record<WriteKind, number>; calMs: number; cpus?: string; out: string;
};

export function readOptions(argv: string[]): Options {
  const arg = (name: string) => {
    const i = argv.indexOf("--" + name);
    return i === -1 ? undefined : argv[i + 1];
  };
  const num = (name: string, fallback: number) => (arg(name) === undefined ? fallback : Number(arg(name)));
  // Launch week at its busiest, per minute: an event announced and its RSVPs coming in, the feed and the forms busy.
  const rates: Record<WriteKind, number> = { rsvp: 30, feedPost: 10, application: 6, contact: 6, guestbookNote: 10, bookCoffee: 10, leadForm: 6 };
  for (const pair of (arg("rates") ?? "").split(",").filter(Boolean)) {
    const [k, v] = pair.split("=");
    if (!WRITES.includes(k as WriteKind) || !Number.isFinite(Number(v))) throw new Error("--rates takes kind=perMinute pairs of " + WRITES.join(", "));
    rates[k as WriteKind] = Number(v);
  }
  const members = num("members", 12);
  if (members < 3) throw new Error("--members takes 3 or more: the first is the Business member, and the guestbook and coffee writes need two others");
  return {
    levels: (arg("levels") ?? "1,2,4,8,16,32,64").split(",").map(Number),
    seconds: num("seconds", 15),
    giveUpMs: num("give-up-ms", 10_000),
    timeoutMs: num("timeout-ms", 15_000),
    members,
    background: num("background", 8),
    writeMinutes: num("write-minutes", 3),
    rates,
    calMs: num("cal-ms", 150),
    cpus: arg("cpus"),
    out: arg("out") ?? "load-check-out",
  };
}

/** The value at fraction q of the sorted numbers (nearest rank). */
export function percentile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]!;
}

export type Tally = { n: number; ok: number; limited: number; failed: number; timedOut: number; statuses: Record<string, number>; ms: number[]; samples: string[]; limitedAt: Record<string, number> };
export const tally = (): Tally => ({ n: 0, ok: 0, limited: 0, failed: 0, timedOut: 0, statuses: {}, ms: [], samples: [], limitedAt: {} });
export function summary(t: Tally) {
  const ms = [...t.ms].sort((a, b) => a - b);
  return {
    n: t.n, ok: t.ok, limited: t.limited, failed: t.failed, timedOut: t.timedOut, statuses: t.statuses,
    p50: Math.round(percentile(ms, 0.5)), p95: Math.round(percentile(ms, 0.95)), max: Math.round(ms.at(-1) ?? NaN),
    errorRate: t.n ? (t.failed + t.timedOut) / t.n : 0, samples: t.samples, limitedAt: t.limitedAt,
  };
}

/** The client IP a simulated visitor sends, one per visitor so per-IP limits count each on her own. */
export const ipOf = (n: number) => "10." + ((n >> 16) & 255) + "." + ((n >> 8) & 255) + "." + (n & 255);

/** Cal's web app's RSVP endpoint (CAL_WEB_PRIVATE_URL), answering every RSVP as Cal does, after ms. */
async function startCalWeb(ms: number) {
  const server: Server = createServer((request: IncomingMessage, response) => {
    let text = "";
    request.on("data", (c) => { text += c; });
    request.on("end", () => setTimeout(() => {
      const uid = /^\/api\/community-events\/([^/]+)\/rsvp$/.exec(request.url ?? "")?.[1];
      response.setHeader("content-type", "application/json");
      if (request.method !== "POST" || !uid) { response.statusCode = 404; return response.end("{}"); }
      const body = (() => { try { return JSON.parse(text) as { status?: string }; } catch { return {}; } })();
      response.end(JSON.stringify({ status: "success", data: { uid, status: body.status ?? "GOING", plusOnes: 0 } }));
    }, ms));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { origin: "http://127.0.0.1:" + (server.address() as AddressInfo).port, stop: () => new Promise<void>((r) => server.close(() => r())) };
}

type Member = { id: string; email: string; name: string; slug: string; catalogue: number; cookie: string };

/** Server function ids from the build's manifest, by export name (Start names each handler <export>_createServerFn_handler). */
function serverFnIds(): Map<string, string> {
  const code = readFileSync(new URL("../dist/server/server.js", import.meta.url), "utf8");
  const ids = new Map<string, string>();
  for (const m of code.matchAll(/"([0-9a-f]{64}(?:_\d+)?|open-\w+)": \{\s*functionName: "(\w+)_createServerFn_handler"/g)) ids.set(m[2]!, m[1]!);
  return ids;
}

/**
 * Counts one answer: a limit, a success, or a failure, keeping a few failures' words. A server function's refusal comes
 * back as a 200 carrying the refusal adapter's "twc-refusal" and its own status (src/app/refusal.ts). A limit is a 429, a
 * refusal coded RATE_LIMITED, or a refused 409 (the app's one-per-pair rules: one guestbook note, one coffee ask at a time).
 */
async function count(t: Tally, r: Response, where = "") {
  const text = await r.text();
  const refused = r.headers.get("x-tss-serialized") === "true" && text.includes("twc-refusal");
  const refusedWith = refused ? Number(text.match(/"s":([45]\d\d)\b/)?.[1] ?? 0) : 0;
  const key = refused ? r.status + " refused " + (refusedWith || "?") : String(r.status);
  t.statuses[key] = (t.statuses[key] ?? 0) + 1;
  if (r.status === 429 || refusedWith === 429 || refusedWith === 409 || ((!r.ok || refused) && text.includes("RATE_LIMITED"))) {
    t.limited++;
    if (where) t.limitedAt[where] = (t.limitedAt[where] ?? 0) + 1;
    return "limited" as const;
  }
  else if (r.ok && !refused) t.ok++;
  else {
    t.failed++;
    if (t.samples.length < 5) t.samples.push(r.status + " " + where + " " + text.slice(0, 200));
  }
  return r.ok && !refused;
}
function lost(t: Tally, error: unknown) {
  const key = (error as Error).name === "TimeoutError" ? "timeout" : (error as { cause?: { code?: string } }).cause?.code ?? "network";
  t.statuses[key] = (t.statuses[key] ?? 0) + 1;
  if (key === "timeout") t.timedOut++;
  else t.failed++;
  return false;
}

async function main() {
  const o = readOptions(process.argv.slice(2));
  mkdirSync(o.out, { recursive: true });
  const say = (line: string) => console.log(line);
  const cal = await startFakeCal();
  const web = await startCalWeb(o.calMs);
  const server: BuiltServer = await startBuiltServer({ cal: cal.origin, env: { CAL_WEB_PRIVATE_URL: web.origin }, wrap: o.cpus ? ["taskset", "-c", o.cpus] : [] });
  const memory: { at: number; phase: string; rssMb: number }[] = [];
  let phase = "seed";
  const started = Date.now();
  const sampler = setInterval(() => {
    try {
      const kb = Number(execFileSync("ps", ["-o", "rss=", "-p", String(server.pid)], { encoding: "utf8" }).trim());
      if (kb) memory.push({ at: Math.round((Date.now() - started) / 1000), phase, rssMb: Math.round(kb / 1024) });
    } catch { /* the server has stopped */ }
  }, 1000);
  try {
    process.env.DATA_DIR = server.dataDir;
    const [{ openDb }, demo] = await Promise.all([import("../src/server/db.ts"), import("../src/server/demo-seed.ts")]);
    const db = openDb(join(server.dataDir, "twc.db"));
    const fixtures = JSON.parse(readFileSync(new URL("./fixtures/demo-seed.json", import.meta.url), "utf8"));
    const hoods = (db.prepare("select name from neighborhoods where active = 1 order by sort_order").all() as { name: string }[]).map((r) => r.name);
    demo.seedDemo(db, demo.planDemo(fixtures, hoods, Date.now()), { portraits: [], photos: [{ id: 1, author: "Load", bytes: PIXEL }] }, await hashPassword(PASSWORD));
    const counts = Object.fromEntries(["user", "profiles", "feed_posts", "applications"].map((t) => [t, (db.prepare('select count(*) as n from "' + t + '"').get() as { n: number }).n]));
    say("Seeded the demo community: " + JSON.stringify(counts));

    // Members, each signed in from her own address. The first is made Business, so the others may send her the lead form.
    const members: Member[] = [];
    for (let i = 0; i < o.members; i++) {
      const email = demo.demoEmail(i);
      const row = db.prepare('select u.id, u.name, p.catalogue_number as catalogue from "user" u join profiles p on p.id = u.id where u.email = ?').get(email) as
        { id: string; name: string; catalogue: number };
      const answer = await fetch(server.origin + "/api/auth/sign-in/email", {
        method: "POST", headers: { "content-type": "application/json", origin: APP_ORIGIN, "cf-connecting-ip": ipOf(1000 + i) },
        body: JSON.stringify({ email, password: PASSWORD }),
      });
      if (!answer.ok) throw new Error("Signing in " + email + ": " + answer.status + " " + (await answer.text()));
      const cookie = answer.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const slug = row.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-" + row.catalogue;
      members.push({ ...row, email, slug, cookie });
    }
    db.prepare("update profiles set tier = 'business' where id = ?").run(members[0]!.id);

    const pages = (i: number): Record<string, string> => ({
      "/directory": "/directory", "/feed": "/feed", "/account": "/account",
      "a profile": "/members/" + members[(i + 1) % members.length]!.slug,
      "/events": "/events", "an event": "/events/" + EVENT,
    });
    const names = Object.keys(pages(0));

    // Each page's requests, recorded once per member in Chromium.
    phase = "record";
    const recorded = new Map<string, string[][]>(names.map((n) => [n, []]));
    {
      const { chromium } = await import("@playwright/test");
      const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
      for (const [i, m] of members.entries()) {
        const context = await browser.newContext({ baseURL: server.origin, extraHTTPHeaders: { "cf-connecting-ip": ipOf(1000 + i) } });
        // A session of her own for the recording; what is replayed carries the session signed in above.
        const signedIn = await context.request.post("/api/auth/sign-in/email", { headers: { origin: APP_ORIGIN }, data: { email: m.email, password: PASSWORD } });
        if (!signedIn.ok()) throw new Error("Signing in " + m.email + " in the browser: " + signedIn.status());
        await context.route("**/*", async (route) => {
          const req = route.request();
          if (new URL(req.url()).origin !== server.origin) return route.abort();
          if (req.isNavigationRequest() || (req.method() === "GET" && !/_serverFn|\/api\//.test(req.url()))) return route.continue();
          await route.fulfill({ response: await route.fetch({ headers: { ...req.headers(), origin: APP_ORIGIN } }) });
        });
        const page = await context.newPage();
        for (const [name, path] of Object.entries(pages(i))) {
          const urls: string[] = [];
          const listen = (r: import("@playwright/test").Request) => {
            const u = new URL(r.url());
            if (u.origin === server.origin && r.method() === "GET" && (r.resourceType() === "document" || /^\/(_serverFn|api)\//.test(u.pathname))) urls.push(u.pathname + u.search);
          };
          page.on("request", listen);
          const answer = await page.goto(path, { waitUntil: "networkidle" });
          page.off("request", listen);
          if (answer?.status() !== 200) throw new Error(path + " answered " + answer?.status() + " for " + m.email);
          recorded.get(name)!.push(urls);
        }
        await context.unrouteAll({ behavior: "ignoreErrors" });
        await context.close();
      }
      await browser.close();
    }
    for (const n of names) say(n + ": the HTML and " + (recorded.get(n)![0]!.length - 1) + " reads a view");

    const get = async (path: string, m: Member, ip: string, t: Tally, document: boolean) => {
      const at = performance.now();
      t.n++;
      try {
        const r = await fetch(server.origin + path, {
          headers: document
            ? { cookie: m.cookie, accept: "text/html", "cf-connecting-ip": ip }
            : { cookie: m.cookie, accept: "application/x-tss-framed, application/x-ndjson, application/json", origin: APP_ORIGIN, "sec-fetch-site": "same-origin", "x-tsr-serverfn": "true", "cf-connecting-ip": ip },
          signal: AbortSignal.timeout(o.timeoutMs),
        });
        return await count(t, r, path.split("?")[0]);
      } catch (error) {
        return lost(t, error);
      } finally {
        t.ms.push(performance.now() - at);
      }
    };
    /** One member's view of a page: its HTML, then its reads together; one result for the whole view. */
    const view = async (name: string, who: number, ip: string, views: Tally, requests: Tally) => {
      const urls = recorded.get(name)![who % members.length]!;
      const m = members[who % members.length]!;
      const at = performance.now();
      views.n++;
      const timedOut = requests.timedOut;
      const first = await get(urls[0]!, m, ip, requests, true);
      const all = first === true ? [first, ...(await Promise.all(urls.slice(1).map((u) => get(u, m, ip, requests, false))))] : [first];
      views.ms.push(performance.now() - at);
      if (all.every((a) => a === true)) views.ok++;
      else if (all.every((a) => a === true || a === "limited")) views.limited++;
      else if (requests.timedOut > timedOut) views.timedOut++;
      else views.failed++;
    };
    const loop = async (concurrency: number, seconds: number, pick: (n: number) => string, views: Tally, requests: Tally, stop?: () => boolean) => {
      const until = Date.now() + seconds * 1000;
      let n = 0;
      await Promise.all(Array.from({ length: concurrency }, async (_, w) => {
        while (Date.now() < until && !stop?.()) await view(pick(n++), w, ipOf(2000 + w), views, requests);
      }));
    };

    // 1. Pages at rising concurrency.
    const pagesOut: Record<string, unknown[]> = {};
    for (const name of names) {
      pagesOut[name] = [];
      for (const c of o.levels) {
        phase = name + " x" + c;
        const views = tally(), requests = tally();
        await loop(c, o.seconds, () => name, views, requests);
        const s = { concurrency: c, perSecond: Math.round((views.n / o.seconds) * 10) / 10, views: summary(views), requests: summary(requests) };
        pagesOut[name]!.push(s);
        say(name + " x" + c + ": " + s.perSecond + " views/s, p50 " + s.views.p50 + " ms, p95 " + s.views.p95 + " ms, " + (views.failed + views.timedOut) + " of " + views.n + " failed, " + views.limited + " met a limit " + JSON.stringify(requests.statuses) + (views.limited ? " " + JSON.stringify(requests.limitedAt) : ""));
        if (s.views.errorRate > 0.01 || s.views.p95 > o.giveUpMs) break;
      }
    }

    // 2. Writes at their rates, beside page views.
    phase = "writes";
    const ids = serverFnIds();
    for (const fn of ["writeGuestbookNoteFn", "bookCoffeeFn", "sendLeadFn"]) if (!ids.has(fn)) throw new Error("No " + fn + " in the build's manifest");
    const fnPost = async (fn: string, data: unknown, m: Member, ip: string) =>
      fetch(server.origin + "/_serverFn/" + ids.get(fn), {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json", "x-tsr-serverfn": "true", origin: APP_ORIGIN, "sec-fetch-site": "same-origin", cookie: m.cookie, "cf-connecting-ip": ip },
        body: JSON.stringify(await toJSONAsync({ data })),
        signal: AbortSignal.timeout(o.timeoutMs),
      });
    const json = (path: string, body: unknown, ip: string, headers: Record<string, string> = {}) =>
      fetch(server.origin + path, {
        method: "POST", headers: { "content-type": "application/json", origin: APP_ORIGIN, "sec-fetch-site": "same-origin", "cf-connecting-ip": ip, ...headers },
        body: JSON.stringify(body), signal: AbortSignal.timeout(o.timeoutMs),
      });
    const today = new Date().toISOString().slice(0, 10);
    const others = members.length - 1;
    /** The n-th pair of different members (both past the first): every writer meets every owner once before any twice. */
    const pair = (n: number) => {
      const from = n % others, step = 1 + (Math.floor(n / others) % (others - 1));
      return [members[1 + from]!, members[1 + ((from + step) % others)]!] as const;
    };
    const send: Record<WriteKind, (n: number) => Promise<Response>> = {
      rsvp: (n) => json("/api/gatherings/" + EVENT + "/rsvp", { name: "Guest " + n, email: "guest" + n + "@load.test", status: "GOING" }, ipOf(10_000 + n)),
      feedPost: (n) => {
        const form = new FormData();
        form.set("kind", "update");
        form.set("body", "Load check post " + n + ": anyone up for a walk on Saturday?");
        return fetch(server.origin + "/api/feed", {
          method: "POST", headers: { origin: APP_ORIGIN, "sec-fetch-site": "same-origin", cookie: members[1 + (n % others)]!.cookie, "cf-connecting-ip": ipOf(20_000 + n) },
          body: form, signal: AbortSignal.timeout(o.timeoutMs),
        });
      },
      application: (n) => json("/api/applications", {
        email: "applicant" + n + "@load.test", fullName: "Applicant " + n, neighborhood: "Williamsburg",
        answers: {
          phone: "718-555-0100", basedIn: "Williamsburg", area: "North Brooklyn", connection: ["I live here"], role: "Baker",
          story: "I bake bread for the block.", industry: ["Food and hospitality"], communityGoals: ["Referrals"],
          idealReferral: "Cafés that need a wholesale baker.", memberSupport: ["Give referrals"], partner: { choice: "no" },
          newsletter: { subscribe: false }, communityGuidelines: true, signature: "Applicant " + n, date: today, finalConfirmation: true,
        },
      }, ipOf(30_000 + n), { "Idempotency-Key": "load-" + n + "-" + started }),
      contact: (n) => json("/api/contact", { name: "Visitor " + n, email: "visitor" + n + "@load.test", topic: "A question about membership", message: "When is the next coffee?", consent: true }, ipOf(40_000 + n)),
      guestbookNote: (n) => {
        const [writer, owner] = pair(n);
        return fnPost("writeGuestbookNoteFn", { slug: owner.slug, body: "Lovely to meet you (" + n + ")." }, writer, ipOf(50_000 + n));
      },
      bookCoffee: (n) => {
        const [from, to] = pair(n);
        return fnPost("bookCoffeeFn", { member: to.catalogue, note: "Coffee next week?" }, from, ipOf(60_000 + n));
      },
      leadForm: (n) => fnPost("sendLeadFn", { slug: members[0]!.slug, message: "A question about your work (" + n + ")." }, members[1 + (n % others)]!, ipOf(70_000 + n)),
    };
    const writes = Object.fromEntries(WRITES.map((k) => [k, tally()])) as Record<WriteKind, Tally>;
    const bgViews = tally(), bgRequests = tally();
    let writing = true;
    const background = o.background > 0 ? loop(o.background, o.writeMinutes * 60 + 30, (n) => names[n % names.length]!, bgViews, bgRequests, () => !writing) : Promise.resolve();
    const fire = async (k: WriteKind, n: number) => {
      const t = writes[k];
      const at = performance.now();
      t.n++;
      try {
        await count(t, await send[k](n));
      } catch (error) {
        lost(t, error);
      } finally {
        t.ms.push(performance.now() - at);
      }
    };
    const inFlight: Promise<void>[] = [];
    const end = Date.now() + o.writeMinutes * 60_000;
    await Promise.all(WRITES.filter((k) => o.rates[k] > 0).map(async (k) => {
      const gap = 60_000 / o.rates[k];
      for (let n = 0; Date.now() < end; n++) {
        inFlight.push(fire(k, n));
        await new Promise((r) => setTimeout(r, gap * (0.5 + Math.random())));
      }
    }));
    await Promise.all(inFlight);
    writing = false;
    await background;
    const writesOut = Object.fromEntries(WRITES.map((k) => [k, { perMinute: o.rates[k], ...summary(writes[k]) }]));
    for (const k of WRITES) {
      const s = writesOut[k]!;
      say(k + " at " + s.perMinute + "/min: p50 " + s.p50 + " ms, p95 " + s.p95 + " ms; " + s.ok + " ok, " + s.limited + " limited, " + (s.failed + s.timedOut) + " failed " + JSON.stringify(s.statuses));
    }
    const bg = summary(bgViews);
    say("page views beside them (x" + o.background + "): p50 " + bg.p50 + " ms, p95 " + bg.p95 + " ms, " + (bgViews.failed + bgViews.timedOut) + " of " + bgViews.n + " failed");

    const log = server.log();
    const busy = (log.match(/SQLITE_BUSY|database is locked/g) ?? []).length;
    const errors = log.split("\n").filter((l) => /error|Error|failed/.test(l) && !/ExperimentalWarning|CF_EMAIL|\[email\] send failed/.test(l));
    const rss = memory.map((m) => m.rssMb);
    const report = {
      at: new Date().toISOString(), node: process.version, cpus: o.cpus ?? "unpinned", options: o, seeded: counts,
      pages: pagesOut, writes: writesOut, background: { views: bg, requests: summary(bgRequests) },
      memory: { startMb: rss[0], peakMb: Math.max(...rss), endMb: rss.at(-1), samples: memory },
      sqliteBusy: busy, serverErrors: errors.slice(0, 50),
    };
    writeFileSync(join(o.out, "load-check.json"), JSON.stringify(report, null, 2) + "\n");
    writeFileSync(join(o.out, "server.log"), log);
    say("Memory (RSS): " + rss[0] + " MB at the start, " + Math.max(...rss) + " MB at the peak, " + rss.at(-1) + " MB at the end.");
    say("SQLITE_BUSY in the server's log: " + busy + ". Other error lines: " + errors.length + ".");
    say("Results in " + join(o.out, "load-check.json") + ".");
    db.close();
  } finally {
    clearInterval(sampler);
    await server.stop();
    await web.stop();
    await cal.stop();
  }
}

const isMain = () => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) {
  main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
}
