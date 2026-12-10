// The billing part of the daily sweep and the payment-failed email (membership payments slice B6): one renewal reminder
// per subscription and period end, however often the sweep runs, retired by a cancel; nothing while payments are off;
// Stripe events kept 90 days; one payment email per invoice, taken back once the invoice is paid.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stripeSignature } from "../../../e2e/fake-stripe";
import { openDb, type DB } from "@/server/db";
import { erasePerson } from "@/server/erase-person";
import { outboxCaps, runOutbox } from "@/server/outbox";
import type { StripeSubscription } from "@/server/stripe.server";
import { FOUNDING_TRIAL_END, PAID_FROM, PLANS, type PlanKey } from "./plans";
import { BILLING_EVENTS_DAYS, billingSweep, purgeBillingEvents, retireRenewal, sendRenewalReminders } from "./sweep.server";
import { applySubscription } from "./sync.server";
import { stripeWebhook } from "./webhook.server";

const [KEY, HOOK] = [["MEMBERSHIP", "STRIPE", "SECRET", "KEY"], ["MEMBERSHIP", "STRIPE", "WEBHOOK", "SECRET"]].map((p) => p.join("_"));
const SECRET = ["whsec", "sweeptest"].join("_");
const ROSA = "00000000-0000-4000-8000-000000000001";
const AT = "2026-01-01T00:00:00.000Z";
const DAY = 86_400_000;
const NOW = Date.parse("2027-06-01T12:00:00Z");
const ON = { PAYMENTS_ENABLED: "true", APP_URL: "https://club.test" };

let db: DB;
const one = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;
const all = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).all(...args).map((r) => ({ ...r }));
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const mail = () => all("select recipient, subject, body, topic from outbox where topic like 'renewal:%' order by id") as { recipient: string; subject: string; body: string; topic: string }[];

