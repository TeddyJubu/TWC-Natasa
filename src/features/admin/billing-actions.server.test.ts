// The admin's payment actions on her Details (payments B7b, SYE-75), against the stand-in (e2e/fake-stripe.ts): a refund
// of a yearly payment within 14 days (once, the exception logged), cancelling now for the Code of Conduct (no refund,
// whatever her membership), and the Business trial month, which the sweep ends; all admin only and off while payments are.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeStripe, stripeSignature, type FakeStripe } from "../../../e2e/fake-stripe";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { reviewApplication, setMemberStatus } from "@/features/admin/admin.server";
import { submitApplication } from "@/features/applications/applications.server";
import { sampleApplication } from "@/features/applications/fixtures";
import { runBillingJobs } from "@/features/billing/jobs.server";
import { CHECK_MS } from "@/features/billing/refund.server";
import { createRefund } from "@/server/stripe.server";
import { billingDecision, startIfOwed } from "@/features/billing/start.server";
import { upgradeToBusiness } from "@/features/billing/account.server";
import { payToken } from "@/features/billing/pay-link.server";
import { startSetup } from "@/features/billing/setup.server";
import { stripeWebhook } from "@/features/billing/webhook.server";
import { describeAudit } from "./activity";
import { endBusinessTrials, monthAfter, paymentAction } from "./billing-actions.server";
import { adminStandings } from "./standing.server";

const [KEY, HOOK] = [["MEMBERSHIP", "STRIPE", "SECRET", "KEY"], ["MEMBERSHIP", "STRIPE", "WEBHOOK", "SECRET"]].map((p) => p.join("_"));
const AUTH = ["BETTER", "AUTH", "SECRET"].join("_");
const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ROSA = "00000000-0000-4000-8000-000000000001";
const AT = "2026-01-01T00:00:00.000Z";
const NOW = Date.parse("2027-02-01T12:00:00Z");
const DAY = 24 * 60 * 60_000;

