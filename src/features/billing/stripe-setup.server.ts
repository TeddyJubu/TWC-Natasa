// Server-only: sets up the club's Stripe account as docs/STRIPE-SETUP.md steps 2 to 5 describe (TWCN-18), for
// scripts/stripe-setup.ts. It reads the account first and plans one step per thing the code needs: the products (with
// the club's statement descriptor) and their prices under their lookup keys, the first-year coupon, the club's own
// customer portal configuration and the webhook endpoint. The account may be shared with another business: only the
// club's objects are ever written (the `twc_*` products, prices on them, the coupon, the portal configuration marked
// `CLUB_METADATA`, the endpoint at the site's address), and one of the club's names held by anything else is a
// conflict; the last step counts what else is there, left alone. A step is `ok` (nothing to do), `create` or `update` (the API can do it), `conflict` (something
// is there that can't be changed through the API, such as a price's amount: nothing is written until it is fixed by
// hand), `by hand` (only the Dashboard can do it), or `error` (that part couldn't be read: nothing is written either).
// Running the plan twice changes nothing the second time: every object is found again by its lookup key, its fixed id
// or its address. What scripts/stripe-contract.ts checks is what this sets up (stripe-setup.test.ts runs both).
import { CLUB_METADATA, PORTAL_CONFIG_VERSION, STRIPE_VERSION, stripeRequest, type Params, type StripeList, type StripeResult } from "@/server/stripe.server";
import { FIRST_YEAR_COUPON, FIRST_YEAR_COUPON_CENTS, PLAN_KEYS, PLANS, type PlanKey } from "./plans";
import { CLUB_PRODUCT_IDS, DEFAULT_DESCRIPTOR, DESCRIPTOR_MAX, PORTAL_RETURN_PATH, WEBHOOK_EVENTS, WEBHOOK_PATH } from "./stripe-account";

export type SetupAction = "ok" | "create" | "update" | "conflict" | "by hand" | "error";
export type SetupStep = {
  action: SetupAction;
  what: string;
  detail: string;
  /** The write, for `create` and `update`: one call, sent with the idempotency key it is given. */
  run?: (idempotencyKey: string) => Promise<StripeResult<{ secret?: string }>>;
  /** The webhook endpoint's creation, whose answer carries the signing secret (shown by Stripe only then). */
  makesSecret?: true;
  /** A `by hand` step the rest doesn't wait on. */
  optional?: true;
  /** A line that reports and checks nothing (what else the account holds). */
  info?: true;
};

type Price = { id: string; product: string; lookup_key: string | null; active: boolean; unit_amount: number | null; currency: string; metadata?: Record<string, string>; billing_scheme?: string; transform_quantity?: unknown; recurring: { interval: string; interval_count?: number; usage_type?: string } | null };
type Product = { id: string; active: boolean; statement_descriptor?: string | null };
type Coupon = { amount_off: number | null; percent_off?: number | null; currency: string | null; duration: string; valid: boolean; max_redemptions?: number | null; redeem_by?: number | null; applies_to?: { products?: string[] } | null };
type Endpoint = { id: string; url: string; status: string; enabled_events: string[]; api_version: string | null };
type Portal = { id: string; active: boolean; is_default: boolean; default_return_url: string | null; metadata?: Record<string, string> | null; features: Record<string, { enabled: boolean } | undefined> };

/** The four products of step 2, under fixed ids so a second run finds them. */
export const PRODUCTS = {
  member: { id: "twc_member", name: "Member" },
  business: { id: "twc_business", name: "Business" },
  nonprofit: { id: "twc_nonprofit", name: "Nonprofit" },
  founder_business: { id: "twc_founder_business", name: "Founder Business" },
} as const;
export const productFor = (plan: PlanKey) => PRODUCTS[PLANS[plan].founderOnly ? "founder_business" : PLANS[plan].tier];
const CLUB_PRODUCTS: ReadonlySet<string> = new Set(CLUB_PRODUCT_IDS);

