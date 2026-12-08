/**
 * The contract check of the club's Stripe account against the code (SYE-88; docs/STRIPE-SETUP.md, "Check the account"):
 * the prices under their lookup keys, the first-year coupon, the webhook endpoint and the customer portal. It only
 * reads, prints one pass/fail line per check with no key, id of a customer or address, and exits 1 on any failure.
 *
 *   MEMBERSHIP_STRIPE_CONTRACT_KEY=<rk_test_ key> APP_URL=https://new.thewomenscollective.club bun run scripts/stripe-contract.ts
 *
 * MEMBERSHIP_STRIPE_CONTRACT_KEY is a restricted key with read access to Prices, Coupons, Webhook Endpoints and Customer portal
 * (a separate one from the app's, kept off the server). A live key (rk_live_…) needs `--live`.
 */
import { checkStripeAccount } from "../src/features/billing/contract.server";

const key = process.env.MEMBERSHIP_STRIPE_CONTRACT_KEY?.trim();
const site = process.env.APP_URL?.trim();
if (!key || !site) {
  console.error("Set MEMBERSHIP_STRIPE_CONTRACT_KEY (a restricted read-only key) and APP_URL (the site the account serves).");
  process.exit(2);
}
if (key.startsWith("rk_live_") && !process.argv.includes("--live")) {
  console.error("That's a live key: pass --live to check the live account.");
  process.exit(2);
}
const rows = await checkStripeAccount(key, site, process.env.MEMBERSHIP_STRIPE_API_URL);
const width = Math.max(...rows.map((r) => r.check.length));
for (const r of rows) console.log(`${r.remind ? "CHECK" : r.ok ? "PASS" : "FAIL"}  ${r.check.padEnd(width)}  ${r.detail}`);
const failed = rows.filter((r) => !r.ok).length;
const remind = rows.filter((r) => r.remind).length;
const made = rows.length - remind;
console.log(failed ? `\n${failed} of ${made} checks failed.` : `\nAll ${made} checks passed.`);
if (remind) console.log(`${remind} more to check by hand (CHECK above): this key can't read ${remind === 1 ? "it" : "them"}.`);
process.exit(failed ? 1 : 0);
