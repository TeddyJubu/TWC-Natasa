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

/** Stripe's subscription item, as the amount and currency to store, or null when it names neither. */
export function itemPrice(item: { quantity?: number; price?: { unit_amount?: number | null; currency?: string } } | undefined): { cents: number; currency: string } | null {
  const unit = item?.price?.unit_amount;
  const currency = item?.price?.currency?.toLowerCase();
  const quantity = item?.quantity ?? 1;
  if (typeof unit !== "number" || !Number.isInteger(unit) || unit < 0 || !Number.isInteger(quantity) || quantity < 1) return null;
  if (typeof currency !== "string" || !/^[a-z]{3}$/.test(currency)) return null;
  return { cents: unit * quantity, currency };
}