/** The portal of step 4: card and invoices on, everything else off. */
const PORTAL_FEATURES: Record<string, boolean> = {
  payment_method_update: true, invoice_history: true, customer_update: false, subscription_cancel: false, subscription_update: false,
};

/** What only the Dashboard can set (step 6): printed after every run, never checked by the API. */
export const BY_HAND_NOTES = [
  "Step 6, Billing → Revenue recovery → Automations: an automation on \"Subscription payment fails\", filtered to the products Member, Business, Nonprofit and Founder Business, that starts a retry policy (Smart Retries) and then cancels the subscription. The account's own retry settings stay as they are.",
  "Step 6, account-wide (in an account shared with another business, only with the owner's word): Stripe's failed-payment, 3-D Secure and upcoming-renewal emails off, the email before a free trial ends on, receipts for payments and refunds on.",
  "Steps 7 and 8 stay in the Dashboard too: the site's restricted key and the read-only key.",
];

const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
const notFound = (r: StripeResult<unknown>) => !r.ok && r.status === 404;
/** True when `other` is `url`'s route on another host of the same domain (the last two labels): new.club.test and club.test. */
function sameSiteRoute(other: string, url: string): boolean {
  try {
    const [a, b] = [new URL(other), new URL(url)];
    const domain = (host: string) => host.split(".").slice(-2).join(".");
    return a.pathname === b.pathname && a.host !== b.host && domain(a.hostname) === domain(b.hostname);
  } catch {
    return false;
  }
}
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
 * `descriptor` is the statement descriptor the club's products carry (the account's own stays as it is).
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
  for (const plan of PLAN_KEYS) {
    const want = PLANS[plan];
    const label = `price ${plan}`;
    const good = `${money(want.cents)} a ${want.period}`;
    if (!found.ok) { prices.push(step("error", label, `couldn't read prices (${found.code})`)); continue; }
    const held = found.data.data.filter((p) => p.lookup_key === plan);
    // A price on a product the script didn't make: one made by hand (its `plan` metadata says so, but metadata proves
    // nothing, so it is never taken over) or another business's. Either way the owner frees the key in the Dashboard.
    const foreignNote = (p: Price) => p.metadata?.plan === plan
      ? `it is on a product made in the Dashboard (${p.product}), not the club's ${productFor(plan).id}. If it is the club's, clear its lookup key and archive it in the Dashboard (Edit price), then run this again: the script makes the price on the club's product. If it isn't, another business holds this lookup key`
      : `it is on another product (${p.product}), not one of the club's: in a shared account, another business holds this lookup key`;
    const differs = (p: Price) => [
      ...(!CLUB_PRODUCTS.has(p.product) ? [foreignNote(p)] : []),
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
      if (!CLUB_PRODUCTS.has(active.product)) {
        prices.push(step("conflict", label, problems.join("; ")));
      } else if (problems.length) {
        prices.push(step("conflict", label, `${problems.join("; ")}. A price can't be changed: in the Dashboard, add a price at ${good} to the product, move this lookup key to it and archive the old one, then run this again`));
      } else if (active.metadata?.plan !== plan) {
        prices.push(step("update", label, `metadata plan = ${plan}`, post(`/v1/prices/${encodeURIComponent(active.id)}`, { metadata: { plan } })));
      } else {
        prices.push(step("ok", label, good));
      }
      continue;
    }
    // Moving a lookup key off another business's archived price would change its object: never done.
    const foreign = held.find((p) => !CLUB_PRODUCTS.has(p.product));
    if (foreign) {
      prices.push(step("conflict", label, `an archived price on another product (${foreign.product}) holds this lookup key: in a shared account it may be another business's, so it is left alone. If it is the club's (one made in the Dashboard), clear its lookup key there, then run this again`));
      continue;
    }
    const archived = held.find((p) => !differs(p).length);
    if (archived) {
      prices.push(step("update", label, `${good}: reactivate the archived price`, post(`/v1/prices/${encodeURIComponent(archived.id)}`, { active: true, metadata: { plan } })));
      continue;
    }
    const product = productFor(plan);
    prices.push(step("create", label, `${good} on ${product.name}`, post("/v1/prices", {
      product: product.id, currency: "usd", unit_amount: want.cents, recurring: { interval: want.period, interval_count: 1, usage_type: "licensed" },
      lookup_key: plan, transfer_lookup_key: held.length ? true : undefined, nickname: plan, metadata: { plan },
    })));
  }
  // Each product carries the club's statement descriptor, which Stripe puts on her subscription's charges in place of
  // the account's (a shared account's own stays as the other business has it).
  for (const product of Object.values(PRODUCTS)) {
    const got = await get<Product>(`/v1/products/${product.id}`);
    const label = `product ${product.name}`;
    if (notFound(got)) {
      products.push(step("create", label, `${product.name}, statement descriptor "${descriptor}"`, post("/v1/products", { id: product.id, name: product.name, statement_descriptor: descriptor, metadata: CLUB_METADATA })));
      continue;
    }
    if (!got.ok) { products.push(step("error", label, `couldn't read it (${got.code})`)); continue; }
    const changes = [...(!got.data.active ? ["reactivate"] : []), ...(got.data.statement_descriptor !== descriptor ? [`statement descriptor "${descriptor}"`] : [])];
    products.push(changes.length
      ? step("update", label, changes.join("; "), post(`/v1/products/${product.id}`, { active: got.data.active ? undefined : true, statement_descriptor: got.data.statement_descriptor !== descriptor ? descriptor : undefined }))
      : step("ok", label, `statement descriptor "${descriptor}"`));
  }

  // Step 3: the coupon, which Stripe never lets change.
  const coupon = await get<Coupon>(`/v1/coupons/${FIRST_YEAR_COUPON}`, { expand: ["applies_to"] });
  const couponLabel = `coupon ${FIRST_YEAR_COUPON}`;
  const couponGood = `${money(FIRST_YEAR_COUPON_CENTS)} off, once`;
  let couponStep: SetupStep;
  if (notFound(coupon)) {
    couponStep = step("create", couponLabel, couponGood, post("/v1/coupons", { id: FIRST_YEAR_COUPON, name: "First year 2027", amount_off: FIRST_YEAR_COUPON_CENTS, currency: "usd", duration: "once", metadata: CLUB_METADATA }));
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

  // Step 4: the club's own portal configuration (`CLUB_METADATA`), which the site passes on each session; never the
  // account's default, which another business sharing the account may use. Read and written at the version that has its
  // pausing feature.
  const portals = await get<StripeList<Portal>>("/v1/billing_portal/configurations", { limit: 100 }, PORTAL_CONFIG_VERSION);
  const clubPortals = portals.ok ? portals.data.data.filter((c) => c.metadata?.twc === CLUB_METADATA.twc) : [];
  const portal = clubPortals[0];
  const returnUrl = `${origin}${PORTAL_RETURN_PATH}`;
  let portalStep: SetupStep;
  if (!portals.ok) {
    portalStep = step("error", "customer portal", `couldn't read the portal configurations (${portals.code})`);
  } else if (clubPortals.length > 1) {
    portalStep = step("conflict", "customer portal", `${clubPortals.length} portal configurations are marked as the club's: in the Dashboard, deactivate all but one and remove the twc metadata from the rest, then run this again`);
  } else if (!portal) {
    const features: Params = Object.fromEntries(Object.entries(PORTAL_FEATURES).map(([name, on]) => [name, { enabled: on }]));
    portalStep = step("create", "customer portal", "the club's own configuration: card and invoices only",
      post("/v1/billing_portal/configurations", { features: { ...features, subscription_pause: { enabled: false } }, default_return_url: returnUrl, metadata: CLUB_METADATA }, PORTAL_CONFIG_VERSION));
  } else {
    const features: Params = {};
    const changes: string[] = [];
    for (const [name, on] of Object.entries(PORTAL_FEATURES)) {
      if ((portal.features[name]?.enabled === true) !== on) { features[name] = { enabled: on }; changes.push(`${name} ${on ? "on" : "off"}`); }
    }
    if (portal.features.subscription_pause?.enabled) { features.subscription_pause = { enabled: false }; changes.push("subscription_pause off"); }
    if (portal.default_return_url !== returnUrl) changes.push(`return URL ${returnUrl}`);
    if (!portal.active) changes.push("active");
    portalStep = !changes.length ? step("ok", "customer portal", "the club's own configuration: card and invoices only") : step("update", "customer portal", changes.join("; "),
      post(`/v1/billing_portal/configurations/${encodeURIComponent(portal.id)}`, {
        features: Object.keys(features).length ? features : undefined,
        default_return_url: portal.default_return_url !== returnUrl ? returnUrl : undefined,
        active: portal.active ? undefined : true,
      }, PORTAL_CONFIG_VERSION));
  }

  // Step 5: the webhook endpoint, found by its address. Its API version is fixed when it is made; any other address's is
  // left alone.
  const url = `${origin}${WEBHOOK_PATH}`;
  const endpoints = await get<StripeList<Endpoint>>("/v1/webhook_endpoints", { limit: 100 });
  const mine = endpoints.ok ? endpoints.data.data.filter((e) => e.url === url) : [];
  // The same route on another host of the site's domain is this site's endpoint from before a move (new.* before the
  // apex): a second one would get its own signing secret, while the server checks one. Its URL is moved in the
  // Dashboard, which keeps the secret.
  const moved = endpoints.ok && !mine.length ? endpoints.data.data.filter((e) => e.url !== url && sameSiteRoute(e.url, url)) : [];
  const hookGood = `${url}, ${WEBHOOK_EVENTS.length} events, ${STRIPE_VERSION}`;
  let hookStep: SetupStep;
  if (!endpoints.ok) {
    hookStep = step("error", "webhook endpoint", `couldn't read webhook endpoints (${endpoints.code})`);
  } else if (mine.length > 1) {
    hookStep = step("conflict", "webhook endpoint", `${mine.length} endpoints send to ${url}: delete all but one in the Dashboard, then run this again`);
  } else if (moved.length) {
    hookStep = step("conflict", "webhook endpoint", `${moved.map((e) => e.url).join(", ")} is the site's endpoint at its old address: change its URL to ${url} in the Dashboard (it keeps its signing secret), then run this again`);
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
  // What else the account holds, left alone (a shared account's other business): counted, never named or changed.
  const [allProducts, allCoupons] = await Promise.all([get<StripeList<{ id: string }>>("/v1/products", { limit: 100 }), get<StripeList<{ id: string }>>("/v1/coupons", { limit: 100 })]);
  const count = (list: StripeResult<StripeList<{ id: string }>>, ours: (id: string) => boolean, name: string) => {
    if (!list.ok) return `${name}s: couldn't read (${list.code})`;
    const n = list.data.data.filter((o) => !ours(o.id)).length;
    return `${n}${list.data.has_more ? "+" : ""} ${name}${n === 1 && !list.data.has_more ? "" : "s"}`;
  };
  const others = [
    count(allProducts, (id) => CLUB_PRODUCTS.has(id), "product"),
    count(allCoupons, (id) => id === FIRST_YEAR_COUPON, "coupon"),
    portals.ok ? `${portals.data.data.length - clubPortals.length} portal configuration${portals.data.data.length - clubPortals.length === 1 ? "" : "s"}` : "",
    endpoints.ok ? `${endpoints.data.data.length - mine.length} webhook endpoint${endpoints.data.data.length - mine.length === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  const othersStep: SetupStep = { ...step("ok", "everything else", `left alone: ${others.join(", ")}`), info: true };
  return [...products, ...prices, couponStep, portalStep, hookStep, othersStep];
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
