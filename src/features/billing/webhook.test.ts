// Stripe's webhook and the sync it queues (membership payments slice B2): the signature before anything is read,
// each event once, the subscription's state read from Stripe as it is now, and the tier that follows from it, set
// only while the member's tier is payment's. Against the stand-in (e2e/fake-stripe.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeStripe, stripeSignature, type FakeEvent, type FakeStripe } from "../../../e2e/fake-stripe";
import { openDb, type DB } from "@/server/db";
import { isPinOpen } from "@/server/pin-open";
import { createCustomer, createSetupCheckout, createSubscription, retrieveCheckout, retrieveEvent, verifySignature } from "@/server/stripe.server";
import { csrfChecked } from "@/start";
import { HANDLERS, LEASE_MS, RETRY_AFTER_MS, SYNC_MAX_TRIES, WHILE_HELD, enqueueJob, maxTries, resyncLive, runBillingJobs } from "./jobs.server";
import { applySubscription, tierFor } from "./sync.server";
import { PLANS } from "./plans";
import { WEBHOOK_MAX_BYTES, replayHeldEvents, stripeWebhook } from "./webhook.server";

// Built at runtime so the tracked-secret scan never sees a value assigned to them.
const [KEY, HOOK] = [["MEMBERSHIP", "STRIPE", "SECRET", "KEY"], ["MEMBERSHIP", "STRIPE", "WEBHOOK", "SECRET"]].map((p) => p.join("_"));
const ROSA = "00000000-0000-4000-8000-000000000001";
const AT = "2026-01-01T00:00:00.000Z";
const NOW = Date.parse("2026-12-10T12:00:00Z");

let db: DB;
let fake: FakeStripe;
let clock: number;
let env: Record<string, string>;

const one = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);

beforeEach(async () => {
  clock = NOW;
  fake = await startFakeStripe({ now: () => clock });
  env = { PAYMENTS_ENABLED: "true", [KEY]: fake.key, [HOOK]: fake.webhookSecret, MEMBERSHIP_STRIPE_API_URL: fake.origin };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  db = openDb(":memory:");
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', 'rosa@x.test', 1, ?, ?)`, ROSA, AT, AT);
  run("update profiles set status = 'approved', tier = 'guest', tier_source = 'payment' where id = ?", ROSA);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await fake.stop();
});

/** Posts an event as Stripe does: its JSON, signed at `t` (seconds; now by default). */
function post(event: unknown, { t = Math.floor(clock / 1000), secret = fake.webhookSecret, signature }: { t?: number; secret?: string; signature?: string } = {}) {
  const body = JSON.stringify(event);
  return stripeWebhook(db, new Request("https://club.test/api/stripe/webhook", {
    method: "POST", body,
    headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), "stripe-signature": signature ?? stripeSignature(secret, body, t) },
  }), env, clock);
}
const deliver = async (events: FakeEvent[]) => {
  for (const event of events) expect((await post(event)).status).toBe(200);
};
const tick = (handlersNow = () => clock) => runBillingJobs(db, { now: handlersNow });
const tier = () => one<{ tier: string }>("select tier from profiles where id = ?", ROSA).tier;
const subscriptionRow = () => one<Record<string, unknown>>("select * from subscriptions order by id desc limit 1");

/** Her card saved and a subscription started on it, as B4's start will: the claim row first, then Stripe. */
async function started({ price = "price_member_yearly", declined = false, trialEnd }: { price?: string; declined?: boolean; trialEnd?: number } = {}) {
  const customer = await createCustomer({ email: "rosa@x.test", metadata: {} }, `customer:${Math.random()}`);
  if (!customer.ok) throw new Error(customer.code);
  const session = await createSetupCheckout({ customer: customer.data.id, successUrl: "https://club.test/ok", cancelUrl: "https://club.test/no", metadata: {} }, `setup:${Math.random()}`);
  if (!session.ok) throw new Error(session.code);
  fake.complete(session.data.id, { declined });
  const read = await retrieveCheckout(session.data.id);
  const pm = read.ok && typeof read.data.setup_intent === "object" ? read.data.setup_intent!.payment_method! : "";
  const claim = one<{ id: number }>(`insert into subscriptions (user_id, stripe_customer_id, plan, status, claimed_at, created_at, updated_at)
    values (?, ?, 'member_yearly', 'starting', ?, ?, ?) returning id`, ROSA, customer.data.id, clock, clock, clock).id;
  const sub = await createSubscription({ customer: customer.data.id, paymentMethod: pm, priceId: price, trialEnd, metadata: { claim: String(claim) } }, `start:${claim}`);
  if (!sub.ok) throw new Error(sub.code);
  return { claim, sub: sub.data, customer: customer.data.id };
}

