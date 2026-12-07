// The facts the legal pages (/privacy, /terms, /code-of-conduct) need that only the owner or an attorney can supply.
// Each is null until answered (docs/LEGAL-PAGES-REQUIRED.md lists who answers which). A section or sentence that
// depends on a null fact is left out of the page, never guessed. While any fact is null the pages are a draft:
// noindex, out of INDEXED, the sitemap, the footer, the consent sentences and the FAQ (`LEGAL_LIVE`, checked by
// src/app/legal-route.test.tsx). Answer a fact by replacing its null with the owner's or attorney's own words.
// Kept apart from content.ts so the footer, seo.ts and the forms can read LEGAL_LIVE without the documents' text.

/** Owner-supplied prose is plain text: one string, or several paragraphs / list items. Never HTML. */
export type Words = string | readonly string[];

export interface LegalFacts {
  /** The operator's legal name, e.g. the registered name of the corporation or association. */
  entityName: string | null;
  /** What kind of body it is, e.g. "a New York not-for-profit corporation" or "an unincorporated association". */
  entityType: string | null;
  /** The state (or country) it is organised under. */
  entityState: string | null;
  /** A postal address for legal notices. */
  noticeAddress: string | null;
  /** The company that rents the club its server (the database and uploads live there), e.g. "Hostinger". */
  serverHost: string | null;
  /** Where privacy questions and data requests go. */
  privacyEmail: string | null;
  /** Where conduct reports go, besides the contact form's "Reporting conduct" topic. */
  conductEmail: string | null;
  /** Who may join: the places members live or work in. */
  memberGeography: Words | null;
  /** The minimum age to apply, as a number of years. */
  minimumAge: number | null;
  /** How long each kind of record is kept. */
  retentionDeclined: string | null;
  retentionFormerMembers: string | null;
  retentionMessages: string | null;
  retentionFormAnswers: string | null;
  retentionEvents: string | null;
  /** How long the club takes to answer a request to see, correct or delete data, e.g. "30 days". */
  responseTime: string | null;
  /** Who inside the club can see applications, member records and messages (roles, not names). */
  internalAccess: Words | null;
  /** Any sharing beyond the services the privacy policy lists, or the club's statement that there is none. */
  otherSharing: Words | null;
  /** How photos taken at events are used, and how to opt out or have one taken down. */
  photoPolicy: Words | null;
  /** Whether membership costs anything, and refunds. */
  feeAndRefunds: Words | null;
  /** Whether the directory headshot session is paid, free or included (AGENTS.md: undecided until the owner says). */
  headshotCost: Words | null;
  /** How membership ends (by the member, by the club) and whether and when someone can reapply. */
  membershipEnding: Words | null;
  /** Who owns what members post (newsfeed, profile, photos) and what the club may do with it. */
  postsOwnership: Words | null;
  /** Rules for events and any waiver attendees accept. */
  eventRules: Words | null;
  /** Governing law and the venue for disputes (attorney to confirm). */
  governingLaw: Words | null;
  /** What isn't tolerated: the conduct rules beyond the published principles and guidelines. */
  conductRules: Words | null;
  /** Who receives and handles conduct reports, and who handles one about them. */
  reportHandlers: Words | null;
  /** What can happen after a report. */
  conductOutcomes: Words | null;
  /** How to appeal a decision, by when, and who decides. */
  appeal: Words | null;
  /** Attorney-written: limitation of liability. */
  liability: Words | null;
  /** Attorney-written: indemnity. */
  indemnity: Words | null;
  /** Attorney-written: disputes (any arbitration or class-action terms, or none). */
  disputes: Words | null;
  /** Attorney-written: the state privacy-law check (which laws apply and what rights they add). */
  privacyLaw: Words | null;
  /** The attorney who reviewed all three pages, and when. */
  attorneyReview: { name: string; date: string } | null;
  /** The date the three pages take effect, e.g. "1 February 2027". */
  effectiveDate: string | null;
}

export type FactKey = keyof LegalFacts;

export const FACTS: LegalFacts = {
  entityName: null,
  entityType: null,
  entityState: null,
  noticeAddress: null,
  serverHost: null,
  privacyEmail: null,
  conductEmail: null,
  memberGeography: null,
  minimumAge: null,
  retentionDeclined: null,
  retentionFormerMembers: null,
  retentionMessages: null,
  retentionFormAnswers: null,
  retentionEvents: null,
  responseTime: null,
  internalAccess: null,
  otherSharing: null,
  photoPolicy: null,
  // From Nataša's membership document, 2026-12-07 (§5; captain-cap-jack handoffs/natasa-specs/membership-tiers-pricing.txt),
  // still subject to the attorney. No price is typed here: the prices aren't final ($25/$45 or $20/$40), so the Terms point at /membership.
  feeAndRefunds: [
    "Guest is free. Member, Business and Nonprofit are paid plans. Paid membership starts on 1 January 2027.",
    "The Member monthly plan has a 3-month minimum. After that, a monthly plan can be cancelled at any time, effective at the end of the paid month, with no partial refunds.",
    "A yearly plan is refunded in full if you ask within 14 days and haven’t attended an included event.",
    "Every plan renews automatically. We email you a reminder 14 days before each yearly renewal.",
    "If your membership is ended for breaking the code of conduct, there is no refund.",
  ],
  // From Nataša's membership document, 2026-12-07 (§2), still subject to the attorney.
  headshotCost: "A directory headshot session costs $20. Business membership includes one headshot refresh a year.",
  // From Nataša's membership document, 2026-12-07 (§5; captain-cap-jack handoffs/natasa-specs/membership-tiers-pricing.txt),
  // still subject to the attorney.
  membershipEnding: [
    "You can cancel in your account settings or by emailing the club.",
    "When you leave, your profile, posts and photos are removed within 30 days.",
    "If you cancel and come back later, you pay the standard price.",
  ],
  postsOwnership: null,
  eventRules: null,
  governingLaw: null,
  conductRules: null,
  reportHandlers: null,
  conductOutcomes: null,
  appeal: null,
  liability: null,
  indemnity: null,
  disputes: null,
  privacyLaw: null,
  attorneyReview: null,
  effectiveDate: null,
};

/** The facts still null, in the order above. */
export const missingFacts = (facts: LegalFacts = FACTS): FactKey[] =>
  (Object.keys(facts) as FactKey[]).filter((key) => facts[key] === null);

/** True once every fact is answered: the pages are indexed, in the sitemap, and linked from the footer, FAQ,
 *  consent sentences, /contact and /fellowship. Until then they are a noindex draft that nothing links. */
export const LEGAL_LIVE = missingFacts().length === 0;

/** The three pages, in tab order. */
export const LEGAL_PAGES = [
  { to: "/privacy", label: "Privacy policy" },
  { to: "/terms", label: "Terms of membership" },
  { to: "/code-of-conduct", label: "Code of conduct" },
] as const;
