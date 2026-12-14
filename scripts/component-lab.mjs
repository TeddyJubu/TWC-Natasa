// The component workbench in a real cloud browser (Browserbase), for looking at components while changing them:
//   node scripts/component-lab.mjs serve [port]                 the dev server behind a short-lived public address
//   node scripts/component-lab.mjs shoot <id,id|/path> [out]    every state: rest, hover, focus, press, reduced motion
// `serve` uses a scratch database with no member in it and refuses a checkout that keeps private files, since anyone with
// the address can read the folder; it ends with the command. `shoot` reads the address from LAB_URL (else .lab-url, which
// `serve` writes) and the key from BROWSERBASE_API_KEY. WIDTHS=1280,390 sets the widths. Pictures go to [out]/<id>/.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [command, ...args] = process.argv.slice(2);
const URL_FILE = ".lab-url";
const MOST = 48;

/** What a checkout may keep beside the code. The dev server hands out any file in the folder, so anything else git ignores
 *  (data/ with members in it, .env.local, an export) stops the workbench before the address exists. */
const HARMLESS = new Set(["node_modules/", "dist/", ".shots/", ".tanstack/", ".lab-url", "test-results/"]);
function refusePrivateFiles() {
  const listed = execFileSync("git", ["status", "--porcelain", "--ignored", "-z"], { encoding: "utf8" });
  const private_ = listed.split("\0").filter((line) => line.startsWith("!! ")).map((line) => line.slice(3)).filter((file) => !HARMLESS.has(file));
  if (private_.length) throw new Error(`Anyone with the workbench's address could read ${private_.join(", ")}. Serve it from a fresh worktree.`);
}

async function serve(port = "8091") {
  refusePrivateFiles();
  const data = mkdtempSync(join(tmpdir(), "twc-lab-"));
  const tunnel = spawn("cloudflared", ["tunnel", "--no-autoupdate", "--url", `http://localhost:${port}`], { stdio: ["ignore", "ignore", "pipe"] });
  let url, vite, stopping = false;
  const stop = async (code) => {
    if (stopping) return;
    stopping = true;
    tunnel.kill();
    await vite?.close();
    if (url && existsSync(URL_FILE) && readFileSync(URL_FILE, "utf8") === url) rmSync(URL_FILE);
    rmSync(data, { recursive: true, force: true });
    process.exit(code);
  };
  process.on("SIGINT", () => stop(0)); process.on("SIGTERM", () => stop(0));
  try {
    url = await new Promise((resolve, reject) => {
      let log = "";
      tunnel.stderr.on("data", (chunk) => {
        log += chunk;
        const found = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(log);
        if (found) resolve(found[0]);
      });
      tunnel.on("error", reject);
      tunnel.on("exit", () => { reject(new Error(log)); void stop(1); });
    });
    // The server sees this shell's PATH and HOME and these, and no key the shell happens to hold.
    for (const name of Object.keys(process.env)) if (name !== "PATH" && name !== "HOME") delete process.env[name];
    for (const [name, value] of [["DATA_DIR", data], ["APP_URL", url], ["BETTER_AUTH_SECRET", randomBytes(32).toString("base64")]]) process.env[name] = value;
    const { createServer } = await import("vite");
    vite = await createServer({ server: { port: Number(port), strictPort: true, allowedHosts: [new URL(url).hostname], fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "*.{db,db-*,sqlite,csv}"] } } });
    await vite.listen();
  } catch (error) {
    console.error(error);
    return stop(1);
  }
  writeFileSync(URL_FILE, url);
  console.log(`\nWorkbench: ${url}/components\n`);
}