let n = 0;
function subscription(plan: PlanKey, status: string, { periodEnd = null, trialEnd = null, cancelAt = null, user, cents = PLANS[plan].cents }: { periodEnd?: number | null; trialEnd?: number | null; cancelAt?: number | null; user?: string | null; cents?: number | null } = {}) {
  n++;
  if (user === undefined) {
    user = `00000000-0000-4000-8000-${String(100 + n).padStart(12, "0")}`;
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, ?, ?)`, user, `m${n}@x.test`, AT, AT);
  }
  return one<{ id: number }>(`insert into subscriptions (user_id, stripe_subscription_id, stripe_customer_id, plan, status, current_period_end, trial_end, cancel_at, price_cents, currency, created_at, updated_at)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0) returning id`, user, `sub_${n}`, `cus_${n}`, plan, status, periodEnd, trialEnd, cancelAt, cents, cents === null ? null : "usd").id;
}

beforeEach(() => {
  n = 0;
  vi.stubEnv("APP_URL", "https://club.test");
  db = openDb(":memory:");
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', 'rosa@x.test', 1, ?, ?)`, ROSA, AT, AT);
  run("update profiles set status = 'approved', tier = 'member', tier_source = 'payment' where id = ?", ROSA);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("renewal reminders", () => {
  it("sends nothing while payments are off", () => {
    subscription("member_yearly", "active", { periodEnd: NOW + 10 * DAY });
    expect(sendRenewalReminders(db, NOW, {})).toBe(0);
    billingSweep(db, NOW, { PAYMENTS_ENABLED: "false" });
    expect(all("select * from billing_reminders")).toEqual([]);
    expect(all("select * from outbox")).toEqual([]);
  });

  it("sends one reminder 14 days out, whatever number of sweeps run, naming the date, the amount, cancelling and the refund rule", () => {
    const id = subscription("member_yearly", "active", { periodEnd: NOW + 14 * DAY, user: ROSA });
    expect(sendRenewalReminders(db, NOW, ON)).toBe(1);
    expect(sendRenewalReminders(db, NOW, ON)).toBe(0);
    expect(sendRenewalReminders(db, NOW + DAY, ON)).toBe(0);
    billingSweep(db, NOW + 2 * DAY, ON);
    const [m, ...more] = mail();
    expect(more).toEqual([]);
    expect(m).toMatchObject({ recipient: "rosa@x.test", topic: `renewal:${id}:${NOW + 14 * DAY}`, subject: "Your membership renews on June 15, 2027" });
    expect(m.body).toContain("Member membership renews on June 15, 2027: $250 is charged");
    expect(m.body).toContain("https://club.test/account/billing");
    expect(m.body).toContain("info@thewomenscollective.club");
    expect(m.body).toContain("refunded within 14 days");
    expect(m.body).not.toMatch(/visa|mastercard|amex|ending in|last ?4|expir/i);
    expect(all("select subscription_id, period_end, sent_at from billing_reminders")).toEqual([{ subscription_id: id, period_end: NOW + 14 * DAY, sent_at: NOW }]);
  });

  it("sends a renewal later in the day 14 days out today, so a daily sweep never gives less than 14 days' notice", () => {
    subscription("member_yearly", "active", { periodEnd: NOW + 14 * DAY + 20 * 3_600_000 });
    expect(sendRenewalReminders(db, NOW, ON)).toBe(1);
  });

  it("quotes the price her subscription was made at, never today's PLANS, and no amount when none is stored (SYE-77)", () => {
    subscription("member_yearly", "active", { periodEnd: NOW + 10 * DAY, cents: 20_000 });
    subscription("business_yearly", "active", { periodEnd: NOW + 10 * DAY, cents: null });
    expect(sendRenewalReminders(db, NOW, ON)).toBe(2);
    const [old, unknown] = mail();
    expect(old.body).toContain("Member membership renews on June 11, 2027: $200 is charged");
    expect(old.body).not.toContain("$250");
    expect(unknown.body).toContain("renews on June 11, 2027: your yearly price is charged");
    expect(unknown.body).not.toMatch(/\$\d/);
  });

  it("sends the next year's reminder for the next period end", () => {
    const id = subscription("business_yearly", "active", { periodEnd: NOW + 5 * DAY });
    sendRenewalReminders(db, NOW, ON);
    run("update subscriptions set current_period_end = ? where id = ?", NOW + 370 * DAY, id);
    sendRenewalReminders(db, NOW + 360 * DAY, ON);
    expect(mail().map((m) => m.topic)).toEqual([`renewal:${id}:${NOW + 5 * DAY}`, `renewal:${id}:${NOW + 370 * DAY}`]);
  });

  it("reminds a founding trial ending on 1 January 2028, with her plan's amount, and no other trial", () => {
    const now = FOUNDING_TRIAL_END - 10 * DAY;
    subscription("founder_business_monthly", "trialing", { trialEnd: FOUNDING_TRIAL_END, periodEnd: FOUNDING_TRIAL_END });
    expect(sendRenewalReminders(db, now, ON)).toBe(1);
    const [m] = mail();
    expect(m.subject).toBe("Your free founding year ends on January 1, 2028");
    expect(m.body).toContain("Business membership then continues at $25 a month");
    expect(m.body).not.toContain("refunded");
    const other = FOUNDING_TRIAL_END - 9 * DAY;
    run("delete from subscriptions");
    subscription("member_yearly", "trialing", { trialEnd: other, periodEnd: other });
    subscription("member_yearly", "trialing", { trialEnd: PAID_FROM, periodEnd: PAID_FROM });
    expect(sendRenewalReminders(db, now, ON)).toBe(0);
  });

  it("skips monthly plans, cancelled, ended and paused subscriptions, deleted members, and renewals not yet 14 days out or past", () => {
    subscription("member_monthly", "active", { periodEnd: NOW + 3 * DAY });
    subscription("member_yearly", "active", { periodEnd: NOW + 3 * DAY, cancelAt: NOW + 3 * DAY });
    subscription("member_yearly", "canceled", { periodEnd: NOW + 3 * DAY });
    subscription("business_yearly", "paused", { periodEnd: NOW + 3 * DAY });
    subscription("nonprofit_yearly", "unpaid", { periodEnd: NOW + 3 * DAY });
    subscription("member_yearly", "incomplete", { periodEnd: NOW + 3 * DAY });
    subscription("member_yearly", "active", { periodEnd: NOW + 3 * DAY, user: null });
    subscription("member_yearly", "active", { periodEnd: NOW + 15 * DAY + 1 });
    subscription("member_yearly", "active", { periodEnd: NOW - DAY });
    expect(sendRenewalReminders(db, NOW, ON)).toBe(0);
    expect(all("select * from outbox")).toEqual([]);
  });

  it("is retired when she cancels, or the subscription ends, before it goes", () => {
    const id = subscription("member_yearly", "active", { periodEnd: NOW + 10 * DAY });
    sendRenewalReminders(db, NOW, ON);
    expect(mail()).toHaveLength(1);
    const stripe = (over: Partial<StripeSubscription>): StripeSubscription => ({
      id: `sub_${n}`, customer: `cus_${n}`, status: "active", current_period_start: (NOW - 355 * DAY) / 1000, current_period_end: (NOW + 10 * DAY) / 1000,
      trial_end: null, cancel_at: null, canceled_at: null, items: { data: [{ price: { id: "price_x", lookup_key: "member_yearly" } }] }, latest_invoice: null, metadata: {}, ...over,
    });
    applySubscription(db, stripe({}), NOW);
    expect(mail()).toHaveLength(1);
    applySubscription(db, stripe({ cancel_at: (NOW + 10 * DAY) / 1000 }), NOW);
    expect(mail()).toEqual([]);
    expect(sendRenewalReminders(db, NOW, ON)).toBe(0);
    // "Keep my membership": the cancel undone, the next sweep reminds her again.
    applySubscription(db, stripe({}), NOW);
    expect(sendRenewalReminders(db, NOW + DAY, ON)).toBe(1);
    applySubscription(db, stripe({ status: "paused" }), NOW);
    expect(mail()).toEqual([]);
    applySubscription(db, stripe({}), NOW);
    sendRenewalReminders(db, NOW, ON);
    applySubscription(db, stripe({ status: "canceled", canceled_at: NOW / 1000 }), NOW);
    expect(mail()).toEqual([]);
    expect(retireRenewal(db, id)).toBe(0);
  });

  it("remembers a reminder already sent when she cancels, so undoing it sends no second one", async () => {
    const id = subscription("member_yearly", "active", { periodEnd: NOW + 10 * DAY });
    sendRenewalReminders(db, NOW, ON);
    await runOutbox(db, { send: async () => ({ sent: true as const }), now: () => NOW, production: false });
    run("update subscriptions set cancel_at = ? where id = ?", NOW + 10 * DAY, id);
    expect(retireRenewal(db, id)).toBe(0);
    run("update subscriptions set cancel_at = null where id = ?", id);
    expect(sendRenewalReminders(db, NOW + DAY, ON)).toBe(0);
  });

  it("goes through the outbox's caps, and leaves with her account", async () => {
    subscription("member_yearly", "active", { periodEnd: NOW + 10 * DAY, user: ROSA });
    sendRenewalReminders(db, NOW, ON);
    const send = vi.fn(async () => ({ sent: true as const }));
    await runOutbox(db, { send, now: () => NOW, caps: { ...outboxCaps({}), perRecipientDay: 0 }, production: false });
    expect(send).not.toHaveBeenCalled();
    expect(one("select status from outbox where topic like 'renewal:%'")).toEqual({ status: "capped" });

    run("delete from outbox");
    run("delete from billing_reminders");
    sendRenewalReminders(db, NOW, ON);
    erasePerson(db, { userId: ROSA, email: "rosa@x.test" });
    expect(mail()).toEqual([]);
    expect(sendRenewalReminders(db, NOW + DAY, ON)).toBe(0);
  });
});

