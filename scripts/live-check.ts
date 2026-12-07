#!/usr/bin/env node
/**
 * The after-deploy check (docs/LAUNCH.md, "After every deploy: the live check"): one Chromium walk of the live site,
 * public pages first, then, with a test member, the signed-in ones. It asserts what a visitor and a member see, takes a
 * screenshot of each step and stops at the first failed assertion, naming the step, with exit code 1.
 *
 * Usage: BASE_URL=https://new.thewomenscollective.club node --experimental-strip-types scripts/live-check.ts
 *   PIN_COOKIE_NAME, PIN_COOKIE_VALUE  while the preview PIN is on: the twc_pin cookie, set on BASE_URL's host.
 *   MEMBER_EMAIL, MEMBER_PASSWORD      an approved member made for the run (no admin role, no second factor), deleted
 *                                      after it; without them only the public pages are walked.
 *   OUT_DIR                            where screenshots and results.json go (default live-check-out).
 *   CHROMIUM_PATH                      the Chromium or Chrome to run (default: Playwright's own download).
 *   LIVE_CHECK_ORIGIN                  only to try the script on a local build: its APP_URL, which it checks Origin against and writes into links.
 *
 * It changes only what it puts back: three Lexicon answers are saved and restored, one market listing is added and
 * removed; on a failure the undo still runs, and results.json says whether it did. Never prints a cookie or password.
 */
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { PLANS, PRICE, usd } from "../src/features/membership/plans.ts";

export type Config = {
  base: URL;
  pin?: { name: string; value: string };
  member?: { email: string; password: string };
  outDir: string;
  chromium?: string;
  origin?: string;
};

type Env = Record<string, string | undefined>;

/** Reads the environment; throws one sentence naming what is wrong (never a value). */
export function readConfig(env: Env): Config {
  const raw = env.BASE_URL?.trim();
  if (!raw) throw new Error("Set BASE_URL to the site's origin, such as https://new.thewomenscollective.club.");
  let base: URL;
  try { base = new URL(raw); } catch { throw new Error("BASE_URL is not a URL."); }
  if (base.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(base.hostname)) throw new Error("BASE_URL must be https.");
  base = new URL(base.origin);
  const pair = (a: string, b: string) => {
    const x = env[a] || undefined, y = env[b] || undefined;
    if (!x !== !y) throw new Error(`Set both ${a} and ${b}, or neither.`);
    return x && y ? [x, y] as const : undefined;
  };
  const pin = pair("PIN_COOKIE_NAME", "PIN_COOKIE_VALUE");
  const member = pair("MEMBER_EMAIL", "MEMBER_PASSWORD");
  return {
    base,
    pin: pin && { name: pin[0], value: pin[1] },
    member: member && { email: member[0], password: member[1] },
    outDir: env.OUT_DIR || "live-check-out",
    chromium: env.CHROMIUM_PATH || undefined,
    origin: env.LIVE_CHECK_ORIGIN || undefined,
  };
}

/** The secrets a run holds, longest first, so no shorter one cuts into a longer before it is replaced. */
export const secretsOf = (c: Config) =>
  [c.pin?.value, c.member?.password].filter((s): s is string => !!s).sort((a, b) => b.length - a.length);

/** Removes every secret from text that is about to be printed or written. */
export function redact(text: string, secrets: readonly string[]): string {
  return secrets.reduce((t, s) => t.split(s).join("[redacted]"), text);
}

/** What /membership's arches show in each billing view, from plans.ts, so a price change is checked without an edit here. */
export function archPrices(billing: "monthly" | "yearly"): { tier: string; amount: string; per: string }[] {
  const m = billing === "monthly";
  return [
    { tier: "Guest", amount: "Free", per: "always free" },
    { tier: "Member", amount: usd(m ? PRICE.member.month : PRICE.member.year), per: m ? `per month, ${PRICE.member.minimumMonths}-month minimum` : "per year" },
    { tier: "Business", amount: usd(m ? PRICE.business.month : PRICE.business.year), per: m ? "per month" : "per year" },
    { tier: "Nonprofit", amount: usd(PRICE.nonprofit.year), per: m ? "per year, yearly only" : "per year" },
  ];
}

