// Membership payments (docs/superpowers/specs/2026-12-07-membership-payments-design.md, "Data model"; slice B1,
// SYE-57): the plans Stripe charges for, keyed by the lookup key each Stripe price carries, and the rules that pick one.
// Amounts come only from PRICE (src/features/membership/plans.ts), so a price change is one edit there and the matching
// Stripe price. The defaults for the owner's open decisions are in POLICY, each one edit.
import { PRICE } from "@/features/membership/plans";

export type Tier = "guest" | "member" | "business" | "nonprofit";
export type Period = "month" | "year";
export type Cohort = "nb50" | "wq12" | "registered_2026";

export const PLAN_KEYS = [
  "member_monthly", "member_yearly", "business_monthly", "business_yearly", "nonprofit_yearly",
  "founder_business_monthly", "founder_business_yearly",
] as const;
export type PlanKey = (typeof PLAN_KEYS)[number];

type Plan = { tier: Exclude<Tier, "guest">; period: Period; cents: number; minimumMonths?: number; founderOnly?: boolean };
const cents = (dollars: number) => Math.round(dollars * 100);

/** Each plan's tier, period and amount; its Stripe price's lookup key is the plan's own key. Only Member monthly has a
 * minimum term (Business has none, the Captain's default until the owner answers). */
export const PLANS: Readonly<Record<PlanKey, Plan>> = {
  member_monthly: { tier: "member", period: "month", cents: cents(PRICE.member.month), minimumMonths: PRICE.member.minimumMonths },
  member_yearly: { tier: "member", period: "year", cents: cents(PRICE.member.year) },
  business_monthly: { tier: "business", period: "month", cents: cents(PRICE.business.month) },
  business_yearly: { tier: "business", period: "year", cents: cents(PRICE.business.year) },
  nonprofit_yearly: { tier: "nonprofit", period: "year", cents: cents(PRICE.nonprofit.year) },
  founder_business_monthly: { tier: "business", period: "month", cents: cents(PRICE.founderBusiness.month), founderOnly: true },
  founder_business_yearly: { tier: "business", period: "year", cents: cents(PRICE.founderBusiness.year), founderOnly: true },
};

export const isPlanKey = (v: unknown): v is PlanKey => typeof v === "string" && (PLAN_KEYS as readonly string[]).includes(v);

/** Nothing is charged before this instant: 1 January 2027, midnight in New York. */
export const PAID_FROM = Date.parse("2027-01-01T05:00:00Z");
/** The founding cohorts' free 2027 is a trial to this instant (1 January 2028, midnight in New York), whenever it starts. */
export const FOUNDING_TRIAL_END = Date.parse("2028-01-01T05:00:00Z");
/** The cohorts with founder pricing and the free 2027; `registered_2026` gets only the first-year Member coupon. */
export const FOUNDING_COHORTS: readonly Cohort[] = ["nb50", "wq12"];

/** Whether a new subscription to `plan` gets the first-year coupon: Member yearly, registered in 2026, never used. */
export const firstYearCoupon = (plan: PlanKey | undefined, cohort: Cohort | null | undefined, usedAt: string | null | undefined) =>
  plan === "member_yearly" && cohort === "registered_2026" && !usedAt;
export const COHORTS: readonly Cohort[] = ["nb50", "wq12", "registered_2026"];
/** Seats in each founding cohort (Tiers §4): the North Brooklyn Founding 50 and the first 12 Western Queens. */
export const COHORT_SEATS: Readonly<Record<"nb50" | "wq12", number>> = { nb50: 50, wq12: 12 };
/** "Registered by 31 December 2026": an account made, or an application sent, before this instant (PAID_FROM). */
export const REGISTERED_BY = PAID_FROM;
/** Member yearly at $100 for its first year: the Stripe coupon's id, $150 off the first invoice only. */
export const FIRST_YEAR_COUPON = "first_year_2027";
export const FIRST_YEAR_COUPON_CENTS = cents(PRICE.member.year - PRICE.firstYearMember2027);

export const REFUND_DAYS = 14;
export const RENEWAL_NOTICE_DAYS = 14;

/**
 * The defaults for the owner's open decisions (the design's "Decisions"), as the Captain set them on 2026-12-07 until
 * the owner answers. Each is one edit here.
 */
export const POLICY = {
  /** Decision 4: the card is saved at application and the first payment taken on approval. */
  chargeOn: "approval" as "approval" | "application",
  /** Decision 5: an admin may approve a paid applicant with no card; she is a guest until she adds one. */
  approveWithoutCard: true,
  /** Decision 6: a failed renewal keeps her tier until Stripe's retries end (`past_due`), not a fixed number of days. */
  graceUntilRetriesEnd: true,
  /** Decision 7: Stripe sends its own receipts; the outbox sends none. */
  stripeReceipts: true,
  /** Upgrades are prorated at once; downgrades take effect at the end of the paid period. */
  upgrade: "prorate_now" as const,
  downgrade: "period_end" as const,
  /** Where a member writes to cancel by email: the club's contact address, as the footer gives it. */
  cancelAddress: "info@thewomenscollective.club",
};

/** What a member may be charged for: the server's one choice of price, never the browser's. */
export type Standing = { cohort: Cohort | null; nonprofitVerified: boolean };

/**
 * The plan for a tier and period, or null when she may not have it: founder Business replaces Business for the founding
 * cohorts, and Nonprofit is yearly only and only once her status is verified.
 */
export function planFor(tier: Tier, period: Period, { cohort, nonprofitVerified }: Standing): PlanKey | null {
  if (tier === "guest") return null;
  if (tier === "nonprofit") return period === "year" && nonprofitVerified ? "nonprofit_yearly" : null;
  if (tier === "business" && cohort && FOUNDING_COHORTS.includes(cohort)) return period === "month" ? "founder_business_monthly" : "founder_business_yearly";
  const key = `${tier}_${period === "month" ? "monthly" : "yearly"}`;
  return isPlanKey(key) ? key : null;
}

/** May she be charged for this plan? The same rules as planFor, for a key the server has been handed. */
export const mayHave = (key: PlanKey, standing: Standing) => planFor(PLANS[key].tier, PLANS[key].period, standing) === key;

/** The tier a plan's lookup key gives, or null for a price that is none of ours. */
export const tierOf = (lookupKey: unknown): Tier | null => (isPlanKey(lookupKey) ? PLANS[lookupKey].tier : null);
