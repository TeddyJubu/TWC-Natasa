// Server-only: the contract check of the club's Stripe account against the code (SYE-88, for B8). Reads only, through
// `stripeRequest`: every price in PLANS under its lookup key at its amount and interval with `metadata.plan`, on one of
// the club's products, the first-year coupon, the webhook endpoint's address, events and API version, the club's own
// customer portal configuration and the products' statement descriptor. The account may be shared with another
// business (TWCN-18): only the club's objects are looked at.
// scripts/stripe-contract.ts prints its rows; docs/STRIPE-SETUP.md is what it checks against.
import { CLUB_METADATA, PORTAL_CONFIG_VERSION, STRIPE_VERSION, stripeRequest, type StripeList } from "@/server/stripe.server";
import { FIRST_YEAR_COUPON, FIRST_YEAR_COUPON_CENTS, PLAN_KEYS, PLANS } from "./plans";
import { CLUB_PRODUCT_IDS, DESCRIPTOR_MAX, PORTAL_RETURN_PATH, WEBHOOK_EVENTS, WEBHOOK_PATH } from "./stripe-account";

/** `remind`: a check the key couldn't make, printed for a person to do and not counted as a failure. */
export type ContractRow = { check: string; ok: boolean; detail: string; remind?: true };

type Price = { id: string; product: string; lookup_key: string | null; active: boolean; unit_amount: number | null; currency: string; metadata?: Record<string, string>; billing_scheme?: string; transform_quantity?: unknown; recurring: { interval: string; interval_count?: number; usage_type?: string } | null };
type Coupon = { id: string; amount_off: number | null; percent_off?: number | null; currency: string | null; duration: string; valid: boolean; max_redemptions?: number | null; redeem_by?: number | null; applies_to?: { products?: string[] } | null };
type Endpoint = { id: string; url: string; status: string; enabled_events: string[]; api_version: string | null };
type Feature = { enabled: boolean };
type Product = { id: string; statement_descriptor?: string | null };
type Portal = { id: string; active: boolean; is_default: boolean; default_return_url: string | null; metadata?: Record<string, string> | null; features: Record<string, Feature | undefined> };

const row = (check: string, problems: string[], good: string): ContractRow => ({ check, ok: !problems.length, detail: problems.length ? problems.join("; ") : good });
const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

/**
 * Checks the account `key` reaches (`site` is the address the webhook and the portal must name, the site's APP_URL;
 * `api` replaces Stripe's address, for the stand-in). The key may be live or test: every call is a read. Each check is
 * one row; none throws.
 */
