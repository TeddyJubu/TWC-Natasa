// docs/STRIPE-SETUP.md is the owner's guide to the club's Stripe account (SYE-88): its prices, coupon, webhook and
// portal must be what the code expects, so a change to one without the other fails here.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STRIPE_VERSION } from "@/server/stripe.server";
import { FIRST_YEAR_COUPON, FIRST_YEAR_COUPON_CENTS, PLAN_KEYS, PLANS } from "./plans";
import { isOneOffEvent } from "@/features/one-off/one-off.server";
import { ALERT_EVENTS, ONE_OFF_EVENTS, PORTAL_RETURN_PATH, WEBHOOK_EVENTS, WEBHOOK_PATH } from "./stripe-account";
import { SYNCED } from "./webhook.server";

const doc = readFileSync("docs/STRIPE-SETUP.md", "utf8");
const section = (heading: string) => {
  const start = doc.indexOf(`\n## ${heading}`);
  expect(start, heading).toBeGreaterThan(-1);
  const end = doc.indexOf("\n## ", start + 1);
  return doc.slice(start, end < 0 ? undefined : end);
};
const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const PRODUCT = { member: "Member", business: "Business", nonprofit: "Nonprofit" } as const;

describe("docs/STRIPE-SETUP.md", () => {
  it("lists every plan's price at its amount and interval, and nothing else", () => {
    const rows = [...section("2. Products and prices").matchAll(/^\| ([^|]+?) \| (\$[\d.]+) \| `(\w+)` \| (\w+) \|$/gm)]
      .map(([, product, amount, key, every]) => ({ product, amount, key, every }));
    expect(rows).toEqual(PLAN_KEYS.map((key) => {
      const plan = PLANS[key];
      return { product: `${plan.founderOnly ? "Founder " : ""}${PRODUCT[plan.tier as keyof typeof PRODUCT]}`, amount: dollars(plan.cents), key, every: plan.period };
    }));
  });

  it("gives the first-year coupon's id, amount off and duration", () => {
    const coupon = section("3. The first-year coupon");
    expect(coupon).toContain(`**ID:** \`${FIRST_YEAR_COUPON}\``);
    expect(coupon).toContain(`amount off **${dollars(FIRST_YEAR_COUPON_CENTS)}**`);
    expect(coupon).toContain("**Duration:** once");
  });

  it("lists exactly the webhook events the code acts on, with its address and API version", () => {
    const hook = section("5. The webhook endpoint");
    const listed = [...hook.matchAll(/^ {3}- `([\w.]+)`$/gm)].map((m) => m[1]);
    expect(listed).toEqual([...WEBHOOK_EVENTS]);
    expect(new Set(listed)).toEqual(new Set([...SYNCED, "setup_intent.succeeded", ...ONE_OFF_EVENTS, ...ALERT_EVENTS]));
    const ticket = { mode: "payment", metadata: { ticket: "t".repeat(16) } };
    const charge = { object: "charge", payment_intent: "pi_1" };
    const refund = { object: "refund", payment_intent: "pi_1" };
    for (const type of ONE_OFF_EVENTS) {
      const object = type === "charge.refunded" ? charge : type === "refund.failed" ? refund : ticket;
      expect(isOneOffEvent({ id: "evt_1", type, data: { object } } as Parameters<typeof isOneOffEvent>[0]), type).toBe(true);
    }
    expect(hook).toContain(`followed by \`${WEBHOOK_PATH}\``);
    expect(hook).toContain(`**API version:** \`${STRIPE_VERSION}\``);
    expect(readFileSync("src/routeTree.gen.ts", "utf8")).toContain(`'${WEBHOOK_PATH}'`);
  });

  it("ends a subscription whose retries all failed, which is what lets past_due keep her tier until then", () => {
    const billing = section("6. Billing settings and Stripe's own emails");
    expect(billing).toMatch(/\*\*If all\s+retries for a payment fail\*\* to \*\*Cancel the subscription\*\*/);
    expect(billing).toMatch(/\*\*Smart Retries\*\* on/);
  });

  it("returns the portal to her billing page, with cancelling and switching plans off", () => {
    const portal = section("4. The customer portal");
    expect(portal).toContain(`followed by \`${PORTAL_RETURN_PATH}\``);
    expect(portal).toMatch(/\*\*Cancellations:\*\* off/);
    expect(portal).toMatch(/\*\*Subscriptions\*\* \(switching plans\) and \*\*pausing:\*\* off/);
  });

  it("names the server settings the code reads", () => {
    const names = [...section("9. Handing the values over").matchAll(/`([A-Z][A-Z_]+)`/g)].map((m) => m[1]);
    const stripe = (...rest: string[]) => ["MEMBERSHIP", "STRIPE", ...rest].join("_");
    expect(names).toEqual([stripe("SECRET", "KEY"), stripe("WEBHOOK", "SECRET"), "APP_URL", "PAYMENTS_ENABLED", stripe("CONTRACT", "KEY")]);
    const code = readFileSync("src/server/secret.ts", "utf8") + readFileSync("scripts/stripe-contract.ts", "utf8");
    for (const name of names) expect(code, name).toContain(name);
  });

  it("gives every address on the site's one host, the apex since the move; new.* only as the old address the script is told about (TWCN-22)", () => {
    const origins = [...doc.matchAll(/(?<!APP_OLD_URLS=)https:\/\/([a-z.]*thewomenscollective\.club)/g)].map((m) => m[1]);
    expect(doc).toContain("APP_OLD_URLS=https://new.thewomenscollective.club");
    expect(origins.length).toBeGreaterThan(2);
    expect(new Set(origins)).toEqual(new Set(["thewomenscollective.club"]));
  });
});
