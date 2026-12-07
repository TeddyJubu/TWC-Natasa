// The client's Tiers spec (2026-12-07), §2 to §5, as /membership states it: the page's tables and lists, and what Eve
// reads to answer admins (`get_plans`), so both say the same words. Prices come from plans.ts; the rest is the spec's own.
import { PRICE, usd } from "./plans";

/** §2: what each tier includes. Columns: Guest, Member, Business. */
export const INCLUDES: [string, string, string, string][] = [
  ["Newsletter and public calendar", "Yes", "Yes", "Yes"],
  ["Coffee Connections, happy hours, meetups", "One free visit by member invite", "Included in her constellation", "Included in every constellation"],
  ["Constellation Zoom", "No", "Monthly, her constellation", "Any constellation, plus the quarterly All-Constellation Zoom"],
  ["Directory and chat rooms", "No", "Her constellation", "All constellations, citywide search"],
  ["Profile (the Lexicon)", "Basic: name, photo, business", "Full profile and card", "Full profile, gold ribbon, placed first in search, lead form, profile stats"],
  ["News feed posts", "No", "Unlimited", "Unlimited"],
  ["Articles with a shareable link", "No", "1 a month", "3 a month, plus one featured in the newsletter each quarter"],
  ["Monday Highlights", "No", "Can be picked", "A guaranteed spotlight once a year: newsletter, Instagram and a short reel"],
  ["Workshops and panels", `Guest price (e.g. ${usd(PRICE.workshopGuestExample)})`, `Member price (e.g. ${usd(PRICE.workshopMemberExample)})`, "4 free tickets a year, then member price"],
  ["Speak, host or pitch an idea", "No", "Can apply", "Gets priority"],
  ["Headshot", usd(PRICE.headshot), usd(PRICE.headshot), "One refresh a year included"],
  ["Perks and Market", "No", "Member perks, can sell in the Market", "Can post her own offers, plus 15% off Collective Services"],
  ["Bring a guest", "No", "Yes, to a Coffee Connection or Happy Hour", "Yes"],
];

/** §3: events, included or ticketed. Columns: Members, Guests. */
export const EVENTS: [string, string, string][] = [
  ["Constellation Zoom (monthly)", "Included, her constellation", "No"],
  ["All-Constellation Zoom (quarterly)", "Business only", "No"],
  ["Coffee Connections, happy hours, meetups", "Included (drinks paid separately)", "First visit free by member invitation"],
  ["Expert panels", "Member price", "Guest price"],
  ["Hands-on workshops", "Member price", "Guest price, when open to guests"],
  ["Incubator Growth Sessions", "Separate paid program, members only", "No"],
  ["Yearly flagship event and Awards night", "Ticketed for everyone; members get early access", "Ticketed"],
];

/** §4: founding members and upgrades. */
export const FOUNDING = [
  `North Brooklyn Founding 50: Member access free in 2027, a Founding badge, and Business locked at ${usd(PRICE.founderBusiness.year)}/year or ${usd(PRICE.founderBusiness.month)}/month while she stays a member.`,
  "First 12 Western Queens members: the same founding terms.",
  `Registered by 31 Dec 2026 (any constellation): keeps her free profile and map pin. Member costs ${usd(PRICE.firstYearMember2027)} for her first year (2027).`,
  "How founders upgrade: her account is tagged “Founder”, so the founder price appears automatically on “Upgrade to Business”. If she upgrades in 2027, her free year simply becomes Business.",
  `From 2028: she chooses Member at ${usd(PRICE.member.year)}/year or founder Business at ${usd(PRICE.founderBusiness.year)}/year.`,
  "Trial: one free month of Business in spring 2027, timed with the first All-Constellation Zoom.",
  "Rule: if she cancels and comes back, she pays the standard price.",
];

/** The club's contact address, as the footer gives it. */
const CONTACT_EMAIL = "info@thewomenscollective.club";

/** §5: payment rules, as plain facts. The cancel address is the club's own contact address. */
export const PAYMENT = [
  `Monthly plans: ${PRICE.member.minimumMonths}-month minimum for Member. After that she can cancel any time, effective at the end of the paid month, with no partial refunds.`,
  "Yearly plans: about two months free. Full refund within 14 days if she hasn’t attended an included event.",
  "Auto-renewal: every plan renews automatically, with a reminder email 14 days before each yearly renewal.",
  `Cancelling: in her account settings, or by email to ${CONTACT_EMAIL}.`,
  "When she leaves: her profile, posts and photos are removed within 30 days.",
  "Removal for breaking the Code of Conduct: no refund.",
  "Shown before checkout: price, minimum term, renewal, refund rule and how to cancel.",
];
