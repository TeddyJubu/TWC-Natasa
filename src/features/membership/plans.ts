// Membership tiers and prices (Nataša's Tiers spec, 2026-12-07, §1, §4 and §5; prices as the owner set them on
// 2026-12-15: Member $85 and Business $145, yearly only, with no monthly plans, no Nonprofit tier, no founder Business
// price and no first-year Member price): the one place a price lives, so a change is one edit here. Read by
// /membership (`Arches`, the tables), the join form's plan step and the admin's Applications card.
import type { Tier } from "@/features/lexicon/prompts";

export const PRICE = {
  member: { year: 85 },
  business: { year: 145 },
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

/** The plans an applicant chooses on /join (§7 step 2). A nonprofit joins as Business. */
export type PlanId = "guest" | "member" | "business";
/** The plans that take an application; Guest is the newsletter sign-up instead. */
export type AppliedPlan = Exclude<PlanId, "guest">;

export const PLANS: readonly { id: PlanId; name: string; price: string; terms: string; who: string }[] = [
  { id: "guest", name: "Guest", price: "Free", terms: "No application: the weekly letter and the public calendar.", who: "Curious women, newsletter readers, invited guests" },
  { id: "member", name: "Member", price: `${usd(PRICE.member.year)} a year`,
    terms: "The whole directory, and your own constellation’s chat rooms and feed.", who: "Women who want their own constellation’s community" },
  { id: "business", name: "Business", price: `${usd(PRICE.business.year)} a year`,
    terms: "Every constellation, citywide.", who: "Women who want visibility and access across the whole city" },
];

export const isPlan = (v: unknown): v is PlanId => PLANS.some((p) => p.id === v);
export const isAppliedPlan = (v: unknown): v is AppliedPlan => isPlan(v) && v !== "guest";
export const planName = (v: unknown): string | undefined => PLANS.find((p) => p.id === v)?.name;

// ---------- What each tier gets (the Tiers spec §1–§3 and the Lexicon spec §8) ----------
// The one table every gate reads: src/server/entitlements.ts answers from it for a member's stored tier and status,
// and the UI words a locked feature from it. A feature not named here is not gated by tier.

/** A stored tier's benefits: Nonprofit "gets Business benefits" (Tiers §1). */
export type Benefits = "guest" | "member" | "business";
export const BENEFITS: Readonly<Record<Tier, Benefits>> = { guest: "guest", member: "member", business: "business", nonprofit: "business" };
/** The benefits a stored tier value gets; an unknown value gets the smallest, Guest's. */
export const benefitsOf = (tier: unknown): Benefits => (typeof tier === "string" && tier in BENEFITS ? BENEFITS[tier as Tier] : "guest");

export const FEATURE_IDS = [
  "guestbook", "meToo", "introductions", "share", "weeklyAnswer", "articles", "featuredArticles", "feedPosts", "marketSell",
  "marketOffers", "directory", "citywideDirectory", "chatRooms", "citywideRooms", "follow", "enquire", "fullProfile", "goldRibbon", "firstInSearch", "leadForm", "profileStats",
  "allConstellationZoom", "bringGuest", "speakHostPitch", "mondayHighlightsGuaranteed", "bookCoffee", "mondayHighlights",
  "helpMeWrite", "directMessages",
] as const;
export type Feature = (typeof FEATURE_IDS)[number];

/** Each gated feature: the smallest benefits that have it ("guest": every approved member), its name as the spec words it, and the spec line. */
export const FEATURES: Readonly<Record<Feature, { from: Benefits; label: string; spec: string; plural?: true }>> = {
  guestbook: { from: "member", label: "Guestbook", spec: "Lexicon §8 Extras (Member: “Me too, Guestbook, Introduce me, QR code”); ruling 4" },
  meToo: { from: "member", label: "Me too", spec: "Lexicon §8 Extras" },
  introductions: { from: "member", label: "Introduce me", spec: "Lexicon §8 Extras" },
  share: { from: "member", label: "Share (link and QR code)", spec: "Lexicon §8 Extras (QR code); §3 “Share (link and QR code)”" },
  weeklyAnswer: { from: "member", label: "This week’s question", spec: "Lexicon §8 Profile tabs (Guest: “Cover only”); §5.3" },
  articles: { from: "member", label: "Articles with a shareable link", spec: "Tiers §2 Articles (Guest: No); Lexicon §8 Articles", plural: true },
  featuredArticles: { from: "business", label: "An article featured in the newsletter each quarter", spec: "Tiers §2 Articles (Business)" },
  feedPosts: { from: "member", label: "News feed posts", spec: "Tiers §2 News feed posts (Guest: No)", plural: true },
  marketSell: { from: "member", label: "Sell in the Market", spec: "Tiers §2 Perks and Market (Member: “can sell in the Market”)" },
  marketOffers: { from: "business", label: "Post your own offers", spec: "Tiers §2 Perks and Market (Business: “Can post her own offers”)" },
  directory: { from: "guest", label: "The directory", spec: "Owner, 2026-12-24: “free members should be only allowed to see members on their own constellation” (over Tiers §2, Guest: No)" },
  citywideDirectory: { from: "member", label: "The directory of all five constellations", spec: "Owner, 2026-12-24: “paid member can see all” (over Tiers §2, Business only)" },
  chatRooms: { from: "member", label: "Chat rooms", spec: "Tiers §2 Directory and chat rooms (Guest: No; Member: her constellation)", plural: true },
  citywideRooms: { from: "business", label: "Chat rooms in other constellations", spec: "Tiers §2 Directory and chat rooms (Business: “all chat rooms”)", plural: true },
  follow: { from: "member", label: "Following members", spec: "Owner, 2026-12-21 (the feed’s Following tab): not on the guest tier" },
  enquire: { from: "member", label: "The enquiry form", spec: "Lexicon §8 Extras (the lead form’s sender): not on the guest tier" },
  fullProfile: { from: "member", label: "Full profile and card", spec: "Tiers §2 Profile; Lexicon §8 Card and Profile tabs (Guest: basic card, cover only)" },
  goldRibbon: { from: "business", label: "Gold ribbon", spec: "Tiers §2 Profile (Business); Lexicon §8 Card" },
  firstInSearch: { from: "business", label: "Placed first in search", spec: "Tiers §2 Profile (Business); Lexicon §8 Card" },
  leadForm: { from: "business", label: "Lead form", spec: "Tiers §2 Profile (Business); Lexicon §8 Extras" },
  profileStats: { from: "business", label: "Profile views and clicks", spec: "Tiers §2 Profile (“profile stats”); Lexicon §8 Extras" },
  allConstellationZoom: { from: "business", label: "All-Constellation Zoom", spec: "Tiers §2 Constellation Zoom; §3 (Business only)" },
  bringGuest: { from: "member", label: "Bring a guest", spec: "Tiers §2 Bring a guest (Guest: No); §6" },
  speakHostPitch: { from: "member", label: "Speak, host or pitch an idea", spec: "Tiers §2 (Guest: No; Member: can apply; Business: priority)" },
  mondayHighlightsGuaranteed: { from: "business", label: "A guaranteed Monday Highlights spotlight", spec: "Tiers §2 Monday Highlights (Business)" },
  bookCoffee: { from: "member", label: "Book a coffee", spec: "Lexicon §3 Cover buttons (“Say hi · Book a coffee · …”); §9 “Find out what you share. Book a coffee.”" },
  mondayHighlights: { from: "member", label: "Picked for Monday Highlights", spec: "Tiers §2 Monday Highlights (Guest: No; Member: “Can be picked”); Lexicon §6 (a full star makes her eligible)" },
  helpMeWrite: { from: "member", label: "Help me write it", spec: "Lexicon §10 “An optional ‘Help me write it’ button”; §8 Profile tabs (Guest: “Cover only”)" },
  directMessages: { from: "member", label: "Messages", spec: "Owner, 2026-12-28: a messaging system for the members. That a Guest has none is this list’s default, as with chat rooms; not the owner’s word", plural: true },
};

export const LIMIT_IDS = ["coffeeRequestsPerDay", "introductionsPerDay", "articlesPerMonth", "featuredArticlesPerQuarter", "freeWorkshopTicketsPerYear", "headshotRefreshesPerYear", "aiDraftsPerDay", "aiSummariesPerDay"] as const;
export type Limit = (typeof LIMIT_IDS)[number];

/**
 * Each counted allowance by benefits. The spec names every number but introductions': five a day is the abuse limit
 * "Introduce me" shipped with (SYE-59), the same for every tier that has the feature, and Book a coffee (SYE-84) has the same.
 * The AI parts' (SYE-94, off unless the server's AI_HELPER is on) are cost caps: drafts from "Help me write it", and new
 * "You both" summaries (a cached pair costs nothing), each over the last 24 hours.
 */
export const LIMITS: Readonly<Record<Limit, Readonly<Record<Benefits, number>>>> = {
  coffeeRequestsPerDay: { guest: 0, member: 5, business: 5 },
  introductionsPerDay: { guest: 0, member: 5, business: 5 },
  articlesPerMonth: { guest: 0, member: 1, business: 2 }, // the arches, owner's decision 2026-12-15
  featuredArticlesPerQuarter: { guest: 0, member: 0, business: 1 },
  freeWorkshopTicketsPerYear: { guest: 0, member: 0, business: 4 },
  headshotRefreshesPerYear: { guest: 0, member: 1, business: 1 }, // Member: "Professional headshot included" (2026-12-15)
  aiDraftsPerDay: { guest: 0, member: 5, business: 10 },
  aiSummariesPerDay: { guest: 0, member: 10, business: 20 },
};

const RANK: Readonly<Record<Benefits, number>> = { guest: 0, member: 1, business: 2 };
/** Whether a stored tier's benefits include a feature. */
export const tierHas = (tier: unknown, feature: Feature): boolean => RANK[benefitsOf(tier)] >= RANK[FEATURES[feature].from];

/** What a signed-in account may do, for the UI: `null` limits are unlimited (admins). */
export type Entitlements = {
  /** "admin": not limited; "none": not an approved member (pending, declined, or no profile): nothing gated. */
  standing: "admin" | "member" | "none";
  tier?: Tier;
  benefits?: Benefits;
  features: Record<Feature, { allowed: boolean; needs: Benefits; label: string; locked?: string }>;
  limits: Record<Limit, number | null>;
};

/** The one sentence for anything that waits on approval: "{Feature} unlocks once you’re welcomed in." (DESIGN.md "Locked features"). */
export const welcomedInWording = (label: string, plural = false) => `${label} ${plural ? "unlock" : "unlocks"} once you’re welcomed in.`;

/** How the UI words a locked feature: the plan that has it and the spec's button for it (Tiers §6). */
export function lockedWording(standing: Entitlements["standing"], feature: Feature): string {
  const { from: needs, label, plural } = FEATURES[feature];
  if (standing === "none") return welcomedInWording(label, plural);
  const come = plural ? "come" : "comes";
  return needs === "business" ? `${label} ${come} with Business. Upgrade to Business.` : `${label} ${come} with Member. Become a Member.`;
}
