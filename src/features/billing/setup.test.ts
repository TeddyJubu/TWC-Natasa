// Saving a card at application (membership payments slice B3), against the stand-in (e2e/fake-stripe.ts): the signed
// link, Stripe's Checkout in setup mode, the card recorded only from Stripe's signed event, the account's claim on it,
// /join's answer and the admin's "card saved".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeStripe, stripeSignature, type FakeStripe } from "../../../e2e/fake-stripe";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { isPinOpen } from "@/server/pin-open";
import { adminApplications } from "@/features/admin/admin.server";
import { submitApplication, submitApplicationRequest } from "@/features/applications/applications.server";
import { sampleApplication } from "@/features/applications/fixtures";
import { claimForAccount } from "@/features/members/claim";
import { removeApplication } from "@/features/admin/remove-application.server";
import { PAY_LINK_DAYS, payToken, readPayToken } from "./pay-link.server";
import { recordSetup, setupStatus, startSetup } from "./setup.server";
import { startIfOwed, usableSetup } from "./start.server";
import { claimBilling } from "./claim-billing";
import { stripeWebhook } from "./webhook.server";
import { setupStatusRequest } from "./setup-routes.server";

const [KEY, HOOK] = [["MEMBERSHIP", "STRIPE", "SECRET", "KEY"], ["MEMBERSHIP", "STRIPE", "WEBHOOK", "SECRET"]].map((p) => p.join("_"));
const AUTH = ["BETTER", "AUTH", "SECRET"].join("_");
const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ROSA = "00000000-0000-4000-8000-000000000001";
const AT = "2026-01-01T00:00:00.000Z";
const NOW = Date.parse("2026-12-10T12:00:00Z");

let db: DB;
let fake: FakeStripe;
let env: Record<string, string>;
const one = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });

beforeEach(async () => {
  fake = await startFakeStripe({ now: () => NOW });
  env = { PAYMENTS_ENABLED: "true", [KEY]: fake.key, [HOOK]: fake.webhookSecret, MEMBERSHIP_STRIPE_API_URL: fake.origin, APP_URL: "https://club.test" };
  for (const [name, value] of Object.entries({ ...env, [AUTH]: "x".repeat(40) })) vi.stubEnv(name, value);
  db = openDb(":memory:");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await fake.stop();
});

/** An application with a paid plan, sent signed out; its id. */
const apply = (email = "rosa@x.test", plan: "member" | "business" = "member") =>
  submitApplication(as(null), sampleApplication(email, { answers: { plan } }))!.id!;
/** Posts Stripe's events so far, signed, to the webhook. */
async function deliver() {
  for (const event of fake.events.splice(0)) {
    const body = JSON.stringify(event);
    const res = await stripeWebhook(db, new Request("https://club.test/api/stripe/webhook", {
      method: "POST", body, headers: { "content-length": String(Buffer.byteLength(body)), "stripe-signature": stripeSignature(fake.webhookSecret, body, Math.floor(NOW / 1000)) },
    }), env, NOW);
    expect(res.status).toBe(200);
  }
}
/** Step 5 to the end: Checkout opened, the card saved on Stripe's page, its events delivered. */
async function saveCard(application: string, period: "month" | "year" = "year", plan: "member" | "business" = "member", declined = false) {
  const { url } = await startSetup(db, { t: payToken(application, plan, NOW), period }, env, NOW);
  const session = url.split("/").pop()!;
  fake.complete(session, { declined });
  await deliver();
  return session;
}

describe("the payment link", () => {
  it("names its application and plan, and refuses one forged, changed or expired", () => {
    const t = payToken(ROSA, "business", NOW);
    expect(readPayToken(t, NOW)).toEqual({ applicationId: ROSA, plan: "business" });
    expect(readPayToken(t.replace(".business.", ".member."), NOW)).toBeNull();
    expect(readPayToken(t.slice(0, -2) + "xx", NOW)).toBeNull();
    expect(readPayToken(t, NOW + (PAY_LINK_DAYS + 1) * 86_400_000)).toBeNull();
    for (const bad of [undefined, "", "a.b.c.d", ROSA, `${t}.extra`]) expect(readPayToken(bad, NOW)).toBeNull();
  });

  it("is open past the PIN, with step 5's routes, and nothing else near them is", () => {
    for (const path of ["/join/pay", "/api/billing/setup", "/api/billing/setup-status"]) expect(isPinOpen(path), path).toBe(true);
    for (const path of ["/api/billing", "/api/billing/other", "/join/payment"]) expect(isPinOpen(path), path).toBe(false);
  });
});

