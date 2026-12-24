// A member's subscription starting on approval (membership payments slice B4), against the stand-in
// (e2e/fake-stripe.ts): queued in the deciding transaction, claimed before Stripe is called, the first charge never
// before PAID_FROM (2028 for the founding cohorts), voided or cancelled when the approval is undone, and cancelled
// when her account is erased.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeStripe, stripeSignature, type FakeStripe } from "../../../e2e/fake-stripe";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { erasePerson } from "@/server/erase-person";
import { reviewApplication, setMemberStatus } from "@/features/admin/admin.server";
import { payLinkFor, submitApplication } from "@/features/applications/applications.server";
import { sampleApplication } from "@/features/applications/fixtures";
import { grantListedAdmins } from "@/server/admin-emails";
import { createSubscription } from "@/server/stripe.server";
import { billingView, choosePlan } from "./account.server";
import { MAX_TRIES, runBillingJobs } from "./jobs.server";
import { payToken } from "./pay-link.server";
import { FOUNDING_TRIAL_END, PAID_FROM } from "./plans";
import { startSetup } from "./setup.server";
import { billingDecision, firstChargeAt, startIfOwed } from "./start.server";
import { stripeWebhook } from "./webhook.server";

const [KEY, HOOK] = [["MEMBERSHIP", "STRIPE", "SECRET", "KEY"], ["MEMBERSHIP", "STRIPE", "WEBHOOK", "SECRET"]].map((p) => p.join("_"));
const AUTH = ["BETTER", "AUTH", "SECRET"].join("_");
const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ROSA = "00000000-0000-4000-8000-000000000001";
const AT = "2026-01-01T00:00:00.000Z";
const NOW = Date.parse("2026-12-10T12:00:00Z");

let db: DB;
let fake: FakeStripe;
let env: Record<string, string>;
let application: string;
const one = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const tier = () => one<{ tier: string; tier_source: string }>("select tier, tier_source from profiles where id = ?", ROSA);
const jobs = () => db.prepare("select kind, status from billing_jobs order by id").all().map((r) => ({ ...r }));
const stripeSubs = () => [...fake.objects.values()].filter((o) => o.object === "subscription");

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
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  application = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "member" } }))!.id!;
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await fake.stop();
});

async function deliver() {
  for (const event of fake.events.splice(0)) {
    const body = JSON.stringify(event);
    const res = await stripeWebhook(db, new Request("https://club.test/api/stripe/webhook", {
      method: "POST", body, headers: { "content-length": String(Buffer.byteLength(body)), "stripe-signature": stripeSignature(fake.webhookSecret, body, Math.floor(Date.now() / 1000)) },
    }), env, Date.now());
    expect(res.status).toBe(200);
  }
}
/** The worker until nothing is due: jobs, then Stripe's events, then the syncs they queue. */
async function settle() {
  for (let i = 0; i < 4; i++) {
    await runBillingJobs(db);
    await deliver();
  }
}
async function saveCard(period: "month" | "year" = "year", declined = false) {
  const { url } = await startSetup(db, { t: payToken(application, "member", Date.now()), period }, env, Date.now());
  fake.complete(url.split("/").pop()!, { declined });
  await deliver();
}
const approve = () => reviewApplication(as(ADMIN), { id: application, status: "approved" });

