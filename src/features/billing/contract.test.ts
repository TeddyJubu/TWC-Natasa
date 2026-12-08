// The contract check of the club's Stripe account (SYE-88), against the stand-in set up as docs/STRIPE-SETUP.md says.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startFakeStripe, type FakeStripe } from "../../../e2e/fake-stripe";
import { checkStripeAccount } from "./contract.server";
import { PLAN_KEYS } from "./plans";
import { WEBHOOK_EVENTS } from "./stripe-account";

const CONTRACT = ["MEMBERSHIP", "STRIPE", "CONTRACT", "KEY"].join("_");
const SITE = "https://club.test";
let fake: FakeStripe;
const failed = async () => (await checkStripeAccount(fake.key, SITE, fake.origin)).filter((r) => !r.ok).map((r) => `${r.check}: ${r.detail}`);

beforeEach(async () => { fake = await startFakeStripe({ site: SITE }); });
afterEach(() => fake.stop());

describe("checkStripeAccount", () => {
  it("passes an account set up as the guide says, one row per check", async () => {
    const rows = await checkStripeAccount(fake.key, `${SITE}/`, fake.origin);
    expect(rows.map((r) => r.check)).toEqual(["key", ...PLAN_KEYS.map((p) => `price ${p}`), "coupon first_year_2027", "webhook endpoint", "customer portal", "statement descriptor"]);
    expect(rows.filter((r) => !r.ok)).toEqual([]);
    expect(rows.find((r) => r.check === "price member_yearly")?.detail).toBe("$250 a year");
  });

  it("fails a price at the wrong amount, interval or plan, or missing", async () => {
    Object.assign(fake.objects.get("price_member_monthly")!, { unit_amount: 2000 });
    Object.assign(fake.objects.get("price_business_yearly")!, { recurring: { interval: "month", usage_type: "licensed" }, metadata: {} });
    fake.objects.delete("price_nonprofit_yearly");
    Object.assign(fake.objects.get("price_member_yearly")!, { recurring: { interval: "year", usage_type: "metered" } });
    Object.assign(fake.objects.get("price_founder_business_yearly")!, { transform_quantity: { divide_by: 2, round: "down" } });
    expect(await failed()).toEqual([
      "price member_monthly: amount $20, should be $25",
      "price member_yearly: usage type metered, should be licensed (a flat fee, not metered)",
      "price business_yearly: interval 1 month, should be every year; metadata.plan is missing, should be business_yearly",
      "price nonprofit_yearly: no active price has this lookup key",
      "price founder_business_yearly: transforms its quantity, so the amount billed isn't the price",
    ]);
  });

  it("fails a webhook missing an event, on another version or address, and a portal that can cancel", async () => {
    const hook = fake.objects.get("we_club")!;
    Object.assign(hook, { enabled_events: [...(hook.enabled_events as string[]).filter((e) => e !== "invoice.payment_action_required"), "charge.succeeded"], api_version: "2025-09-30.clover" });
    const portal = fake.objects.get("bpc_club")!;
    Object.assign(portal, { features: { ...(portal.features as object), customer_update: { enabled: true }, subscription_cancel: { enabled: true } }, default_return_url: `${SITE}/account` });
    expect(await failed()).toEqual([
      "webhook endpoint: missing events: invoice.payment_action_required; events not in the guide: charge.succeeded; API version 2025-09-30.clover, should be 2025-02-24.acacia",
      `customer portal: customer information editing should be off; cancellation should be off (ours enforces the minimum); return URL ${SITE}/account, should be ${SITE}/account/billing`,
    ]);
    expect(await checkStripeAccount(fake.key, "https://elsewhere.test", fake.origin).then((r) => r.find((x) => x.check === "webhook endpoint")?.detail))
      .toBe("none sends to https://elsewhere.test/api/stripe/webhook");
  });

  it("sees pausing turned on in the portal, which only exists at a newer API version than the site's", async () => {
    const portal = fake.objects.get("bpc_club")!;
    Object.assign(portal, { features: { ...(portal.features as object), subscription_pause: { enabled: true } } });
    expect(await failed()).toEqual(["customer portal: pausing should be off"]);
  });

  it("fails a product with no statement descriptor, or one a trial's end would cut; the account's own is never looked at", async () => {
    Object.assign(fake.objects.get("twc_business")!, { statement_descriptor: "WOMENS COLLECTIVE" });
    Object.assign(fake.objects.get("twc_nonprofit")!, { statement_descriptor: null });
    fake.objects.delete("acct_club");
    expect(await failed()).toEqual([
      'statement descriptor: twc_business: "WOMENS COLLECTIVE" is 17 characters: a charge that ends a free trial keeps only 10; twc_nonprofit has none, so her statement shows the account\'s',
    ]);
  });

  it("passes in an account another business shares, looking only at the club's objects (TWCN-18)", async () => {
    await fake.stop();
    fake = await startFakeStripe({ site: SITE, others: true });
    const rows = await checkStripeAccount(fake.key, SITE, fake.origin);
    expect(rows.filter((r) => !r.ok)).toEqual([]);
    expect(rows.find((r) => r.check === "customer portal")?.detail).toBe("card and invoices only");
    // The account's default allows cancelling; it is the other business's, and the site never uses it.
    expect(fake.objects.get("bpc_default")).toMatchObject({ is_default: true, features: expect.objectContaining({ subscription_cancel: { enabled: true } }) });
    delete (fake.objects.get("bpc_club")!.metadata as Record<string, string>).twc;
    expect(await failed()).toEqual(["customer portal: none is marked as the club's (twc=club): run scripts/stripe-setup.ts"]);
  });

  it("fails two webhook endpoints sending to the site", async () => {
    fake.objects.set("we_twin", { ...fake.objects.get("we_club")!, id: "we_twin" });
    expect(await failed()).toEqual(["webhook endpoint: 2 endpoints send to it, so each event would arrive more than once"]);
  });

  it("fails a webhook sending every event, and a coupon limited to some products, a number of uses or a date", async () => {
    Object.assign(fake.objects.get("we_club")!, { enabled_events: ["*"] });
    Object.assign(fake.objects.get("first_year_2027")!, { applies_to: { products: ["prod_business"] }, max_redemptions: 50, redeem_by: 1_800_000_000 });
    expect(await failed()).toEqual([
      "coupon first_year_2027: limited to some products, should apply to any; has a redemption limit, should have none; has an end date, should have none",
      `webhook endpoint: missing events: ${WEBHOOK_EVENTS.join(", ")}; events not in the guide: *`,
    ]);
  });

  it("fails a secret key and a coupon that isn't there, and reports a key Stripe refuses", async () => {
    fake.objects.delete("first_year_2027");
    const rows = await checkStripeAccount("sk_test_x", SITE, fake.origin);
    expect(rows[0]).toEqual({ check: "key", ok: false, detail: "not a restricted key (rk_…): use a restricted key, never the secret key" });
    expect(rows.every((r) => !r.ok)).toBe(true);
    expect(rows.find((r) => r.check === "price member_monthly")?.detail).toBe("couldn't read prices (auth)");
  });
});

