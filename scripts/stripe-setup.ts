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
 * Endpoints (or the account's secret key), used once and then deleted. A live key needs `--live`. The statement
 * descriptor, which only the Dashboard sets, is checked against `--descriptor` (default TWC CLUB, at most 10 characters).
 */
import { closeSync, mkdirSync, openSync, rmSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, relative, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { DEFAULT_DESCRIPTOR, DESCRIPTOR_MAX } from "../src/features/billing/stripe-account";
import { applyStripeSetup, BY_HAND_NOTES, descriptorProblem, planStripeSetup, type SetupStep } from "../src/features/billing/stripe-setup.server";

// The lookups that find nothing (a product or coupon not made yet) would each log a failed request: every outcome is a
// row below instead.
console.warn = () => {};

const args = process.argv.slice(2);
const known = new Set(["--dry-run", "--live", "--secret-file", "--descriptor"]);
const valued = new Set(["--secret-file", "--descriptor"]);
const fail = (message: string): never => {
  console.error(message);
  process.exit(2);
};
for (const [i, arg] of args.entries()) if (!known.has(arg) && !valued.has(args[i - 1])) fail(`Unknown argument ${arg}. Use --dry-run, --live, --secret-file <path> and --descriptor <text>.`);
const dryRun = args.includes("--dry-run");
const live = args.includes("--live");
const secretArg = args.includes("--secret-file") ? args[args.indexOf("--secret-file") + 1] : undefined;
if (args.includes("--secret-file") && !secretArg) fail("--secret-file needs a path.");
const descriptor = args.includes("--descriptor") ? args[args.indexOf("--descriptor") + 1]?.trim() ?? "" : DEFAULT_DESCRIPTOR;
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
if (origin.host === "thewomenscollective.club") fail("APP_URL is the apex, which answers with a redirect Stripe won't follow: use the app's own host.");

const row = (s: SetupStep, width: number) => `${(s.action === "conflict" || s.action === "error" ? s.action.toUpperCase() : s.action).padEnd(8)}  ${s.what.padEnd(width)}  ${s.detail}`;
const show = (steps: SetupStep[]) => {
  const width = Math.max(...steps.map((s) => s.what.length));
  for (const s of steps) console.log(row(s, width));
};
const notes = () => console.log(`\nStill in the Dashboard, which the API can't set:\n${BY_HAND_NOTES.map((n) => `  - ${n}`).join("\n")}`);

console.log(`Stripe setup for ${origin.origin} (${mode === "live" ? "LIVE" : "sandbox"})${dryRun ? ", dry run" : ""}\n`);
const plan = await planStripeSetup(key!, origin.origin, process.env.MEMBERSHIP_STRIPE_API_URL, descriptor);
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
  const repo = resolve(import.meta.dirname, "..");
  if (!relative(repo, secretPath).startsWith("..")) fail("\n--secret-file must be outside the repository, so the secret is never committed.");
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

const after = await planStripeSetup(key!, origin.origin, process.env.MEMBERSHIP_STRIPE_API_URL, descriptor);
const left = after.filter((s) => s.action !== "ok" && !s.optional);
const reminders = after.filter((s) => s.action !== "ok" && s.optional);
if (left.length) {
  console.log("\nStill not as the guide says:");
  show(left);
} else {
  console.log(`\nThe account is set up: all ${after.length - reminders.length} checks match the guide.`);
}
if (reminders.length) {
  console.log("\nStill to do in the Dashboard:");
  show(reminders);
}
notes();
process.exit(left.length ? 1 : 0);