describe("approval starts her subscription", () => {
  it("charges nothing before PAID_FROM, then gives her the plan's tier from payment", async () => {
    await saveCard("year");
    approve();
    expect(jobs()).toEqual([{ kind: "start_subscription", status: "queued" }]);
    expect(tier()).toEqual({ tier: "guest", tier_source: "payment" });
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect(stripeSubs()[0]).toMatchObject({ status: "trialing", trial_end: PAID_FROM / 1000 });
    expect(one("select status, trial_end, claimed_at from subscriptions")).toEqual({ status: "trialing", trial_end: PAID_FROM, claimed_at: null });
    expect(tier()).toEqual({ tier: "member", tier_source: "payment" });
  });

  it("charges her on approval once paid membership is open", async () => {
    vi.setSystemTime(PAID_FROM + 60_000);
    await saveCard();
    approve();
    await settle();
    expect(stripeSubs()[0]).toMatchObject({ status: "active", trial_end: null });
    expect(tier()).toEqual({ tier: "member", tier_source: "payment" });
  });

  it("gives a yearly plan no minimum term", async () => {
    await saveCard();
    approve();
    await settle();
    expect(one("select minimum_until from subscriptions")).toEqual({ minimum_until: null });
  });

  it("gives the founding cohorts their free 2027, even when approved in 2026", async () => {
    run("update profiles set founding_cohort = 'wq12' where id = ?", ROSA);
    await saveCard();
    approve();
    await settle();
    expect(stripeSubs()[0]).toMatchObject({ trial_end: FOUNDING_TRIAL_END / 1000 });
    expect(firstChargeAt(null, PAID_FROM + 1)).toBeUndefined();
    expect(firstChargeAt("nb50", PAID_FROM + 1)).toBe(FOUNDING_TRIAL_END);
    expect(firstChargeAt("nb50", FOUNDING_TRIAL_END)).toBeUndefined(); // the free year is over: Stripe refuses a trial that ended
  });

  it("applies no coupon to someone registered in 2026: she pays the list price", async () => {
    run("update profiles set founding_cohort = 'registered_2026' where id = ?", ROSA);
    await saveCard("year");
    approve();
    await settle();
    expect(stripeSubs()[0].discount ?? null).toBeNull();
    expect(one<{ first_year_used_at: string | null }>("select first_year_used_at from profiles where id = ?", ROSA).first_year_used_at).toBeNull();
  });

  it("leaves her a guest with no card, and starts when she saves one", async () => {
    approve();
    expect(jobs()).toEqual([]);
    expect(tier()).toEqual({ tier: "guest", tier_source: "payment" });
    await saveCard();
    expect(jobs()).toEqual([{ kind: "start_subscription", status: "queued" }]);
    await settle();
    expect(tier().tier).toBe("member");
  });

  it("leaves a tier an admin chose", async () => {
    run("update profiles set tier = 'business' where id = ?", ROSA);
    await saveCard();
    approve();
    await settle();
    expect(tier()).toEqual({ tier: "business", tier_source: "admin" });
  });

  it("leaves a tier source or a member tier an admin set, and her subscription never moves it", async () => {
    run(`insert into audit_log (actor_id, kind, subject_type, subject_id, detail) values (?, 'member.tier-source', 'member', ?, '{"from":"payment","to":"admin"}')`, ADMIN, ROSA);
    await saveCard();
    approve();
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect(tier()).toEqual({ tier: "member", tier_source: "admin" });
    run("update profiles set tier = 'business' where id = ?", ROSA);
    setMemberStatus(as(ADMIN), { id: ROSA, status: "declined" });
    await settle();
    expect(stripeSubs()[0]).toMatchObject({ status: "canceled" });
    expect(tier()).toEqual({ tier: "business", tier_source: "admin" });
  });

  it("does nothing while payments are off", async () => {
    await saveCard();
    vi.stubEnv("PAYMENTS_ENABLED", "false");
    approve();
    expect(jobs()).toEqual([]);
    expect(tier()).toEqual({ tier: "member", tier_source: "admin" });
  });
});

describe("an approval undone", () => {
  it("voids a start not yet run, so nothing is made at Stripe", async () => {
    await saveCard();
    approve();
    setMemberStatus(as(ADMIN), { id: ROSA, status: "pending" });
    await settle();
    expect(jobs()).toEqual([{ kind: "start_subscription", status: "void" }]);
    expect(stripeSubs()).toEqual([]);
  });

  it("cancels a subscription already started, and she is a guest again", async () => {
    await saveCard();
    approve();
    await settle();
    setMemberStatus(as(ADMIN), { id: ROSA, status: "declined" });
    await settle();
    expect(stripeSubs()[0]).toMatchObject({ status: "canceled" });
    expect(tier().tier).toBe("guest");
  });

  it("makes a second approval a new start", async () => {
    await saveCard();
    approve();
    setMemberStatus(as(ADMIN), { id: ROSA, status: "pending" });
    setMemberStatus(as(ADMIN), { id: ROSA, status: "approved" });
    await settle();
    expect(jobs().filter((j) => j.kind === "start_subscription")).toEqual([{ kind: "start_subscription", status: "void" }, { kind: "start_subscription", status: "done" }]);
    expect(stripeSubs()).toHaveLength(1);
  });
});

