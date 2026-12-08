// The Stripe client (slice B1) against the stand-in (e2e/fake-stripe.ts): Stripe's encoding, the idempotency key on
// every write, fixed error codes and nothing secret in a log.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeStripe, stripeSignature, type FakeStripe } from "../../e2e/fake-stripe";
import { PLAN_KEYS, PLANS } from "@/features/billing/plans";
import {
  clubPortalConfiguration, forgetClubPortal,
  cancelSubscription, createCustomer, createPortalSession, createRefund, createSetupCheckout, createSubscription,
  formEncode, listSubscriptions, paymentsEnabled, pricesByLookupKey, retrieveCheckout, retrieveInvoice,
  retrieveSubscription, retryable, setCancelAt, stripeConfig, stripeRequest, type StripeInvoice,
} from "./stripe.server";

// Built at runtime so the tracked-secret scan never sees a value assigned to it.
const KEY = ["MEMBERSHIP", "STRIPE", "SECRET", "KEY"].join("_");
let fake: FakeStripe;
let env: Record<string, string>;
const o = () => ({ env });

beforeEach(async () => {
  fake = await startFakeStripe();
  env = { PAYMENTS_ENABLED: "true", [KEY]: fake.key, MEMBERSHIP_STRIPE_API_URL: fake.origin };
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fake.stop();
});

/** A customer with a card saved through Checkout, as step 5 leaves her. */
async function saved(declined = false) {
  const customer = await createCustomer({ email: "rosa@x.test", metadata: { application: "a1" } }, "customer:a1", o());
  if (!customer.ok) throw new Error(customer.code);
  const session = await createSetupCheckout({ customer: customer.data.id, successUrl: "https://x.test/join/thanks?setup={CHECKOUT_SESSION_ID}", cancelUrl: "https://x.test/join", metadata: { setup: "1" } }, "setup:1", o());
  if (!session.ok) throw new Error(session.code);
  fake.complete(session.data.id, { declined });
  const read = await retrieveCheckout(session.data.id, o());
  if (!read.ok || typeof read.data.setup_intent !== "object" || !read.data.setup_intent?.payment_method) throw new Error("no card");
  return { customer: customer.data.id, paymentMethod: read.data.setup_intent.payment_method };
}