let db: DB;
let fake: FakeStripe;
let env: Record<string, string>;
let application: string;
const one = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const as = (who: string): Ctx => ({ db, actor: { id: who, email: `${who}@x.test` } });
const tier = () => one<{ tier: string; tier_source: string }>("select tier, tier_source from profiles where id = ?", ROSA);
const audits = (kind: string) => db.prepare("select actor_id, detail from audit_log where kind = ? order by id").all(kind).map((r) => ({ ...r })) as { actor_id: string | null; detail: string }[];
const stripeOf = (type: string) => [...fake.objects.values()].filter((o) => o.object === type);
const act = (input: Record<string, unknown>, who = ADMIN) => paymentAction(as(who), { id: ROSA, ...input });

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  fake = await startFakeStripe({ now: () => Date.now() });
  env = { PAYMENTS_ENABLED: "true", [KEY]: fake.key, [HOOK]: fake.webhookSecret, MEMBERSHIP_STRIPE_API_URL: fake.origin, APP_URL: "https://club.test" };
  for (const [name, value] of Object.entries({ ...env, [AUTH]: "x".repeat(40) })) vi.stubEnv(name, value);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  db = openDb(":memory:");
  for (const [id, email] of [[ADMIN, "admin@x.test"], [ROSA, "rosa@x.test"]]) {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, ?, ?)`, id, email, AT, AT);
  }
  run("update profiles set full_name = 'Rosa Diaz' where id = ?", ROSA);
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  application = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "member" } }))!.id!;
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await fake.stop();
});

async function settle() {
  for (let i = 0; i < 4; i++) {
    await runBillingJobs(db);
    for (const event of fake.events.splice(0)) {
      const body = JSON.stringify(event);
      const res = await stripeWebhook(db, new Request("https://club.test/api/stripe/webhook", {
        method: "POST", body, headers: { "content-length": String(Buffer.byteLength(body)), "stripe-signature": stripeSignature(fake.webhookSecret, body, Math.floor(Date.now() / 1000)) },
      }), env, Date.now());
      expect(res.status).toBe(200);
    }
  }
}
/** Rosa approved on a saved card and charged for the period (a payment from 2027 on is taken at once). */
async function paying(period: "year" = "year") {
  const { url } = await startSetup(db, { t: payToken(application, "member", Date.now()), period }, env, Date.now());
  fake.complete(url.split("/").pop()!, {});
  await settle();
  reviewApplication(as(ADMIN), { id: application, status: "approved" });
  await settle();
  expect(tier()).toEqual({ tier: "member", tier_source: "payment" });
}
const standing = () => adminStandings(as(ADMIN))[ROSA]!;

describe("refund within 14 days", () => {
  it("refunds her yearly payment in full once, ends her subscription and makes her a guest", async () => {
    await paying("year");
    const sub = standing().subscription!;
    expect(sub).toMatchObject({ plan: "member_yearly", status: "active", refundPending: false });
    expect(sub.refundableUntil).toBe(sub.paidAt! + 14 * DAY);
    const after = act({ action: "refund", confirm: true, attended: false });
    expect(after.subscription).toMatchObject({ refundPending: true, refundableUntil: null });
    expect(() => act({ action: "refund", confirm: true, attended: false })).toThrow(expect.objectContaining({ status: 409 }));
    await settle();
    expect(stripeOf("refund")).toEqual([expect.objectContaining({ amount: sub.paidCents, status: "succeeded" })]);
    expect(stripeOf("subscription")[0]).toMatchObject({ status: "canceled" });
    expect(one("select status from billing_jobs where kind = 'refund'")).toEqual({ status: "done" });
    expect(tier()).toEqual({ tier: "guest", tier_source: "payment" });
    expect(standing().subscription).toBeNull();
    const [row] = audits("billing.refund");
    expect(row!.actor_id).toBe(ADMIN);
    expect(JSON.parse(row!.detail)).toEqual({ subscription: expect.any(Number), cents: sub.paidCents, override: false });
  });

  it("logs the admin's exception when she has attended an included event", async () => {
    await paying("year");
    act({ action: "refund", confirm: true, attended: true });
    const detail = JSON.parse(audits("billing.refund")[0]!.detail) as Record<string, unknown>;
    expect(detail.override).toBe(true);
    expect(describeAudit({ kind: "billing.refund", subject_type: "member", subject_id: ROSA, detail }, () => "Rosa Diaz"))
      .toBe(`refunded Rosa Diaz’s yearly payment of $${Number(detail.cents) / 100} and ended her subscription, as an exception: she had attended an included event`);
  });

  it("offers no refund after 14 days, or without the admin's answer", async () => {
    await paying("year");
    expect(() => act({ action: "refund", confirm: true })).toThrow(expect.objectContaining({ code: "ATTENDED_REQUIRED" }));
    expect(() => act({ action: "refund", attended: false })).toThrow(expect.objectContaining({ code: "CONFIRM_REQUIRED" }));
    vi.setSystemTime(NOW + 15 * DAY);
    expect(standing().subscription!.refundableUntil).toBeNull();
    expect(() => act({ action: "refund", confirm: true, attended: false })).toThrow(expect.objectContaining({ code: "NOT_REFUNDABLE" }));
    expect(audits("billing.refund")).toEqual([]);
  });

  it("refunds nothing when the invoice no longer matches what the admin saw", async () => {
    await paying("year");
    act({ action: "refund", confirm: true, attended: false });
    const invoice = stripeOf("invoice")[0]!;
    invoice.amount_paid = Number(invoice.amount_paid) - 100;
    await settle();
    expect(one("select status, last_error from billing_jobs where kind = 'refund'")).toEqual({ status: "failed", last_error: "invoice-changed" });
    expect(stripeOf("refund")).toEqual([]);
    expect(stripeOf("subscription")[0]).toMatchObject({ status: "active" });
  });

  it("ends her subscription only once Stripe says the refund succeeded", async () => {
    await paying("year");
    fake.refundsPending(true);
    act({ action: "refund", confirm: true, attended: false });
    await settle();
    const jobs = () => db.prepare("select status, last_error, tries from billing_jobs where kind = 'refund' order by id").all().map((r) => ({ ...r }));
    expect(jobs()).toEqual([{ status: "done", last_error: null, tries: 1 }, { status: "queued", last_error: null, tries: 0 }]);
    expect(standing().subscription).toMatchObject({ refundPending: true });
    expect(stripeOf("subscription")[0]).toMatchObject({ status: "active" });
    vi.setSystemTime(Date.now() + CHECK_MS);
    await settle();
    expect(jobs()).toHaveLength(3);
    stripeOf("refund")[0]!.status = "failed";
    vi.setSystemTime(Date.now() + CHECK_MS);
    await settle();
    expect(jobs()[2]).toEqual({ status: "failed", last_error: "refund-failed", tries: 1 });
    expect(stripeOf("refund")).toHaveLength(1);
    expect(stripeOf("subscription")[0]).toMatchObject({ status: "active" });
    expect(tier()).toEqual({ tier: "member", tier_source: "payment" });
  });

  it("is offered again once its job gave up: a refund Stripe already made is found, never made twice", async () => {
    await paying("year");
    const real = globalThis.fetch;
    // Stripe makes the refund, and the answer is one no retry can change.
    const lost = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const answer = await real(input, init);
      if (init?.method !== "POST" || !String(input).endsWith("/v1/refunds")) return answer;
      return new Response(JSON.stringify({ error: { type: "invalid_request_error", code: "lost" } }), { status: 400, headers: { "content-type": "application/json" } });
    });
    act({ action: "refund", confirm: true, attended: false });
    await runBillingJobs(db);
    lost.mockRestore();
    expect(one("select status from billing_jobs where kind = 'refund'")).toEqual({ status: "failed" });
    expect(standing().subscription).toMatchObject({ refundFailed: true });
    expect(stripeOf("refund")).toHaveLength(1);
    expect(stripeOf("subscription")[0]).toMatchObject({ status: "active" });
    act({ action: "refund", confirm: true, attended: false });
    expect(() => act({ action: "refund", confirm: true, attended: false })).toThrow(expect.objectContaining({ status: 409 }));
    await settle();
    expect(stripeOf("refund")).toHaveLength(1);
    expect(stripeOf("subscription")[0]).toMatchObject({ status: "canceled" });
    expect(tier()).toEqual({ tier: "guest", tier_source: "payment" });
  });

  it("says the money went back when only ending her subscription failed, and a second Refund ends it", async () => {
    await paying("year");
    const real = globalThis.fetch;
    const lost = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => (init?.method === "DELETE"
      ? new Response(JSON.stringify({ error: { type: "invalid_request_error", code: "lost" } }), { status: 400, headers: { "content-type": "application/json" } })
      : real(input, init)));
    act({ action: "refund", confirm: true, attended: false });
    await runBillingJobs(db);
    lost.mockRestore();
    expect(stripeOf("refund")).toHaveLength(1);
    expect(standing().subscription).toMatchObject({ refundMade: true });
    expect(standing().subscription).not.toHaveProperty("refundFailed");
    act({ action: "refund", confirm: true, attended: false });
    await settle();
    expect(stripeOf("refund")).toHaveLength(1);
    expect(stripeOf("subscription")[0]).toMatchObject({ status: "canceled" });
  });

  it("ends her subscription when the payment was already refunded in Stripe's dashboard, refunding nothing twice", async () => {
    await paying("year");
    const paid = stripeOf("invoice").find((i) => i.billing_reason === "subscription_create")!;
    expect((await createRefund({ paymentIntent: String(paid.payment_intent), amount: Number(paid.amount_paid) }, "dashboard")).ok).toBe(true);
    act({ action: "refund", confirm: true, attended: false });
    await settle();
    expect(one("select status from billing_jobs where kind = 'refund'")).toEqual({ status: "done" });
    expect(stripeOf("refund")).toHaveLength(1);
    expect(stripeOf("subscription")[0]).toMatchObject({ status: "canceled" });
  });

  it("gives back only what is left when part of it was refunded in Stripe's dashboard", async () => {
    await paying("year");
    const paid = stripeOf("invoice").find((i) => i.billing_reason === "subscription_create")!;
    const cents = Number(paid.amount_paid);
    expect((await createRefund({ paymentIntent: String(paid.payment_intent), amount: 1000 }, "dashboard")).ok).toBe(true);
    act({ action: "refund", confirm: true, attended: false });
    await settle();
    expect(stripeOf("refund").map((r) => r.amount)).toEqual([1000, cents - 1000]);
    expect(stripeOf("subscription")[0]).toMatchObject({ status: "canceled" });
    expect(tier()).toEqual({ tier: "guest", tier_source: "payment" });
  });

  it("makes a new refund when the first one failed at Stripe", async () => {
    await paying("year");
    fake.refundsPending(true);
    act({ action: "refund", confirm: true, attended: false });
    await settle();
    // The bank sent it back: Stripe holds the money again.
    stripeOf("refund")[0]!.status = "failed";
    stripeOf("invoice").find((i) => i.amount_refunded)!.amount_refunded = 0;
    vi.setSystemTime(Date.now() + CHECK_MS);
    await settle();
    fake.refundsPending(false);

    act({ action: "refund", confirm: true, attended: false });
    await settle();
    expect(stripeOf("refund").map((r) => r.status)).toEqual(["failed", "succeeded"]);
    expect(tier()).toEqual({ tier: "guest", tier_source: "payment" });
  });

  it("cancels once a pending refund succeeds", async () => {
    await paying("year");
    fake.refundsPending(true);
    act({ action: "refund", confirm: true, attended: false });
    await settle();
    for (let i = 0; i < 3; i++) {
      vi.setSystemTime(Date.now() + CHECK_MS);
      await settle();
    }
    expect(stripeOf("subscription")[0]).toMatchObject({ status: "active" });
    stripeOf("refund")[0]!.status = "succeeded";
    vi.setSystemTime(Date.now() + CHECK_MS);
    await settle();
    expect(db.prepare("select status from billing_jobs where kind = 'refund'").all().map((r) => ({ ...r }))).toEqual(Array(5).fill({ status: "done" }));
    expect(stripeOf("refund")).toHaveLength(1);
    expect(stripeOf("subscription")[0]).toMatchObject({ status: "canceled" });
    expect(tier()).toEqual({ tier: "guest", tier_source: "payment" });
  });
});

describe("which payment a refund gives back (MEM-1, MEM-2)", () => {
  it("offers none on the free time's $0 invoice, then the 1 January payment once it is paid", async () => {
    vi.setSystemTime(Date.parse("2026-12-10T12:00:00Z"));
    await paying("year");
    expect(standing().subscription).toMatchObject({ status: "trialing", paidAt: null, refundableUntil: null });
    expect(() => act({ action: "refund", confirm: true, attended: false })).toThrow(expect.objectContaining({ code: "NOT_REFUNDABLE" }));
    expect(one("select count(*) as n from billing_jobs where kind = 'refund'")).toEqual({ n: 0 });
    vi.setSystemTime(Date.parse("2027-01-01T05:00:01Z"));
    fake.bill(String(stripeOf("subscription")[0]!.id));
    await settle();
    const sub = standing().subscription!;
    const charged = stripeOf("invoice").find((i) => i.billing_reason === "subscription_cycle")!;
    expect(charged.amount_paid).toBeGreaterThan(0);
    expect(sub).toMatchObject({ status: "active", paidCents: charged.amount_paid });
    expect(sub.refundableUntil).toBe(sub.paidAt! + 14 * DAY);
  });

  it("finds the 1 January payment even when an upgrade is paid before its event is read", async () => {
    vi.setSystemTime(Date.parse("2026-12-10T12:00:00Z"));
    await paying("year");
    vi.setSystemTime(Date.parse("2027-01-01T05:00:01Z"));
    const id = String(stripeOf("subscription")[0]!.id);
    fake.bill(id);
    await upgradeToBusiness(as(ROSA), env);
    await settle();
    const cycle = stripeOf("invoice").find((i) => i.billing_reason === "subscription_cycle")!;
    expect(stripeOf("invoice").find((i) => i.billing_reason === "subscription_update")).toMatchObject({ status: "paid" });
    expect(standing().subscription).toMatchObject({ plan: "business_yearly", paidCents: cycle.amount_paid, paidAt: Number((cycle.status_transitions as { paid_at: number }).paid_at) * 1000 });
  });

  it("gives back the year she paid for, not an upgrade's proration paid after it", async () => {
    await paying("year");
    const paid = standing().subscription!;
    const first = stripeOf("invoice").find((i) => i.billing_reason === "subscription_create")!;
    await upgradeToBusiness(as(ROSA), env);
    await settle();
    expect(stripeOf("invoice").filter((i) => i.billing_reason === "subscription_update")).toEqual([expect.objectContaining({ status: "paid" })]);
    expect(standing().subscription).toMatchObject({ plan: "business_yearly", paidAt: paid.paidAt, paidCents: paid.paidCents });
    // SQLite stamps the log with the real clock, not this test's: the same row, dated in its time.
    db.prepare("insert into audit_log (kind, subject_type, subject_id, detail, at) select kind, subject_type, subject_id, detail, ? from audit_log where kind = 'billing.upgraded'")
      .run(new Date(paid.paidAt! + DAY).toISOString());
    expect(standing().subscription).toMatchObject({ upgradedSince: true });
    act({ action: "refund", confirm: true, attended: false });
    await settle();
    expect(stripeOf("refund")).toEqual([expect.objectContaining({ amount: paid.paidCents, payment_intent: first.payment_intent, status: "succeeded" })]);
  });
});

describe("declining a paying member", () => {
  it("ends her subscription with no refund, and says the payment can still be given back in Stripe while its 14 days last", async () => {
    await paying("year");
    const paid = standing().subscription!;
    expect(standing().ended).toBeUndefined();
    setMemberStatus(as(ADMIN), { id: ROSA, status: "declined", was: "approved" });
    await settle();
    expect(stripeOf("refund")).toEqual([]);
    expect(standing()).toMatchObject({ subscription: null, ended: { cents: paid.paidCents, paidAt: paid.paidAt, until: paid.refundableUntil } });
    // A refund asked for before the decline: the newest job on it is the word, not the first, which only saw it pending.
    const { invoice } = db.prepare("select latest_invoice_id as invoice from subscriptions where user_id = ?").get(ROSA) as { invoice: string };
    const job = (key: string, status: string, error: string | null) =>
      db.prepare("insert into billing_jobs (kind, user_id, payload, idempotency_key, status, last_error, next_at, created_at, updated_at) values ('refund', ?, ?, ?, ?, ?, 1, 1, 1)").run(ROSA, JSON.stringify({ invoice }), key, status, error);
    job("r-1", "done", null);
    expect(standing().ended).toBeUndefined();
    job("r-2", "failed", "refund-failed");
    expect(standing().ended).toMatchObject({ cents: paid.paidCents });
    job("r-3", "failed", "cancel-http-500");
    expect(standing().ended).toBeUndefined();
    db.prepare("delete from billing_jobs where kind = 'refund'").run();
    vi.setSystemTime(paid.refundableUntil! + 1);
    expect(standing().ended).toBeUndefined();
  });
});

describe("cancel now for the Code of Conduct", () => {
  it("ends her subscription today with no refund, while she stays an approved member", async () => {
    await paying("year");
    expect(() => act({ action: "cancel-now" })).toThrow(expect.objectContaining({ code: "CONFIRM_REQUIRED" }));
    act({ action: "cancel-now", confirm: true });
    expect(standing().subscription).toMatchObject({ cancelPending: true, refundableUntil: null });
    expect(() => act({ action: "cancel-now", confirm: true })).toThrow(expect.objectContaining({ code: "ALREADY_CANCELLING" }));
    await settle();
    expect(stripeOf("subscription")[0]).toMatchObject({ status: "canceled" });
    expect(stripeOf("refund")).toEqual([]);
    expect(one("select status from profiles where id = ?", ROSA)).toEqual({ status: "approved" });
    expect(tier()).toEqual({ tier: "guest", tier_source: "payment" });
    expect(JSON.parse(audits("billing.cancel-now")[0]!.detail)).toEqual({ subscription: expect.any(Number), reason: "conduct" });
  });

  it("can be asked again when an earlier one gave up before her subscription had Stripe's id", async () => {
    await paying("year");
    act({ action: "cancel-now", confirm: true });
    run("update billing_jobs set status = 'failed', payload = json_set(payload, '$.subscription', null) where kind = 'cancel_now'");
    act({ action: "cancel-now", confirm: true });
    await settle();
    expect(stripeOf("subscription")[0]).toMatchObject({ status: "canceled" });
  });

  it("survives a decision approving her again before it runs", async () => {
    await paying("year");
    act({ action: "cancel-now", confirm: true });
    billingDecision(db, ROSA, env);
    expect(one("select status from billing_jobs where kind = 'cancel_now'")).toEqual({ status: "queued" });
    await settle();
    expect(stripeOf("subscription")[0]).toMatchObject({ status: "canceled" });
  });

  it("never charges a card saved while the ended subscription was live", async () => {
    // Opened before her membership started, and finished on Stripe's page while it ran (a new one is refused then).
    const { url } = await startSetup(db, { t: payToken(application, "member", Date.now()), period: "year" }, env, Date.now());
    await paying("year");
    vi.setSystemTime(Date.now() + 60_000);
    fake.complete(url.split("/").pop()!, {});
    await settle();
    act({ action: "cancel-now", confirm: true });
    await settle();
    expect(startIfOwed(db, ROSA, "test", env)).toBe(false);
    await settle();
    expect(stripeOf("subscription")).toHaveLength(1);
    expect(tier()).toEqual({ tier: "guest", tier_source: "payment" });
  });

  it("needs a live subscription", () => {
    expect(() => act({ action: "cancel-now", confirm: true })).toThrow(expect.objectContaining({ code: "NO_SUBSCRIPTION" }));
  });
});

describe("the Business trial month", () => {
  it("a payment for Member during it keeps the month, and her tier follows that payment when it ends", async () => {
    reviewApplication(as(ADMIN), { id: application, status: "approved" });
    act({ action: "trial", confirm: true });
    const { until } = standing().trial!;
    const { url } = await startSetup(db, { t: payToken(application, "member", Date.now()), period: "year" }, env, Date.now());
    fake.complete(url.split("/").pop()!, {});
    await settle();
    expect(stripeOf("subscription")).toHaveLength(1);
    expect(tier().tier).toBe("business");
    expect(standing().trial).toEqual({ until, returnTo: "payment" });
    vi.setSystemTime(Date.parse(until) + 1000);
    expect(endBusinessTrials(db, Date.now())).toBe(1);
    await settle();
    expect(tier()).toEqual({ tier: "member", tier_source: "payment" });
  });

  const approveOnly = () => reviewApplication(as(ADMIN), { id: application, status: "approved" });

  it("gives Business for a calendar month, then the sweep hands her tier back to her payment", async () => {
    await paying("year");
    const until = new Date(monthAfter(Date.now())).toISOString();
    expect(until).toBe("2027-03-01T12:00:00.000Z");
    expect(act({ action: "trial", confirm: true }).trial).toEqual({ until, returnTo: "payment" });
    expect(tier()).toEqual({ tier: "business", tier_source: "admin" });
    expect(() => act({ action: "trial", confirm: true })).toThrow(expect.objectContaining({ code: "TRIAL_RUNNING" }));
    expect(endBusinessTrials(db, Date.parse(until) - 1)).toBe(0);
    expect(endBusinessTrials(db, Date.parse(until))).toBe(1);
    expect(tier()).toEqual({ tier: "member", tier_source: "payment" });
    expect(one("select kind, status from billing_jobs order by id desc limit 1")).toEqual({ kind: "sync_subscription", status: "queued" });
    await settle();
    expect(tier()).toEqual({ tier: "member", tier_source: "payment" });
    expect(standing().trial).toBeNull();
    const ended = audits("billing.trial-ended")[0]!;
    expect(ended.actor_id).toBeNull();
    expect(describeAudit({ kind: "billing.trial-ended", subject_type: "member", subject_id: ROSA, detail: JSON.parse(ended.detail) as Record<string, unknown> }, () => "Rosa Diaz"))
      .toBe("ended Rosa Diaz’s Business trial month; her tier follows her payment again");
  });

  it("hands back her paid tier at once while payments are off, the sync waiting for them", async () => {
    await paying("year");
    const until = Date.parse(new Date(monthAfter(Date.now())).toISOString());
    act({ action: "trial", confirm: true });
    vi.stubEnv("PAYMENTS_ENABLED", "false");
    expect(endBusinessTrials(db, until)).toBe(1);
    expect(tier()).toEqual({ tier: "member", tier_source: "payment" });
    expect(JSON.parse(audits("billing.trial-ended")[0]!.detail)).toMatchObject({ from_tier: "business", tier: "member", sync: true });
  });

  it("puts back the tier an admin had set, ends early on request, and keeps a tier an admin changed meanwhile", () => {
    approveOnly();
    run("update profiles set tier = 'member', tier_source = 'admin' where id = ?", ROSA);
    act({ action: "trial", confirm: true });
    act({ action: "end-trial" });
    expect(tier()).toEqual({ tier: "member", tier_source: "admin" });
    expect(JSON.parse(audits("billing.trial-ended")[0]!.detail)).toEqual({ early: true, back: "member" });
    act({ action: "trial", confirm: true });
    run("update profiles set tier = 'nonprofit' where id = ?", ROSA);
    endBusinessTrials(db, monthAfter(Date.now()));
    expect(tier()).toEqual({ tier: "nonprofit", tier_source: "admin" });
    expect(JSON.parse(audits("billing.trial-ended")[1]!.detail)).toEqual({ early: false, back: "member", kept: "nonprofit" });
  });

  it("is not for a pending member or one who already has Business", () => {
    expect(() => act({ action: "trial", confirm: true })).toThrow(expect.objectContaining({ code: "NOT_APPROVED" }));
    approveOnly();
    run("update profiles set tier = 'business' where id = ?", ROSA);
    expect(() => act({ action: "trial", confirm: true })).toThrow(expect.objectContaining({ code: "ALREADY_BUSINESS" }));
  });
});

describe("who may", () => {
  it("is an admin's only, and nothing while payments are off", () => {
    expect(() => act({ action: "trial", confirm: true }, ROSA)).toThrow(expect.objectContaining({ status: 403 }));
    vi.stubEnv("PAYMENTS_ENABLED", "false");
    reviewApplication(as(ADMIN), { id: application, status: "approved" });
    expect(standing().payments).toBe(false);
    for (const action of ["refund", "cancel-now", "trial", "end-trial"]) {
      expect(() => act({ action, confirm: true, attended: false })).toThrow(expect.objectContaining({ status: 404, code: "PAYMENTS_OFF" }));
    }
    expect(audits("billing.trial")).toEqual([]);
  });

  it("counts the month to the same day, held to a short month's last", () => {
    expect(new Date(monthAfter(Date.parse("2027-01-31T10:00:00Z"))).toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(new Date(monthAfter(Date.parse("2027-12-15T10:00:00Z"))).toISOString()).toBe("2028-01-15T10:00:00.000Z");
    // By New York's date and clock: the evening of 31 January there is 1 February in UTC, and March's clocks move an hour.
    expect(new Date(monthAfter(Date.parse("2027-02-01T01:00:00Z"))).toISOString()).toBe("2027-03-01T01:00:00.000Z");
    expect(new Date(monthAfter(Date.parse("2027-03-01T15:00:00Z"))).toISOString()).toBe("2027-04-01T14:00:00.000Z");
  });
});
