// The price a member's subscription was made at (SYE-77): stored from Stripe's subscription item at the start and on
// each sync, kept when a sync names none, and read back for her billing page and the admin's Details, never from PLANS.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeStripe, type FakeStripe } from "../../../e2e/fake-stripe";
import { openDb, type DB } from "@/server/db";
import { createCustomer, createSetupCheckout, createSubscription, retrieveCheckout, type StripeSubscription } from "@/server/stripe.server";
import { PLANS } from "./plans";
import { formatAmount, formatPrice, itemPrice } from "./price";
import { subscriptionPrice } from "./price.server";
import { applySubscription } from "./sync.server";

const KEY = ["MEMBERSHIP", "STRIPE", "SECRET", "KEY"].join("_");
const ROSA = "00000000-0000-4000-8000-000000000001";
const AT = "2026-01-01T00:00:00.000Z";
const NOW = Date.parse("2027-02-01T12:00:00Z");

let db: DB;
let fake: FakeStripe;
const one = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);

beforeEach(async () => {
  fake = await startFakeStripe({ now: () => NOW });
  for (const [name, value] of Object.entries({ PAYMENTS_ENABLED: "true", [KEY]: fake.key, MEMBERSHIP_STRIPE_API_URL: fake.origin })) vi.stubEnv(name, value);
  db = openDb(":memory:");
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', 'rosa@x.test', 1, ?, ?)`, ROSA, AT, AT);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fake.stop();
});

/** A subscription started on the fake, as B4's start does: the claim row, then Stripe, then applySubscription. */
async function started(price: string) {
  const customer = await createCustomer({ email: "rosa@x.test", metadata: {} }, "customer:1");
  if (!customer.ok) throw new Error(customer.code);
  const session = await createSetupCheckout({ customer: customer.data.id, successUrl: "https://club.test/ok", cancelUrl: "https://club.test/no", metadata: {} }, "setup:1");
  if (!session.ok) throw new Error(session.code);
  fake.complete(session.data.id, {});
  const read = await retrieveCheckout(session.data.id);
  const pm = read.ok && typeof read.data.setup_intent === "object" ? read.data.setup_intent!.payment_method! : "";
  const claim = one<{ id: number }>(`insert into subscriptions (user_id, stripe_customer_id, plan, status, claimed_at, created_at, updated_at)
    values (?, ?, 'member_yearly', 'starting', ?, ?, ?) returning id`, ROSA, customer.data.id, NOW, NOW, NOW).id;
  const sub = await createSubscription({ customer: customer.data.id, paymentMethod: pm, priceId: price, metadata: { claim: String(claim) } }, `start:${claim}`);
  if (!sub.ok) throw new Error(sub.code);
  return sub.data;
}

describe("the subscription's price", () => {
  it("is stored from Stripe's item when the start applies it, and read back for her", async () => {
    const sub = await started("price_member_yearly");
    applySubscription(db, sub, NOW);
    expect(one("select price_cents, currency from subscriptions")).toEqual({ price_cents: PLANS.member_yearly.cents, currency: "usd" });
    expect(subscriptionPrice(db, ROSA)).toEqual({ plan: "member_yearly", period: "year", status: "active", cents: PLANS.member_yearly.cents, currency: "usd" });
  });

  it("stays what her Stripe price says after the club's price changes, and a sync naming none keeps it", async () => {
    const sub = await started("price_member_yearly");
    const old = (over: Partial<StripeSubscription["items"]["data"][0]>): StripeSubscription => ({ ...sub, items: { data: [{ ...sub.items.data[0], ...over }] } });
    applySubscription(db, old({ price: { ...sub.items.data[0].price, unit_amount: 20_000 } }), NOW);
    expect(subscriptionPrice(db, ROSA)).toMatchObject({ plan: "member_yearly", cents: 20_000 });
    applySubscription(db, old({ price: { id: "price_x", lookup_key: "member_yearly" } }), NOW);
    expect(subscriptionPrice(db, ROSA)).toMatchObject({ cents: 20_000, currency: "usd" });
    applySubscription(db, old({ quantity: 2, price: { ...sub.items.data[0].price, unit_amount: 20_000, currency: "EUR" } }), NOW);
    expect(subscriptionPrice(db, ROSA)).toMatchObject({ cents: 40_000, currency: "eur" });
  });

  it("is her live subscription's, else her newest, and none when nothing is stored", () => {
    expect(subscriptionPrice(db, ROSA)).toBeNull();
    const add = (status: string, cents: number | null) => run(`insert into subscriptions (user_id, stripe_subscription_id, stripe_customer_id, plan, status, price_cents, currency, created_at, updated_at)
      values (?, ?, 'cus_1', 'member_monthly', ?, ?, ?, 0, 0)`, ROSA, `sub_${status}`, status, cents, cents === null ? null : "usd");
    add("canceled", 2_000);
    expect(subscriptionPrice(db, ROSA)).toMatchObject({ status: "canceled", cents: 2_000, period: "month" });
    add("active", 2_500);
    add("incomplete_expired", 9_900);
    expect(subscriptionPrice(db, ROSA)).toMatchObject({ status: "active", cents: 2_500 });
    run("update subscriptions set price_cents = null, currency = null where status = 'active'");
    expect(subscriptionPrice(db, ROSA)).toBeNull();
  });

  it("is refused by the database when it isn't an amount or a currency", () => {
    const add = (cents: number, currency: string) => () => run(`insert into subscriptions (user_id, stripe_subscription_id, stripe_customer_id, plan, status, price_cents, currency, created_at, updated_at)
      values (?, 'sub_x', 'cus_1', 'member_monthly', 'canceled', ?, ?, 0, 0)`, ROSA, cents, currency);
    expect(add(-1, "usd")).toThrow(/CHECK/);
    expect(add(100, "USD")).toThrow(/CHECK/);
    expect(add(100, "us")).toThrow(/CHECK/);
  });

  it("reads Stripe's item and formats it", () => {
    expect(itemPrice({ quantity: 1, price: { unit_amount: 25_000, currency: "usd" } })).toEqual({ cents: 25_000, currency: "usd" });
    expect(itemPrice({ price: { unit_amount: 2_950, currency: "USD" } })).toEqual({ cents: 2_950, currency: "usd" });
    for (const bad of [undefined, { price: {} }, { price: { unit_amount: null, currency: "usd" } }, { price: { unit_amount: 1.5, currency: "usd" } },
      { price: { unit_amount: 100, currency: "dollars" } }, { quantity: 0, price: { unit_amount: 100, currency: "usd" } }]) expect(itemPrice(bad)).toBeNull();
    expect(formatAmount(25_000, "usd")).toBe("$250");
    expect(formatAmount(2_950, "usd")).toBe("$29.50");
    expect(formatAmount(2_950, "eur")).toBe("29.50 EUR");
    expect(formatPrice({ cents: 25_000, currency: "usd", period: "year" })).toBe("$250 a year");
  });
});
