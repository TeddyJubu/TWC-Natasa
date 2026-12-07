// The Lexicon's badges (Nataša's spec "Member Card & Profile Design — The Lexicon", §7, task SYE-64), as washi-tape
// stickers on her card and profile. Client-safe: the catalogue and the pure rule. Every §7 badge is here: each is
// computed from a fact the app stores, or, where the fact lives outside the app, awarded by an admin who knows it
// (AWARDED, migration 0059's member_badges), so no member is ever given one by guess.

/** §7's badges, in the spec's order (which is also the order stickers are shown in). */
export const BADGES = {
  founding: { label: "Founding Member", rule: "An admin marks her as one of the founding cohort." },
  connector: { label: "Connector", rule: "She has made 5 introductions (\"Introduce me\", each one logged as a referral)." },
  collaborator: { label: "Collaborator", rule: "An admin awards it for an Incubator pairing." },
  storyteller: { label: "Storyteller", rule: "She has 6 articles published." },
  host: { label: "Host", rule: "An admin awards it once she has hosted or spoken at an event." },
  wellness_champion: { label: "Wellness Champion", rule: "An admin awards it once she has been to 6 wellness or sports meetups." },
  ambassador: { label: "Ambassador", rule: "An admin makes her her constellation's ambassador." },
  star_of_the_month: { label: "Star of the Month", rule: "An admin names her this month's star (New York time)." },
} as const;
export type BadgeId = keyof typeof BADGES;
export const BADGE_ORDER = Object.keys(BADGES) as BadgeId[];

/**
 * The badges an admin awards, because the app records none of their facts: no table holds Incubator pairings; Cal's host
 * is the club's own account, never a member, and no speaker is recorded; no attendance is recorded, and an event's
 * category is free text, so counting "wellness or sports" RSVPs would be a rule of our own.
 */
export const AWARDED = ["collaborator", "host", "wellness_champion"] as const;
export type AwardedBadge = (typeof AWARDED)[number];
export const isAwardedBadge = (v: unknown): v is AwardedBadge => (AWARDED as readonly unknown[]).includes(v);

/** The stored facts a member's badges are computed from. */
export type BadgeFacts = { founding: boolean; referrals: number; articles: number; ambassador: boolean; starOfTheMonth: boolean; awarded?: readonly AwardedBadge[] };

/** The referrals (introductions she made, migration 0046) that earn Connector. */
export const CONNECTOR_REFERRALS = 5;
/** The published articles (migration 0049) that earn Storyteller; an unpublished one stops counting. */
export const STORYTELLER_ARTICLES = 6;

/** Her badges, in catalogue order: each one only when its fact holds. */
export function badgesFor(facts: BadgeFacts): BadgeId[] {
  const awarded = (badge: AwardedBadge) => facts.awarded?.includes(badge) ?? false;
  const earned: Record<BadgeId, boolean> = {
    founding: facts.founding, connector: facts.referrals >= CONNECTOR_REFERRALS, collaborator: awarded("collaborator"),
    storyteller: facts.articles >= STORYTELLER_ARTICLES, host: awarded("host"), wellness_champion: awarded("wellness_champion"),
    ambassador: facts.ambassador, star_of_the_month: facts.starOfTheMonth,
  };
  return BADGE_ORDER.filter((id) => earned[id]);
}

/** "2026-12": the month in New York, where the club meets, for `at`. */
export function clubMonth(at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}`;
}

/** A month as YYYY-MM, January to December. */
export const isMonth = (v: unknown): v is string => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

/** What the badges read model returns: each listed member's badges by her card's key ("catalogue-12"). */
export type BadgesByCard = Record<string, BadgeId[]>;
/** Admins: each member's awarded badges, by her id (only members who have one). */
export type AwardedByMember = Record<string, AwardedBadge[]>;
/** An admin's view of the stars: month, then the member it names. */
export type StarOfTheMonth = { month: string; id: string; name: string; catalogueNumber: number | null };