describe("the webhook route", () => {
  it("is in CSRF_EXEMPT and open past the PIN, and nothing else near it is", () => {
    const checked = (path: string) => csrfChecked({ handlerType: "router", pathname: path, request: new Request(`https://club.test${path}`, { method: "POST" }) });
    expect(checked("/api/stripe/webhook")).toBe(false);
    expect(checked("/api/stripe/webhooks")).toBe(true);
    expect(isPinOpen("/api/stripe/webhook")).toBe(true);
    expect(isPinOpen("/api/stripe/other")).toBe(false);
  });

  it("answers 404 while payments are off, and 503 without the webhook secret", async () => {
    expect((await stripeWebhook(db, new Request("https://club.test/api/stripe/webhook", { method: "POST", body: "{}" }), {}, clock)).status).toBe(404);
    expect((await stripeWebhook(db, new Request("https://club.test/api/stripe/webhook", { method: "POST", body: "{}" }), { PAYMENTS_ENABLED: "true", [KEY]: "rk_test_x" }, clock)).status).toBe(503);
  });

  it("refuses an unsigned, mis-signed, stale or future event before reading it as JSON, and stores nothing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const event = { id: "evt_1", type: "customer.subscription.updated", data: { object: { id: "sub_1" } } };
    const refused = [
      await post(event, { signature: "" }),
      await post(event, { secret: "whsec_wrong" }),
      await post(event, { t: Math.floor(clock / 1000) - 301 }),
      await post(event, { t: Math.floor(clock / 1000) + 301 }),
      await post(event, { signature: "t=1,v1=zz" }),
    ];
    for (const res of refused) {
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "BAD_SIGNATURE" });
    }
    expect(one("select count(*) as n from billing_events")).toEqual({ n: 0 });
    const body = "not json";
    const signed = await stripeWebhook(db, new Request("https://club.test/api/stripe/webhook", { method: "POST", body, headers: { "content-length": "8", "stripe-signature": stripeSignature(fake.webhookSecret, body, Math.floor(clock / 1000)) } }), env, clock);
    expect(signed.status).toBe(400);
  });

  it("refuses a body of unknown size or over 1 MB from its Content-Length alone", async () => {
    const big = new Request("https://club.test/api/stripe/webhook", { method: "POST", body: "{}", headers: { "content-length": String(WEBHOOK_MAX_BYTES + 1) } });
    expect((await stripeWebhook(db, big, env, clock)).status).toBe(413);
    const unknown = new Request("https://club.test/api/stripe/webhook", { method: "POST", body: "{}" });
    unknown.headers.delete("content-length");
    expect((await stripeWebhook(db, unknown, env, clock)).status).toBe(411);
  });

  it("checks a signature among several, in constant time, on the raw bytes", () => {
    const raw = Buffer.from('{"a":"é"}');
    const good = stripeSignature("whsec_x", raw.toString("utf8"), 100).split(",")[1];
    expect(verifySignature(raw, `t=100,v1=${"0".repeat(64)},${good}`, "whsec_x", 100_000)).toBe(true);
    expect(verifySignature(raw, `t=100,${good}`, "", 100_000)).toBe(false);
    expect(verifySignature(Buffer.from('{"a":"e"}'), `t=100,${good}`, "whsec_x", 100_000)).toBe(false);
  });

  it("stores each event once, and queues one sync per subscription while one waits", async () => {
    const { sub } = await started();
    const created = fake.events.find((e) => e.type === "customer.subscription.created")!;
    const paid = fake.events.find((e) => e.type === "invoice.paid")!;
    await deliver([created, created, paid]);
    expect(one("select count(*) as n from billing_events")).toEqual({ n: 2 });
    expect(db.prepare("select kind, payload, status from billing_jobs").all().map((r) => ({ ...r }))).toEqual([
      { kind: "sync_subscription", payload: JSON.stringify({ subscription: sub.id }), status: "queued" },
    ]);
  });

  it("finds an invoice's subscription where a newer API version puts it", async () => {
    run("insert into billing_customers (stripe_customer_id, created_at) values ('cus_club', 0)");
    await deliver([{ id: "evt_basil", type: "invoice.paid", created: 0, data: { object: { id: "in_1", customer: "cus_club", parent: { subscription_details: { subscription: "sub_basil" } } } } }]);
    expect(one("select payload from billing_jobs")).toEqual({ payload: JSON.stringify({ subscription: "sub_basil" }) });
  });

  it("queues a fresh sync when the one waiting is pausing for a retry", async () => {
    enqueueJob(db, { kind: "sync_subscription", payload: { subscription: "sub_1" }, key: "sync:retrying" }, clock);
    run("update billing_jobs set next_at = ?", clock + RETRY_AFTER_MS[2]);
    run("insert into billing_customers (stripe_customer_id, created_at) values ('cus_club', 0)");
    await deliver([{ id: "evt_new", type: "customer.subscription.updated", created: 0, data: { object: { id: "sub_1", customer: "cus_club" } } }]);
    expect(one("select count(*) as n from billing_jobs where next_at <= ?", clock)).toEqual({ n: 1 });
  });

  it("stores an event of any other type and does nothing with it", async () => {
    await deliver([{ id: "evt_other", type: "customer.created", created: 0, data: { object: { id: "cus_1" } } }]);
    expect(one("select type, object_id, applied_at from billing_events")).toEqual({ type: "customer.created", object_id: "cus_1", applied_at: null });
    expect(one("select count(*) as n from billing_jobs")).toEqual({ n: 0 });
  });

  it("tells the admins of a disputed charge, once, naming no one, and changes nothing else (ruling 4)", async () => {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('adm', 'Ada', 'ada@x.test', 1, ?, ?)`, AT, AT);
    run("insert into user_roles (user_id, role) values ('adm', 'admin')");
    run("insert into billing_customers (user_id, stripe_customer_id, created_at) values (?, 'cus_club', 0)", ROSA);
    fake.objects.set("ch_1", { id: "ch_1", object: "charge", customer: "cus_club" });
    const disputed = { id: "evt_dispute", type: "charge.dispute.created", created: 0, data: { object: {
      id: "dp_1", object: "dispute", amount: 25000, currency: "usd", reason: "fraudulent", charge: "ch_1", payment_intent: "pi_1", evidence_details: { due_by: Date.parse("2027-01-20T00:00:00Z") / 1000 },
    } } };
    await deliver([disputed, disputed]);
    const mail = db.prepare("select recipient, subject, body from outbox").all() as { recipient: string; subject: string; body: string }[];
    expect(mail).toEqual([expect.objectContaining({ recipient: "ada@x.test", subject: "A payment was disputed" })]);
    expect(mail[0].body).toContain("A $250 payment was disputed with the card's bank (reason: fraudulent).");
    expect(mail[0].body).toContain("by 2027-01-20; the dispute is dp_1.");
    expect(mail[0].body).not.toContain("rosa");
    expect(one("select subject_type, subject_id, detail from audit_log where kind = 'billing.disputed'")).toEqual({
      subject_type: "stripe_dispute", subject_id: "dp_1", detail: JSON.stringify({ cents: 25000, reason: "fraudulent", due_by: "2027-01-20" }),
    });
    expect(one("select applied_at from billing_events")).toEqual({ applied_at: clock });
    expect(one("select count(*) as n from billing_jobs")).toEqual({ n: 0 });
    expect(tier()).toBe("guest");
  });

  it("says nothing of a dispute on another business's charge in a shared account, and asks Stripe again when it can't tell", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('adm', 'Ada', 'ada@x.test', 1, ?, ?)`, AT, AT);
    run("insert into user_roles (user_id, role) values ('adm', 'admin')");
    fake.objects.set("ch_other", { id: "ch_other", object: "charge", customer: "cus_other" });
    const foreign = (id: string, charge: string) => ({ id, type: "charge.dispute.created", created: 0, data: { object: { id: `dp_${id}`, object: "dispute", amount: 900, currency: "usd", reason: "general", charge, payment_intent: `pi_${id}` } } });
    await deliver([foreign("evt_d1", "ch_other"), foreign("evt_d2", "ch_unknown")]);
    expect(one("select count(*) as n from outbox")).toEqual({ n: 0 });
    expect(one("select count(*) as n from audit_log where kind = 'billing.disputed'")).toEqual({ n: 0 });
    expect(one("select count(*) as n from billing_events where applied_at is null")).toEqual({ n: 2 });
    fake.failNext(503);
    expect((await post(foreign("evt_d3", "ch_other"))).status).toBe(503);
    expect(one("select count(*) as n from billing_events where stripe_event_id = 'evt_d3'")).toEqual({ n: 0 });
  });

  it("tells the admins of a club refund that failed after Stripe called it done, and of no other business's (TIX-3)", async () => {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('adm', 'Ada', 'ada@x.test', 1, ?, ?)`, AT, AT);
    run("insert into user_roles (user_id, role) values ('adm', 'admin')");
    const failed = (id: string, refund: string, metadata: Record<string, string>) => ({ id, type: "refund.failed", created: 0, data: { object: { id: refund, object: "refund", status: "failed", amount: 25000, currency: "usd", payment_intent: `pi_${id}`, metadata } } });
    await deliver([failed("evt_rf", "re_1", { twc: "club" }), failed("evt_other", "re_2", {})]);
    const mail = db.prepare("select recipient, subject, body from outbox").all() as { recipient: string; subject: string; body: string }[];
    expect(mail).toEqual([expect.objectContaining({ recipient: "ada@x.test", subject: "A refund didn't go through after all" })]);
    expect(mail[0].body).toContain("A $250 refund that Stripe had reported done has failed");
    expect(one("select subject_id, detail from audit_log where kind = 'billing.refund_failed_later'")).toEqual({ subject_id: "re_1", detail: JSON.stringify({ cents: 25000 }) });
    // One Stripe was still sending: nothing was ended, so the mail never says to pay her another way and leave it there.
    run("insert into subscriptions (user_id, stripe_customer_id, stripe_subscription_id, plan, status, created_at, updated_at) values ('adm', 'cus_w', 'sub_w', 'business_yearly', 'active', 1, 1)");
    run("insert into billing_jobs (kind, payload, idempotency_key, status, next_at, created_at, updated_at) values ('refund', ?, 'k-1', 'queued', 1, 1, 1)", JSON.stringify({ refund: "re_3", subscription: "sub_w" }));
    await deliver([failed("evt_wait", "re_3", { twc: "club" })]);
    const { body } = one("select body from outbox order by rowid desc limit 1") as { body: string };
    expect(body).toContain("that Stripe was still sending has failed");
    expect(body).toContain("Her membership wasn't ended");
    // Declined meanwhile: it did end, and only the money is owed.
    run("update subscriptions set status = 'canceled'");
    await deliver([failed("evt_wait2", "re_3", { twc: "club" })]);
    const { body: ended } = one("select body from outbox order by rowid desc limit 1") as { body: string };
    expect(ended).toContain("Her membership has ended, and she hasn't had this money back");
    expect(ended).not.toContain("goes on");
  });

  it("stores another business's subscription and invoice events in a shared account, and does nothing with them (TWCN-18)", async () => {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('adm', 'Ada', 'ada@x.test', 1, ?, ?)`, AT, AT);
    run("insert into user_roles (user_id, role) values ('adm', 'admin')");
    await deliver([
      { id: "evt_o1", type: "customer.subscription.updated", created: 0, data: { object: { id: "sub_other", customer: "cus_other" } } },
      { id: "evt_o2", type: "invoice.payment_failed", created: 0, data: { object: { id: "in_other", customer: "cus_other", subscription: "sub_other", hosted_invoice_url: "https://invoice.stripe.com/i/x" } } },
      { id: "evt_o3", type: "invoice.paid", created: 0, data: { object: { id: "in_other2", customer: "cus_other", subscription: "sub_other" } } },
    ]);
    expect(one("select count(*) as n, count(applied_at) as applied from billing_events")).toEqual({ n: 3, applied: 0 });
    expect(one("select count(*) as n from billing_jobs")).toEqual({ n: 0 });
    expect(one("select count(*) as n from outbox")).toEqual({ n: 0 });
  });

  it("answers 500 when storing fails, so Stripe sends it again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.exec("drop table billing_events");
    expect((await post({ id: "evt_2", type: "invoice.paid", data: { object: { id: "in_1", subscription: "sub_1" } } })).status).toBe(500);
  });
});