describe("step 5: Stripe's Checkout in setup mode", () => {
  it("opens Checkout for her plan, yearly, and charges nothing", async () => {
    const application = apply();
    const { url } = await startSetup(db, { t: payToken(application, "member", NOW), period: "year" }, env, NOW);
    expect(url.startsWith(`${fake.origin}/checkout/cs_`)).toBe(true);
    const session = fake.objects.get(url.split("/").pop()!)!;
    expect(session).toMatchObject({ mode: "setup", success_url: "https://club.test/join/thanks?setup={CHECKOUT_SESSION_ID}" });
    expect(one("select plan, checkout_session_id, saved_at from billing_setups")).toEqual({ plan: "member_yearly", checkout_session_id: session.id, saved_at: null });
    expect([...fake.objects.values()].filter((o) => o.object === "subscription" || o.object === "invoice")).toEqual([]);
  });

  it("keeps one Stripe customer per application, however many times she opens it", async () => {
    const application = apply();
    await startSetup(db, { t: payToken(application, "member", NOW), period: "year" }, env, NOW);
    await startSetup(db, { t: payToken(application, "member", NOW), period: "year" }, env, NOW);
    expect(one("select count(*) as n from billing_customers")).toEqual({ n: 1 });
    expect([...fake.objects.values()].filter((o) => o.object === "customer")).toHaveLength(1);
    expect(one("select count(*) as n from billing_setups")).toEqual({ n: 2 });
  });

  it("picks the price on the server: the list price for a founding member too, never from the request", async () => {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', 'rosa@x.test', 1, ?, ?)`, ROSA, AT, AT);
    run("update profiles set founding_cohort = 'nb50' where id = ?", ROSA);
    const application = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "business" } }))!.id!;
    await startSetup(db, { t: payToken(application, "business", NOW), period: "year", plan: "member_yearly", price: 1 }, env, NOW);
    expect(one("select plan from billing_setups")).toEqual({ plan: "business_yearly" });
  });

  it("refuses while payments are off, with a bad or expired link, and without a yearly period", async () => {
    const application = apply();
    const t = payToken(application, "member", NOW);
    await expect(startSetup(db, { t, period: "year" }, { ...env, PAYMENTS_ENABLED: "false" }, NOW)).rejects.toMatchObject({ status: 404 });
    await expect(startSetup(db, { t: t.replace(".member.", ".business."), period: "year" }, env, NOW)).rejects.toMatchObject({ code: "INVALID_LINK" });
    await expect(startSetup(db, { t, period: "year" }, env, NOW + 31 * 86_400_000)).rejects.toMatchObject({ code: "INVALID_LINK" });
    await expect(startSetup(db, { t: payToken(ROSA, "member", NOW), period: "year" }, env, NOW)).rejects.toMatchObject({ code: "INVALID_LINK" });
    await expect(startSetup(db, { t, period: "week" }, env, NOW)).rejects.toMatchObject({ code: "INVALID" });
    await expect(startSetup(db, { t, period: "month" }, env, NOW)).rejects.toMatchObject({ status: 400 });
  });

  it("refuses a declined application and one closed as a duplicate", async () => {
    for (const set of ["status = 'declined'", "closed_as = 'duplicate', closed_at = '2026-12-01T00:00:00.000Z'"]) {
      const application = apply();
      run(`update applications set ${set} where id = ?`, application);
      await expect(startSetup(db, { t: payToken(application, "member", NOW), period: "year" }, env, NOW)).rejects.toMatchObject({ status: 409, code: "CLOSED" });
    }
    expect(one<{ n: number }>("select count(*) as n from billing_setups").n).toBe(0);
  });

  it("limits the return page's status checks per client", () => {
    const ask = () => setupStatusRequest(db, new Request("https://club.test/api/billing/setup-status?session=cs_x", { headers: { "cf-connecting-ip": "203.0.113.9" } })).status;
    for (let i = 0; i < 400; i++) expect(ask()).toBe(200);
    expect(ask()).toBe(429);
    expect(setupStatusRequest(db, new Request("https://club.test/api/billing/setup-status?session=cs_x", { headers: { "cf-connecting-ip": "203.0.113.10" } })).status).toBe(200);
  });

  it("says so when Stripe can't be reached, and stores no Stripe id it never got", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fake.failNext(503);
    await expect(startSetup(db, { t: payToken(apply(), "member", NOW), period: "year" }, env, NOW)).rejects.toMatchObject({ status: 503, code: "PAYMENT_UNAVAILABLE" });
    expect(one("select stripe_customer_id from billing_customers")).toEqual({ stripe_customer_id: null });
  });
});

