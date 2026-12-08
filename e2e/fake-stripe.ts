// A stand-in for the club's Stripe account (membership payments, slice B1, SYE-57), for the unit tests, the built suite
// and the browser pass, like fake-cal.ts for Cal. It answers the calls src/server/stripe.server.ts makes, in Stripe's
// form encoding and shapes, with the prices of src/features/billing/plans.ts under their lookup keys: customers,
// Checkout in setup mode (its page at `/checkout/<id>` saves a card in one click), subscriptions (a trial, an off-session
// charge, a card that fails), invoices, refunds and portal sessions. Writes honour `Idempotency-Key` as Stripe does:
// the same key and body answer the first answer again, the same key with another body is an idempotency_error. Every
// change is an event, signed like Stripe's and posted to `webhookUrl` when one is set. `failNext` makes the next call
// fail, for the retry paths. It also answers scripts/stripe-setup.ts's calls (products, prices, the coupon, the portal's
// configuration and the webhook endpoint), and `account: "blank"` starts it as a new sandbox. Nothing is kept on disk.
import { createHmac, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { FIRST_YEAR_COUPON, FIRST_YEAR_COUPON_CENTS, PLAN_KEYS, PLANS } from "../src/features/billing/plans";
import { DEFAULT_DESCRIPTOR, PORTAL_RETURN_PATH, WEBHOOK_EVENTS, WEBHOOK_PATH } from "../src/features/billing/stripe-account";

type Obj = Record<string, unknown>;
type Answer = { status: number; body: Obj };
export type FakeEvent = { id: string; type: string; created: number; data: { object: Obj } };
export type FakeStripeOptions = {
  key?: string; webhookSecret?: string; webhookUrl?: string; now?: () => number;
  /** The site the account is set up for (its webhook endpoint and portal return), for the contract check. */
  site?: string;
  /**
   * `set-up` (the default): the account as docs/STRIPE-SETUP.md leaves it. `blank`: a new sandbox, with no price, coupon
   * or webhook endpoint and the customer portal's default configuration as Stripe first saves it, for scripts/stripe-setup.ts.
   */
  account?: "set-up" | "blank";
  /**
   * Another business's objects in the same account (TWCN-18): a product and its price, a coupon, a webhook endpoint at
   * its own address and the portal's default configuration, which the club's code must leave alone.
   */
  others?: boolean;
};
export type FakeStripe = {
  origin: string; key: string; webhookSecret: string;
  /** Stripe's objects by id, to read in a test. */
  objects: Map<string, Obj>;
  events: FakeEvent[];
  /** Every API call answered, in order, with the API version it asked for. */
  requests: { method: string; path: string; version: string | undefined }[];
  /** The next call answers `status` with Stripe's error shape (`type` defaults to api_error), and sends nothing. */
  failNext: (status: number, type?: string) => void;
  /**
   * Her click on Stripe's page: saves a card on an open setup session, or pays an open payment session (a ticket).
   * `declined` makes it a card that fails: a setup saves it anyway, a payment stays open and unpaid.
   */
  complete: (sessionId: string, card?: { declined?: boolean }) => Obj;
  /** Expires an open payment session, as Stripe does when her 30 minutes run out. */
  expire: (sessionId: string) => Obj;
  /** Sets a subscription's status (a renewal that failed, a retry that ended), with its event. */
  setStatus: (subscriptionId: string, status: string) => Obj;
  /**
   * Bills the next period now, as Stripe does when a trial ends or a period renews: an invoice for the price less a
   * `once` coupon on the first one, paid by her card (`active`) or failed when it declines (`past_due`, or
   * `incomplete` for a first payment). The period moves on either way.
   */
  bill: (subscriptionId: string) => Obj;
  /** Stripe's retry of her latest open invoice: paid unless her card still declines (then still `past_due`). */
  retry: (subscriptionId: string) => Obj;
  /** Refunds made from now on stay `pending` (a bank that settles later) until a test sets their status; `false` undoes it. */
  refundsPending: (on: boolean) => void;
  /** Posts an event again (Stripe retries, and sends some twice). */
  resend: (eventId: string) => Promise<number>;
  /** Waits for every event posted so far to be answered; returns their statuses in order. */
  settle: () => Promise<number[]>;
  stop: () => Promise<void>;
};

const id = (prefix: string) => `${prefix}_${randomBytes(12).toString("hex")}`;
const seconds = (ms: number) => Math.floor(ms / 1000);

/** Stripe's `Stripe-Signature` for a payload: `t=<seconds>,v1=<HMAC-SHA256 of "t.payload">`. */
export const stripeSignature = (secret: string, payload: string, t: number) =>
  `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex")}`;

/** Stripe's form encoding read back into objects and lists (`a[b][0][c]=x`). */
export function formDecode(body: string): Obj {
  const out: Obj = {};
  for (const [name, value] of new URLSearchParams(body)) {
    const path = name.replace(/\]/g, "").split("[");
    let at: Obj = out;
    path.forEach((part, i) => {
      if (i === path.length - 1) at[part] = value;
      else at = (at[part] ??= /^\d+$/.test(path[i + 1]) ? [] : {}) as Obj;
    });
  }
  return out;
}