/** /join's plan links: each link's name starts with this (plans.ts's name and price). */
export const planLinks = () => PLANS.map((p) => ({ id: p.id, name: p.name, starts: `${p.name} ${p.price}` }));

/** A zip the lookup must place, and where (src/app/live-check.test.ts holds it to zip-constellations.json). */
export const ZIP = { zip: "11103", constellation: "Western Queens", area: "queens" } as const;

/** An event list's tag for each access kind, and a line only that kind's detail page shows (events-ui.tsx). */
export const ACCESS_CHECKS = [
  { kind: "members", tag: "Included for members", detail: "Members only" },
  { kind: "guests", tag: "Guests welcome", detail: "Come as a guest" },
  { kind: "ticketed", tag: "Ticketed", detail: /Member price|Guest price|Tickets open soon/ },
] as const;

/** The Lexicon answers the round trip writes, by their label on /account. */
export const LEXICON_FIELDS = ["Currently", "★ What do you do, in one line?", "★ Your favorite neighborhood spot"] as const;

export type StepResult = { name: string; ok: boolean; ms: number; note?: string; error?: string; shot?: string };
export type UndoResult = { name: string; ok: boolean; error?: string };
export type Step = { name: string; run: () => Promise<string | void> };

/**
 * Runs steps in order and stops at the first that throws. Undo actions registered with \`undo\` run newest first: when a
 * step calls \`undoNow\`, else after a failure or at the end, so whatever the walk changed is put back.
 */
export class Runner {
  readonly steps: StepResult[] = [];
  readonly undone: UndoResult[] = [];
  private pending: { name: string; fn: () => Promise<void> }[] = [];
  private readonly secrets: readonly string[];
  private readonly log: (line: string) => void;
  constructor(secrets: readonly string[], log: (line: string) => void = console.log) {
    this.secrets = secrets;
    this.log = log;
  }

  undo(name: string, fn: () => Promise<void>): void {
    this.pending.push({ name, fn });
  }

  /** Runs every step; false after the first failure, with the failure recorded and every pending undo tried. */
  async run(steps: readonly Step[], shot?: (name: string, i: number) => Promise<string | undefined>): Promise<boolean> {
    for (const [i, step] of steps.entries()) {
      const t0 = Date.now();
      try {
        const note = (await step.run()) ?? undefined;
        const file = await shot?.(step.name, i).catch(() => undefined);
        this.steps.push({ name: step.name, ok: true, ms: Date.now() - t0, ...(note && { note }), ...(file && { shot: file }) });
        this.log(redact(`ok    ${step.name}${note ? ` — ${note}` : ""}`, this.secrets));
      } catch (e) {
        const error = redact(String(e instanceof Error ? e.message : e).split("\n").slice(0, 6).join("\n"), this.secrets);
        const file = await shot?.(step.name, i).catch(() => undefined);
        this.steps.push({ name: step.name, ok: false, ms: Date.now() - t0, error, ...(file && { shot: file }) });
        this.log(`FAIL  ${step.name}: ${error}`);
        await this.unwind();
        return false;
      }
    }
    await this.unwind();
    return true;
  }

  /** Runs the pending undo actions now (a step putting back what it changed); throws if one fails. */
  async undoNow(): Promise<void> {
    const from = this.undone.length;
    await this.unwind();
    const failed = this.undone.slice(from).find((u) => !u.ok);
    if (failed) throw new Error(`Putting back ${failed.name} failed: ${failed.error}`);
  }

  private async unwind() {
    for (const { name, fn } of this.pending.reverse()) {
      try {
        await fn();
        this.undone.push({ name, ok: true });
        this.log(`undo  ${name}`);
      } catch (e) {
        const error = redact(String(e instanceof Error ? e.message : e).split("\n")[0], this.secrets);
        this.undone.push({ name, ok: false, error });
        this.log(`UNDO FAILED  ${name}: ${error} (put it back by hand)`);
      }
    }
    this.pending = [];
  }
}

