// Server-only: the read of a member's subscription price (SYE-77) for her billing page (B5) and the admin's Details.
import type { DB } from "@/server/db";
import type { AppliedPlan } from "@/features/membership/plans";
import { FIRST_YEAR_COUPON_CENTS, FOUNDING_COHORTS, FOUNDING_TRIAL_END, PLANS, firstYearCoupon, isPlanKey, planFor, type Cohort, type Period, type PlanKey } from "./plans";
import { priceWording, type Offer, type SubscriptionPrice } from "./price";
import { accountFor } from "@/features/members/claim";
import { usableSetup } from "./start.server";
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

type Standing = { founding_cohort: Cohort | null; first_year_used_at: string | null; nonprofit_verified_at: string | null };
/**
 * The account an application's price follows: its own, else the verified account that owns its address (`accountFor`:
 * none when two differ only by case), which the approval links it to before her start reads her cohort (claimForAccount).
 * Step 5 picks the plan by it too, so the card is saved for the price she is quoted.
 */
export function accountOf(db: DB, userId: string | null, email: string): string | null {
  return userId ?? accountFor(db, email) ?? null;
}

export const standingOf = (db: DB, userId: string | null): Standing | undefined => (userId
  ? db.prepare("select founding_cohort, first_year_used_at, nonprofit_verified_at from profiles where id = ?").get(userId) as Standing | undefined
  : undefined);

/**
 * What differs from the list price on the subscription `subscriptionPrice` reads (SYE-98): the first-year coupon while
 * her first charge after it is still ahead (the start recorded it, `first_year_used_at`, and nothing above zero is paid
 * yet), or the founding cohorts' free 2027 while that trial runs. Null otherwise, and once the coupon has been charged.
 */
export function subscriptionOffer(db: DB, userId: string): Offer {
  const row = db.prepare(`select plan, status, price_cents, trial_end, current_period_end, cancel_at, latest_paid_cents, created_at from subscriptions
    where user_id = ? order by status in ${LIVE_SQL} desc, id desc limit 1`).get(userId) as
    { plan: string; status: string; price_cents: number | null; trial_end: number | null; current_period_end: number | null; cancel_at: number | null; latest_paid_cents: number | null; created_at: number } | undefined;
  if (!row || row.price_cents === null) return null;
  // Ending before the charge the offer leads to: there is no "then", so the price stands alone.
  const charge = row.status === "trialing" ? row.trial_end : row.current_period_end;
  if (row.cancel_at !== null && (charge === null || row.cancel_at <= charge)) return null;
  if (row.status === "trialing" && row.trial_end === FOUNDING_TRIAL_END) return { freeUntil: FOUNDING_TRIAL_END };
  const used = standingOf(db, userId)?.first_year_used_at;
  if (row.plan === "member_yearly" && used && Date.parse(used) >= row.created_at && !(row.latest_paid_cents! > 0)) {
    return { firstCents: Math.max(0, row.price_cents - FIRST_YEAR_COUPON_CENTS) };
  }
  return null;
}

/** What a new subscription to `plan` gives her beyond its list price, by the start's own rules (start.server). */
export function planOffer(standing: Standing | undefined, plan: PlanKey, now: number): Offer {
  if (standing?.founding_cohort && FOUNDING_COHORTS.includes(standing.founding_cohort) && now < FOUNDING_TRIAL_END) return { freeUntil: FOUNDING_TRIAL_END };
  if (firstYearCoupon(plan, standing?.founding_cohort, standing?.first_year_used_at)) return { firstCents: Math.max(0, PLANS[plan].cents - FIRST_YEAR_COUPON_CENTS) };
  return null;
}

/**
 * For each period of the plan she applied for, what she would actually pay when it differs from the list price
 * ("$100 for your first year, then $250 a year"); null for a period where nothing differs. Step 5's page and her
 * thank-you email say it beside the list price.
 */
