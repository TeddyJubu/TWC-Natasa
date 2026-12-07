// Server-only: the read of a member's subscription price (SYE-77) for her billing page (B5) and the admin's Details.
import type { DB } from "@/server/db";
import { PLANS, isPlanKey } from "./plans";
import type { SubscriptionPrice } from "./price";
import { LIVE } from "./sync.server";

const LIVE_SQL = `(${LIVE.map((s) => `'${s}'`).join(", ")})`;

/**
 * The price her subscription was made at: her live one, else her newest; null when she has none or no sync has stored
 * its price yet. Callers check who may read it (her own session, or requireAdmin).
 */
export function subscriptionPrice(db: DB, userId: string): SubscriptionPrice | null {
  const row = db.prepare(`select plan, status, price_cents, currency from subscriptions where user_id = ?
    order by status in ${LIVE_SQL} desc, id desc limit 1`).get(userId) as { plan: string; status: string; price_cents: number | null; currency: string | null } | undefined;
  if (!row || row.price_cents === null || row.currency === null || !isPlanKey(row.plan)) return null;
  return { plan: row.plan, period: PLANS[row.plan].period, status: row.status, cents: row.price_cents, currency: row.currency };
}
