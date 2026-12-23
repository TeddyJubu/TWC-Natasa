// Membership payments (docs/superpowers/specs/2026-12-07-membership-payments-design.md, "Data model"; slice B1,
// SYE-57): the plans Stripe charges for, keyed by the lookup key each Stripe price carries, and the rules that pick one.
// Amounts come only from PRICE (src/features/membership/plans.ts), so a price change is one edit there and the matching
// Stripe price. Since the owner's decision of 2026-12-15 there are two plans, Member and Business, both yearly: no
// monthly plans, no Nonprofit plan (a nonprofit pays as Business), no founder Business price and no first-year coupon.
// The defaults for the owner's open decisions are in POLICY, each one edit.
import { PRICE } from "@/features/membership/plans";

export type Tier = "guest" | "member" | "business" | "nonprofit";
export type Period = "month" | "year";
export type Cohort = "nb50" | "wq12" | "registered_2026";

export const PLAN_KEYS = ["member_yearly", "business_yearly"] as const;
export type PlanKey = (typeof PLAN_KEYS)[number];

type Plan = { tier: "member" | "business"; period: Period; cents: number; minimumMonths?: number };
const cents = (dollars: number) => Math.round(dollars * 100);

/** Each plan's tier, period and amount; its Stripe price's lookup key is the plan's own key. No plan has a minimum
 * term now (it belonged to Member monthly); `minimumMonths` stays for a plan that may have one again. */
export const PLANS: Readonly<Record<PlanKey, Plan>> = {
  member_yearly: { tier: "member", period: "year", cents: cents(PRICE.member.year) },
  business_yearly: { tier: "business", period: "year", cents: cents(PRICE.business.year) },
};

export const isPlanKey = (v: unknown): v is PlanKey => typeof v === "string" && (PLAN_KEYS as readonly string[]).includes(v);

/** Nothing is charged before this instant: 23 December 2026, midnight in New York, the day the owner opened paid membership to everyone (it was 1 January 2027). */
export const PAID_FROM = Date.parse("2026-12-23T05:00:00Z");
/** The founding cohorts' free 2027 is a trial to this instant (1 January 2028, midnight in New York), whenever it starts. */
export const FOUNDING_TRIAL_END = Date.parse("2028-01-01T05:00:00Z");
/** The cohorts with the free 2027; `registered_2026` keeps only her free profile (the first-year price is gone). */
export const FOUNDING_COHORTS: readonly Cohort[] = ["nb50", "wq12"];

export const COHORTS: readonly Cohort[] = ["nb50", "wq12", "registered_2026"];
/** Seats in each founding cohort (Tiers §4): the North Brooklyn Founding 50 and the first 12 Western Queens. */
export const COHORT_SEATS: Readonly<Record<"nb50" | "wq12", number>> = { nb50: 50, wq12: 12 };
/** "Registered by 31 December 2026": an account made, or an application sent, before this instant (1 January 2027, midnight in New York). */
export const REGISTERED_BY = Date.parse("2027-01-01T05:00:00Z");

/**
 * Donations (owner's request, 2026-12-21; docs/agents/payments.md): a member gives a whole number of dollars, from
 * `minDollars` to `maxDollars` (the one-off payments' own ceiling, `event_tickets.cents`), after the three suggested
 * amounts or her own. They open when payments do and not before `DONATIONS_FROM`, 1 January 2027: one edit each.
 */
export const DONATION = { suggested: [25, 50, 100], minDollars: 5, maxDollars: 1000 } as const;
export const DONATIONS_FROM = Date.parse("2027-01-01T05:00:00Z");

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
 * The plan for a tier and period, or null when she may not have it: every plan is yearly, and a stored Nonprofit tier
 * pays as Business (the Nonprofit plan is gone). Her standing no longer changes the price; it stays in the signature
 * for the callers that pass it.
 */
export function planFor(tier: Tier, period: Period, _standing?: Standing): PlanKey | null {
  if (tier === "guest" || period !== "year") return null;
  return tier === "member" ? "member_yearly" : "business_yearly";
}

/** May she be charged for this plan? The same rules as planFor, for a key the server has been handed. */
export const mayHave = (key: PlanKey, standing: Standing) => planFor(PLANS[key].tier, PLANS[key].period, standing) === key;

/** The tier a plan's lookup key gives, or null for a price that is none of ours. */
export const tierOf = (lookupKey: unknown): Tier | null => (isPlanKey(lookupKey) ? PLANS[lookupKey].tier : null);