describe("two presses at once", () => {
  it("open both pages on the one customer kept for her, even when they fall in different minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW + 59_000 });
    try {
      const t = payToken(apply(), "member", NOW);
      const first = startSetup(db, { t, period: "year" }, env, NOW);
      vi.setSystemTime(NOW + 61_000);
      await Promise.all([first, startSetup(db, { t, period: "year" }, env, NOW + 1)]);
      const { id } = one<{ id: string }>("select stripe_customer_id as id from billing_customers");
      const pages = [...fake.objects.values()].filter((o) => o.object === "checkout.session");
      expect(pages.map((s) => s.customer)).toEqual([id, id]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the card, recorded only from Stripe's signed event", () => {
  it("is saved once the event arrives, and the return page says so then, not before", async () => {
    const application = apply();
    const { url } = await startSetup(db, { t: payToken(application, "member", NOW), period: "year" }, env, NOW);
    const session = url.split("/").pop()!;
    expect(setupStatus(db, session)).toBe("pending");
    fake.complete(session);
    expect(setupStatus(db, session)).toBe("pending");
    await deliver();
    expect(setupStatus(db, session)).toBe("saved");
    expect(one<{ payment_method_id: string }>("select payment_method_id from billing_setups").payment_method_id).toMatch(/^pm_/);
    for (const other of ["cs_unknown", "nope", null]) expect(setupStatus(db, other)).toBe("unknown");
  });

  it("tells an approved member her card is saved as a member's, never to wait for an approval", async () => {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', 'rosa@x.test', 1, ?, ?)`, ROSA, AT, AT);
    const application = apply();
    run("update applications set user_id = ? where id = ?", ROSA, application);
    const { url } = await startSetup(db, { t: payToken(application, "member", NOW), period: "year" }, env, NOW);
    const session = url.split("/").pop()!;
    run("update profiles set status = 'approved' where id = ?", ROSA);
    expect(setupStatus(db, session)).toBe("pending");
    fake.complete(session);
    await deliver();
    expect(setupStatus(db, session)).toBe("member");
  });

  it("supersedes her older card when she saves another, so it is never charged", async () => {
    const application = apply();
    await saveCard(application, "year");
    await saveCard(application, "year");
    expect(db.prepare("select plan, superseded_at is not null as superseded from billing_setups order by id").all().map((r) => ({ ...r })))
      .toEqual([{ plan: "member_yearly", superseded: 1 }, { plan: "member_yearly", superseded: 0 }]);
  });

  it("keeps the card saved last current when Stripe's events arrive in the other order", async () => {
    const application = apply();
    const first = (await startSetup(db, { t: payToken(application, "member", NOW), period: "year" }, env, NOW)).url.split("/").pop()!;
    const second = (await startSetup(db, { t: payToken(application, "member", NOW), period: "year" }, env, NOW + 1)).url.split("/").pop()!;
    fake.complete(first);
    fake.complete(second);
    const saved = fake.events.filter((e) => e.type === "setup_intent.succeeded");
    saved[1].created = saved[0].created + 60;
    fake.events.reverse();
    await deliver();
    expect(db.prepare("select id, superseded_at is not null as superseded from billing_setups order by id").all().map((r) => ({ ...r })))
      .toEqual([{ id: expect.any(Number), superseded: 1 }, { id: expect.any(Number), superseded: 0 }]);
    expect(db.prepare("select checkout_session_id from billing_setups where superseded_at is null").get()).toEqual({ checkout_session_id: second });
  });

  it("never saves a card on a setup that reused a removed application's id", async () => {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', 'rosa@x.test', 1, ?, ?)`, ROSA, AT, AT);
    const send = () => submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "member" } }))!.id!;
    const removed = send();
    const kept = send();
    const old = (await startSetup(db, { t: payToken(removed, "member", NOW), period: "year" }, env, NOW)).url.split("/").pop()!;
    const id = one<{ id: number }>("select id from billing_setups").id;
    run("delete from billing_setups where application_id = ?", removed);
    await startSetup(db, { t: payToken(kept, "member", NOW), period: "year" }, env, NOW + 1);
    expect(one("select id, application_id from billing_setups")).toEqual({ id, application_id: kept });
    fake.complete(old);
    await deliver();
    expect(one("select saved_at from billing_setups")).toEqual({ saved_at: null });
  });

  it("gives a signed-in applicant one customer for all her applications", async () => {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', 'rosa@x.test', 1, ?, ?)`, ROSA, AT, AT);
    const member = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "member" } }))!.id!;
    const business = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "business" } }))!.id!;
    await saveCard(member, "year", "member");
    await saveCard(business, "year", "business");
    expect(db.prepare("select application_id, user_id from billing_customers").all().map((r) => ({ ...r }))).toEqual([{ application_id: member, user_id: ROSA }]);
    expect([...fake.objects.values()].filter((o) => o.object === "customer")).toHaveLength(1);
    expect(db.prepare("select plan, superseded_at is not null as superseded from billing_setups order by id").all().map((r) => ({ ...r })))
      .toEqual([{ plan: "member_yearly", superseded: 1 }, { plan: "business_yearly", superseded: 0 }]);
  });

  it("ignores an intent whose customer isn't the setup's", async () => {
    const application = apply();
    const { url } = await startSetup(db, { t: payToken(application, "member", NOW), period: "year" }, env, NOW);
    fake.complete(url.split("/").pop()!);
    const intent = fake.events.find((e) => e.type === "setup_intent.succeeded")!;
    (intent.data.object as { customer: string }).customer = "cus_someone_else";
    await deliver();
    expect(one("select saved_at from billing_setups")).toEqual({ saved_at: null });
  });
});