async function shoot(list, out = ".shots") {
  const base = process.env.LAB_URL ?? (existsSync(URL_FILE) ? readFileSync(URL_FILE, "utf8").trim() : undefined);
  const key = process.env.BROWSERBASE_API_KEY;
  if (!list || !base || !key) throw new Error("Needs component ids, a workbench address (serve) and BROWSERBASE_API_KEY.");
  const { chromium } = await import("playwright-core");
  const api = (path, body) => fetch(`https://api.browserbase.com/v1/sessions${path}`, { method: "POST", headers: { "X-BB-API-Key": key, "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
  const session = await api("", { timeout: 900, region: process.env.LAB_REGION ?? "us-east-1" });
  if (!session.connectUrl) throw new Error(`Browserbase opened no session: ${JSON.stringify(session)}`);
  const browser = await chromium.connectOverCDP(session.connectUrl);
  try {
    const page = browser.contexts()[0].pages()[0] ?? (await browser.contexts()[0].newPage());
    const problems = [];
    page.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); });
    page.on("pageerror", (e) => problems.push(String(e)));
    for (const id of list.split(",")) {
      const path = id.startsWith("/") ? id : `/components?c=${id}`;
      const dir = join(out, id.replace(/\W+/g, "-").replace(/^-|-$/g, "") || "home");
      mkdirSync(dir, { recursive: true });
      for (const width of (process.env.WIDTHS ?? "1280,390").split(",").map(Number)) {
        await page.setViewportSize({ width, height: width < 700 ? 844 : 900 });
        for (const motion of ["no-preference", "reduce"]) {
          if (motion === "reduce" && width < 700) continue;
          await page.emulateMedia({ reducedMotion: motion });
          await page.goto(base + path, { waitUntil: "networkidle", timeout: 90_000 });
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(700);
          await page.screenshot({ path: join(dir, `${width}-${motion === "reduce" ? "reduced" : "rest"}.png`), fullPage: true, ...(motion === "reduce" && { animations: "allow" }) });
        }
        await page.emulateMedia({ reducedMotion: "no-preference" });
        if (id.startsWith("/") || width < 700) continue;
        await page.goto(base + path, { waitUntil: "networkidle", timeout: 90_000 });
        // Each different-looking control once on each ground: under the pointer, pressed, and focused from the keyboard.
        const controls = page.locator("[data-specimen] :is(button, a[href], input, textarea, summary, [role=switch], [role=tab], [role=combobox])");
        const seen = new Set();
        // Taking a picture makes the cloud browser's pointer leave the page, so each state is also held from the devtools.
        const devtools = await page.context().newCDPSession(page);
        await devtools.send("DOM.enable"); await devtools.send("CSS.enable");
        const hold = async (el, forcedPseudoClasses) => {
          await el.evaluate((n) => { document.querySelector("[data-lab]")?.removeAttribute("data-lab"); n.setAttribute("data-lab", ""); });
          const { root } = await devtools.send("DOM.getDocument", { depth: 0 });
          const { nodeId } = await devtools.send("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-lab]" });
          await devtools.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses });
          await settled();
        };
        // The end of every transition.
        const settled = () => page.evaluate(async () => {
          const frame = () => new Promise((done) => requestAnimationFrame(done));
          await frame(); await frame();
          const ending = document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => undefined));
          await Promise.race([Promise.all(ending), new Promise((done) => setTimeout(done, 2000))]);
          await frame(); await frame();
        });
        const cells = [];
        for (let i = 0; i < (await controls.count()) && seen.size < MOST; i++) {
          const el = controls.nth(i);
          const look = await el.evaluate((n) => [n.closest("[data-stage]")?.className, n.tagName, n.className, n.disabled, n.ariaDisabled, n.ariaPressed].join("|"));
          if (seen.has(look) || !(await el.isVisible())) continue;
          seen.add(look);
          const n = String(seen.size).padStart(2, "0");
          await el.evaluate((n) => n.scrollIntoView({ block: "center", behavior: "instant" })); // clear of the sticky toolbar
          const box = await el.boundingBox();
          if (!box) continue;
          const clip = { x: Math.max(0, box.x - 24), y: Math.max(0, box.y - 24), width: Math.min(box.width + 48, width), height: Math.min(box.height + 48, 500) };
          const shot = async (state) => cells.push([`${n} ${state}`, (await page.screenshot({ clip })).toString("base64")]);
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await hold(el, ["hover"]); await shot("hover");
          await page.mouse.down(); await hold(el, ["hover", "active"]); await shot("press");
          await page.mouse.move(2, 2); await page.mouse.up(); // off the control, so nothing is clicked
          await page.keyboard.press("Tab"); await el.focus(); await hold(el, ["focus", "focus-visible"]); await shot("focus");
          await hold(el, []);
        }
        if (seen.size === MOST) console.log(`${id}: only the first ${MOST} controls were tried; split the specimen to see the rest.`);
        // One picture of them all: a row for each control.
        const sheet = await browser.contexts()[0].newPage();
        await sheet.setViewportSize({ width: 1400, height: 800 });
        await sheet.setContent(`<body style="margin:12px;display:grid;grid-template-columns:repeat(6,auto);gap:12px;justify-content:start;font:12px sans-serif">${cells.map(([name, png]) => `<figure style="margin:0">${name}<br><img style="max-width:420px" src="data:image/png;base64,${png}"></figure>`).join("")}`);
        await sheet.screenshot({ path: join(dir, `${width}-states.png`), fullPage: true });
        await sheet.close();
      }
      console.log(`${id}: ${dir}`);
    }
    if (problems.length) console.log("Console errors:\n" + [...new Set(problems)].join("\n"));
  } finally {
    await browser.close();
    await api(`/${session.id}`, { status: "REQUEST_RELEASE" });
  }
}

const run = { serve, shoot }[command];
if (!run) { console.error("Usage: component-lab.mjs serve [port] | shoot <id,id|/path> [out]"); process.exit(1); }
await run(...args);
