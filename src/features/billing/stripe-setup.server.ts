// Server-only: sets up the club's Stripe account as docs/STRIPE-SETUP.md steps 2 to 5 describe (TWCN-18), for
// scripts/stripe-setup.ts. It reads the account first and plans one step per thing the code needs: the products and
// their prices under their lookup keys, the first-year coupon, the customer portal's default configuration and the
// webhook endpoint. A step is `ok` (nothing to do), `create` or `update` (the API can do it), `conflict` (something
// is there that can't be changed through the API, such as a price's amount: nothing is written until it is fixed by
// hand), `by hand` (only the Dashboard can do it), or `error` (that part couldn't be read: nothing is written either).
// Running the plan twice changes nothing the second time: every object is found again by its lookup key, its fixed id
// or its address. What scripts/stripe-contract.ts checks is what this sets up (stripe-setup.test.ts runs both).
import { PORTAL_CONFIG_VERSION, STRIPE_VERSION, stripeRequest, type Params, type StripeList, type StripeResult } from "@/server/stripe.server";
import { FIRST_YEAR_COUPON, FIRST_YEAR_COUPON_CENTS, PLAN_KEYS, PLANS, type PlanKey } from "./plans";
import { DEFAULT_DESCRIPTOR, DESCRIPTOR_MAX, PORTAL_RETURN_PATH, WEBHOOK_EVENTS, WEBHOOK_PATH } from "./stripe-account";
import type { StripeAccount } from "./contract.server";

export type SetupAction = "ok" | "create" | "update" | "conflict" | "by hand" | "error";
export type SetupStep = {
  action: SetupAction;
  what: string;
  detail: string;
  /** The write, for `create` and `update`: one call, sent with the idempotency key it is given. */
  run?: (idempotencyKey: string) => Promise<StripeResult<{ secret?: string }>>;
  /** The webhook endpoint's creation, whose answer carries the signing secret (shown by Stripe only then). */
  makesSecret?: true;
  /** A `by hand` step the rest doesn't wait on (the statement descriptor). */
  optional?: true;
};

type Price = { id: string; lookup_key: string | null; active: boolean; unit_amount: number | null; currency: string; metadata?: Record<string, string>; billing_scheme?: string; transform_quantity?: unknown; recurring: { interval: string; interval_count?: number; usage_type?: string } | null };
type Product = { id: string; active: boolean };
type Coupon = { amount_off: number | null; percent_off?: number | null; currency: string | null; duration: string; valid: boolean; max_redemptions?: number | null; redeem_by?: number | null; applies_to?: { products?: string[] } | null };
type Endpoint = { id: string; url: string; status: string; enabled_events: string[]; api_version: string | null };
type Portal = { id: string; active: boolean; is_default: boolean; default_return_url: string | null; features: Record<string, { enabled: boolean } | undefined> };

/** The four products of step 2, under fixed ids so a second run finds them. */
export const PRODUCTS = {
  member: { id: "twc_member", name: "Member" },
  business: { id: "twc_business", name: "Business" },
  nonprofit: { id: "twc_nonprofit", name: "Nonprofit" },
  founder_business: { id: "twc_founder_business", name: "Founder Business" },
} as const;
export const productFor = (plan: PlanKey) => PRODUCTS[PLANS[plan].founderOnly ? "founder_business" : PLANS[plan].tier];

/** The portal of step 4: card and invoices on, everything else off. */
const PORTAL_FEATURES: Record<string, boolean> = {
  payment_method_update: true, invoice_history: true, customer_update: false, subscription_cancel: false, subscription_update: false,
};

/** What only the Dashboard can set (step 6): printed after every run, never checked by the API. */
export const BY_HAND_NOTES = [
  "Step 6, Billing → Revenue recovery → Retries: Smart Retries on, and if all retries fail, Cancel the subscription.",
  "Step 6, Billing → Revenue recovery → Emails: failed card payment emails off, 3-D Secure reminders off.",
  "Step 6, Settings → Billing → Email notifications: upcoming renewal emails off, the email before a free trial ends on.",
  "Step 6, Settings → Business → Customer emails: successful payments on and refunds on (the receipts).",
  "Steps 7 and 8 stay in the Dashboard too: the site's restricted key and the read-only key.",
];

const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
const notFound = (r: StripeResult<unknown>) => !r.ok && r.status === 404;
const step = (action: SetupAction, what: string, detail: string, run?: SetupStep["run"]): SetupStep => ({ action, what, detail, ...(run ? { run } : {}) });