export async function checkStripeAccount(key: string, site: string, api?: string): Promise<ContractRow[]> {
  const env = Object.fromEntries([["MEMBERSHIP_STRIPE_SECRET_KEY", key], ["MEMBERSHIP_STRIPE_API_URL", api], ["PAYMENTS_ENABLED", "true"]]);
  const get = <T,>(path: string, params = {}, version?: string) => stripeRequest<T>("GET", path, params, undefined, { env, version });
  const rows: ContractRow[] = [];
  rows.push(row("key", key.startsWith("rk_") ? [] : ["not a restricted key (rk_…): use a restricted key, never the secret key"], key.startsWith("rk_live_") ? "restricted, live" : "restricted, test"));

  const prices = await get<StripeList<Price>>("/v1/prices", { lookup_keys: [...PLAN_KEYS], active: true, limit: 100, expand: ["data.tiers"] });
  for (const plan of PLAN_KEYS) {
    if (!prices.ok) { rows.push(row(`price ${plan}`, [`couldn't read prices (${prices.code})`], "")); continue; }
    const want = PLANS[plan];
    const found = prices.data.data.filter((p) => p.lookup_key === plan);
    const p = found[0];
    const problems = !p ? ["no active price has this lookup key"] : [
      ...(found.length > 1 ? ["more than one active price has this lookup key"] : []),
      ...(!CLUB_PRODUCT_IDS.includes(p.product) ? [`on another product (${p.product}), not one of the club's`] : []),
      ...(p.unit_amount !== want.cents ? [`amount ${p.unit_amount === null ? "none" : money(p.unit_amount)}, should be ${money(want.cents)}`] : []),
      ...(p.currency !== "usd" ? [`currency ${p.currency}, should be usd`] : []),
      ...(p.recurring?.interval !== want.period || (p.recurring.interval_count ?? 1) !== 1 ? [`interval ${p.recurring ? `${p.recurring.interval_count ?? 1} ${p.recurring.interval}` : "none (one-time)"}, should be every ${want.period}`] : []),
      ...(p.recurring && p.recurring.usage_type !== "licensed" ? [`usage type ${p.recurring.usage_type ?? "missing"}, should be licensed (a flat fee, not metered)`] : []),
      ...((p.billing_scheme ?? "per_unit") !== "per_unit" ? ["tiered, should be per unit"] : []),
      ...(p.transform_quantity ? ["transforms its quantity, so the amount billed isn't the price"] : []),
      ...(p.metadata?.plan !== plan ? [`metadata.plan is ${p.metadata?.plan ?? "missing"}, should be ${plan}`] : []),
    ];
    rows.push(row(`price ${plan}`, problems, `${money(want.cents)} a ${want.period}`));
  }

  const coupon = await get<Coupon>(`/v1/coupons/${FIRST_YEAR_COUPON}`, { expand: ["applies_to"] });
  rows.push(row(`coupon ${FIRST_YEAR_COUPON}`, !coupon.ok ? [`not found (${coupon.code})`] : [
    ...(coupon.data.amount_off !== FIRST_YEAR_COUPON_CENTS ? [`amount off ${coupon.data.amount_off === null ? "none" : money(coupon.data.amount_off)}, should be ${money(FIRST_YEAR_COUPON_CENTS)}`] : []),
    ...(coupon.data.currency !== "usd" ? ["currency should be usd"] : []),
    ...(coupon.data.duration !== "once" ? [`duration ${coupon.data.duration}, should be once`] : []),
    ...(!coupon.data.valid ? ["not valid (expired or used up)"] : []),
    ...(coupon.data.applies_to?.products?.length ? ["limited to some products, should apply to any"] : []),
    ...(coupon.data.max_redemptions != null ? ["has a redemption limit, should have none"] : []),
    ...(coupon.data.redeem_by != null ? ["has an end date, should have none"] : []),
  ], `${money(FIRST_YEAR_COUPON_CENTS)} off, once`));

  const url = `${site.replace(/\/+$/, "")}${WEBHOOK_PATH}`;
  const endpoints = await get<StripeList<Endpoint>>("/v1/webhook_endpoints", { limit: 100 });
  const sending = endpoints.ok ? endpoints.data.data.filter((e) => e.url === url) : [];
  const endpoint = sending[0];
  const missing = endpoint ? WEBHOOK_EVENTS.filter((e) => !endpoint.enabled_events.includes(e)) : [];
  const extra = endpoint ? endpoint.enabled_events.filter((e) => !WEBHOOK_EVENTS.includes(e)) : [];
  rows.push(row("webhook endpoint", !endpoints.ok ? [`couldn't read webhook endpoints (${endpoints.code})`] : !endpoint ? [`none sends to ${url}`] : [
    ...(sending.length > 1 ? [`${sending.length} endpoints send to it, so each event would arrive more than once`] : []),
    ...(endpoint.status !== "enabled" ? [`status ${endpoint.status}`] : []),
    ...(missing.length ? [`missing events: ${missing.join(", ")}`] : []),
    ...(extra.length ? [`events not in the guide: ${extra.join(", ")}`] : []),
    ...(endpoint.api_version !== STRIPE_VERSION ? [`API version ${endpoint.api_version ?? "the account's default"}, should be ${STRIPE_VERSION}`] : []),
  ], `${url}, ${WEBHOOK_EVENTS.length} events, ${STRIPE_VERSION}`));

  // The club's own configuration, which the site passes on each session; the account's default is another business's to set.
  const portals = await get<StripeList<Portal>>("/v1/billing_portal/configurations", { limit: 100 }, PORTAL_CONFIG_VERSION);
  const clubPortals = portals.ok ? portals.data.data.filter((c) => c.metadata?.twc === CLUB_METADATA.twc) : [];
  const portal = clubPortals.length === 1 ? clubPortals[0] : undefined;
  const on = (name: string) => portal?.features[name]?.enabled === true;
  rows.push(row("customer portal", !portals.ok ? [`couldn't read the portal configuration (${portals.code})`] : !portal ? [clubPortals.length ? `${clubPortals.length} configurations are marked as the club's (twc=club), so the site would use none` : "none is marked as the club's (twc=club): run scripts/stripe-setup.ts"] : [
    ...(!portal.active ? ["not active"] : []),
    ...(!on("payment_method_update") ? ["card updates should be on"] : []),
    ...(!on("invoice_history") ? ["invoice history should be on"] : []),
    ...(on("customer_update") ? ["customer information editing should be off"] : []),
    ...(on("subscription_cancel") ? ["cancellation should be off (ours enforces the minimum)"] : []),
    ...(on("subscription_update") ? ["plan switching should be off"] : []),
    ...(on("subscription_pause") ? ["pausing should be off"] : []),
    ...(portal.default_return_url !== `${site.replace(/\/+$/, "")}${PORTAL_RETURN_PATH}` ? [`return URL ${portal.default_return_url ?? "none"}, should be ${site.replace(/\/+$/, "")}${PORTAL_RETURN_PATH}`] : []),
  ], "card and invoices only"));

  // What her statement shows for a subscription's charges: each of the club's products' own descriptor, never the
  // account's, which another business sharing the account may set as it likes. A trial's end keeps its first characters.
  const products = await Promise.all(CLUB_PRODUCT_IDS.map((id) => get<Product>(`/v1/products/${id}`)));
  const descriptors = products.map((r, i) => ({ id: CLUB_PRODUCT_IDS[i], r }));
  rows.push(row("statement descriptor", descriptors.flatMap(({ id, r }) => {
    if (!r.ok) return [`${id}: couldn't read it (${r.code})`];
    const d = r.data.statement_descriptor?.trim() ?? "";
    if (!d) return [`${id} has none, so her statement shows the account's`];
    return d.length > DESCRIPTOR_MAX ? [`${id}: "${d}" is ${d.length} characters: a charge that ends a free trial keeps only ${DESCRIPTOR_MAX}`] : [];
  }), (() => {
    const first = descriptors[0]?.r;
    return first?.ok ? `"${first.data.statement_descriptor ?? ""}" on the club's products` : "";
  })()));
  return rows;
}