const verify = (id: string, email: string) => {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, ?, ?)`, id, email, AT, AT);
};

describe("her account's claim", () => {
  it("gives her account the customer of her newest card and supersedes the cards on her other applications", async () => {
    const first = apply("rosa@x.test", "member");
    const second = apply("rosa@x.test", "business");
    await saveCard(first, "year", "member");
    await saveCard(second, "year", "business");
    run("update billing_setups set saved_at = saved_at + 1000 where application_id = ?", second);
    verify(ROSA, "rosa@x.test");
    claimForAccount(db, ROSA);
    const customers = db.prepare("select application_id, user_id from billing_customers order by id").all().map((r) => ({ ...r }));
    expect(customers).toEqual([{ application_id: first, user_id: null }, { application_id: second, user_id: ROSA }]);
    expect(db.prepare("select application_id, superseded_at is not null as superseded from billing_setups order by id").all().map((r) => ({ ...r })))
      .toEqual([{ application_id: first, superseded: 1 }, { application_id: second, superseded: 0 }]);
    const before = db.prepare("select * from billing_setups order by id").all();
    claimBilling(db, ROSA);
    expect(db.prepare("select * from billing_setups order by id").all()).toEqual(before);
  });

  it("takes a card saved later on a Checkout left open on her application's own customer", async () => {
    const before = apply("rosa@x.test", "business");
    const open = (await startSetup(db, { t: payToken(before, "business", NOW), period: "year" }, env, NOW)).url.split("/").pop()!;
    verify(ROSA, "rosa@x.test");
    claimForAccount(db, ROSA);
    const hers = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "member" } }))!.id!;
    await saveCard(hers, "year", "member");
    fake.complete(open);
    const late = fake.events.find((e) => e.type === "setup_intent.succeeded")!;
    late.created += 60;
    await deliver();
    expect(one("select application_id from billing_customers where user_id = ?", ROSA)).toEqual({ application_id: before });
    expect(db.prepare("select plan, superseded_at is not null as superseded from billing_setups order by id").all().map((r) => ({ ...r })))
      .toEqual([{ plan: "business_yearly", superseded: 0 }, { plan: "member_yearly", superseded: 1 }]);
  });

  it("gives the applications that stay their last card back when the one holding the current card is removed", async () => {
    verify(ROSA, "rosa@x.test");
    verify(ADMIN, "admin@x.test");
    run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
    const kept = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "member" } }))!.id!;
    const removed = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "business" } }))!.id!;
    await saveCard(kept, "year", "member");
    await saveCard(removed, "year", "business");
    removeApplication(as(ADMIN), { id: removed, confirm: true });
    expect(db.prepare("select application_id, superseded_at is not null as superseded from billing_setups").all().map((r) => ({ ...r })))
      .toEqual([{ application_id: kept, superseded: 0 }]);
  });

  it("gives her account its other customer's card back when the application holding her current card is removed", async () => {
    const kept = apply("rosa@x.test", "member");
    const removed = apply("rosa@x.test", "business");
    await saveCard(kept, "year", "member");
    await saveCard(removed, "year", "business");
    run("update billing_setups set saved_at = saved_at + 1000 where application_id = ?", removed);
    verify(ROSA, "rosa@x.test");
    verify(ADMIN, "admin@x.test");
    run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
    claimForAccount(db, ROSA);
    removeApplication(as(ADMIN), { id: removed, confirm: true });
    expect(one("select application_id from billing_customers where user_id = ?", ROSA)).toEqual({ application_id: kept });
    expect(db.prepare("select application_id, superseded_at is not null as superseded from billing_setups").all().map((r) => ({ ...r })))
      .toEqual([{ application_id: kept, superseded: 0 }]);
  });

  it("takes no new card while a subscription runs, and one finished on an open Checkout never starts another once it ends", async () => {
    verify(ROSA, "rosa@x.test");
    const app = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "member" } }))!.id!;
    const old = (await startSetup(db, { t: payToken(app, "member", NOW), period: "year" }, env, NOW)).url.split("/").pop()!;
    await saveCard(app);
    run("update profiles set status = 'approved' where id = ?", ROSA);
    run("insert into subscriptions (user_id, stripe_subscription_id, stripe_customer_id, plan, status, created_at, updated_at) select ?, 'sub_1', stripe_customer_id, 'member_yearly', 'active', ?, ? from billing_customers", ROSA, NOW + 60_000, NOW);
    await expect(startSetup(db, { t: payToken(app, "member", NOW), period: "year" }, env, NOW)).rejects.toMatchObject({ status: 409, code: "ALREADY_SET_UP" });
    const row = one<{ id: number; created_at: number; customer: string }>("select s.id, s.created_at, c.stripe_customer_id as customer from billing_setups s join billing_customers c on c.id = s.billing_customer_id where checkout_session_id = ?", old);
    expect(recordSetup(db, { customer: row.customer, payment_method: "pm_later", metadata: { setup: String(row.id), at: String(row.created_at) } }, NOW + 9e6, NOW + 9e6, env)).toBe(true);
    expect(setupStatus(db, old)).toBe("member");
    run("update subscriptions set status = 'canceled'");
    expect(usableSetup(db, ROSA)).toBeUndefined();
    expect(startIfOwed(db, ROSA, "sign-in", env, NOW + 1e7)).toBe(false);
    // She saves one now that it has ended: that one starts it.
    expect((await startSetup(db, { t: payToken(app, "member", NOW), period: "year" }, env, NOW + 1e7)).url).toContain("/");
  });

  it("claims for neither of two accounts whose addresses differ only by case", async () => {
    const application = apply("rosa@x.test");
    await saveCard(application);
    verify(ROSA, "rosa@x.test");
    verify(ADMIN, "Rosa@x.test");
    claimForAccount(db, ROSA);
    expect(one("select user_id from billing_customers")).toEqual({ user_id: null });
  });
});

describe("/join's answer and the admin's list", () => {
  const post = (key: string, who: string | null = null) => {
    const text = JSON.stringify(sampleApplication("bea@x.test", { answers: { plan: "member" } }));
    return submitApplicationRequest(as(who), new Request("https://club.test/api/applications", {
      method: "POST", body: text, headers: { "content-type": "application/json", "content-length": String(text.length), "idempotency-key": key, "cf-connecting-ip": "203.0.113.7" },
    }));
  };

  it("answers step 5's link to her signed-in account, the same link on a replay and in her email, and 204 while off", async () => {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', 'bea@x.test', 1, ?, ?)`, ROSA, AT, AT);
    const { pay } = (await (await post("k-0000000000000001", ROSA)).json()) as { pay: string };
    expect(pay).toMatch(/^\/join\/pay\?t=/);
    expect(readPayToken(decodeURIComponent(pay.split("t=")[1]), Date.now())).toMatchObject({ plan: "member" });
    const again = (await (await post("k-0000000000000001", ROSA)).json()) as { pay: string };
    expect(again.pay).toBe(pay);
    expect(one<{ body: string }>("select body from outbox where subject = 'We got your application'").body).toContain(`https://club.test${pay}`);
    vi.stubEnv("PAYMENTS_ENABLED", "false");
    expect((await post("k-0000000000000002", ROSA)).status).toBe(204);
  });

  it("sends the link signed out only to the address applied with, so a stranger never gets one for her address", async () => {
    const answer = (await (await post("k-0000000000000004")).json()) as Record<string, unknown>;
    expect(answer).toEqual({ emailed: true });
    expect((await (await post("k-0000000000000004")).json())).toEqual({ emailed: true });
    expect(one<{ body: string }>("select body from outbox where subject = 'We got your application'").body).toContain("https://club.test/join/pay?t=");
  });

  it("puts the link in her thank-you email", async () => {
    await post("k-0000000000000003");
    const mail = one<{ body: string }>("select body from outbox where subject = 'We got your application'");
    expect(mail.body).toContain("Finish your payment details");
    expect(mail.body).toContain("https://club.test/join/pay?t=");
    expect(JSON.parse(one<{ look: string }>("select look from outbox where subject = 'We got your application'").look)).toEqual({ kind: "application.received" });
  });

  it("says card saved or no card beside a paid plan, and nothing while payments are off", async () => {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'A', 'admin@x.test', 1, ?, ?)`, ADMIN, AT, AT);
    run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
    const withCard = apply("a@x.test");
    apply("b@x.test");
    await saveCard(withCard);
    const cards = () => Object.fromEntries(adminApplications(as(ADMIN)).map((a) => [a.email, a.card]));
    expect(cards()).toEqual({ "a@x.test": "saved", "b@x.test": "none" });
    vi.stubEnv("PAYMENTS_ENABLED", "false");
    expect(cards()).toEqual({ "a@x.test": null, "b@x.test": null });
  });

  it("says card saved wherever approving would charge a card, a newer one on another application or not", async () => {
    verify(ROSA, "rosa@x.test");
    verify(ADMIN, "admin@x.test");
    run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
    const send = (plan: "member" | "business") => submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan } }))!.id!;
    const [first, second, third] = [send("member"), send("business"), send("member")];
    await saveCard(first, "year", "member");
    await saveCard(second, "year", "business");
    run("update billing_setups set saved_at = saved_at + 1000 where application_id = ?", second);
    claimBilling(db, ROSA);
    const card = (id: string) => adminApplications(as(ADMIN)).find((a) => a.id === id)!.card;
    // Her Member card is superseded by the Business one, yet it is what approving either Member application charges.
    expect([first, second, third].map(card)).toEqual(["saved", "saved", "saved"]);
    run("update applications set status = 'declined' where id = ?", first);
    expect(card(third)).toBe("none");
  });
});