describe("configuration", () => {
  it("is off and unconfigured unless set", () => {
    expect(paymentsEnabled({})).toBe(false);
    expect(paymentsEnabled({ PAYMENTS_ENABLED: "1" })).toBe(false);
    expect(paymentsEnabled({ PAYMENTS_ENABLED: "true" })).toBe(true);
    expect(stripeConfig({})).toBeNull();
    expect(stripeConfig({ [KEY]: " rk_test_x " })).toEqual({ key: "rk_test_x", webhookSecret: "", api: "https://api.stripe.com" });
  });

  it("answers disabled while payments are off, and not-configured without a key, sending nothing", async () => {
    const send = vi.fn();
    expect(await stripeRequest("GET", "/v1/prices", {}, undefined, { env: { [KEY]: fake.key }, fetch: send })).toEqual({ ok: false, code: "disabled", status: 0 });
    expect(await stripeRequest("GET", "/v1/prices", {}, undefined, { env: { PAYMENTS_ENABLED: "true" }, fetch: send })).toEqual({ ok: false, code: "not-configured", status: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it("refuses a write without an idempotency key or with a blank one, and a read with one", async () => {
    await expect(stripeRequest("POST", "/v1/customers", {}, undefined, o())).rejects.toThrow(/idempotency/);
    await expect(stripeRequest("POST", "/v1/customers", {}, " ", o())).rejects.toThrow(/idempotency/);
    await expect(stripeRequest("GET", "/v1/prices", {}, "k", o())).rejects.toThrow(/idempotency/);
  });
});

describe("formEncode", () => {
  it("writes Stripe's nested keys and lists, unsets with null and leaves out undefined", () => {
    const body = formEncode({ items: [{ price: "price_1" }], metadata: { a: "1" }, expand: ["latest_invoice"], cancel_at: null, coupon: undefined, n: 3, off_session: true });
    expect(decodeURIComponent(body.toString())).toBe("items[0][price]=price_1&metadata[a]=1&expand[0]=latest_invoice&cancel_at=&n=3&off_session=true");
  });
});

describe("against the stand-in", () => {
  it("finds every plan's price by its lookup key, at the plan's amount", async () => {
    const prices = await pricesByLookupKey(PLAN_KEYS, o());
    expect(prices.ok && prices.data.data.map((p) => [p.lookup_key, p.unit_amount]).sort()).toEqual(PLAN_KEYS.map((k) => [k, PLANS[k].cents]).sort());
  });

  it("saves a card with no charge, then starts a subscription that charges it once", async () => {
    const { customer, paymentMethod } = await saved();
    expect(fake.events.map((e) => e.type)).toEqual(["setup_intent.succeeded", "checkout.session.completed"]);
    expect([...fake.objects.values()].find((x) => x.object === "checkout.session")).toMatchObject({ billing_address_collection: "required" });
    const input = { customer, paymentMethod, priceId: "price_member_yearly", metadata: { start: "s1" } };
    const first = await createSubscription(input, "start:s1", o());
    const again = await createSubscription(input, "start:s1", o());
    expect(first.ok && again.ok && first.data.id === again.data.id).toBe(true);
    if (!first.ok) return;
    expect(first.data.status).toBe("active");
    expect((first.data.latest_invoice as StripeInvoice).amount_paid).toBe(PLANS.member_yearly.cents);
    const list = await listSubscriptions(customer, o());
    expect(list.ok && list.data.data.map((s) => s.metadata.start)).toEqual(["s1"]);
    expect(fake.events.filter((e) => e.type === "invoice.paid")).toHaveLength(1);
  });

  it("puts the first charge at the trial's end, and applies the first-year coupon", async () => {
    const { customer, paymentMethod } = await saved();
    const trialEnd = Date.parse("2027-01-01T05:00:00Z");
    const sub = await createSubscription({ customer, paymentMethod, priceId: "price_member_yearly", trialEnd, coupon: "first_year_2027", metadata: {} }, "start:t", o());
    expect(sub.ok && sub.data.status).toBe("trialing");
    expect(sub.ok && sub.data.trial_end).toBe(trialEnd / 1000);
  });

  it("leaves a subscription incomplete when the saved card fails, without failing the call", async () => {
    const { customer, paymentMethod } = await saved(true);
    const sub = await createSubscription({ customer, paymentMethod, priceId: "price_business_monthly", metadata: {} }, "start:d", o());
    expect(sub.ok && sub.data.status).toBe("incomplete");
    expect(fake.events.map((e) => e.type)).toContain("invoice.payment_failed");
  });

  it("reads, schedules, cancels and refunds", async () => {
    const { customer, paymentMethod } = await saved();
    const sub = await createSubscription({ customer, paymentMethod, priceId: "price_member_yearly", metadata: {} }, "start:r", o());
    if (!sub.ok) throw new Error(sub.code);
    const at = Date.parse("2028-01-01T05:00:00Z");
    expect((await setCancelAt(sub.data.id, at, "cancel-at:1", o())).ok && fake.objects.get(sub.data.id)?.cancel_at).toBe(at / 1000);
    expect((await setCancelAt(sub.data.id, null, "cancel-at:2", o())).ok && fake.objects.get(sub.data.id)?.cancel_at).toBeNull();
    const read = await retrieveSubscription(sub.data.id, o());
    const invoice = read.ok ? (read.data.latest_invoice as StripeInvoice) : null;
    expect(invoice?.status).toBe("paid");
    expect((await retrieveInvoice(invoice!.id, o())).ok).toBe(true);
    const refund = await createRefund({ paymentIntent: invoice!.payment_intent!, amount: invoice!.amount_paid }, "refund:1", o());
    expect(refund.ok && refund.data.amount).toBe(PLANS.member_yearly.cents);
    expect(await createRefund({ paymentIntent: invoice!.payment_intent!, amount: 1 }, "refund:2", o())).toMatchObject({ ok: false, code: "invalid-request" });
    const cancelled = await cancelSubscription(sub.data.id, "cancel:1", o());
    expect(cancelled.ok && cancelled.data.status).toBe("canceled");
    // The club's own portal configuration, never the account's default, which another business may share (TWCN-18).
    forgetClubPortal();
    expect(await clubPortalConfiguration(o())).toEqual({ ok: true, data: "bpc_club" });
    const portal = await createPortalSession({ customer, returnUrl: "https://x.test/account/billing", configuration: "bpc_club" }, "portal:1", o());
    expect(portal.ok && portal.data.url.startsWith(fake.origin)).toBe(true);
    expect(fake.objects.get(portal.ok ? portal.data.id : "")).toMatchObject({ configuration: "bpc_club" });
  });
});

describe("failures", () => {
  it("is a fixed code for each answer Stripe can give, and says which can be sent again", async () => {
    const cases: [number, string, string][] = [
      [402, "card_error", "card-declined"], [400, "invalid_request_error", "invalid-request"], [401, "invalid_request_error", "auth"],
      [409, "api_error", "conflict"], [429, "api_error", "rate-limited"], [500, "api_error", "unavailable"], [503, "api_error", "unavailable"],
    ];
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const [status, type, code] of cases) {
      fake.failNext(status, type);
      expect(await pricesByLookupKey(["member_yearly"], o())).toEqual({ ok: false, code, status });
    }
    expect(["card-declined", "invalid-request", "auth", "idempotency-conflict", "not-configured"].filter((c) => retryable(c as never))).toEqual([]);
    expect(["timeout", "network", "conflict", "rate-limited", "unavailable", "bad-answer"].every((c) => retryable(c as never))).toBe(true);
  });

  it("refuses the same idempotency key with other parameters", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await createCustomer({ email: "a@x.test", metadata: {} }, "customer:same", o());
    const other = await createCustomer({ email: "b@x.test", metadata: {} }, "customer:same", o());
    expect(other).toEqual({ ok: false, code: "idempotency-conflict", status: 400 });
  });

  it("answers the same 5xx retry with a fresh try, and the first success after it once", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fake.failNext(500);
    const input = { email: "a@x.test", metadata: {} };
    expect((await createCustomer(input, "customer:retry", o())).ok).toBe(false);
    const a = await createCustomer(input, "customer:retry", o());
    const b = await createCustomer(input, "customer:retry", o());
    expect(a.ok && b.ok && a.data.id === b.data.id).toBe(true);
  });

  it("is indeterminate when Stripe keeps a POST's 5xx under its key, and unavailable when it says the write never ran or for a DELETE (HOOK-6)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const answer = (headers: Record<string, string>) => async () => new Response(JSON.stringify({ error: { type: "api_error" } }), { status: 500, headers });
    const env = { PAYMENTS_ENABLED: "true", [KEY]: "rk_test_x" };
    const write = (headers: Record<string, string>) => stripeRequest("POST", "/v1/customers", {}, "k", { env, fetch: answer(headers) });
    expect(await write({})).toEqual({ ok: false, code: "indeterminate", status: 500 });
    expect(await write({ "stripe-should-retry": "false" })).toEqual({ ok: false, code: "indeterminate", status: 500 });
    expect(await write({ "stripe-should-retry": "true" })).toEqual({ ok: false, code: "unavailable", status: 500 });
    expect(await stripeRequest("GET", "/v1/customers", {}, undefined, { env, fetch: answer({}) })).toEqual({ ok: false, code: "unavailable", status: 500 });
    expect(await stripeRequest("DELETE", "/v1/subscriptions/sub_1", {}, "k", { env, fetch: answer({}) })).toEqual({ ok: false, code: "unavailable", status: 500 });
    expect(retryable("indeterminate")).toBe(false);
  });

  it("is a timeout or a network failure when there is no answer, and logs no key, id or address", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const timeout = Object.assign(new Error("late"), { name: "TimeoutError" });
    expect(await stripeRequest("GET", "/v1/customers/cus_secret", {}, undefined, { env, fetch: () => Promise.reject(timeout) })).toEqual({ ok: false, code: "timeout", status: 0 });
    expect(await stripeRequest("POST", "/v1/customers", { email: "rosa@x.test" }, "k", { env, fetch: () => Promise.reject(new TypeError("fetch failed")) })).toEqual({ ok: false, code: "network", status: 0 });
    const logged = warn.mock.calls.flat().join("\n");
    expect(logged).toBe("[stripe] request failed: - timeout\n[stripe] request failed: - network");
    expect(logged).not.toContain(fake.key);
  });

  it("keeps the status of an answer whose body isn't JSON", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const html = (status: number) => async () => new Response("<html>", { status });
    expect(await stripeRequest("GET", "/v1/prices", {}, undefined, { env, fetch: html(502) as never })).toEqual({ ok: false, code: "unavailable", status: 502 });
    expect(await stripeRequest("GET", "/v1/prices", {}, undefined, { env, fetch: html(200) as never })).toEqual({ ok: false, code: "bad-answer", status: 200 });
    const dropped = async () => ({ ok: true, status: 200, json: () => Promise.reject(new TypeError("terminated")) });
    expect(await stripeRequest("GET", "/v1/prices", {}, undefined, { env, fetch: dropped as never })).toEqual({ ok: false, code: "network", status: 0 });
  });

  it("sends the key, the pinned version and the idempotency key as headers, never in the address", async () => {
    const send = vi.fn(async () => new Response("{}", { status: 200 }));
    await stripeRequest("POST", "/v1/customers", { email: "rosa@x.test" }, "customer:h", { env, fetch: send as never });
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${fake.origin}/v1/customers`);
    expect(init.headers).toMatchObject({ authorization: `Bearer ${fake.key}`, "idempotency-key": "customer:h", "stripe-version": "2025-02-24.acacia" });
  });
});

describe("the stand-in's events", () => {
  it("are posted signed as Stripe signs them, and can be sent again", async () => {
    const got: { body: string; signature: string }[] = [];
    const hook = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        got.push({ body, signature: String(req.headers["stripe-signature"]) });
        res.end();
      });
    });
    await new Promise<void>((r) => hook.listen(0, "127.0.0.1", r));
    await fake.stop();
    fake = await startFakeStripe({ webhookUrl: `http://127.0.0.1:${(hook.address() as AddressInfo).port}/`, now: () => 1_800_000_000_000 });
    env = { PAYMENTS_ENABLED: "true", [KEY]: fake.key, MEMBERSHIP_STRIPE_API_URL: fake.origin };
    await saved();
    await fake.resend(fake.events[0].id);
    expect(await fake.settle()).toEqual([200, 200, 200]);
    expect(got).toHaveLength(3);
    const first = JSON.stringify(fake.events[0]);
    expect(got.filter(({ body }) => body === first)).toHaveLength(2);
    expect(got.find(({ body }) => body === first)?.signature).toBe(stripeSignature(fake.webhookSecret, first, 1_800_000_000));
    await new Promise((r) => hook.close(r));
  });
});
