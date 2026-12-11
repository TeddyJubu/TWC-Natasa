/**
 * Sets up the club's Stripe account for the site in one command: docs/STRIPE-SETUP.md steps 2 to 6, through Stripe's
 * API (TWCN-18). It reads the account, prints what it will create or change, and with nothing in the way makes those
 * changes, then reads the account again to confirm. Safe to run again: what is already right is left alone. It never
 * prints a key or a signing secret; the webhook endpoint's secret, which Stripe shows only when it makes the endpoint,
 * goes into the file --secret-file names (made with owner-only permissions, never inside the repository).
 *
 *   MEMBERSHIP_STRIPE_SETUP_KEY=<sandbox key> APP_URL=https://<the sandbox run's address> bun run scripts/stripe-setup.ts --dry-run
 *   MEMBERSHIP_STRIPE_SETUP_KEY=<sandbox key> APP_URL=https://<the sandbox run's address> bun run scripts/stripe-setup.ts --secret-file ~/twc-webhook-secret
 *
 * MEMBERSHIP_STRIPE_SETUP_KEY is a restricted key with Write on Products, Prices, Coupons, Customer portal and Webhook
 * Endpoints (or the account's secret key), used once and then deleted. A live key needs `--live`. The club's products
 * carry the statement descriptor `--descriptor` (default TWC CLUB, at most 10 characters); the account's own is left as
 * it is. The account may be shared with another business: only the club's objects are written, and the run lists what
 * else it saw and left alone.
 */
import { closeSync, existsSync, mkdirSync, openSync, realpathSync, rmSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { DEFAULT_DESCRIPTOR, DESCRIPTOR_MAX } from "../src/features/billing/stripe-account";
import { applyStripeSetup, BY_HAND_NOTES, descriptorProblem, planStripeSetup, type SetupStep } from "../src/features/billing/stripe-setup.server";

// The lookups that find nothing (a product or coupon not made yet) would each log a failed request: every outcome is a
// row below instead.
console.warn = () => {};

const fail = (message: string): never => {
  console.error(message);
  process.exit(2);
};
// Each argument read once, in order: a value is never also read as a flag (`--descriptor --live` is refused).
const flags = new Set<string>();
const values = new Map<string, string>();
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--dry-run" || arg === "--live") flags.add(arg);
  else if (arg === "--secret-file" || arg === "--descriptor") {
    const value = args[++i];
    if (value === undefined || value.startsWith("--")) fail(`${arg} needs a value.`);
    values.set(arg, value);
  } else fail(`Unknown argument ${arg}. Use --dry-run, --live, --secret-file <path> and --descriptor <text>.`);
}
const dryRun = flags.has("--dry-run");
const live = flags.has("--live");
const secretArg = values.get("--secret-file");
const descriptor = values.get("--descriptor")?.trim() ?? DEFAULT_DESCRIPTOR;
const badDescriptor = descriptorProblem(descriptor);
if (badDescriptor) fail(`--descriptor ${badDescriptor}: a charge that ends a free trial keeps only its first ${DESCRIPTOR_MAX}.`);

const key = process.env.MEMBERSHIP_STRIPE_SETUP_KEY?.trim();
const site = process.env.APP_URL?.trim();
if (!key || !site) fail("Set MEMBERSHIP_STRIPE_SETUP_KEY (a restricted key that may write the account's setup) and APP_URL (the site the account serves).");
const mode = /^(?:sk|rk)_live_/.test(key!) ? "live" : /^(?:sk|rk)_test_/.test(key!) ? "test" : fail("That isn't a secret or restricted key (sk_… or rk_…).");
if (mode === "live" && !live) fail("That's a live key: pass --live to set up the live account.");
if (mode === "test" && live) fail("--live was given with a test key.");
let origin: URL;
try { origin = new URL(site!); } catch { origin = fail("APP_URL isn't an address."); }
if (origin.protocol !== "https:") fail("APP_URL must be an https address: Stripe sends the webhook only to one.");
// The site's old addresses (the server's APP_OLD_URLS): an endpoint at one of them is the site's, to be moved, not doubled.
const oldSites = (process.env.APP_OLD_URLS ?? "").split(/[\s,]+/).filter(Boolean);

/** A path with its nearest existing folder's links followed: where a file made there would really be. */
const real = (path: string): string => (existsSync(path) ? realpathSync(path) : dirname(path) === path ? path : join(real(dirname(path)), basename(path)));

