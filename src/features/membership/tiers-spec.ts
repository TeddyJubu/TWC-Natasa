// The client's Tiers spec (2026-12-07), §2 to §5, with the owner's directory rule of 2026-12-24, as /membership states it: the page's tables and lists, and what Eve
// reads to answer admins (`get_plans`), so both say the same words. Prices come from plans.ts; the rest is the spec's own.
import { PRICE, usd } from "./plans";

/** §2: what each tier includes. Columns: Guest, Member, Business. */
export const INCLUDES: [string, string, string, string][] = [
  ["Newsletter and public calendar", "Yes", "Yes", "Yes"],
  ["Coffee Connections, happy hours, meetups", "One free visit by member invite", "Included in her constellation", "Included in every constellation"],
  ["Constellation Zoom", "No", "Monthly, her constellation", "Any constellation, plus the quarterly All-Constellation Zoom"],
  ["Member directory", "The members of her constellation", "All constellations: citywide search", "All constellations, and she is placed first in search"],
  ["Chat rooms and feed", "Reads her constellation’s feed", "Her constellation’s chat rooms and feed", "All constellations’ chat rooms, and her constellation’s feed"],
  ["Profile (the Lexicon)", "Basic: name, photo, business", "Full profile and card", "Full profile, gold ribbon, placed first in search, lead form, profile stats"],
  ["News feed posts", "No", "Unlimited", "Unlimited"],
  ["Articles with a shareable link", "No", "1 a month", "2 a month, plus one featured in the newsletter each quarter"],
  ["Monday Highlights", "No", "Spotlight on rotation", "A yearly spotlight, on the date she chooses"],
  ["Workshops and panels", `Guest price (e.g. ${usd(PRICE.workshopGuestExample)})`, `Member price (e.g. ${usd(PRICE.workshopMemberExample)})`, "4 free tickets a year, then member price"],
  ["Speak, host or pitch an idea", "No", "Can apply", "Gets priority, and a path to leadership"],
  ["Headshot", `At 67 West, ${usd(PRICE.headshot)}`, "Professional headshot included", "One refresh a year included"],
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

/** §4: founding members and upgrades. /membership says these in the Claude export's layout (its `FoundingMembers`), so a change here is a change there. */
export const FOUNDING = [
  "North Brooklyn Founding 50: Member access free in 2027 and a Founding badge.",
  "First 12 Western Queens members: the same founding terms.",
  "Registered by 31 Dec 2026 (any constellation): keeps her free profile and map pin.",
  "How founders upgrade: if she upgrades in 2027, her free year simply becomes Business.",
  `From 2028: she chooses Member at ${usd(PRICE.member.year)}/year or Business at ${usd(PRICE.business.year)}/year.`,
  "Trial: one free month of Business in spring 2027, timed with the first All-Constellation Zoom.",
  "Rule: if she cancels and comes back, she pays the standard price.",
];

/** The club's contact address, as the footer gives it. */
const CONTACT_EMAIL = "info@thewomenscollective.club";

/** §5: payment rules, as plain facts, with the owner's answer of 2026-12-24 on upgrades. The cancel address is the club's own contact address. */
export const PAYMENT = [
  "Yearly plans only. Full refund within 14 days if she hasn’t attended an included event.",
  "Upgrading to Business: the difference she pays isn’t refunded.",
  "Auto-renewal: every plan renews automatically, with a reminder email 14 days before each renewal.",
  `Cancelling: in her account settings, or by email to ${CONTACT_EMAIL}.`,
  "When she leaves: her profile, posts and photos are removed within 30 days.",
  "Removal for breaking the Code of Conduct: no refund.",
  "Shown before checkout: price, renewal, refund rule and how to cancel.",
];
