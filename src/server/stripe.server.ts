// Server-only: the club's own Stripe account, for membership payments (docs/superpowers/specs/2026-12-07-membership-
// payments-design.md; slice B1, SYE-57). Cal's Stripe keys are Cal's and unrelated. Every call is a fetch with the
// restricted key (MEMBERSHIP_STRIPE_SECRET_KEY, read only here), a pinned API version, a timeout, and on every write the
// caller's idempotency key as Stripe's `Idempotency-Key`, so a retry never charges twice. A failure is a fixed code,
// never Stripe's text, and is logged as one line of the status and that code: no key, id or amount reaches a log.
// Nothing here runs unless PAYMENTS_ENABLED (`paymentsEnabled`) is on.
import { createHmac, timingSafeEqual } from "node:crypto";

type Env = Record<string, string | undefined>;

export const STRIPE_API = "https://api.stripe.com";
/** Pinned: from 2025-03-31 Stripe moved the billing period from the subscription to its items. */
export const STRIPE_VERSION = "2025-02-24.acacia";
/**
 * The portal configuration's version, for the account checks only (contract.server.ts, stripe-setup.server.ts): its
 * `features.subscription_pause` doesn't exist at STRIPE_VERSION and came back in this one, so read at the pinned one,
 * pausing turned on in the Dashboard would go unseen. Nothing the site stores is read at it.
 */
export const PORTAL_CONFIG_VERSION = "2026-10-28.endive";
/** How long one call may take, answer and body together. */
export const STRIPE_TIMEOUT_MS = 10_000;

/** PAYMENTS_ENABLED=true turns membership payments on; anything else leaves the site as it is without them. */
export const paymentsEnabled = (env: Env = process.env) => env.PAYMENTS_ENABLED === "true";

export type StripeConfig = { key: string; webhookSecret: string; api: string };

/** The key, the webhook secret and the API's address (MEMBERSHIP_STRIPE_API_URL, for the stand-in in tests), or null with no key. */
export function stripeConfig(env: Env = process.env): StripeConfig | null {
  const key = env.MEMBERSHIP_STRIPE_SECRET_KEY?.trim();
  if (!key) return null;
  return { key, webhookSecret: env.MEMBERSHIP_STRIPE_WEBHOOK_SECRET?.trim() ?? "", api: (env.MEMBERSHIP_STRIPE_API_URL?.trim() || STRIPE_API).replace(/\/+$/, "") };
}

/** Fixed codes, never Stripe's message. */
export type StripeErrorCode =
  | "not-configured" | "timeout" | "network" | "card-declined" | "invalid-request" | "idempotency-conflict"
  | "conflict" | "auth" | "rate-limited" | "unavailable" | "bad-answer" | "disabled" | "indeterminate";
export type StripeResult<T> = { ok: true; data: T } | { ok: false; code: StripeErrorCode; status: number };

/**
 * Whether the same call, sent again with the same idempotency key, can succeed. Not `indeterminate`: Stripe's own 5xx
 * answer to a POST, which Stripe keeps under its key and gives back to every retry with it (HOOK-6, TWCN-18), unless
 * its `Stripe-Should-Retry: true` says the call never ran (then it is `unavailable`). What such a write did is found
 * by reading, not by sending it again. A DELETE's is `unavailable`: Stripe keeps nothing under a DELETE's key, so a
 * retry runs it again.
 */
export const retryable = (code: StripeErrorCode) =>
  code === "timeout" || code === "network" || code === "conflict" || code === "rate-limited" || code === "unavailable" || code === "bad-answer";

function codeFor(status: number, type: unknown): StripeErrorCode {
  if (type === "idempotency_error") return "idempotency-conflict";
  if (status === 402 || type === "card_error") return "card-declined";
  if (status === 401 || status === 403) return "auth";
  if (status === 409) return "conflict";
  if (status === 429) return "rate-limited";
  if (status >= 500) return "unavailable";
  return "invalid-request";
}