const row = (s: SetupStep, width: number) => `${(s.action === "conflict" || s.action === "error" ? s.action.toUpperCase() : s.action).padEnd(8)}  ${s.what.padEnd(width)}  ${s.detail}`;
const show = (steps: SetupStep[]) => {
  const width = Math.max(...steps.map((s) => s.what.length));
  for (const s of steps) console.log(row(s, width));
};
const notes = () => console.log(`\nStill in the Dashboard, which the API can't set:\n${BY_HAND_NOTES.map((n) => `  - ${n}`).join("\n")}`);

console.log(`Stripe setup for ${origin.origin} (${mode === "live" ? "LIVE" : "sandbox"})${dryRun ? ", dry run" : ""}\n`);
const plan = await planStripeSetup(key!, origin.origin, process.env.MEMBERSHIP_STRIPE_API_URL, descriptor, oldSites);
show(plan);
const conflicts = plan.filter((s) => s.action === "conflict").length;
const unread = plan.filter((s) => s.action === "error").length;
const blocked = plan.some((s) => s.action === "by hand" && !s.optional);
const writes = plan.filter((s) => s.run);

if (dryRun) {
  console.log(`\nDry run: nothing was changed. ${writes.length} change${writes.length === 1 ? "" : "s"} to make${conflicts ? `, ${conflicts} conflict${conflicts === 1 ? "" : "s"} to fix by hand first` : ""}.`);
  notes();
  process.exit(conflicts || unread || blocked ? 1 : 0);
}
if (unread) {
  console.log("\nNothing was changed: part of the account couldn't be read (the ERROR lines). Run this again.");
  process.exit(1);
}
if (conflicts) {
  console.log(`\nNothing was changed: fix the ${conflicts} conflict${conflicts === 1 ? "" : "s"} above in the Dashboard, then run this again.`);
  process.exit(1);
}

// The signing secret's file is made before anything is sent, so a secret Stripe shows once is never lost to a bad path.
let secretFd: number | undefined;
let secretPath: string | undefined;
if (plan.some((s) => s.makesSecret)) {
  if (!secretArg) fail("\nThis run makes the webhook endpoint, whose signing secret Stripe shows only once: pass --secret-file <path> to keep it.");
  secretPath = resolve(secretArg!.replace(/^~(?=\/|$)/, homedir()));
  // Compared as the disk has them, links followed, so a linked folder can't put the secret inside the checkout.
  const repo = realpathSync(resolve(import.meta.dirname, ".."));
  if (!relative(repo, real(secretPath)).startsWith("..")) fail("\n--secret-file must be outside the repository, so the secret is never committed.");
  try {
    mkdirSync(dirname(secretPath), { recursive: true, mode: 0o700 });
    secretFd = openSync(secretPath, "wx", 0o600);
  } catch (error) {
    fail(`\nCouldn't make --secret-file (${(error as NodeJS.ErrnoException).code ?? "error"}): it must be a new file.`);
  }
}

console.log("");
let wroteSecret = false;
const outcomes = await applyStripeSetup(plan, randomUUID(), (secret) => {
  writeSync(secretFd!, `${secret}\n`);
  wroteSecret = true;
});
if (secretFd !== undefined) {
  closeSync(secretFd);
  if (!wroteSecret) rmSync(secretPath!);
}
for (const o of outcomes) console.log(`${o.ok ? "done" : "FAILED"}  ${o.step.what}${o.ok ? "" : ` (${o.code}): nothing after it was sent; run this again`}`);
if (wroteSecret) console.log(`\nThe webhook's signing secret is in ${secretPath}: hand it over as step 9 says, then delete the file.`);

const after = await planStripeSetup(key!, origin.origin, process.env.MEMBERSHIP_STRIPE_API_URL, descriptor, oldSites);
const left = after.filter((s) => s.action !== "ok" && !s.optional);
const reminders = after.filter((s) => s.action !== "ok" && s.optional);
if (left.length) {
  console.log("\nStill not as the guide says:");
  show(left);
} else {
  console.log(`\nThe account is set up: all ${after.filter((s) => !s.info).length - reminders.length} checks match the guide.`);
}
if (reminders.length) {
  console.log("\nStill to do in the Dashboard:");
  show(reminders);
}
notes();
process.exit(left.length ? 1 : 0);