/** Why a statement descriptor can't be used, or null: Stripe's rules for one, and at most DESCRIPTOR_MAX characters. */
export function descriptorProblem(text: string): string | null {
  if (text.length < 5 || text.length > DESCRIPTOR_MAX) return `must be 5 to ${DESCRIPTOR_MAX} characters`;
  if (!/[A-Za-z]/.test(text)) return "needs at least one letter";
  if (!/^[\x20-\x7e]+$/.test(text) || /[<>\\'"*]/.test(text)) return "may hold only Latin letters, digits, spaces and punctuation other than < > \\ ' \" *";
  return null;
}

/**
 * Reads the account `key` reaches and plans its setup for `site` (the server's APP_URL; `api` replaces Stripe's
 * address, for the stand-in). Only reads: the writes are each step's `run`, which `applyStripeSetup` calls.
 * `descriptor` is the statement descriptor the account should show, which only the Dashboard sets (step 1).
 */
export async function planStripeSetup(key: string, site: string, api?: string, descriptor = DEFAULT_DESCRIPTOR): Promise<SetupStep[]> {
  const env = Object.fromEntries([["MEMBERSHIP_STRIPE_SECRET_KEY", key], ["MEMBERSHIP_STRIPE_API_URL", api], ["PAYMENTS_ENABLED", "true"]]);
  const get = <T,>(path: string, params: Params = {}, version?: string) => stripeRequest<T>("GET", path, params, undefined, { env, version });
  const post = <T,>(path: string, params: Params, version?: string) => (idempotencyKey: string) => stripeRequest<T>("POST", path, params, idempotencyKey, { env, version });
  const origin = site.replace(/\/+$/, "");
  const products: SetupStep[] = [];
  const prices: SetupStep[] = [];

  // Step 2: each plan's price under its lookup key, active or not (an archived one still holds its key).
  // Stripe lists only active prices unless asked for the archived ones, which can still hold a lookup key.
  const [activeList, archivedList] = await Promise.all([true, false].map((active) => get<StripeList<Price>>("/v1/prices", { lookup_keys: [...PLAN_KEYS], active, limit: 100 })));
  const found: StripeResult<StripeList<Price>> = !activeList.ok ? activeList : !archivedList.ok ? archivedList
    : { ok: true, data: { has_more: false, data: [...activeList.data.data, ...archivedList.data.data] } };
  const needProducts = new Set<(typeof PRODUCTS)[keyof typeof PRODUCTS]>();
  for (const plan of PLAN_KEYS) {
    const want = PLANS[plan];
    const label = `price ${plan}`;
    const good = `${money(want.cents)} a ${want.period}`;
    if (!found.ok) { prices.push(step("error", label, `couldn't read prices (${found.code})`)); continue; }
    const held = found.data.data.filter((p) => p.lookup_key === plan);
    const differs = (p: Price) => [
      ...(p.unit_amount !== want.cents ? [`amount ${p.unit_amount === null ? "none" : money(p.unit_amount)}, should be ${money(want.cents)}`] : []),
      ...(p.currency !== "usd" ? [`currency ${p.currency}, should be usd`] : []),
      ...(p.recurring?.interval !== want.period || (p.recurring.interval_count ?? 1) !== 1 ? [`not every ${want.period}`] : []),
      ...(p.recurring && (p.recurring.usage_type ?? "licensed") !== "licensed" ? ["metered, should be a flat fee"] : []),
      ...((p.billing_scheme ?? "per_unit") !== "per_unit" ? ["tiered, should be per unit"] : []),
      ...(p.transform_quantity ? ["transforms its quantity, so the amount billed isn't the price"] : []),
    ];
    const active = held.find((p) => p.active);
    if (active) {
      const problems = differs(active);
      if (problems.length) {
        prices.push(step("conflict", label, `${problems.join("; ")}. A price can't be changed: in the Dashboard, add a price at ${good} to the product, move this lookup key to it and archive the old one, then run this again`));
      } else if (active.metadata?.plan !== plan) {
        prices.push(step("update", label, `metadata plan = ${plan}`, post(`/v1/prices/${encodeURIComponent(active.id)}`, { metadata: { plan } })));
      } else {
        prices.push(step("ok", label, good));
      }
      continue;
    }
    const archived = held.find((p) => !differs(p).length);
    if (archived) {
      prices.push(step("update", label, `${good}: reactivate the archived price`, post(`/v1/prices/${encodeURIComponent(archived.id)}`, { active: true, metadata: { plan } })));
      continue;
    }
    const product = productFor(plan);
    needProducts.add(product);
    prices.push(step("create", label, `${good} on ${product.name}`, post("/v1/prices", {
      product: product.id, currency: "usd", unit_amount: want.cents, recurring: { interval: want.period, interval_count: 1, usage_type: "licensed" },
      lookup_key: plan, transfer_lookup_key: held.length ? true : undefined, nickname: plan, metadata: { plan },
    })));
  }
  for (const product of needProducts) {
    const got = await get<Product>(`/v1/products/${product.id}`);
    if (got.ok && got.data.active) continue;
    if (got.ok) products.push(step("update", `product ${product.name}`, "reactivate", post(`/v1/products/${product.id}`, { active: true })));
    else if (notFound(got)) products.push(step("create", `product ${product.name}`, product.name, post("/v1/products", { id: product.id, name: product.name })));
    else products.push(step("error", `product ${product.name}`, `couldn't read it (${got.code})`));
  }

  // Step 3: the coupon, which Stripe never lets change.
  const coupon = await get<Coupon>(`/v1/coupons/${FIRST_YEAR_COUPON}`, { expand: ["applies_to"] });
  const couponLabel = `coupon ${FIRST_YEAR_COUPON}`;
  const couponGood = `${money(FIRST_YEAR_COUPON_CENTS)} off, once`;
  let couponStep: SetupStep;
  if (notFound(coupon)) {
    couponStep = step("create", couponLabel, couponGood, post("/v1/coupons", { id: FIRST_YEAR_COUPON, name: "First year 2027", amount_off: FIRST_YEAR_COUPON_CENTS, currency: "usd", duration: "once" }));
  } else if (!coupon.ok) {
    couponStep = step("error", couponLabel, `couldn't read it (${coupon.code})`);
  } else {
    const c = coupon.data;
    const problems = [
      ...(c.amount_off !== FIRST_YEAR_COUPON_CENTS || c.currency !== "usd" ? [`not ${money(FIRST_YEAR_COUPON_CENTS)} off in usd`] : []),
      ...(c.duration !== "once" ? [`duration ${c.duration}, should be once`] : []),
      ...(!c.valid ? ["no longer valid"] : []),
      ...(c.applies_to?.products?.length ? ["limited to some products"] : []),
      ...(c.max_redemptions != null ? ["has a redemption limit"] : []),
      ...(c.redeem_by != null ? ["has an end date"] : []),
    ];
    couponStep = problems.length
      ? step("conflict", couponLabel, `${problems.join("; ")}. A coupon can't be changed: delete it in the Dashboard (discounts already given keep it), then run this again`)
      : step("ok", couponLabel, couponGood);
  }

  // Step 4: the portal's default configuration, which only the Dashboard creates, read and written at the version that
  // has its pausing feature.
  const portals = await get<StripeList<Portal>>("/v1/billing_portal/configurations", { is_default: true, limit: 10 }, PORTAL_CONFIG_VERSION);
  const portal = portals.ok ? portals.data.data.find((c) => c.is_default) : undefined;
  const returnUrl = `${origin}${PORTAL_RETURN_PATH}`;
  let portalStep: SetupStep;
  if (!portals.ok) {
    portalStep = step("error", "customer portal", `couldn't read the portal configuration (${portals.code})`);
  } else if (!portal) {
    portalStep = step("by hand", "customer portal", "no default configuration yet: open Settings → Billing → Customer portal, click Save once, then run this again");
  } else {
    const features: Params = {};
    const changes: string[] = [];
    for (const [name, on] of Object.entries(PORTAL_FEATURES)) {
      if ((portal.features[name]?.enabled === true) !== on) { features[name] = { enabled: on }; changes.push(`${name} ${on ? "on" : "off"}`); }
    }
    if (portal.features.subscription_pause?.enabled) { features.subscription_pause = { enabled: false }; changes.push("subscription_pause off"); }
    if (portal.default_return_url !== returnUrl) changes.push(`return URL ${returnUrl}`);
    if (!portal.active) changes.push("active");
    portalStep = !changes.length ? step("ok", "customer portal", "card and invoices only") : step("update", "customer portal", changes.join("; "),
      post(`/v1/billing_portal/configurations/${encodeURIComponent(portal.id)}`, {
        features: Object.keys(features).length ? features : undefined,
        default_return_url: portal.default_return_url !== returnUrl ? returnUrl : undefined,
        active: portal.active ? undefined : true,
      }, PORTAL_CONFIG_VERSION));
  }

  // Step 5: the webhook endpoint, found by its address. Its API version is fixed when it is made.
  const url = `${origin}${WEBHOOK_PATH}`;
  const endpoints = await get<StripeList<Endpoint>>("/v1/webhook_endpoints", { limit: 100 });
  const mine = endpoints.ok ? endpoints.data.data.filter((e) => e.url === url) : [];
  const hookGood = `${url}, ${WEBHOOK_EVENTS.length} events, ${STRIPE_VERSION}`;
  let hookStep: SetupStep;
  if (!endpoints.ok) {
    hookStep = step("error", "webhook endpoint", `couldn't read webhook endpoints (${endpoints.code})`);
  } else if (mine.length > 1) {
    hookStep = step("conflict", "webhook endpoint", `${mine.length} endpoints send to ${url}: delete all but one in the Dashboard, then run this again`);
  } else if (!mine.length) {
    hookStep = { ...step("create", "webhook endpoint", hookGood, post("/v1/webhook_endpoints", {
      url, enabled_events: [...WEBHOOK_EVENTS], api_version: STRIPE_VERSION, description: "The site: memberships, event tickets and headshots",
    })), makesSecret: true };
  } else {
    const e = mine[0];
    const events = [...e.enabled_events].sort().join() !== [...WEBHOOK_EVENTS].sort().join();
    if (e.api_version !== STRIPE_VERSION) {
      hookStep = step("conflict", "webhook endpoint", `API version ${e.api_version ?? "the account's default"}, should be ${STRIPE_VERSION}. It can't be changed: delete the endpoint in the Dashboard and run this again (the new one has a new signing secret)`);
    } else if (events || e.status !== "enabled") {
      hookStep = step("update", "webhook endpoint", [events ? `events: exactly the ${WEBHOOK_EVENTS.length} of step 5` : "", e.status !== "enabled" ? "enable it" : ""].filter(Boolean).join("; "),
        post(`/v1/webhook_endpoints/${encodeURIComponent(e.id)}`, { enabled_events: events ? [...WEBHOOK_EVENTS] : undefined, disabled: e.status !== "enabled" ? false : undefined }));
    } else {
      hookStep = step("ok", "webhook endpoint", hookGood);
    }
  }
  // Step 1's statement descriptor: read when the key may, never written (the API can't change the account's own).
  const account = await get<StripeAccount>("/v1/account");
  const shown = account.ok ? account.data.settings?.payments?.statement_descriptor?.trim() ?? "" : null;
  const where = `Settings → Business → Public details: set the statement descriptor to "${descriptor}"`;
  const descriptorStep: SetupStep = shown === descriptor ? step("ok", "statement descriptor", `"${descriptor}"`)
    : { ...step("by hand", "statement descriptor", shown === null ? `couldn't read the account (${account.ok ? "" : account.code}): check under ${where}` : `it is "${shown}": in ${where}`), optional: true };
  return [...products, ...prices, couponStep, portalStep, hookStep, descriptorStep];
}

export type ApplyOutcome = { step: SetupStep; ok: boolean; code?: string };

/**
 * Runs the plan's writes in order, each with its own idempotency key (`<run>:<n>`, so a retried call is never made
 * twice), stopping at the first that fails. Refuses to start while any step is a `conflict` or an `error`. `onSecret`
 * receives the new webhook endpoint's signing secret, which Stripe shows only once.
 */
export async function applyStripeSetup(steps: SetupStep[], run: string, onSecret: (secret: string) => void): Promise<ApplyOutcome[]> {
  if (steps.some((s) => s.action === "conflict" || s.action === "error")) throw new Error("applyStripeSetup: a conflict or an unread part must be settled first");
  const outcomes: ApplyOutcome[] = [];
  for (const [n, s] of steps.entries()) {
    if (!s.run) continue;
    const result = await s.run(`stripe-setup:${run}:${n}`);
    if (!result.ok) { outcomes.push({ step: s, ok: false, code: result.code }); break; }
    if (s.makesSecret && result.data.secret) onSecret(result.data.secret);
    outcomes.push({ step: s, ok: true });
  }
  return outcomes;
}