type Scalar = string | number | boolean | null | undefined;
export type Params = { [key: string]: Scalar | Params | readonly (Scalar | Params)[] };

/** Stripe's form encoding: nested keys as `a[b]`, lists as `a[0]`, null as "" (which unsets), undefined left out. */
export function formEncode(params: Params, out = new URLSearchParams(), prefix = ""): URLSearchParams {
  for (const [name, value] of Object.entries(params)) {
    const key = prefix ? `${prefix}[${name}]` : name;
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      value.forEach((item, i) => {
        if (item !== null && typeof item === "object") formEncode(item as Params, out, `${key}[${i}]`);
        else if (item !== undefined) out.append(`${key}[${i}]`, item === null ? "" : String(item));
      });
    } else if (value !== null && typeof value === "object") {
      formEncode(value as Params, out, key);
    } else {
      out.append(key, value === null ? "" : String(value));
    }
  }
  return out;
}

type Options = { env?: Env; fetch?: typeof fetch; /** Another API version than STRIPE_VERSION, for one call. */ version?: string };

/**
 * One call to Stripe, only while PAYMENTS_ENABLED (`disabled` otherwise, sending nothing). A write (POST or DELETE)
 * must carry a non-blank idempotency key and a read none: breaking that is a bug in the caller, and throws. Otherwise it
 * resolves, never rejects: every failure is a fixed code.
 */
export async function stripeRequest<T>(method: "GET" | "POST" | "DELETE", path: string, params: Params = {}, idempotencyKey?: string, { env = process.env, fetch: send = fetch, version = STRIPE_VERSION }: Options = {}): Promise<StripeResult<T>> {
  if (method === "GET" ? idempotencyKey !== undefined : !idempotencyKey?.trim()) throw new Error("stripeRequest: a write needs an idempotency key, and a read takes none");
  if (!paymentsEnabled(env)) return { ok: false, code: "disabled", status: 0 };
  const config = stripeConfig(env);
  if (!config) return { ok: false, code: "not-configured", status: 0 };
  const body = formEncode(params).toString();
  const url = method === "GET" && body ? `${config.api}${path}?${body}` : `${config.api}${path}`;
  const headers: Record<string, string> = { authorization: `Bearer ${config.key}`, "stripe-version": version };
  if (idempotencyKey !== undefined) headers["idempotency-key"] = idempotencyKey;
  if (method !== "GET") headers["content-type"] = "application/x-www-form-urlencoded";
  const fail = (code: StripeErrorCode, status: number): StripeResult<T> => {
    console.warn(`[stripe] request failed: ${status || "-"} ${code}`);
    return { ok: false, code, status };
  };
  const noAnswer = (error: unknown) => fail((error as Error)?.name === "TimeoutError" ? "timeout" : "network", 0);
  const signal = AbortSignal.timeout(STRIPE_TIMEOUT_MS);
  let answer: Response;
  try {
    answer = await send(url, { method, headers, body: method === "GET" ? undefined : body, signal });
  } catch (error) {
    return noAnswer(error);
  }
  let data: unknown;
  try {
    data = await answer.json();
  } catch (error) {
    // A body that isn't JSON keeps the answer's status; one cut off (timed out or dropped mid-stream) is no answer.
    if ((error as Error)?.name !== "SyntaxError") return noAnswer(error);
    return fail(answer.ok ? "bad-answer" : codeFor(answer.status, undefined), answer.status);
  }
  if (!answer.ok) {
    const code = codeFor(answer.status, (data as { error?: { type?: unknown } })?.error?.type);
    const kept = method === "POST" && code === "unavailable" && answer.headers.get("stripe-should-retry") !== "true";
    return fail(kept ? "indeterminate" : code, answer.status);
  }
  if (!data || typeof data !== "object") return fail("bad-answer", answer.status);
  return { ok: true, data: data as T };
}

/** How far a webhook's signed time may be from ours, in seconds: Stripe's own default. */
export const SIGNATURE_TOLERANCE_S = 300;