describe("which card, and when not", () => {
  it("charges only a card saved for the plan she was approved on", async () => {
    const business = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "business" } }))!.id!;
    const { url } = await startSetup(db, { t: payToken(business, "business", Date.now()), period: "year" }, env, Date.now());
    fake.complete(url.split("/").pop()!);
    await deliver();
    approve();
    expect(jobs()).toEqual([]);
    await saveCard("year");
    await settle();
    expect(one("select plan from subscriptions")).toEqual({ plan: "member_yearly" });
  });

  it("keeps her subscription when she is approved again before its cancellation runs", async () => {
    await saveCard();
    approve();
    await settle();
    setMemberStatus(as(ADMIN), { id: ROSA, status: "declined" });
    setMemberStatus(as(ADMIN), { id: ROSA, status: "approved" });
    await settle();
    expect(stripeSubs()[0]).toMatchObject({ status: "trialing" });
    expect(jobs().filter((j) => j.kind === "cancel_now")).toEqual([{ kind: "cancel_now", status: "void" }]);
    expect(tier().tier).toBe("member");
  });

  it("releases its own claim when no card for her plan is left at retry, so a card saved again starts", async () => {
    await saveCard();
    approve();
    fake.failNext(503);
    await runBillingJobs(db);
    run("delete from billing_setups");
    vi.setSystemTime(Date.now() + 60_000);
    await settle();
    expect(stripeSubs()).toEqual([]);
    expect(one("select status from subscriptions")).toEqual({ status: "start_failed" });
    await saveCard();
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect(tier().tier).toBe("member");
  });

  it("never restarts from an older card after the card that started her subscription is removed", async () => {
    await saveCard();
    const other = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "member" } }))!.id!;
    vi.setSystemTime(Date.now() + 60_000);
    const { url } = await startSetup(db, { t: payToken(other, "member", Date.now()), period: "year" }, env, Date.now());
    fake.complete(url.split("/").pop()!);
    await deliver();
    approve();
    await settle();
    expect(one("select s.application_id from billing_jobs j join billing_setups s on s.id = json_extract(j.payload, '$.setup') where j.kind = 'start_subscription'")).toEqual({ application_id: other });
    run("update subscriptions set status = 'canceled'");
    run("delete from billing_setups where application_id = ?", other);
    expect(startIfOwed(db, ROSA, "sign-in")).toBe(false);
  });

  it("charges the card of the application she is approved on when a newer one's application is closed as a duplicate", async () => {
    await saveCard();
    const dup = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "member" } }))!.id!;
    vi.setSystemTime(Date.now() + 60_000);
    const { url } = await startSetup(db, { t: payToken(dup, "member", Date.now()), period: "year" }, env, Date.now());
    fake.complete(url.split("/").pop()!);
    await deliver();
    run("update applications set closed_as = 'duplicate', closed_at = '2026-12-01T00:00:00.000Z' where id = ?", dup);
    approve();
    await settle();
    expect(one("select s.application_id from billing_jobs j join billing_setups s on s.id = json_extract(j.payload, '$.setup') where j.kind = 'start_subscription'")).toEqual({ application_id: application });
  });

  it("charges no one for being made an admin while her application waits; one an admin approved still starts", async () => {
    await saveCard();
    vi.stubEnv("ADMIN_EMAILS", "rosa@x.test");
    grantListedAdmins(db);
    expect(one("select status from profiles where id = ?", ROSA)).toEqual({ status: "approved" });
    expect(startIfOwed(db, ROSA, "sign-in")).toBe(false);
    await settle();
    expect([jobs().filter((j) => j.kind === "start_subscription"), stripeSubs()]).toEqual([[], []]);
    run("update applications set status = 'approved' where id = ?", application);
    expect(startIfOwed(db, ROSA, "sign-in")).toBe(true);
  });

  it("starts a member on the plan she takes through /join again, and only on a card saved after her approval", async () => {
    run("update applications set answers = json_remove(answers, '$.plan') where id = ?", application);
    approve();
    vi.setSystemTime(Date.now() + 60_000);
    const again = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "business" } }))!.id!;
    run("update applications set created_at = ? where id = ?", new Date(Date.now() + 86_400_000 * 3650).toISOString(), again); // after the trigger's own clock
    const { url } = await startSetup(db, { t: payToken(again, "business", Date.now()), period: "year" }, env, Date.now());
    fake.complete(url.split("/").pop()!);
    await settle();
    expect(one("select plan from subscriptions")).toEqual({ plan: "business_yearly" });
    expect(tier()).toEqual({ tier: "business", tier_source: "payment" });
    expect(one("select json_extract(answers, '$.plan') as plan from applications where id = ?", application)).toEqual({ plan: "business" });
    expect(one("select count(*) as n from audit_log where kind = 'billing.plan_chosen'")).toEqual({ n: 1 });
  });

  it("starts a member who took a plan signed out as her card is saved, and offers no card link once she pays", async () => {
    run("update applications set answers = json_remove(answers, '$.plan') where id = ?", application);
    approve();
    const later = () => new Date(Date.now() + 86_400_000 * 3650).toISOString(); // after the review trigger's own clock
    const again = submitApplication(as(null), sampleApplication("rosa@x.test", { answers: { plan: "business" } }))!.id!;
    run("update applications set created_at = ? where id = ?", later(), again);
    const sent = one<{ id: string; answers: string; user_id: null; created_at: string }>("select id, answers, user_id, created_at from applications where id = ?", again);
    expect(payLinkFor(db, sent)).toContain("/join/pay");
    const { url } = await startSetup(db, { t: payToken(again, "business", Date.now()), period: "year" }, env, Date.now());
    fake.complete(url.split("/").pop()!);
    await settle();
    expect(one("select plan, status from subscriptions")).toEqual({ plan: "business_yearly", status: "trialing" });
    expect(payLinkFor(db, sent)).toBeUndefined();
  });

  it("leaves the plan she chose on her billing page, whatever an older application of hers says", async () => {
    run("update applications set answers = json_remove(answers, '$.plan') where id = ?", application);
    approve();
    const again = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "business" } }))!.id!;
    run("update applications set created_at = ? where id = ?", new Date(Date.now() + 86_400_000 * 3650).toISOString(), again);
    const { url } = await startSetup(db, { t: payToken(again, "business", Date.now()), period: "year" }, env, Date.now());
    fake.complete(url.split("/").pop()!);
    await settle();
    run("update subscriptions set status = 'canceled'");
    choosePlan(as(ROSA), { plan: "member" }, env);
    expect(startIfOwed(db, ROSA, "signed-in")).toBe(false);
    expect(one("select json_extract(answers, '$.plan') as plan from applications where id = ?", application)).toEqual({ plan: "member" });
  });

  it("starts an admin whose role alone approved her once her waiting application is approved, and says nothing failed before", async () => {
    await saveCard();
    vi.stubEnv("ADMIN_EMAILS", "rosa@x.test");
    grantListedAdmins(db);
    expect(billingView(as(ROSA), env)).toMatchObject({ cardSaved: true, payLink: null });
    expect(billingView(as(ROSA), env).why).toBeUndefined();
    approve();
    await settle();
    expect(one("select plan from subscriptions")).toEqual({ plan: "member_yearly" });
    const again = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "member" } }))!.id!;
    expect(() => reviewApplication(as(ADMIN), { id: again, status: "approved" })).toThrow(/already an approved member/);
  });

  it("a decline closes her open ticket page for a members-only event, and leaves one any guest may buy", async () => {
    await saveCard();
    approve();
    run("insert into event_settings (event_uid, members_only) values ('supper', 1)");
    for (const uid of ["supper", "open-day"]) {
      run(`insert into event_tickets (id, purpose, subject, event_uid, user_id, email, name, kind, cents, status, created_at, expires_at)
        values (?, 'ticket', ?, ?, ?, 'rosa@x.test', 'Rosa', 'member', 1500, 'open', 1, ?)`, `ticket-${uid}-0001`, uid, uid, ROSA, Date.now() + 600_000);
    }
    setMemberStatus(as(ADMIN), { id: ROSA, status: "declined" });
    expect(db.prepare("select event_uid, status, last_error from event_tickets order by event_uid").all().map((r) => Object.values(r))).toEqual([
      ["open-day", "open", null], ["supper", "expired", "event_closed"],
    ]);
  });

  it("resumes a start waiting for a retry when she is declined and approved again", async () => {
    await saveCard();
    approve();
    fake.failNext(503);
    await runBillingJobs(db);
    setMemberStatus(as(ADMIN), { id: ROSA, status: "declined" });
    setMemberStatus(as(ADMIN), { id: ROSA, status: "approved" });
    vi.setSystemTime(Date.now() + 60_000);
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect(one("select status from subscriptions")).toEqual({ status: "trialing" });
    expect(tier().tier).toBe("member");
  });

  it("takes her newest card on a retry when the first try made nothing, and marks only that card used", async () => {
    await saveCard("year");
    approve();
    fake.failNext(503);
    await runBillingJobs(db);
    await saveCard("year");
    vi.setSystemTime(Date.now() + 60_000);
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect(one("select plan from subscriptions")).toEqual({ plan: "member_yearly" });
    const used = one<{ id: number; created_at: number }>("select id, created_at from billing_setups where superseded_at is null");
    expect(JSON.parse(one<{ payload: string }>("select payload from billing_jobs where kind = 'start_subscription'").payload)).toEqual({ setup: used.id, setup_at: used.created_at, key: `start:${one<{ id: number }>("select id from subscriptions").id}:${used.id}` });
  });

  it("never starts again from a card that already started a subscription, at sign-in or on approval", async () => {
    await saveCard();
    approve();
    await settle();
    run("update subscriptions set status = 'canceled'");
    expect(startIfOwed(db, ROSA, "sign-in")).toBe(false);
    vi.setSystemTime(Date.now() + 60_000);
    await saveCard();
    expect(startIfOwed(db, ROSA, "sign-in")).toBe(false);
    expect(jobs().filter((j) => j.kind === "start_subscription").at(-1)).toEqual({ kind: "start_subscription", status: "queued" });
  });
});