export function periodOffers(db: DB, userId: string | null, applied: AppliedPlan, now = Date.now()): Record<Period, string | null> {
  const standing = standingOf(db, userId);
  const wording = (period: Period) => {
    const plan = planFor(applied, period, { cohort: standing?.founding_cohort ?? null, nonprofitVerified: !!standing?.nonprofit_verified_at });
    const offer = plan ? planOffer(standing, plan, now) : null;
    return plan && offer ? priceWording({ cents: PLANS[plan].cents, currency: "usd", period }, offer) : null;
  };
  return { month: wording("month"), year: wording("year") };
}

/** Her saved card's plan, as her approval's start will charge it, worded when it differs from the list price; else null. */
export function approvalOffer(db: DB, applicationId: string, now = Date.now()): string | null {
  const app = db.prepare("select user_id, email from applications where id = ?").get(applicationId) as { user_id: string | null; email: string } | undefined;
  if (!app) return null;
  const userId = accountOf(db, app.user_id, app.email);
  // A welcome sent again once her start has run: the subscription it made says it.
  const made = userId ? subscriptionPrice(db, userId) : null;
  if (made && userId) {
    const offer = subscriptionOffer(db, userId);
    return offer ? priceWording(made, offer) : null;
  }
  // The card her start will charge (usableSetup: the newest across her open applications), else this application's own.
  const own = db.prepare("select plan from billing_setups where application_id = ? and saved_at is not null order by saved_at desc, id desc limit 1").get(applicationId) as { plan: string } | undefined;
  const plan = (userId ? usableSetup(db, userId)?.plan : undefined) ?? own?.plan;
  if (!plan || !isPlanKey(plan)) return null;
  const offer = planOffer(standingOf(db, userId), plan, now);
  return offer ? priceWording({ cents: PLANS[plan].cents, currency: "usd", period: PLANS[plan].period }, offer) : null;
}

/** What `billing_setups.terms` keeps (migration 0065): the price step 5 quoted for a plan, its list amount and its offer. */
export type Terms = { cents: number; currency: string; offer: Offer };
export const termsText = (plan: PlanKey, offer: Offer) => JSON.stringify({ cents: PLANS[plan].cents, currency: "usd", offer } satisfies Terms);

const readTerms = (text: string): Terms | null => {
  const t = JSON.parse(text) as { cents?: unknown; currency?: unknown; offer?: unknown };
  if (typeof t.cents !== "number" || typeof t.currency !== "string") return null;
  const o = t.offer;
  const offer: Offer = o && typeof o === "object" && "firstCents" in o && typeof o.firstCents === "number" ? { firstCents: o.firstCents }
    : o && typeof o === "object" && "freeUntil" in o && typeof o.freeUntil === "number" ? { freeUntil: o.freeUntil } : null;
  return { cents: t.cents, currency: t.currency, offer };
};

/** What her start would give her now when it differs from what she confirmed: the plan, its terms, and both worded. */
export type ChangedTerms = { plan: PlanKey | null; terms: string | null; from: string; to: string | null };

/**
 * The Captain's re-confirm ruling (SYE-57): the plan, list amount and offer a saved card was confirmed at (step 5's
 * quote, kept on the setup) against what she qualifies for now, by the quote's own rules (planFor, planOffer, PLANS) for
 * the account her price follows. Null when they match; a setup from before 0065 is compared by its plan alone.
 */
export function changedTerms(db: DB, userId: string | null, setup: { plan: PlanKey; terms: string | null }, now = Date.now()): ChangedTerms | null {
  const standing = standingOf(db, userId);
  const { tier, period } = PLANS[setup.plan];
  const plan = planFor(tier, period, { cohort: standing?.founding_cohort ?? null, nonprofitVerified: !!standing?.nonprofit_verified_at });
  const offer = plan ? planOffer(standing, plan, now) : null;
  const terms = plan ? termsText(plan, offer) : null;
  if (plan === setup.plan && (setup.terms === null || setup.terms === terms)) return null;
  const saved = setup.terms === null ? null : readTerms(setup.terms);
  const from = priceWording({ cents: saved?.cents ?? PLANS[setup.plan].cents, currency: saved?.currency ?? "usd", period }, saved?.offer ?? null);
  return { plan, terms, from, to: plan && priceWording({ cents: PLANS[plan].cents, currency: "usd", period: PLANS[plan].period }, offer) };
}
