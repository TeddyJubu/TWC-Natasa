// The pure parts of scripts/live-check.ts (SYE-74): its settings, what it expects to see, and the step runner with its
// undo and redaction. Kept apart from the browser steps so the unit tests (src/app/live-check.test.tsx) load no
// Playwright.
import ICAL from "ical.js";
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

/** A zip the lookup must place, and where (src/app/live-check.test.tsx holds it to zip-constellations.json). */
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
 * Runs steps in order and stops at the first that throws. Undo actions registered with `undo` run newest first: when a
 * step calls `undoNow`, else after a failure or at the end, so whatever the walk changed is put back.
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

/**
 * A call's link, as people paste one: a provider's meeting address with its path (a Zoom /j/, a Meet code, a Teams
 * meetup), never just the provider's name in a sentence. None may be in the public feed: a visitor reads "Online".
 */
const CALL_LINK = /(?:zoom\.(?:us|com)\/(?:j|my|w|s|wc)\/|meet\.google\.com\/[a-z]{3}-|teams\.microsoft\.com\/l\/meetup-join|teams\.live\.com\/meet|webex\.com\/(?:meet|join)|whereby\.com\/[\w-]|meet\.jit\.si\/[\w-])/i;

/**
 * /calendar.ics as a subscribed calendar app reads it (SYE-89), by a real iCalendar parser (ical.js): one calendar,
 * each event once by its UID, a start before its end, its link on the site's own events pages, a cancelled one's title
 * starting "Cancelled: " (a scheduled one's own title may say anything), and no call's link in its place or its
 * description (naming a provider in passing is fine). Returns a one-line summary; throws the first thing that is wrong.
 */
export function checkCalendarFeed(text: string, site: string): string {
  let calendar: ICAL.Component;
  try { calendar = new ICAL.Component(ICAL.parse(text)); } catch { throw new Error("The calendar feed doesn't parse as iCalendar."); }
  if (calendar.name !== "vcalendar") throw new Error("The calendar feed is not a VCALENDAR.");
  const seen = new Set<string>();
  let cancelled = 0;
  const events = calendar.getAllSubcomponents("vevent");
  for (const component of events) {
    const e = new ICAL.Event(component);
    if (!e.uid?.endsWith("@thewomenscollective.club")) throw new Error(`An event has the UID "${e.uid}".`);
    if (seen.has(e.uid)) throw new Error(`${e.uid} is in the feed twice.`);
    seen.add(e.uid);
    if (!e.startDate || !e.endDate || e.startDate.compare(e.endDate) >= 0) throw new Error(`${e.uid} doesn't start before it ends.`);
    const url = component.getFirstPropertyValue("url");
    if (typeof url !== "string" || !url.startsWith(`${site}/events/`)) throw new Error(`${e.uid} links to ${String(url)}, not this site's events.`);
    if (CALL_LINK.test(e.location ?? "")) throw new Error(`${e.uid}: the public calendar feed carries a call's link as its place.`);
    if (CALL_LINK.test(e.description ?? "")) throw new Error(`${e.uid}: the public calendar feed carries a call's link in its description.`);
    const off = component.getFirstPropertyValue("status") === "CANCELLED";
    if (off && !e.summary.startsWith("Cancelled: ")) throw new Error(`${e.uid} has STATUS:CANCELLED without a cancelled title.`);
    if (off) cancelled++;
  }
  return `${events.length} events${cancelled ? `, ${cancelled} cancelled` : ""}`;
}