/**
 * Stripe's webhook signature (`Stripe-Signature: t=<seconds>,v1=<hex>[,v1=…]`): an HMAC-SHA256 of `<t>.<raw body>` under
 * the endpoint's secret, compared in constant time with each `v1`, and refused outside the tolerance, so an old event
 * replayed is refused too. Checked on the raw bytes, before anything parses them.
 */
export function verifySignature(raw: Uint8Array, header: string | null, secret: string, now = Date.now(), tolerance = SIGNATURE_TOLERANCE_S): boolean {
  if (!header || !secret) return false;
  const parts = header.split(",").map((part) => {
    const at = part.indexOf("=");
    return [part.slice(0, at).trim(), part.slice(at + 1).trim()] as const;
  });
  const t = parts.find(([name]) => name === "t")?.[1] ?? "";
  if (!/^\d{1,12}$/.test(t) || Math.abs(Math.floor(now / 1000) - Number(t)) > tolerance) return false;
  const expected = createHmac("sha256", secret).update(`${t}.`).update(raw).digest();
  return parts.some(([name, value]) => name === "v1" && /^[0-9a-f]{64}$/.test(value) && timingSafeEqual(Buffer.from(value, "hex"), expected));
}

/** Stripe's seconds, as the app's milliseconds. */
export const fromStripeTime = (seconds: number | null | undefined) => (typeof seconds === "number" ? seconds * 1000 : null);
const toStripeTime = (ms: number) => Math.floor(ms / 1000);

export type StripeCustomer = { id: string };
export type StripeCheckoutSession = { id: string; url: string | null; customer: string; setup_intent: string | { id: string; payment_method: string | null } | null; status: "open" | "complete" | "expired"; metadata: Record<string, string> };
export type StripeInvoice = {
  id: string; status: string; amount_paid: number; subscription: string | null; payment_intent: string | null;
  hosted_invoice_url: string | null; status_transitions: { paid_at: number | null };
  /** Why Stripe made it: `subscription_create` (the first), `subscription_cycle` (a renewal, or a trial's end), `subscription_update` (an upgrade's proration)… */
  billing_reason?: string | null;
};
export type StripeSubscription = {
  id: string; customer: string; status: "trialing" | "active" | "past_due" | "paused" | "incomplete" | "incomplete_expired" | "canceled" | "unpaid";
  current_period_start: number; current_period_end: number; trial_end: number | null; cancel_at: number | null; canceled_at: number | null;
  items: { data: { id?: string; quantity?: number; price: { id: string; lookup_key: string | null; metadata?: Record<string, string>; unit_amount?: number | null; currency?: string } }[] };
  latest_invoice: string | StripeInvoice | null; metadata: Record<string, string>;
  /** A price change waiting on its invoice (`pending_if_incomplete`). */
  pending_update?: unknown;
  /** The coupon on it, if any (acacia's single discount). */
  discount?: { coupon?: { id?: string } | null } | null;
};
export type StripeList<T> = { data: T[]; has_more: boolean };
export type StripeRefund = { id: string; status: string; amount: number };
export type StripePortalSession = { id: string; url: string };
export type StripePrice = { id: string; lookup_key: string | null; unit_amount: number | null; recurring: { interval: "month" | "year" } | null };

/** A Customer for one application or account; the address is Stripe's, for its receipts, and is not kept by us. */
export const createCustomer = (input: { email: string; metadata: Record<string, string> }, key: string, o?: Options) =>
  stripeRequest<StripeCustomer>("POST", "/v1/customers", { email: input.email, metadata: input.metadata }, key, o);

/**
 * Stripe's Checkout in setup mode: saves a card to the customer and charges nothing. Her billing address is asked for
 * (the Captain's ruling, 2026-12-08: no tax at launch, but the address is on her card if tax comes later); Stripe keeps
 * it, we don't.
 */