describe("tier follows payment", () => {
  it("records a started subscription's state and gives her the plan's tier, read from Stripe, not from the event", async () => {
    const { claim, sub } = await started();
    await deliver(fake.events);
    await tick();
    expect(subscriptionRow()).toMatchObject({ id: claim, stripe_subscription_id: sub.id, status: "active", claimed_at: null, latest_paid_cents: PLANS.member_yearly.cents, latest_paid_at: NOW });
    expect(tier()).toBe("member");
    expect(one("select kind, detail from audit_log where kind = 'billing.tier'")).toMatchObject({ detail: expect.stringContaining('"to":"member"') });
  });

  it("ends in Stripe's current state whatever order the events arrive in", async () => {
    const { sub } = await started();
    fake.setStatus(sub.id, "canceled");
    await deliver([...fake.events].reverse());
    await tick();
    expect(subscriptionRow()).toMatchObject({ status: "canceled" });
    expect(tier()).toBe("guest");
  });

  it("keeps her tier through Stripe's retries, and drops it to guest when they end", async () => {
    const { sub } = await started({ price: "price_business_yearly" });
    await deliver(fake.events);
    await tick();
    expect(tier()).toBe("business");
    fake.setStatus(sub.id, "past_due");
    await deliver(fake.events.slice(-1));
    await tick();
    expect(tier()).toBe("business");
    fake.setStatus(sub.id, "unpaid");
    await deliver(fake.events.slice(-1));
    await tick();
    expect(tier()).toBe("guest");
    expect(one("select status from profiles where id = ?", ROSA)).toEqual({ status: "approved" });
  });

  it("gives a declined first charge guest until it is paid", async () => {
    await started({ declined: true });
    await deliver(fake.events);
    await tick();
    expect(subscriptionRow()).toMatchObject({ status: "incomplete", latest_paid_at: null });
    expect(tier()).toBe("guest");
  });

  it("leaves an admin's tier alone", async () => {
    run("update profiles set tier = 'business', tier_source = 'admin' where id = ?", ROSA);
    await started();
    await deliver(fake.events);
    await tick();
    expect(subscriptionRow()).toMatchObject({ status: "active" });
    expect(tier()).toBe("business");
  });

  it("never lets an ended old subscription take the tier her live one gives", async () => {
    const first = await started({ declined: true });
    fake.setStatus(first.sub.id, "incomplete_expired");
    await deliver(fake.events);
    await tick();
    const second = await started({ price: "price_business_yearly" });
    await deliver(fake.events.filter((e) => (e.data.object as { id?: string; subscription?: string }).id === second.sub.id || (e.data.object as { subscription?: string }).subscription === second.sub.id));
    await tick();
    expect(tier()).toBe("business");
    applySubscription(db, { ...first.sub, status: "incomplete_expired" }, clock);
    expect(tier()).toBe("business");
  });

  it("gives no tier for a price that is none of ours", async () => {
    const { sub } = await started();
    await deliver(fake.events);
    await tick();
    expect(tier()).toBe("member");
    applySubscription(db, { ...sub, status: "active", items: { data: [{ price: { id: "price_other", lookup_key: "gold" } }] }, latest_invoice: null }, clock);
    expect(tier()).toBe("guest");
    expect(subscriptionRow()).toMatchObject({ plan: "member_yearly", status: "active" });
  });

  it("keeps the tier of a price whose lookup key moved to a replacement, by the plan in its metadata", async () => {
    const { sub } = await started({ price: "price_business_yearly" });
    await deliver(fake.events);
    await tick();
    applySubscription(db, { ...sub, status: "active", items: { data: [{ price: { id: "price_old", lookup_key: null, metadata: { plan: "business_yearly" } } }] }, latest_invoice: null }, clock);
    expect(tier()).toBe("business");
  });

  it("changes nothing for a subscription that isn't ours", () => {
    expect(applySubscription(db, { id: "sub_x", customer: "cus_x", status: "active", items: { data: [] }, metadata: {} } as never, clock)).toBe("unknown");
    expect(tier()).toBe("guest");
  });

  it("maps statuses to tiers as the design says", () => {
    expect(["active", "trialing", "past_due"].map((s) => tierFor(s, "member_yearly"))).toEqual(["member", "member", "member"]);
    expect(["paused", "incomplete", "incomplete_expired", "canceled", "unpaid", "starting"].map((s) => tierFor(s, "business_yearly"))).toEqual(Array(6).fill("guest"));
  });

  it("names no one in a deleted member's rows, and a later event about her subscription still lands", async () => {
    const { sub } = await started();
    run(`delete from "user" where id = ?`, ROSA);
    await deliver(fake.events);
    await tick();
    expect(subscriptionRow()).toMatchObject({ user_id: null, status: "active", stripe_subscription_id: sub.id });
  });
});