const addPeriod = (from: number, interval: "month" | "year") => {
  const d = new Date(from);
  if (interval === "month") d.setUTCMonth(d.getUTCMonth() + 1);
  else d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.getTime();
};

export async function startFakeStripe(options: FakeStripeOptions = {}): Promise<FakeStripe> {
  const key = options.key ?? `rk_test_${randomBytes(12).toString("hex")}`;
  const webhookSecret = options.webhookSecret ?? `whsec_${randomBytes(16).toString("hex")}`;
  const now = options.now ?? Date.now;
  const objects = new Map<string, Obj>();
  const events: FakeEvent[] = [];
  const requests: FakeStripe["requests"] = [];
  const posted: Promise<number>[] = [];
  const seen = new Map<string, { fingerprint: string; answer: Answer }>();
  const failures: Answer[] = [];
  let pendingRefunds = false;
  // The API version the call being answered asked for: the portal's `subscription_pause` exists only from 2026-10-28.
  let asked = "";
  const pausing = () => asked >= "2026-10-28";
  const portalView = (o: Obj): Obj => {
    if (pausing()) return o;
    const { subscription_pause: _hidden, ...features } = o.features as Obj;
    return { ...o, features };
  };
  let origin = "";

  const site = options.site ?? "https://club.test";
  // The account itself: its statement descriptor is set in the Dashboard (step 1), never through the API.
  objects.set("acct_club", { id: "acct_club", object: "account", settings: { payments: { statement_descriptor: "TWC CLUB" } } });
  // The account's default portal configuration, as Stripe first saves it: the club's code never uses or changes it.
  objects.set("bpc_default", {
    id: "bpc_default", object: "billing_portal.configuration", active: true, is_default: true, default_return_url: null, metadata: {},
    features: {
      payment_method_update: { enabled: true }, invoice_history: { enabled: true }, customer_update: { enabled: true },
      subscription_cancel: { enabled: true }, subscription_update: { enabled: false }, subscription_pause: { enabled: false },
    },
  });
  if (options.others) {
    objects.set("prod_other", { id: "prod_other", object: "product", name: "Other business", active: true, metadata: {} });
    objects.set("price_other", { id: "price_other", object: "price", product: "prod_other", lookup_key: "other_monthly", metadata: {}, unit_amount: 999, currency: "usd", active: true, recurring: { interval: "month", usage_type: "licensed" } });
    objects.set("other_coupon", { id: "other_coupon", object: "coupon", amount_off: 500, currency: "usd", duration: "once", valid: true, max_redemptions: null, redeem_by: null, applies_to: null });
    objects.set("we_other", { id: "we_other", object: "webhook_endpoint", url: "https://other.example/stripe", status: "enabled", enabled_events: ["*"], api_version: "2026-11-18.endive" });
  }
  if (options.account !== "blank") {
    for (const [tier, name] of [["member", "Member"], ["business", "Business"], ["nonprofit", "Nonprofit"], ["founder_business", "Founder Business"]]) {
      objects.set(`twc_${tier}`, { id: `twc_${tier}`, object: "product", name, active: true, metadata: {}, statement_descriptor: DEFAULT_DESCRIPTOR });
    }
    for (const plan of PLAN_KEYS) {
      const { cents, period, tier, founderOnly } = PLANS[plan];
      objects.set(`price_${plan}`, { id: `price_${plan}`, object: "price", product: `twc_${founderOnly ? "founder_business" : tier}`, lookup_key: plan, metadata: { plan }, unit_amount: cents, currency: "usd", active: true, recurring: { interval: period, usage_type: "licensed" } });
    }
    objects.set(FIRST_YEAR_COUPON, { id: FIRST_YEAR_COUPON, object: "coupon", amount_off: FIRST_YEAR_COUPON_CENTS, currency: "usd", duration: "once", valid: true, max_redemptions: null, redeem_by: null, applies_to: null });
    // The account as docs/STRIPE-SETUP.md sets it up: one webhook endpoint and the portal's default configuration.
    objects.set("we_club", { id: "we_club", object: "webhook_endpoint", url: `${site}${WEBHOOK_PATH}`, status: "enabled", enabled_events: [...WEBHOOK_EVENTS], api_version: "2025-02-24.acacia" });
    objects.set("bpc_club", {
      id: "bpc_club", object: "billing_portal.configuration", active: true, is_default: false, default_return_url: `${site}${PORTAL_RETURN_PATH}`, metadata: { twc: "club" },
      features: {
        payment_method_update: { enabled: true }, invoice_history: { enabled: true }, customer_update: { enabled: false },
        subscription_cancel: { enabled: false }, subscription_update: { enabled: false }, subscription_pause: { enabled: false },
      },
    });
  }

  const post = (event: FakeEvent) => {
    if (!options.webhookUrl) return Promise.resolve(0);
    const payload = JSON.stringify(event);
    const sent = fetch(options.webhookUrl, {
      method: "POST", body: payload,
      headers: { "content-type": "application/json", "stripe-signature": stripeSignature(webhookSecret, payload, seconds(now())) },
    }).then((r) => r.status, () => 0);
    posted.push(sent);
    return sent;
  };
  const emit = (type: string, object: Obj) => {
    const event: FakeEvent = { id: id("evt"), type, created: seconds(now()), data: { object: structuredClone(object) } };
    events.push(event);
    void post(event);
  };

  const error = (status: number, type: string, message: string): Answer => ({ status, body: { error: { type, message } } });
  const missing = (what: string) => error(404, "invalid_request_error", `No such ${what}`);
  const expand = (object: Obj, fields: unknown) => {
    const list = Array.isArray(fields) ? fields : [];
    const copy = { ...object };
    for (const field of list) if (typeof copy[field] === "string" && objects.has(copy[field] as string)) copy[field] = objects.get(copy[field] as string);
    return copy;
  };

  function invoiceFor(sub: Obj, amount: number, paid: boolean, reason: "subscription_create" | "subscription_cycle" | "subscription_update"): Obj {
    const at = now();
    const invoice: Obj = {
      id: id("in"), object: "invoice", created: seconds(at), subscription: sub.id, customer: sub.customer, amount_due: amount, billing_reason: reason,
      amount_paid: paid ? amount : 0, status: paid ? "paid" : "open", payment_intent: amount > 0 ? id("pi") : null,
      hosted_invoice_url: `https://invoice.stripe.com/i/${String(sub.id)}`, status_transitions: { paid_at: paid ? seconds(at) : null },
    };
    objects.set(invoice.id as string, invoice);
    sub.latest_invoice = invoice.id;
    emit(paid ? "invoice.paid" : "invoice.payment_failed", invoice);
    return invoice;
  }

  function createSubscription(p: Obj): Answer {
    const customer = objects.get(String(p.customer));
    if (!customer) return missing("customer");
    const card = objects.get(String(p.default_payment_method));
    if (!card || card.customer !== customer.id) return missing("payment_method");
    const priceId = String((p.items as Obj[] | undefined)?.[0]?.price ?? "");
    const price = objects.get(priceId);
    if (!price || price.object !== "price") return missing("price");
    const coupon = (p.discounts as Obj[] | undefined)?.[0]?.coupon;
    if (coupon !== undefined && !objects.has(String(coupon))) return missing("coupon");
    const start = now();
    const trialEnd = p.trial_end === undefined ? null : Number(p.trial_end) * 1000;
    if (trialEnd !== null && trialEnd <= start) return error(400, "invalid_request_error", "trial_end must be in the future");
    const interval = (price.recurring as { interval: "month" | "year" }).interval;
    const periodEnd = trialEnd ?? addPeriod(start, interval);
    const sub: Obj = {
      id: id("sub"), object: "subscription", customer: customer.id, status: "active", default_payment_method: card.id,
      current_period_start: seconds(start), current_period_end: seconds(periodEnd), trial_end: trialEnd === null ? null : seconds(trialEnd),
      cancel_at: null, canceled_at: null, items: { data: [{ id: id("si"), quantity: 1, price: { ...price } }] },
      discount: coupon === undefined ? null : { coupon: objects.get(String(coupon)) }, latest_invoice: null, metadata: p.metadata ?? {},
    };
    objects.set(sub.id as string, sub);
    if (trialEnd !== null) {
      sub.status = "trialing";
      invoiceFor(sub, 0, true, "subscription_create");
    } else {
      const off = coupon === undefined ? 0 : Number(objects.get(String(coupon))?.amount_off ?? 0);
      const paid = !card.declined;
      sub.status = paid ? "active" : "incomplete";
      invoiceFor(sub, Math.max(0, Number(price.unit_amount) - off), paid, "subscription_create");
    }
    emit("customer.subscription.created", sub);
    return { status: 200, body: expand(sub, p.expand) };
  }

  function route(method: string, path: string, p: Obj): Answer {
    let m: RegExpMatchArray | null;
    if (method === "POST" && path === "/v1/customers") {
      const customer = { id: id("cus"), object: "customer", email: p.email ?? null, metadata: p.metadata ?? {} };
      objects.set(customer.id, customer);
      return { status: 200, body: customer };
    }
    if (method === "POST" && path === "/v1/checkout/sessions" && p.mode === "payment") {
      const item = (p.line_items as Obj[] | undefined)?.[0];
      const data = item?.price_data as Obj | undefined;
      const amount = Number(data?.unit_amount);
      if (!data || data.currency !== "usd" || !Number.isInteger(amount) || amount < 50) return error(400, "invalid_request_error", "line_items[0][price_data] needs currency usd and a unit_amount of at least 50");
      if (p.expires_at !== undefined && Number(p.expires_at) * 1000 - now() < 30 * 60_000) return error(400, "invalid_request_error", "expires_at must be at least 30 minutes from now");
      const session: Obj = {
        id: id("cs_test"), object: "checkout.session", mode: "payment", status: "open", payment_status: "unpaid",
        amount_total: amount * Number(item?.quantity ?? 1), currency: "usd", customer_email: p.customer_email ?? null,
        payment_intent: null, success_url: p.success_url, cancel_url: p.cancel_url, metadata: p.metadata ?? {},
        intent_metadata: (p.payment_intent_data as Obj | undefined)?.metadata ?? {}, expires_at: Number(p.expires_at) || null,
        statement_descriptor_suffix: (p.payment_intent_data as Obj | undefined)?.statement_descriptor_suffix ?? null,
        name: (data.product_data as Obj | undefined)?.name ?? null,
      };
      session.url = `${origin}/checkout/${String(session.id)}`;
      objects.set(session.id as string, session);
      return { status: 200, body: session };
    }
    if (method === "POST" && path === "/v1/checkout/sessions") {
      if (p.mode !== "setup") return error(400, "invalid_request_error", "only setup and payment mode are faked");
      if (!objects.has(String(p.customer))) return missing("customer");
      const session: Obj = {
        id: id("cs_test"), object: "checkout.session", mode: "setup", status: "open", customer: p.customer,
        setup_intent: null, success_url: p.success_url, cancel_url: p.cancel_url, metadata: p.metadata ?? {},
        billing_address_collection: p.billing_address_collection ?? null,
        intent_metadata: (p.setup_intent_data as Obj | undefined)?.metadata ?? {},
      };
      session.url = `${origin}/checkout/${String(session.id)}`;
      objects.set(session.id as string, session);
      return { status: 200, body: session };
    }
    if (method === "POST" && (m = path.match(/^\/v1\/checkout\/sessions\/([\w-]+)\/expire$/))) {
      const session = objects.get(m[1]);
      if (!session || session.object !== "checkout.session") return missing("session");
      if (session.status !== "open") return error(400, "invalid_request_error", "Only Checkout Sessions with a status of open can be expired.");
      return { status: 200, body: expire(m[1]) };
    }
    // Stripe keeps an event 30 days.
    if (method === "GET" && (m = path.match(/^\/v1\/events\/(\w+)$/))) {
      const event = events.find((e) => e.id === m![1] && e.created > seconds(now()) - 30 * 24 * 60 * 60);
      return event ? { status: 200, body: structuredClone(event) } : missing("event");
    }
    if (method === "GET" && (m = path.match(/^\/v1\/checkout\/sessions\/([\w-]+)$/))) {
      const session = objects.get(m[1]);
      return session ? { status: 200, body: expand(session, p.expand) } : missing("checkout session");
    }
    if (method === "POST" && path === "/v1/subscriptions") return createSubscription(p);
    if (method === "GET" && path === "/v1/subscriptions") {
      const data = [...objects.values()].filter((o) => o.object === "subscription" && o.customer === p.customer).map((s) => expand(s, p.expand));
      return { status: 200, body: { object: "list", data, has_more: false } };
    }
    if (method === "DELETE" && (m = path.match(/^\/v1\/subscriptions\/(\w+)\/discount$/))) {
      const sub = objects.get(m[1]);
      if (!sub || sub.object !== "subscription") return missing("subscription");
      if (!sub.discount) return error(404, "invalid_request_error", "No active discount for this subscription");
      sub.discount = null;
      emit("customer.subscription.updated", sub);
      return { status: 200, body: { object: "discount", deleted: true } };
    }
    if ((m = path.match(/^\/v1\/subscriptions\/(\w+)$/))) {
      const sub = objects.get(m[1]);
      if (!sub || sub.object !== "subscription") return missing("subscription");
      if (method === "GET") return { status: 200, body: expand(sub, p.expand) };
      if (method === "DELETE") {
        if (sub.status !== "canceled") {
          Object.assign(sub, { status: "canceled", canceled_at: seconds(now()) });
          emit("customer.subscription.deleted", sub);
        }
        return { status: 200, body: sub };
      }
      if (method === "POST") {
        if ("cancel_at" in p) sub.cancel_at = p.cancel_at === "" ? null : Number(p.cancel_at);
        const change = (p.items as Obj[] | undefined)?.[0];
        if (change) {
          const item = (sub.items as { data: Obj[] }).data.find((i) => i.id === change.id);
          const price = objects.get(String(change.price));
          if (!item) return missing("subscription item");
          if (!price || price.object !== "price") return missing("price");
          const was = Number((item.price as Obj).unit_amount);
          // Prorated and invoiced now, outside a trial: the fake charges the whole difference. With
          // `pending_if_incomplete`, a card that declines leaves the old price (Stripe's pending update).
          const card = objects.get(String(sub.default_payment_method));
          const owed = sub.status === "active" && p.proration_behavior === "always_invoice";
          const declined = owed && !!card?.declined;
          if (owed) invoiceFor(sub, Math.max(0, Number(price.unit_amount) - was), !declined, "subscription_update");
          if (!declined || p.payment_behavior !== "pending_if_incomplete") {
            item.price = { ...price };
            delete sub.pending_update;
          } else sub.pending_update = { subscription_items: [{ id: item.id, price: price.id }] };
        }
        emit("customer.subscription.updated", sub);
        return { status: 200, body: expand(sub, p.expand) };
      }
    }
    if (method === "GET" && path === "/v1/invoices") {
      // Newest first, as Stripe lists them.
      const data = [...objects.values()].filter((o) => o.object === "invoice" && o.subscription === p.subscription && (p.status === undefined || o.status === p.status)).reverse();
      return { status: 200, body: { object: "list", data: data.slice(0, Number(p.limit ?? 10)), has_more: data.length > Number(p.limit ?? 10) } };
    }
    if (method === "POST" && (m = path.match(/^\/v1\/invoices\/(\w+)\/void$/))) {
      const invoice = objects.get(m[1]);
      if (invoice?.object !== "invoice") return missing("invoice");
      if (invoice.status !== "open") return error(400, "invalid_request_error", "You can only void an open invoice");
      invoice.status = "void";
      emit("invoice.voided", invoice);
      return { status: 200, body: invoice };
    }
    if (method === "GET" && (m = path.match(/^\/v1\/invoices\/(\w+)$/))) {
      const invoice = objects.get(m[1]);
      return invoice?.object === "invoice" ? { status: 200, body: invoice } : missing("invoice");
    }
    if (method === "POST" && path === "/v1/refunds") {
      const intent = objects.get(String(p.payment_intent));
      const invoice = intent?.object === "payment_intent" ? intent
        : [...objects.values()].find((o) => o.object === "invoice" && o.payment_intent === p.payment_intent && o.payment_intent !== null);
      if (!invoice) return missing("payment_intent");
      const left = Number(invoice.amount_paid) - Number(invoice.amount_refunded ?? 0);
      const amount = Number(p.amount ?? left);
      if (!(amount > 0) || amount > left) return error(400, "invalid_request_error", "amount is more than is left to refund");
      invoice.amount_refunded = Number(invoice.amount_refunded ?? 0) + amount;
      const refund = { id: id("re"), object: "refund", status: pendingRefunds ? "pending" : "succeeded", amount, payment_intent: p.payment_intent, metadata: p.metadata ?? {} };
      objects.set(refund.id, refund);
      emit("charge.refunded", { id: id("ch"), object: "charge", payment_intent: p.payment_intent, amount_refunded: invoice.amount_refunded });
      return { status: 200, body: refund };
    }
    if (method === "GET" && (m = path.match(/^\/v1\/charges\/(\w+)$/))) {
      const charge = objects.get(m[1]);
      return charge?.object === "charge" ? { status: 200, body: charge } : missing("charge");
    }
    if (method === "GET" && (m = path.match(/^\/v1\/refunds\/(\w+)$/))) {
      const refund = objects.get(m[1]);
      return refund?.object === "refund" ? { status: 200, body: refund } : missing("refund");
    }
    if (method === "POST" && path === "/v1/billing_portal/sessions") {
      if (!objects.has(String(p.customer))) return missing("customer");
      if (p.configuration !== undefined && objects.get(String(p.configuration))?.object !== "billing_portal.configuration") return missing("billing portal configuration");
      const session = { id: id("bps"), object: "billing_portal.session", customer: p.customer, return_url: p.return_url, configuration: p.configuration ?? "bpc_default", url: "" };
      session.url = `${origin}/portal/${session.id}`;
      objects.set(session.id, session);
      return { status: 200, body: session };
    }
    if (method === "GET" && (m = path.match(/^\/v1\/coupons\/(\w+)$/))) {
      const coupon = objects.get(m[1]);
      return coupon?.object === "coupon" ? { status: 200, body: coupon } : missing("coupon");
    }
    if (method === "GET" && path === "/v1/webhook_endpoints") {
      return { status: 200, body: { object: "list", data: [...objects.values()].filter((o) => o.object === "webhook_endpoint"), has_more: false } };
    }
    if (method === "GET" && path === "/v1/billing_portal/configurations") {
      const data = [...objects.values()].filter((o) => o.object === "billing_portal.configuration"
        && (p.active === undefined || String(o.active) === p.active) && (p.is_default === undefined || String(o.is_default) === p.is_default));
      return { status: 200, body: { object: "list", data: data.map(portalView), has_more: false } };
    }
    if (method === "GET" && (path === "/v1/products" || path === "/v1/coupons")) {
      const kind = path === "/v1/products" ? "product" : "coupon";
      return { status: 200, body: { object: "list", data: [...objects.values()].filter((o) => o.object === kind), has_more: false } };
    }
    if (method === "GET" && path === "/v1/refunds") {
      const data = [...objects.values()].filter((o) => o.object === "refund" && o.payment_intent === p.payment_intent);
      return { status: 200, body: { object: "list", data, has_more: false } };
    }
    if (method === "GET" && path === "/v1/prices") {
      const keys = Array.isArray(p.lookup_keys) ? p.lookup_keys : [];
      const data = [...objects.values()].filter((o) => o.object === "price" && keys.includes(o.lookup_key) && String(o.active) === (p.active ?? "true"));
      return { status: 200, body: { object: "list", data, has_more: false } };
    }
    if (method === "GET" && path === "/v1/account") {
      const account = objects.get("acct_club");
      return account ? { status: 200, body: account } : error(403, "invalid_request_error", "The provided key does not have the required permissions");
    }
    // The account's setup (scripts/stripe-setup.ts): products, prices, the coupon, the portal and the webhook endpoint.
    const flag = (value: unknown) => value === "true";
    if (method === "GET" && (m = path.match(/^\/v1\/products\/(\w+)$/))) {
      const product = objects.get(m[1]);
      return product?.object === "product" ? { status: 200, body: product } : missing("product");
    }
    if (method === "POST" && path === "/v1/products") {
      const productId = typeof p.id === "string" ? p.id : id("prod");
      if (objects.has(productId)) return error(400, "invalid_request_error", "Product already exists");
      const product = { id: productId, object: "product", name: p.name, active: true, metadata: p.metadata ?? {}, statement_descriptor: p.statement_descriptor ?? null };
      objects.set(productId, product);
      return { status: 200, body: product };
    }
    if (method === "POST" && (m = path.match(/^\/v1\/products\/(\w+)$/))) {
      const product = objects.get(m[1]);
      if (product?.object !== "product") return missing("product");
      if (p.active !== undefined) product.active = flag(p.active);
      if (p.statement_descriptor !== undefined) product.statement_descriptor = p.statement_descriptor || null;
      return { status: 200, body: product };
    }
    if (method === "POST" && path === "/v1/prices") {
      if (objects.get(String(p.product))?.object !== "product") return missing("product");
      const holder = [...objects.values()].find((o) => o.object === "price" && p.lookup_key !== undefined && o.lookup_key === p.lookup_key);
      if (holder && !flag(p.transfer_lookup_key)) return error(400, "invalid_request_error", "A price with this lookup_key already exists");
      if (holder) holder.lookup_key = null;
      const recurring = p.recurring as Obj | undefined;
      const price = {
        id: id("price"), object: "price", product: p.product, lookup_key: p.lookup_key ?? null, nickname: p.nickname ?? null, metadata: p.metadata ?? {},
        unit_amount: Number(p.unit_amount), currency: p.currency, active: true,
        recurring: recurring ? { interval: recurring.interval, interval_count: Number(recurring.interval_count ?? 1), usage_type: recurring.usage_type ?? "licensed" } : null,
      };
      objects.set(price.id, price);
      return { status: 200, body: price };
    }
    if (method === "POST" && (m = path.match(/^\/v1\/prices\/(\w+)$/))) {
      const price = objects.get(m[1]);
      if (price?.object !== "price") return missing("price");
      if (p.metadata !== undefined) price.metadata = { ...(price.metadata as Obj), ...(p.metadata as Obj) };
      if (p.active !== undefined) price.active = flag(p.active);
      return { status: 200, body: price };
    }
    if (method === "POST" && path === "/v1/coupons") {
      const couponId = typeof p.id === "string" ? p.id : id("coupon");
      if (objects.has(couponId)) return error(400, "invalid_request_error", "Coupon already exists");
      const coupon = {
        id: couponId, object: "coupon", name: p.name ?? null, amount_off: p.amount_off === undefined ? null : Number(p.amount_off), percent_off: null,
        currency: p.currency ?? null, duration: p.duration, valid: true, max_redemptions: null, redeem_by: null, applies_to: null,
      };
      objects.set(couponId, coupon);
      return { status: 200, body: coupon };
    }
    if (method === "POST" && path === "/v1/billing_portal/configurations") {
      if ((p.features as Obj | undefined)?.subscription_pause !== undefined && !pausing()) return error(400, "invalid_request_error", "Received unknown parameter: features[subscription_pause]");
      const features: Record<string, Obj> = {};
      for (const [name, value] of Object.entries((p.features ?? {}) as Record<string, Obj>)) features[name] = { enabled: flag(value.enabled) };
      const portal = { id: id("bpc"), object: "billing_portal.configuration", active: true, is_default: false, default_return_url: p.default_return_url ?? null, metadata: p.metadata ?? {}, features };
      objects.set(portal.id, portal);
      return { status: 200, body: portalView(portal) };
    }
    if (method === "POST" && (m = path.match(/^\/v1\/billing_portal\/configurations\/(\w+)$/))) {
      const portal = objects.get(m[1]);
      if (portal?.object !== "billing_portal.configuration") return missing("billing portal configuration");
      if ((p.features as Obj | undefined)?.subscription_pause !== undefined && !pausing()) return error(400, "invalid_request_error", "Received unknown parameter: features[subscription_pause]");
      for (const [name, value] of Object.entries((p.features ?? {}) as Record<string, Obj>)) {
        const features = portal.features as Record<string, Obj>;
        features[name] = { ...features[name], ...(value.enabled === undefined ? {} : { enabled: flag(value.enabled) }) };
      }
      if (p.default_return_url !== undefined) portal.default_return_url = p.default_return_url || null;
      if (p.metadata !== undefined) portal.metadata = { ...(portal.metadata as Obj), ...(p.metadata as Obj) };
      if (p.active !== undefined) portal.active = flag(p.active);
      return { status: 200, body: portalView(portal) };
    }
    if (method === "POST" && path === "/v1/webhook_endpoints") {
      if (!Array.isArray(p.enabled_events) || typeof p.url !== "string") return error(400, "invalid_request_error", "Missing required param");
      const endpoint = { id: id("we"), object: "webhook_endpoint", url: p.url, status: "enabled", enabled_events: p.enabled_events, api_version: p.api_version ?? "2026-11-18.endive", description: p.description ?? null };
      objects.set(endpoint.id, endpoint);
      return { status: 200, body: { ...endpoint, secret: `whsec_${randomBytes(16).toString("hex")}` } };
    }
    if (method === "POST" && (m = path.match(/^\/v1\/webhook_endpoints\/(\w+)$/))) {
      const endpoint = objects.get(m[1]);
      if (endpoint?.object !== "webhook_endpoint") return missing("webhook endpoint");
      if (Array.isArray(p.enabled_events)) endpoint.enabled_events = p.enabled_events;
      if (p.disabled !== undefined) endpoint.status = flag(p.disabled) ? "disabled" : "enabled";
      return { status: 200, body: endpoint };
    }
    return error(404, "invalid_request_error", "Unrecognized request URL");
  }

  function complete(sessionId: string, card: { declined?: boolean } = {}): Obj {
    const session = objects.get(sessionId);
    if (!session || session.object !== "checkout.session") throw new Error(`fake-stripe: no session ${sessionId}`);
    if (session.status !== "open") return session;
    if (session.mode === "payment") {
      if (card.declined) return session;
      const intent = { id: id("pi"), object: "payment_intent", status: "succeeded", amount: session.amount_total, amount_paid: session.amount_total, amount_refunded: 0, metadata: session.intent_metadata ?? {} };
      objects.set(intent.id, intent);
      Object.assign(session, { status: "complete", payment_status: "paid", payment_intent: intent.id });
      emit("checkout.session.completed", session);
      return session;
    }
    const pm = { id: id("pm"), object: "payment_method", customer: session.customer, declined: !!card.declined, card: { brand: "visa", last4: card.declined ? "0002" : "4242" } };
    objects.set(pm.id, pm);
    const intent = { id: id("seti"), object: "setup_intent", status: "succeeded", customer: session.customer, payment_method: pm.id, metadata: session.intent_metadata ?? {} };
    objects.set(intent.id, intent);
    Object.assign(session, { status: "complete", setup_intent: intent.id });
    emit("setup_intent.succeeded", intent);
    emit("checkout.session.completed", session);
    return session;
  }

  function expire(sessionId: string): Obj {
    const session = objects.get(sessionId);
    if (!session || session.object !== "checkout.session") throw new Error(`fake-stripe: no session ${sessionId}`);
    if (session.status !== "open") return session;
    session.status = "expired";
    emit("checkout.session.expired", session);
    return session;
  }

  function setStatus(subscriptionId: string, status: string): Obj {
    const sub = objects.get(subscriptionId);
    if (!sub || sub.object !== "subscription") throw new Error(`fake-stripe: no subscription ${subscriptionId}`);
    sub.status = status;
    emit(status === "canceled" ? "customer.subscription.deleted" : "customer.subscription.updated", sub);
    return sub;
  }

  function bill(subscriptionId: string): Obj {
    const sub = objects.get(subscriptionId);
    if (!sub || sub.object !== "subscription") throw new Error(`fake-stripe: no subscription ${subscriptionId}`);
    const price = (sub.items as { data: { price: Obj }[] }).data[0].price;
    const first = sub.trial_end !== null || sub.status === "trialing";
    const coupon = (sub.discount as { coupon?: Obj } | null)?.coupon;
    const off = first && coupon?.duration === "once" ? Number(coupon.amount_off ?? 0) : 0;
    const paid = !objects.get(String(sub.default_payment_method))?.declined;
    const start = now();
    Object.assign(sub, {
      trial_end: null, current_period_start: seconds(start),
      current_period_end: seconds(addPeriod(start, (price.recurring as { interval: "month" | "year" }).interval)),
      status: paid ? "active" : first ? "incomplete" : "past_due",
    });
    invoiceFor(sub, Math.max(0, Number(price.unit_amount) - off), paid, "subscription_cycle");
    emit("customer.subscription.updated", sub);
    return sub;
  }

  function retry(subscriptionId: string): Obj {
    const sub = objects.get(subscriptionId);
    if (!sub || sub.object !== "subscription") throw new Error(`fake-stripe: no subscription ${subscriptionId}`);
    const invoice = objects.get(String(sub.latest_invoice));
    if (!invoice || invoice.status !== "open") throw new Error(`fake-stripe: ${subscriptionId} has no open invoice`);
    if (objects.get(String(sub.default_payment_method))?.declined) {
      emit("invoice.payment_failed", invoice);
      return sub;
    }
    Object.assign(invoice, { status: "paid", amount_paid: invoice.amount_due, status_transitions: { paid_at: seconds(now()) } });
    emit("invoice.paid", invoice);
    sub.status = "active";
    emit("customer.subscription.updated", sub);
    return sub;
  }

  const read = (req: IncomingMessage) => new Promise<string>((resolve) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => (body += chunk));
    req.on("end", () => resolve(body));
  });
  const send = (res: ServerResponse, { status, body }: Answer, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", origin);
    const body = await read(req);
    // Stripe's own page, reduced to one button that saves a card and sends her back.
    let m: RegExpMatchArray | null;
    if ((m = url.pathname.match(/^\/checkout\/([\w-]+)$/))) {
      const session = objects.get(m[1]);
      if (!session) return send(res, missing("checkout session"));
      if (req.method === "POST") {
        complete(m[1], { declined: new URLSearchParams(body).get("card") === "declined" });
        res.writeHead(303, { location: String(session.success_url).replace("{CHECKOUT_SESSION_ID}", m[1]) });
        return res.end();
      }
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(`<!doctype html><title>Stripe Checkout (fake)</title><form method="post"><button>${session.mode === "payment" ? "Pay" : "Save card"}</button></form><a href="${String(session.cancel_url)}">Back</a>`);
    }
    if (req.headers.authorization !== `Bearer ${key}`) return send(res, error(401, "invalid_request_error", "Invalid API Key provided"));
    const failure = failures.shift();
    // A failure it makes up ran nothing and is kept under no key, so it says retrying can work, as Stripe does then.
    if (failure) return send(res, failure, { "stripe-should-retry": "true" });
    const method = req.method ?? "GET";
    asked = String(req.headers["stripe-version"] ?? "");
    requests.push({ method, path: url.pathname, version: asked || undefined });
    const params = method === "GET" ? formDecode(url.searchParams.toString()) : formDecode(body);
    const idem = req.headers["idempotency-key"];
    if (method === "GET" || typeof idem !== "string") return send(res, route(method, url.pathname, params));
    const fingerprint = `${method} ${url.pathname} ${body}`;
    const before = seen.get(idem);
    if (before) return send(res, before.fingerprint === fingerprint ? before.answer : error(400, "idempotency_error", "Keys for idempotent requests can only be used with the same parameters"));
    const answer = route(method, url.pathname, params);
    if (answer.status < 500) seen.set(idem, { fingerprint, answer });
    return send(res, answer);
  }
  const server: Server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) send(res, error(500, "api_error", "fake-stripe failed"));
      else res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    origin, key, webhookSecret, objects, events, requests,
    failNext: (status, type = "api_error") => void failures.push(error(status, type, "fake failure")),
    complete, expire, setStatus, bill, retry,
    refundsPending: (on) => void (pendingRefunds = on),
    resend: (eventId) => {
      const event = events.find((e) => e.id === eventId);
      if (!event) throw new Error(`fake-stripe: no event ${eventId}`);
      return post(event);
    },
    settle: () => Promise.all(posted),
    stop: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