export const createSetupCheckout = (input: { customer: string; successUrl: string; cancelUrl: string; metadata: Record<string, string> }, key: string, o?: Options) =>
  stripeRequest<StripeCheckoutSession>("POST", "/v1/checkout/sessions", {
    mode: "setup", customer: input.customer, payment_method_types: ["card"], billing_address_collection: "required",
    success_url: input.successUrl, cancel_url: input.cancelUrl, metadata: input.metadata,
    setup_intent_data: { metadata: input.metadata },
  }, key, o);

export const retrieveCheckout = (id: string, o?: Options) =>
  stripeRequest<StripeCheckoutSession>("GET", `/v1/checkout/sessions/${encodeURIComponent(id)}`, { expand: ["setup_intent"] }, undefined, o);

/**
 * A subscription charged off-session to the saved card. `trialEnd` (milliseconds) puts the first charge then; a
 * card that fails leaves it `incomplete` rather than failing the call.
 */
export const createSubscription = (input: { customer: string; paymentMethod: string; priceId: string; coupon?: string; trialEnd?: number; metadata: Record<string, string> }, key: string, o?: Options) =>
  stripeRequest<StripeSubscription>("POST", "/v1/subscriptions", {
    customer: input.customer, default_payment_method: input.paymentMethod, items: [{ price: input.priceId }],
    discounts: input.coupon ? [{ coupon: input.coupon }] : undefined,
    trial_end: input.trialEnd === undefined ? undefined : toStripeTime(input.trialEnd),
    off_session: true, payment_behavior: "allow_incomplete", metadata: input.metadata, expand: ["latest_invoice"],
  }, key, o);

/** The subscription as it is now, with its latest invoice: what every sync writes. */
export const retrieveSubscription = (id: string, o?: Options) =>
  stripeRequest<StripeSubscription>("GET", `/v1/subscriptions/${encodeURIComponent(id)}`, { expand: ["latest_invoice"] }, undefined, o);

/** A customer's subscriptions in every status: how a start that crashed finds what it made. */
export const listSubscriptions = (customer: string, o?: Options) =>
  stripeRequest<StripeList<StripeSubscription>>("GET", "/v1/subscriptions", { customer, status: "all", limit: 100 }, undefined, o);

/** Ends the subscription at `at` (milliseconds), or keeps it going with null. */
export const setCancelAt = (id: string, at: number | null, key: string, o?: Options) =>
  stripeRequest<StripeSubscription>("POST", `/v1/subscriptions/${encodeURIComponent(id)}`, { cancel_at: at === null ? null : toStripeTime(at) }, key, o);

/**
 * Moves the subscription's one item to another price (an upgrade), prorated and invoiced now; a trial keeps its
 * `trial_end`, so nothing is charged before it ends. The change waits on that invoice (`pending_if_incomplete`): an
 * upgrade Stripe can't collect leaves the subscription on its old price, so it never gives a tier she hasn't paid for.
 */
export const changePrice = (id: string, input: { item: string; priceId: string }, key: string, o?: Options) =>
  stripeRequest<StripeSubscription>("POST", `/v1/subscriptions/${encodeURIComponent(id)}`, {
    items: [{ id: input.item, price: input.priceId }], proration_behavior: "always_invoice", payment_behavior: "pending_if_incomplete",
  }, key, o);

/** Takes the coupon off a subscription (its next invoices are at the full price). */
export const deleteDiscount = (id: string, key: string, o?: Options) =>
  stripeRequest<{ deleted: boolean }>("DELETE", `/v1/subscriptions/${encodeURIComponent(id)}/discount`, {}, key, o);

/** Ends the subscription now, with no proration credit. */
export const cancelSubscription = (id: string, key: string, o?: Options) =>
  stripeRequest<StripeSubscription>("DELETE", `/v1/subscriptions/${encodeURIComponent(id)}`, {}, key, o);

/** A subscription's paid invoices, newest first: where a sync finds the payment a refund would give back. */
export const listPaidInvoices = (subscription: string, o?: Options) =>
  stripeRequest<StripeList<StripeInvoice>>("GET", "/v1/invoices", { subscription, status: "paid", limit: 20 }, undefined, o);