describe("billing_events retention", () => {
  it("removes events older than 90 days and keeps newer ones, payments on or off", () => {
    const stored = (id: string, at: number) => run("insert into billing_events (stripe_event_id, type, object_id, received_at) values (?, 'invoice.paid', 'in_1', ?)", id, at);
    stored("evt_old", NOW - BILLING_EVENTS_DAYS * DAY - 1);
    stored("evt_edge", NOW - BILLING_EVENTS_DAYS * DAY);
    stored("evt_new", NOW - DAY);
    expect(purgeBillingEvents(db, NOW)).toBe(1);
    stored("evt_old2", NOW - 200 * DAY);
    billingSweep(db, NOW, {});
    expect(all("select stripe_event_id from billing_events order by stripe_event_id")).toEqual([{ stripe_event_id: "evt_edge" }, { stripe_event_id: "evt_new" }]);
    stored("evt_old3", NOW - 100 * DAY);
    billingSweep(db, NOW, ON);
    expect(all("select stripe_event_id from billing_events order by stripe_event_id")).toEqual([{ stripe_event_id: "evt_edge" }, { stripe_event_id: "evt_new" }]);
  });

  it("removes a refund seen on a payment the site never recorded once it is as old (HOOK-9)", () => {
    const seen = (intent: string, at: number) => run("insert into stripe_refunds_seen (payment_intent_id, amount_refunded, seen_at) values (?, 100, ?)", intent, at);
    seen("pi_old", NOW - BILLING_EVENTS_DAYS * DAY - 1);
    seen("pi_new", NOW - DAY);
    expect(purgeBillingEvents(db, NOW)).toBe(1);
    expect(all("select payment_intent_id from stripe_refunds_seen")).toEqual([{ payment_intent_id: "pi_new" }]);
  });
});