describe("the billing jobs' worker", () => {
  it("retries a call Stripe may answer next time, after a growing pause, and gives up on one it can't", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sub } = await started();
    enqueueJob(db, { kind: "sync_subscription", payload: { subscription: sub.id }, key: "sync:a" }, clock);
    fake.failNext(503);
    await tick();
    expect(one("select status, tries, last_error, next_at from billing_jobs")).toEqual({ status: "queued", tries: 1, last_error: "unavailable", next_at: clock + RETRY_AFTER_MS[0] });
    await tick();
    expect(one("select tries from billing_jobs")).toEqual({ tries: 1 });
    clock += RETRY_AFTER_MS[0];
    await tick();
    expect(one("select status, last_error from billing_jobs")).toEqual({ status: "done", last_error: null });

    enqueueJob(db, { kind: "sync_subscription", payload: { subscription: "sub_missing" }, key: "sync:b" }, clock);
    await tick();
    expect(one("select status, last_error from billing_jobs where idempotency_key = 'sync:b'")).toEqual({ status: "failed", last_error: "invalid-request" });
    expect(one("select kind, detail from audit_log where kind = 'billing.job_failed'")).toMatchObject({ detail: expect.stringContaining('"code":"invalid-request"') });
  });

  it("keeps a sync trying hourly for about three days, then tells the admins (HOOK-5)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("APP_URL", "https://club.test");
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('admin-1', 'A', 'admin@x.test', 1, ?, ?)`, AT, AT);
    run("insert into user_roles (user_id, role) values ('admin-1', 'admin')");
    enqueueJob(db, { kind: "sync_subscription", payload: { subscription: "sub_1" }, key: "sync:down" }, clock);
    const down = { sync_subscription: async () => ({ done: false as const, code: "unavailable", retry: true }) };
    const start = clock;
    for (let i = 0; i < SYNC_MAX_TRIES; i++) {
      clock = one<{ next_at: number }>("select next_at from billing_jobs").next_at;
      await runBillingJobs(db, { handlers: down, now: () => clock });
      if (i < SYNC_MAX_TRIES - 1) expect(one("select status from billing_jobs")).toEqual({ status: "queued" });
    }
    expect(one("select status, tries, last_error from billing_jobs")).toEqual({ status: "failed", tries: SYNC_MAX_TRIES, last_error: "unavailable" });
    expect(clock - start).toBeGreaterThanOrEqual(72 * 60 * 60_000);
    expect(db.prepare("select recipient, subject, body from outbox").all()).toEqual([{
      recipient: "admin@x.test", subject: "A membership couldn't be brought up to date from Stripe", body: expect.stringContaining(`after ${SYNC_MAX_TRIES} tries`),
    }]);
    expect(maxTries("start_subscription")).toBe(6);
  });

  it("stores the same decision once, and takes back a job its worker lost", async () => {
    expect(enqueueJob(db, { kind: "sync_subscription", payload: { subscription: "sub_1" }, key: "sync:same" }, clock)).toBe(true);
    expect(enqueueJob(db, { kind: "sync_subscription", payload: { subscription: "sub_1" }, key: "sync:same" }, clock)).toBe(false);
    run("update billing_jobs set status = 'running', claimed_at = ?, tries = 1", clock);
    await runBillingJobs(db, { handlers: {}, now: () => clock + LEASE_MS });
    expect(one("select status, last_error from billing_jobs")).toEqual({ status: "queued", last_error: "lease-expired" });
  });

  it("leaves a kind with no handler untouched", async () => {
    // Every kind has a handler since B7b's refund; a release that runs fewer kinds is this handler list.
    enqueueJob(db, { kind: "refund", payload: {}, key: "refund:1" }, clock);
    await runBillingJobs(db, { now: () => clock, handlers: { sync_subscription: HANDLERS.sync_subscription } });
    expect(one("select status, tries from billing_jobs")).toEqual({ status: "queued", tries: 0 });
  });
});

describe("events while payments are off (ruling 5, TWCN-18)", () => {
  const DAY = 24 * 60 * 60_000;
  const offEnv = () => ({ ...env, PAYMENTS_ENABLED: undefined });
  const postOff = (event: unknown, secret = fake.webhookSecret) => {
    const body = JSON.stringify(event);
    return stripeWebhook(db, new Request("https://club.test/api/stripe/webhook", {
      method: "POST", body,
      headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), "stripe-signature": stripeSignature(secret, body, Math.floor(clock / 1000)) },
    }), offEnv(), clock);
  };
  /** A refund on a payment the site hasn't recorded: applied, it is kept in `stripe_refunds_seen`. */
  const refunded = (id: string): FakeEvent => ({ id, type: "charge.refunded", created: Math.floor(clock / 1000), data: { object: { id: `ch_${id}`, payment_intent: `pi_${id}`, amount_refunded: 2500 } } });
  const seen = () => db.prepare("select payment_intent_id from stripe_refunds_seen order by payment_intent_id").all().map((r) => (r as { payment_intent_id: string }).payment_intent_id);

  it("answers 404 with no webhook secret, as before, even with a key", async () => {
    const res = await stripeWebhook(db, new Request("https://club.test/api/stripe/webhook", { method: "POST", body: "{}" }), { [KEY]: fake.key }, clock);
    expect(res.status).toBe(404);
  });

  it("with the secret, still refuses a bad signature, stores each event once, applies a subscription's and holds the rest", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await postOff(refunded("evt_x"), "whsec_wrong")).status).toBe(400);
    const sub = { id: "evt_sub", type: "customer.subscription.updated", created: 0, data: { object: { id: "sub_1", customer: "cus_club" } } };
    run("insert into billing_customers (user_id, stripe_customer_id, created_at) values (?, 'cus_club', 0)", ROSA);
    for (const event of [sub, refunded("evt_r1"), refunded("evt_r1")]) expect((await postOff(event)).status).toBe(200);
    expect(db.prepare("select stripe_event_id, held_at, applied_at from billing_events order by stripe_event_id").all().map((r) => ({ ...r }))).toEqual([
      { stripe_event_id: "evt_r1", held_at: clock, applied_at: null },
      { stripe_event_id: "evt_sub", held_at: null, applied_at: clock },
    ]);
    expect(one("select kind, status from billing_jobs")).toEqual({ kind: "sync_subscription", status: "queued" });
    expect(seen()).toEqual([]);
  });

  it("applies the held events once payments are back on, reading each again from Stripe, oldest first", async () => {
    for (const id of ["evt_r1", "evt_r2"]) {
      fake.events.push(refunded(id));
      expect((await postOff(refunded(id))).status).toBe(200);
      clock += 1000;
    }
    const read = vi.fn((...args: Parameters<typeof retrieveEvent>) => retrieveEvent(...args));
    await replayHeldEvents(db, { env: offEnv(), now: () => clock, read });
    expect(read).not.toHaveBeenCalled();
    await replayHeldEvents(db, { env, now: () => clock, read });
    expect(read.mock.calls.map(([id]) => id)).toEqual(["evt_r1", "evt_r2"]);
    expect(seen()).toEqual(["pi_evt_r1", "pi_evt_r2"]);
    expect(one("select count(*) as n from billing_events where held_at is not null")).toEqual({ n: 0 });
    await replayHeldEvents(db, { env, now: () => clock, read });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("keeps an event held while Stripe can't answer, and drops one Stripe no longer has with an audit row", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fake.events.push(refunded("evt_old"));
    expect((await postOff(refunded("evt_old"))).status).toBe(200);
    fake.failNext(503);
    expect(await replayHeldEvents(db, { env, now: () => clock })).toBe(false);
    expect(one("select held_at from billing_events")).toEqual({ held_at: clock });
    // Until every held event is in, the worker runs everything but a start: a card saved while off may be among them.
    expect(Object.keys(WHILE_HELD).sort()).toEqual(Object.keys(HANDLERS).filter((k) => k !== "start_subscription").sort());
    clock += 31 * DAY;
    await replayHeldEvents(db, { env, now: () => clock });
    expect(one("select held_at, applied_at from billing_events")).toEqual({ held_at: null, applied_at: null });
    expect(seen()).toEqual([]);
    expect(one("select kind, subject_type, subject_id, detail from audit_log where kind = 'billing.event_lost'")).toEqual({
      kind: "billing.event_lost", subject_type: "stripe_event", subject_id: "evt_old", detail: JSON.stringify({ type: "charge.refunded", code: "invalid-request" }),
    });
  });

  it("tells the admins of a dispute on the club's charge held while payments were off, once it is read again", async () => {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('adm', 'Ada', 'ada@x.test', 1, ?, ?)`, AT, AT);
    run("insert into user_roles (user_id, role) values ('adm', 'admin')");
    run("insert into billing_customers (user_id, stripe_customer_id, created_at) values (?, 'cus_club', 0)", ROSA);
    fake.objects.set("ch_1", { id: "ch_1", object: "charge", customer: "cus_club" });
    const disputed: FakeEvent = { id: "evt_held_dispute", type: "charge.dispute.created", created: Math.floor(clock / 1000), data: { object: { id: "dp_1", object: "dispute", amount: 25000, currency: "usd", reason: "fraudulent", charge: "ch_1", payment_intent: "pi_1" } } };
    fake.events.push(disputed);
    expect((await postOff(disputed)).status).toBe(200);
    expect(one("select count(*) as n from outbox")).toEqual({ n: 0 });
    expect(await replayHeldEvents(db, { env, now: () => clock })).toBe(true);
    expect(db.prepare("select subject from outbox").all().map((r) => (r as { subject: string }).subject)).toEqual(["A payment was disputed"]);
    expect(one("select held_at, applied_at is not null as applied from billing_events")).toEqual({ held_at: null, applied: 1 });
  });

  it("replays a held dispute after the held Checkout it is on, so a guest's ticket is known as the club's", async () => {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('adm', 'Ada', 'ada@x.test', 1, ?, ?)`, AT, AT);
    run("insert into user_roles (user_id, role) values ('adm', 'admin')");
    const ticket = "t".repeat(16);
    run(`insert into event_tickets (id, event_uid, email, kind, cents, checkout_session_id, status, created_at, expires_at)
      values (?, 'panel', 'g@x.test', 'guest', 3000, 'cs_g', 'open', ?, ?)`, ticket, clock, clock + DAY);
    const made = Math.floor(clock / 1000);
    // Stripe told of the dispute first, while payments were off; the guest's payment it is on came after.
    const dispute: FakeEvent = { id: "evt_dispute_first", type: "charge.dispute.created", created: made, data: { object: { id: "dp_g", object: "dispute", amount: 3000, currency: "usd", reason: "general", charge: "ch_guest", payment_intent: "pi_guest" } } };
    const paid: FakeEvent = { id: "evt_paid_later", type: "checkout.session.completed", created: made, data: { object: {
      id: "cs_g", object: "checkout.session", mode: "payment", payment_status: "paid", payment_intent: "pi_guest", amount_total: 3000, metadata: { twc: "club", ticket },
    } } };
    for (const event of [dispute, paid]) {
      fake.events.push(event);
      expect((await postOff(event)).status).toBe(200);
      clock += 1000;
    }
    const read = vi.fn((...args: Parameters<typeof retrieveEvent>) => retrieveEvent(...args));
    expect(await replayHeldEvents(db, { env, now: () => clock, read })).toBe(true);
    expect(read.mock.calls.map(([id]) => id)).toEqual(["evt_paid_later", "evt_dispute_first"]);
    const alerts = db.prepare("select body from outbox where subject = 'A payment was disputed'").all() as { body: string }[];
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.body).toContain("A $30 payment (an event ticket) was disputed");
  });

  it("reads every held event in one pass, past a batch, and applies each as of when Stripe made it", async () => {
    const made = clock;
    for (let i = 0; i < 25; i++) {
      const e = refunded(`evt_b${String(i).padStart(2, "0")}`);
      fake.events.push(e);
      expect((await postOff(e)).status).toBe(200);
    }
    clock += 2 * DAY;
    expect(await replayHeldEvents(db, { env, now: () => clock })).toBe(true);
    expect(one("select count(*) as n from billing_events where held_at is not null")).toEqual({ n: 0 });
    expect(one("select count(*) as n, min(seen_at) as first, max(seen_at) as last from stripe_refunds_seen")).toEqual({ n: 25, first: made, last: made });
  });

  it("syncs every subscription Stripe may still change when the worker starts, once a day", () => {
    const add = (sub: string, status: string) => run(`insert into subscriptions (stripe_subscription_id, stripe_customer_id, plan, status, created_at, updated_at)
      values (?, 'cus_1', 'member_yearly', ?, ?, ?)`, sub, status, clock, clock);
    add("sub_trial", "trialing");
    add("sub_due", "past_due");
    add("sub_paused", "paused");
    add("sub_gone", "canceled");
    add("sub_expired", "incomplete_expired");
    expect(resyncLive(db, clock)).toBe(3);
    expect(resyncLive(db, clock + 60_000)).toBe(0);
    expect(db.prepare("select json_extract(payload, '$.subscription') as sub from billing_jobs order by id").all().map((r) => (r as { sub: string }).sub)).toEqual(["sub_trial", "sub_due", "sub_paused"]);
    expect(resyncLive(db, clock + DAY)).toBe(3);
  });
});