export const retrieveInvoice = (id: string, o?: Options) =>
  stripeRequest<StripeInvoice>("GET", `/v1/invoices/${encodeURIComponent(id)}`, {}, undefined, o);

/** Voids an open invoice, so it can no longer be paid (a failed upgrade's, before it is tried again). */
export const voidInvoice = (id: string, key: string, o?: Options) =>
  stripeRequest<StripeInvoice>("POST", `/v1/invoices/${encodeURIComponent(id)}/void`, {}, key, o);

/** The club's mark on what it makes in a Stripe account it may share with another business (TWCN-18). */
export const CLUB_METADATA = { twc: "club" } as const;

export const createRefund = (input: { paymentIntent: string; amount: number }, key: string, o?: Options) =>
  stripeRequest<StripeRefund>("POST", "/v1/refunds", { payment_intent: input.paymentIntent, amount: input.amount, metadata: CLUB_METADATA }, key, o);

/** One charge (Charges: Read): whose a disputed charge is, when it is no one-off payment's. */
export const retrieveCharge = (id: string, o?: Options) =>
  stripeRequest<{ id: string; customer: string | null }>("GET", `/v1/charges/${encodeURIComponent(id)}`, {}, undefined, o);

/** A payment's refunds as Stripe has them (read access to Refunds, which writing them already needs). */
export const listRefunds = (paymentIntent: string, o?: Options) =>
  stripeRequest<StripeList<StripeRefund>>("GET", "/v1/refunds", { payment_intent: paymentIntent, limit: 100 }, undefined, o);

export const retrieveRefund = (id: string, o?: Options) =>
  stripeRequest<StripeRefund>("GET", `/v1/refunds/${encodeURIComponent(id)}`, {}, undefined, o);

/** One event as Stripe keeps it (30 days): how an event held while payments were off is read again (Events: Read). */
export const retrieveEvent = (id: string, o?: Options) =>
  stripeRequest<unknown>("GET", `/v1/events/${encodeURIComponent(id)}`, {}, undefined, o);

/** The customer portal (card and invoices; cancellation is off in its configuration), returning to `returnUrl`. */
export const createPortalSession = (input: { customer: string; returnUrl: string; configuration: string }, key: string, o?: Options) =>
  stripeRequest<StripePortalSession>("POST", "/v1/billing_portal/sessions", { customer: input.customer, return_url: input.returnUrl, configuration: input.configuration }, key, o);

/**
 * The club's own portal configuration (`CLUB_METADATA`, made by scripts/stripe-setup.ts), never the account's default,
 * which another business sharing the account may set as it likes (TWCN-18). Its id is kept for the process once found;
 * none found is null, and the portal stays shut.
 */
let clubPortal: string | null = null;
export async function clubPortalConfiguration(o?: Options): Promise<StripeResult<string | null>> {
  if (clubPortal) return { ok: true, data: clubPortal };
  const listed = await stripeRequest<StripeList<{ id: string; active: boolean; metadata?: Record<string, string> | null }>>("GET", "/v1/billing_portal/configurations", { active: true, limit: 100 }, undefined, o);
  if (!listed.ok) return listed;
  const mine = listed.data.data.filter((c) => c.active && c.metadata?.twc === CLUB_METADATA.twc);
  clubPortal = mine.length === 1 ? mine[0].id : null;
  return { ok: true, data: clubPortal };
}
/** Forgets the configuration found (a test, or a session Stripe refused with it). */
export const forgetClubPortal = () => { clubPortal = null; };

/** The prices for lookup keys: the code names prices only by lookup key, never by id. */
export const pricesByLookupKey = (keys: readonly string[], o?: Options) =>
  stripeRequest<StripeList<StripePrice>>("GET", "/v1/prices", { lookup_keys: keys, active: true, limit: 100 }, undefined, o);