/** results.json: what ran, the first failure and whether every undo held. Holds no cookie, password or address. */
export function results(c: Config, r: Runner, startedAt: Date, ok: boolean) {
  const failed = r.steps.find((s) => !s.ok);
  return {
    base: c.base.origin,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    ok,
    signedIn: !!c.member,
    ...(failed && { failedStep: failed.name }),
    steps: r.steps,
    undo: r.undone,
    undoOk: r.undone.every((u) => u.ok),
  };
}

function check(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The public walk. */
export function publicSteps(page: Page, base: URL): Step[] {
  const go = (path: string) => page.goto(new URL(path, base).href, { waitUntil: "networkidle" });
  const archCheck = async (billing: "monthly" | "yearly") => {
    for (const p of archPrices(billing)) {
      const arch = page.locator(".twc-arch").filter({ has: page.getByRole("heading", { name: p.tier, exact: true }) });
      check(await arch.count() === 1, `No arch headed ${p.tier}`);
      const [amount, per] = [await arch.locator(".twc-arch__amt").innerText(), await arch.locator(".twc-arch__per").innerText()];
      check(amount.trim() === p.amount && per.trim() === p.per, `${p.tier} (${billing}) shows ${amount} ${per}, expected ${p.amount} ${p.per}`);
    }
  };
  const zipSearch = async () => {
    await page.getByRole("search", { name: "Find your constellation" }).getByLabel("Your zip code").fill(ZIP.zip);
    await page.getByRole("search", { name: "Find your constellation" }).getByRole("button", { name: "Find" }).click();
    await page.getByText(`${ZIP.zip} is in ${ZIP.constellation}.`).waitFor();
  };
  return [
    { name: "membership: prices", run: async () => {
      await go("/membership");
      const billing = page.getByRole("group", { name: "Billing" });
      await billing.getByRole("button", { name: "Monthly" }).click();
      await archCheck("monthly");
      await billing.getByRole("button", { name: /^Yearly/ }).click();
      await archCheck("yearly");
    } },
    { name: "join: zip lookup", run: async () => {
      await go("/join");
      await zipSearch();
      await page.getByRole("link", { name: `Join ${ZIP.constellation}` }).click();
      await page.waitForURL((u) => u.pathname === "/join" && u.searchParams.get("area") === ZIP.area);
    } },
    { name: "join: plan step", run: async () => {
      const region = page.getByRole("region", { name: "Choose your plan" });
      await region.waitFor();
      for (const p of planLinks()) check(await region.getByRole("link", { name: p.starts }).count() === 1, `No plan link "${p.starts}…"`);
      const member = planLinks().find((p) => p.id === "member")!;
      await region.getByRole("link", { name: member.starts }).click();
      await page.waitForURL((u) => u.searchParams.get("plan") === "member" && u.searchParams.get("area") === ZIP.area);
      await page.getByText(`Plan: ${member.name}, `).waitFor();
      await page.getByText(/^Step 1 of \d+/).first().waitFor();
    } },
    { name: "constellations: zip search", run: async () => {
      await go("/constellations");
      await page.getByRole("heading", { name: "Five Constellations" }).waitFor();
      await zipSearch();
      await page.getByRole("link", { name: `Join ${ZIP.constellation}` }).waitFor();
    } },
    { name: "events: list", run: async () => {
      await go("/events");
      const items = page.getByRole("region", { name: "Upcoming events" }).getByRole("listitem");
      const n = await items.count();
      if (n === 0) {
        await page.getByText(/no upcoming|nothing on the calendar|no events/i).first().waitFor();
        return "no upcoming events";
      }
      return `${n} upcoming`;
    } },
    { name: "events: one of each access kind", run: async () => {
      // One event that isn't cancelled (a cancelled one's page has no access facts) per kind, paging with Show more
      // until every kind is found or the list ends.
      const items = page.getByRole("region", { name: "Upcoming events" }).getByRole("listitem");
      const found = new Map<string, string>();
      for (;;) {
        for (const a of ACCESS_CHECKS) {
          if (found.has(a.kind)) continue;
          const item = items.filter({ hasText: a.tag }).filter({ hasNot: page.getByText("Cancelled", { exact: true }) }).first();
          if (await item.count()) found.set(a.kind, (await item.getByRole("heading").getByRole("link").getAttribute("href")) ?? "");
        }
        const more = page.getByRole("button", { name: "Show more" });
        if (found.size === ACCESS_CHECKS.length || !(await more.count())) break;
        const shown = await items.count();
        await more.click();
        for (let t = 0; (await items.count()) <= shown; t++) {
          check(t < 60, "Show more added no events");
          await page.waitForTimeout(250);
        }
      }
      const seen: string[] = [];
      for (const a of ACCESS_CHECKS) {
        const href = found.get(a.kind);
        if (!href) continue;
        await go(href);
        const aside = page.getByRole("complementary", { name: "Are you coming?" });
        await aside.getByText("Who it’s for").waitFor();
        await aside.getByText(a.detail).first().waitFor();
        seen.push(a.kind);
      }
      return seen.length ? `checked ${seen.join(", ")}` : "no event says who it is for";
    } },
  ];
}

/** The signed-in walk; \`r\` holds the undo actions. `site` is the origin the app writes into its links (APP_URL): BASE_URL's own, except on a local try. */
export function memberSteps(page: Page, base: URL, member: NonNullable<Config["member"]>, r: Runner, site: string = base.origin): Step[] {
  const go = (path: string) => page.goto(new URL(path, base).href, { waitUntil: "networkidle" });
  const stamp = `live-check ${new Date().toISOString().slice(0, 16)}`;
  let name = "";
  const lexicon = () => page.getByRole("region", { name: "Your lexicon" });
  const field = (label: string) => lexicon().getByLabel(label, { exact: true });
  const saveLexicon = async (values: Record<string, string>) => {
    let changed = false;
    for (const [label, v] of Object.entries(values)) {
      if ((await field(label).inputValue()) !== v) { await field(label).fill(v); changed = true; }
    }
    if (!changed) return;
    await lexicon().getByRole("button", { name: "Save lexicon" }).click();
    await lexicon().getByRole("status").filter({ hasText: "Saved." }).waitFor();
  };
  const readLexicon = async () => Object.fromEntries(await Promise.all(LEXICON_FIELDS.map(async (l) => [l, await field(l).inputValue()] as const)));
  const market = () => page.getByRole("region", { name: "Your market" });
  /** Waits for her market to load (its "N of M listings" line), so a listing missing from it means gone, not unread. */
  const marketLoaded = () => market().getByText(/^\d+ of \d+ listings\./).waitFor().catch(() => {
    throw new Error("Her market did not load on /account");
  });
  const removeListing = async (title: string) => {
    if (!page.url().endsWith("/account")) await go("/account");
    await marketLoaded();
    const row = market().getByRole("list", { name: "Your listings" }).getByRole("listitem").filter({ hasText: title });
    if (!(await row.count())) return;
    await row.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove listing" }).click();
    await row.waitFor({ state: "detached" });
  };
  const card = (scope: Locator) => scope.getByRole("article").first();
  const turn = async (scope: Locator) => {
    const c = card(scope);
    const who = (await c.getAttribute("aria-label")) ?? "";
    const first = who.split(" ")[0];
    check(await c.getAttribute("data-flipped") === null, `${who}'s card opens turned over`);
    await c.getByRole("button", { name: `Read ${first}’s lexicon` }).click();
    await page.waitForFunction((el) => el?.hasAttribute("data-flipped"), await c.elementHandle());
    check(await c.locator(".lex-front").getAttribute("inert") !== null, "The front stays live while the back shows");
    await c.getByRole("button", { name: `Turn ${first}’s card back` }).click();
    await page.waitForFunction((el) => !el?.hasAttribute("data-flipped"), await c.elementHandle());
    return who;
  };
  let profilePath = "";
  return [
    { name: "sign in", run: async () => {
      await go("/auth");
      await page.getByLabel("Email").fill(member.email);
      await page.getByLabel("Password", { exact: true }).fill(member.password);
      await page.getByRole("button", { name: "Log in", exact: true }).click();
      await page.waitForURL((u) => u.pathname === "/account", { timeout: 20_000 }).catch(() => {
        throw new Error("Signing in did not reach /account: check the test member's address, password and approval (and that she has no second factor)");
      });
      await page.waitForLoadState("networkidle");
      const header = page.getByRole("region").filter({ has: page.getByRole("button", { name: "View directory card" }) }).first();
      name = (await header.getByRole("heading", { level: 1 }).innerText()).trim();
    } },
    { name: "account: welcome", run: async () => {
      const welcome = page.getByRole("region", { name: "You’re in" });
      if (await welcome.count()) {
        await welcome.getByRole("form", { name: "Your five ★ prompts" }).waitFor();
        return "shown";
      }
      const listed = await page.getByRole("switch", { name: /Show me in the member directory/ }).isChecked();
      check(listed, "No welcome, yet her card is not in the directory");
      return "not shown: her card is already in the directory";
    } },
    { name: "account: lexicon save and reload", run: async () => {
      const before = await readLexicon();
      r.undo("lexicon answers", async () => { await go("/account"); await saveLexicon(before); });
      const trial = Object.fromEntries(LEXICON_FIELDS.map((l, i) => [l, `${stamp} ${i + 1}`]));
      await saveLexicon(trial);
      await page.reload({ waitUntil: "networkidle" });
      const after = await readLexicon();
      for (const l of LEXICON_FIELDS) check(after[l] === trial[l], `"${l}" reads back "${after[l]}" after reload`);
      await r.undoNow();
      await page.reload({ waitUntil: "networkidle" });
      const restored = await readLexicon();
      for (const l of LEXICON_FIELDS) check(restored[l] === before[l], `"${l}" was not put back`);
      return "3 answers saved, read back and put back";
    } },
    { name: "account: market add and remove", run: async () => {
      await go("/account");
      const title = `${stamp} listing`;
      await market().getByRole("button", { name: "Add a listing" }).click();
      const form = market().getByRole("form", { name: "New listing" });
      await form.getByLabel("Title", { exact: true }).fill(title);
      await form.getByRole("button", { name: "Save listing" }).click();
      r.undo("market listing", () => removeListing(title));
      await market().getByRole("list", { name: "Your listings" }).getByRole("listitem").filter({ hasText: title }).waitFor();
      await page.reload({ waitUntil: "networkidle" });
      await market().getByRole("list", { name: "Your listings" }).getByRole("listitem").filter({ hasText: title }).waitFor();
      await r.undoNow();
      await page.reload({ waitUntil: "networkidle" });
      await marketLoaded();
      check(await market().getByText(title).count() === 0, "The listing is still there after Remove");
    } },
    { name: "account: weekly question", run: async () => {
      const week = page.getByRole("region", { name: "This week’s question" });
      await week.waitFor();
      if (await week.getByText("No question this week").count()) return "no question this week";
      return `"${(await week.getByRole("heading", { level: 3 }).innerText()).trim()}"`;
    } },
    { name: "account: directory card", run: async () => {
      await page.getByRole("button", { name: "View directory card" }).first().click();
      const dialog = page.getByRole("dialog", { name });
      await dialog.waitFor();
      await turn(dialog);
      await dialog.getByRole("button", { name: "Close your directory card" }).click();
      await dialog.waitFor({ state: "hidden" });
    } },
    { name: "directory: cards turn", run: async () => {
      await go("/directory");
      const list = page.getByRole("list", { name: /^Members, page/ });
      await list.waitFor();
      const others = list.getByRole("listitem").filter({ hasNot: page.getByRole("article", { name, exact: true }) });
      const scope = (await others.count()) ? others.first() : list.getByRole("listitem").first();
      const who = await turn(scope);
      const link = scope.getByRole("link", { name: /^Learn more about / });
      profilePath = new URL((await link.getAttribute("href")) ?? "", base).pathname;
      return `turned ${who}'s card`;
    } },
    { name: "profile: tabs", run: async () => {
      check(profilePath.startsWith("/members/"), `No profile link on the directory card (${profilePath})`);
      await go(profilePath);
      const tabs = page.getByRole("tablist", { name: /pages$/ }).getByRole("tab");
      const names = (await tabs.allTextContents()).map((t) => t.trim());
      check(names.length > 0, "The profile shows no tabs");
      for (const [i, t] of names.entries()) {
        await tabs.nth(i).click();
        check(await tabs.nth(i).getAttribute("aria-selected") === "true", `Tab ${t} did not open`);
        await page.getByRole("tabpanel", { name: t, exact: true }).waitFor();
      }
      return names.join(", ");
    } },
    { name: "profile: share", run: async () => {
      await page.getByRole("button", { name: "Share", exact: true }).first().click();
      const dialog = page.getByRole("dialog", { name: /^Share .* profile$/ });
      await dialog.waitFor();
      const link = await dialog.getByLabel("Profile link").inputValue();
      const expected = new URL(profilePath, site).href;
      check(link === expected, `The profile link reads ${link}, expected ${expected}`);
      await dialog.getByRole("img", { name: `QR code for ${link}` }).waitFor();
      await dialog.getByRole("button", { name: "Close" }).click();
      await dialog.waitFor({ state: "hidden" });
    } },
    { name: "sign out", run: async () => {
      await go("/account");
      await page.getByRole("button", { name: /account menu$/ }).click();
      await page.getByRole("navigation", { name: "My account" }).getByRole("button", { name: "Sign out" }).click();
      await page.waitForURL((u) => u.pathname !== "/account");
      await go("/account");
      check(new URL(page.url()).pathname === "/auth", `After signing out /account opens ${new URL(page.url()).pathname}`);
    } },
  ];
}

async function main() {
  let c: Config;
  try { c = readConfig(process.env); } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
  }
  const startedAt = new Date();
  mkdirSync(c.outDir, { recursive: true });
  const r = new Runner(secretsOf(c));
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({ executablePath: c.chromium });
  let ok = false;
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: "America/New_York" });
    context.setDefaultTimeout(15_000);
    if (c.pin) await context.addCookies([{ name: c.pin.name, value: c.pin.value, url: c.base.origin, secure: c.base.protocol === "https:", httpOnly: true, sameSite: "Lax" }]);
    if (c.origin) await sendOrigin(context, c.base, c.origin);
    const page = await context.newPage();
    const shot = async (step: string, i: number) => {
      const file = `${String(i + 1).padStart(2, "0")}-${slug(step)}.png`;
      await page.screenshot({ path: join(c.outDir, file), fullPage: false });
      return file;
    };
    const steps = [...publicSteps(page, c.base), ...(c.member ? memberSteps(page, c.base, c.member, r, c.origin) : [])];
    ok = await r.run(steps, shot);
  } finally {
    await browser.close();
    writeFileSync(join(c.outDir, "results.json"), JSON.stringify(results(c, r, startedAt, ok), null, 2) + "\n");
  }
  const undoOk = r.undone.every((u) => u.ok);
  console.log(ok && undoOk ? `All ${r.steps.length} steps passed. Results in ${c.outDir}.` : `Stopped. Results in ${c.outDir}/results.json.`);
  process.exit(ok && undoOk ? 0 : 1);
}

/** A local build answers only its APP_URL's Origin; this sends it on the app's own requests (local tries only). */
async function sendOrigin(context: BrowserContext, base: URL, origin: string) {
  await context.route((u) => u.origin === base.origin, async (route) => {
    const req = route.request();
    if (req.isNavigationRequest() || (req.method() === "GET" && !/_serverFn|\/api\//.test(req.url()))) return route.continue();
    await route.fulfill({ response: await route.fetch({ headers: { ...req.headers(), origin } }) });
  });
}

/** Whether this file is the one node was asked to run (not imported by the tests), from any path, spaces and links included. */
const isMain = () => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) await main();