describe("failures", () => {
  it("cancels a start Stripe answers only after she was declined and the undo's cancellation already ran", async () => {
    await saveCard();
    approve();
    const real = globalThis.fetch;
    let between: unknown;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input).endsWith("/v1/subscriptions") && init?.method === "POST") {
        setMemberStatus(as(ADMIN), { id: ROSA, status: "declined" });
        vi.setSystemTime(Date.now() + 3 * 60_000);
        await runBillingJobs(db);
        between = one("select status from subscriptions");
      }
      return real(input, init);
    });
    await runBillingJobs(db);
    expect(between).toEqual({ status: "start_failed" });
    vi.mocked(globalThis.fetch).mockRestore();
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect(stripeSubs()[0]).toMatchObject({ status: "canceled" });
    expect(tier().tier).toBe("guest");
  });

  it("retries a start Stripe couldn't answer, resuming the same claim, and makes one subscription", async () => {
    await saveCard();
    approve();
    fake.failNext(503);
    await runBillingJobs(db);
    expect(one("select status, last_error from billing_jobs")).toEqual({ status: "queued", last_error: "unavailable" });
    expect(one("select count(*) as n from subscriptions where status = 'starting'")).toEqual({ n: 1 });
    vi.setSystemTime(Date.now() + 60_000);
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect(one("select count(*) as n from subscriptions")).toEqual({ n: 1 });
  });

  it("keeps its claim when Stripe's kept 5xx leaves unknown whether it made the subscription, and the retry finds it (HOOK-6)", async () => {
    await saveCard();
    approve();
    const real = globalThis.fetch;
    let failed = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const answer = await real(input, init);
      if (failed || init?.method !== "POST" || !String(input).endsWith("/v1/subscriptions")) return answer;
      failed = true;
      return new Response(JSON.stringify({ error: { type: "api_error" } }), { status: 500, headers: { "content-type": "application/json" } });
    });
    await runBillingJobs(db);
    expect(failed).toBe(true);
    expect(one("select status, last_error from billing_jobs")).toEqual({ status: "queued", last_error: "indeterminate" });
    expect(one("select count(*) as n from subscriptions where status = 'starting'")).toEqual({ n: 1 });
    expect(stripeSubs()).toHaveLength(1);
    vi.setSystemTime(Date.now() + 60_000);
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect(one("select status from subscriptions")).toEqual({ status: "trialing" });
    expect(one("select count(*) as n from audit_log where kind = 'billing.start_failed'")).toEqual({ n: 0 });
  });

  it("asks again under a fresh key when Stripe's kept 5xx made nothing, so the retry isn't answered with it again (HOOK-6)", async () => {
    await saveCard();
    approve();
    const real = globalThis.fetch;
    const keys: string[] = [];
    let failed = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (init?.method !== "POST" || !String(input).endsWith("/v1/subscriptions")) return real(input, init);
      keys.push(String((init.headers as Record<string, string>)["idempotency-key"]));
      if (failed) return real(input, init);
      failed = true;
      return new Response(JSON.stringify({ error: { type: "api_error" } }), { status: 500, headers: { "content-type": "application/json" } });
    });
    await runBillingJobs(db);
    expect(stripeSubs()).toHaveLength(0);
    vi.setSystemTime(Date.now() + 60_000);
    await settle();
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
    expect(stripeSubs()).toHaveLength(1);
    expect(one("select status from subscriptions")).toEqual({ status: "trialing" });
  });

  it("sends the fresh key again when its try is rate-limited, never the one Stripe's 5xx is kept under (HOOK-6)", async () => {
    await saveCard();
    approve();
    const real = globalThis.fetch;
    const keys: string[] = [];
    const answers = [500, 429];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (init?.method !== "POST" || !String(input).endsWith("/v1/subscriptions")) return real(input, init);
      keys.push(String((init.headers as Record<string, string>)["idempotency-key"]));
      const status = answers.shift();
      if (!status) return real(input, init);
      return new Response(JSON.stringify({ error: { type: status === 429 ? "rate_limit_error" : "api_error" } }), { status, headers: { "content-type": "application/json" } });
    });
    await runBillingJobs(db);
    expect(one("select last_error from billing_jobs")).toEqual({ last_error: "indeterminate" });
    vi.setSystemTime(Date.now() + 60_000);
    await runBillingJobs(db);
    expect(one("select last_error from billing_jobs")).toEqual({ last_error: "rate-limited" });
    vi.setSystemTime(Date.now() + 86_400_000);
    await settle();
    expect(keys).toHaveLength(3);
    expect(keys[1]).not.toBe(keys[0]);
    expect(keys[2]).toBe(keys[1]);
    expect(stripeSubs()).toHaveLength(1);
    expect(one("select status from subscriptions")).toEqual({ status: "trialing" });
  });

  it("finds what a start made before its worker stopped, and makes nothing more", async () => {
    await saveCard();
    approve();
    const job = one<{ id: number }>("select id from billing_jobs").id;
    const customer = one<{ stripe_customer_id: string }>("select stripe_customer_id from billing_customers").stripe_customer_id;
    const pm = one<{ payment_method_id: string }>("select payment_method_id from billing_setups").payment_method_id;
    const row = Number(run(`insert into subscriptions (user_id, job_id, stripe_customer_id, plan, status, claimed_at, created_at, updated_at) values (?, ?, ?, 'member_yearly', 'starting', ?, 0, 0)`, ROSA, job, customer, Date.now()).lastInsertRowid);
    await createSubscription({ customer, paymentMethod: pm, priceId: "price_member_yearly", trialEnd: PAID_FROM, metadata: { claim: String(row) } }, `start:${row}`);
    fake.events.splice(0);
    run("update billing_jobs set tries = 1");
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect(one("select id, status from subscriptions")).toEqual({ id: row, status: "trialing" });
  });

  it("emails her Stripe's page when her first charge fails, and keeps her a guest", async () => {
    vi.setSystemTime(PAID_FROM + 86_400_000);
    await saveCard("year", true);
    approve();
    await settle();
    expect(one("select status from subscriptions")).toEqual({ status: "incomplete" });
    expect(tier().tier).toBe("guest");
    const mail = one<{ recipient: string; subject: string; body: string }>("select recipient, subject, body from outbox where topic like 'payment:%'");
    expect(mail).toMatchObject({ recipient: "rosa@x.test", subject: "Finish your first membership payment" });
    expect(mail.body).toContain("https://invoice.stripe.com/i/");
  });

  it("a first charge paid later sets her tier, though the start found it unpaid", async () => {
    vi.setSystemTime(PAID_FROM + 86_400_000);
    await saveCard("year", true);
    approve();
    // Let in before plans existed: Member, with a source no admin chose.
    run("update profiles set tier = 'guest', tier_source = 'admin' where id = ?", ROSA);
    await settle();
    expect(one("select status from subscriptions")).toEqual({ status: "incomplete" });
    expect(tier()).toEqual({ tier: "guest", tier_source: "admin" });
    const sub = stripeSubs()[0].id as string;
    fake.setStatus(sub, "active");
    await settle();
    expect(tier()).toEqual({ tier: "member", tier_source: "payment" });
    // A tier an admin gives her afterwards is not taken back by the next read.
    run("update profiles set tier = 'guest', tier_source = 'admin' where id = ?", ROSA);
    fake.setStatus(sub, "active");
    await settle();
    expect(tier()).toEqual({ tier: "guest", tier_source: "admin" });
  });

  it("tells the admins once, without her address, when her first payment expires", async () => {
    vi.setSystemTime(PAID_FROM + 86_400_000);
    await saveCard("year", true);
    approve();
    await settle();
    const sub = stripeSubs()[0].id as string;
    fake.setStatus(sub, "incomplete_expired");
    await settle();
    fake.setStatus(sub, "incomplete_expired");
    await settle();
    const alerts = db.prepare("select recipient, body from outbox where subject = 'A first membership payment expired'").all() as { recipient: string; body: string }[];
    expect(alerts.map((a) => a.recipient)).toEqual(["admin@x.test"]);
    expect(alerts[0].body).not.toContain("rosa@");
    expect(one<{ n: number }>("select count(*) as n from audit_log where kind = 'billing.first_payment_expired'").n).toBe(1);
    expect(tier().tier).toBe("guest");
  });

  it("gives up after a refusal that can't change, releases the claim and tells the admins", async () => {
    await saveCard();
    approve();
    fake.failNext(400, "invalid_request_error");
    await runBillingJobs(db);
    expect(one("select status, last_error from billing_jobs")).toEqual({ status: "failed", last_error: "invalid-request" });
    expect(one("select status from subscriptions")).toEqual({ status: "start_failed" });
    expect(one<{ n: number }>("select count(*) as n from outbox where recipient = 'admin@x.test' and subject like '%couldn%'").n).toBe(1);
    expect(MAX_TRIES).toBe(6);
  });
});

describe("her account erased", () => {
  it("cancels her subscription at Stripe after she is gone", async () => {
    await saveCard();
    approve();
    await settle();
    erasePerson(db, { userId: ROSA, email: "rosa@x.test" });
    expect(jobs().at(-1)).toEqual({ kind: "cancel_now", status: "queued" });
    await settle();
    expect(stripeSubs()[0]).toMatchObject({ status: "canceled" });
    expect(one("select user_id, status from subscriptions")).toEqual({ user_id: null, status: "canceled" });
  });

  it("does nothing for a decision on someone with no billing", () => {
    expect(() => billingDecision(db, ROSA)).not.toThrow();
    expect(jobs()).toEqual([]);
  });
});
