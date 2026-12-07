// Membership tiers and prices (Nataša's Tiers spec, 2026-12-07, §1, §4 and §5): the one place a price lives, so a change
// (the spec leaves $25/$45 or $20/$40 open) is one edit here. Phase 1 states them; nothing is charged and there is no
// checkout. Read by /membership (`Arches`, the tables), the join form's plan step and the admin's Applications card.

/** The day paid membership starts. Nothing is charged before it. */
export const PAID_FROM = "1 January 2027";

export const PRICE = {
  member: { month: 25, year: 250, minimumMonths: 3 },
  business: { month: 45, year: 450 },
  nonprofit: { year: 220 },
  /** Founding terms (§4). */
  founderBusiness: { month: 25, year: 295 },
  firstYearMember2027: 100,
  /** §2's examples and the headshot. */
  workshopGuestExample: 45,
  workshopMemberExample: 30,
  headshot: 20,
} as const;

export const usd = (n: number) => `$${n}`;

/**
 * My market (the Lexicon spec's §3 tab, task SYE-65): how many listings each tier keeps. §8 gives a Guest the cover only
 * and every paid tier all tabs, and sets no count, so every paid tier gets the same small cap (the smallest reading).
 */
export const MARKET_ITEMS = { guest: 0, member: 6, business: 6, nonprofit: 6 } as const;

/** The plans an applicant chooses on /join (§7 step 2). Nonprofit applies as Business and is a note, not a plan. */
export type PlanId = "guest" | "member" | "business";
/** The plans that take an application; Guest is the newsletter sign-up instead. */
export type AppliedPlan = Exclude<PlanId, "guest">;

export const PLANS: readonly { id: PlanId; name: string; price: string; terms: string; who: string }[] = [
  { id: "guest", name: "Guest", price: "Free", terms: "No application: the weekly letter and the public calendar.", who: "Curious women, newsletter readers, invited guests" },
  { id: "member", name: "Member", price: `${usd(PRICE.member.month)} a month or ${usd(PRICE.member.year)} a year`,
    terms: `Monthly has a ${PRICE.member.minimumMonths}-month minimum.`, who: "Women who want their own constellation’s community" },
  { id: "business", name: "Business", price: `${usd(PRICE.business.month)} a month or ${usd(PRICE.business.year)} a year`,
    terms: "Every constellation, citywide.", who: "Women who want visibility and access across the whole city" },
];

export const NONPROFIT_NOTE = `Nonprofit? Choose Business and tell us about your organization: the nonprofit rate is ${usd(PRICE.nonprofit.year)} a year, with proof of nonprofit status, and gets Business benefits.`;

export const isPlan = (v: unknown): v is PlanId => PLANS.some((p) => p.id === v);
export const isAppliedPlan = (v: unknown): v is AppliedPlan => isPlan(v) && v !== "guest";
export const planName = (v: unknown): string | undefined => PLANS.find((p) => p.id === v)?.name;