describe("the payment-failed email", () => {
  const env = { PAYMENTS_ENABLED: "true", [KEY]: ["sk", "test", "sweep"].join("_"), [HOOK]: SECRET, APP_URL: "https://club.test" };
  let e = 0;
  const post = (type: string, invoice: Record<string, unknown>, now = NOW) => {
    const body = JSON.stringify({ id: `evt_${++e}`, type, created: Math.floor(now / 1000), data: { object: { object: "invoice", subscription: "sub_1", customer: "cus_1", ...invoice } } });
    return stripeWebhook(db, new Request("https://club.test/api/stripe/webhook", {
      method: "POST", body,
      headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), "stripe-signature": stripeSignature(SECRET, body, Math.floor(now / 1000)) },
    }), env, now);
  };
  const payments = () => all("select topic, subject from outbox where topic like 'payment:%'");
  beforeEach(() => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    subscription("member_yearly", "past_due", { periodEnd: NOW + 300 * DAY });
  });

  it("sends one email per invoice across Smart Retries, even after the outbox has let the first one go", async () => {
    const invoice = { id: "in_r1", hosted_invoice_url: "https://invoice.stripe.com/i/acct_1/x" };
    expect((await post("invoice.payment_failed", invoice)).status).toBe(200);
    expect(payments()).toEqual([{ topic: "payment:in_r1", subject: "Your membership payment didn’t go through" }]);
    expect(one<{ body: string }>("select body from outbox where topic = 'payment:in_r1'").body).not.toMatch(/visa|mastercard|amex|ending in|last ?4|expir/i);
    expect(JSON.parse(one<{ look: string }>("select look from outbox where topic = 'payment:in_r1'").look)).toEqual({ kind: "payment.failed" });
    run("delete from outbox");
    expect((await post("invoice.payment_failed", invoice, NOW + 3 * DAY)).status).toBe(200);
    expect((await post("invoice.payment_action_required", invoice, NOW + 5 * DAY)).status).toBe(200);
    expect(payments()).toEqual([]);
    expect((await post("invoice.payment_failed", { id: "in_r2" }, NOW + 6 * DAY)).status).toBe(200);
    expect(payments()).toEqual([{ topic: "payment:in_r2", subject: "Your membership payment didn’t go through" }]);
    expect(JSON.parse(one<{ look: string }>("select look from outbox where topic = 'payment:in_r2'").look)).toEqual({ kind: "payment.failed", button: "Update your card" });
  });

  it("takes back an email not yet sent once the invoice is paid", async () => {
    await post("invoice.payment_failed", { id: "in_p1" });
    expect(payments()).toHaveLength(1);
    await post("invoice.paid", { id: "in_p1" });
    expect(payments()).toEqual([]);
  });

  it("sends none for an invoice already paid when its failure arrives late", async () => {
    await post("invoice.paid", { id: "in_late" });
    await post("invoice.payment_failed", { id: "in_late" }, NOW - DAY);
    expect(payments()).toEqual([]);
  });
});
