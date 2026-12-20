// The price a member's subscription was made at (SYE-77), as stored from Stripe (migration 0052): what she and an
// admin are quoted for an existing subscription, never PLANS, which gives only the price a new subscription gets.
// Client-safe: the billing page and the admin's Details format it with `formatPrice`.
import type { Period, PlanKey } from "./plans";

export type SubscriptionPrice = {
  plan: PlanKey; period: Period; status: string;
  /** In the currency's smallest unit, as Stripe has it (unit amount times quantity), before any discount. */
  cents: number; currency: string;
};

/** "$250", "$29.50", or "29.50 EUR" for a currency other than dollars. */
export function formatAmount(cents: number, currency: string): string {
  const amount = (cents / 100).toFixed(cents % 100 ? 2 : 0);
  return currency === "usd" ? `$${amount}` : `${amount} ${currency.toUpperCase()}`;
}

/** "$250 a year". */
export const formatPrice = ({ cents, currency, period }: Pick<SubscriptionPrice, "cents" | "currency" | "period">) => `${formatAmount(cents, currency)} a ${period}`;

/**
 * What makes her first charge differ from her price (SYE-98's ruling: she is told what she will actually pay): the
 * first-year coupon still ahead (`firstCents`, her first period's charge) or the founding cohorts' free 2027
 * (`freeUntil`). Null when nothing differs.
 */
export type Offer = { firstCents: number } | { freeUntil: number } | null;

/** "January 1, 2028", on the club's clock. */
export const onDay = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });

/** "$100 for your first year, then $250 a year", "Free until January 1, 2028, then $295 a year", or `formatPrice` alone. */
export function priceWording(price: Pick<SubscriptionPrice, "cents" | "currency" | "period">, offer: Offer): string {
  if (!offer) return formatPrice(price);
  const first = "firstCents" in offer ? `${formatAmount(offer.firstCents, price.currency)} for your first ${price.period}` : `Free until ${onDay(offer.freeUntil)}`;
  return `${first}, then ${formatPrice(price)}`;
}

/** Stripe's subscription item, as the amount and currency to store, or null when it names neither. */
export function itemPrice(item: { quantity?: number; price?: { unit_amount?: number | null; currency?: string } } | undefined): { cents: number; currency: string } | null {
  const unit = item?.price?.unit_amount;
  const currency = item?.price?.currency?.toLowerCase();
  const quantity = item?.quantity ?? 1;
  if (typeof unit !== "number" || !Number.isInteger(unit) || unit < 0 || !Number.isInteger(quantity) || quantity < 1) return null;
  if (typeof currency !== "string" || !/^[a-z]{3}$/.test(currency)) return null;
  return { cents: unit * quantity, currency };
}