describe("scripts/stripe-contract.ts", () => {
  const run = (extra: Record<string, string>, args: string[] = []) => promisify(execFile)("bun", ["scripts/stripe-contract.ts", ...args], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, MEMBERSHIP_STRIPE_API_URL: fake.origin, ...extra },
  }).then(({ stdout }) => ({ code: 0, out: stdout }), (e: { code: number; stdout: string; stderr: string }) => ({ code: e.code, out: e.stdout + e.stderr }));

  it("prints a pass/fail line per check and exits 1 on a failure, never printing the key", async () => {
    const pass = await run({ [CONTRACT]: fake.key, APP_URL: SITE });
    expect(pass.code).toBe(0);
    expect(pass.out).toMatch(/^PASS {2}key {2,}restricted, test$/m);
    expect(pass.out).toContain("All 12 checks passed.");
    expect(pass.out).not.toContain(fake.key);
    fake.objects.delete("price_member_yearly");
    const fail = await run({ [CONTRACT]: fake.key, APP_URL: SITE });
    expect(fail.code).toBe(1);
    expect(fail.out).toMatch(/^FAIL {2}price member_yearly +no active price has this lookup key$/m);
    expect(fail.out).toContain("1 of 12 checks failed.");
  });

  it("refuses to run without a key or the site, and a live key without --live, calling nothing", async () => {
    expect(await run({ APP_URL: SITE })).toMatchObject({ code: 2 });
    expect(await run({ [CONTRACT]: fake.key })).toMatchObject({ code: 2 });
    expect(await run({ [CONTRACT]: "rk_live_x", APP_URL: SITE })).toEqual({ code: 2, out: "That's a live key: pass --live to check the live account.\n" });
    expect(fake.events).toEqual([]);
  });
});
