// The Lexicon's badges (Nataša's spec "Member Card & Profile Design — The Lexicon", §7, task SYE-64), as washi-tape
// stickers on her card and profile. Client-safe: the catalogue and the pure rule. Each badge is computed from a fact
// the app stores; a badge whose fact has no table yet is not here (see NOT_YET), so no member is ever given one by guess.

/** The badges this app can compute today, in the spec's order (which is also the order stickers are shown in). */
export const BADGES = {
  founding: { label: "Founding Member", rule: "An admin marks her as one of the founding cohort." },
  connector: { label: "Connector", rule: "She has made 5 introductions (\"Introduce me\", each one logged as a referral)." },
  storyteller: { label: "Storyteller", rule: "She has 6 articles published." },
  ambassador: { label: "Ambassador", rule: "An admin makes her her constellation's ambassador." },
  star_of_the_month: { label: "Star of the Month", rule: "An admin names her this month's star (New York time)." },
} as const;
export type BadgeId = keyof typeof BADGES;
export const BADGE_ORDER = Object.keys(BADGES) as BadgeId[];

/**
 * §7's badges that need a fact no table holds yet, left out until it does: never shown, never guessed. Each line says
 * what is missing.
 */
export const NOT_YET = {
  collaborator: "Collaborator (an Incubator pairing): no table records Incubator pairings.",
  host: "Host (hosted or spoke at an event): events record no host or speaker.",
  wellness_champion: "Wellness Champion (6 wellness or sports meetups): events carry no category, and no attendance is recorded.",
} as const;

/** The stored facts a member's badges are computed from. */
export type BadgeFacts = { founding: boolean; referrals: number; articles: number; ambassador: boolean; starOfTheMonth: boolean };

/** The referrals (introductions she made, migration 0046) that earn Connector. */
export const CONNECTOR_REFERRALS = 5;
/** The published articles (migration 0049) that earn Storyteller; an unpublished one stops counting. */
export const STORYTELLER_ARTICLES = 6;

/** Her badges, in catalogue order: each one only when its fact holds. */
export function badgesFor(facts: BadgeFacts): BadgeId[] {
  const earned: Record<BadgeId, boolean> = { founding: facts.founding, connector: facts.referrals >= CONNECTOR_REFERRALS, storyteller: facts.articles >= STORYTELLER_ARTICLES, ambassador: facts.ambassador, star_of_the_month: facts.starOfTheMonth };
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
/** An admin's view of the stars: month, then the member it names. */
export type StarOfTheMonth = { month: string; id: string; name: string; catalogueNumber: number | null };
