// Showcase only: fictional data for the member's own pages' specimens (/account, its notifications, an event's Bring a
// guest). No real member, no real address; every email is on the reserved .invalid domain.
import coffee from "@/assets/photography/home/tile-coffee-group.webp";
import garden from "@/assets/photography/home/tile-group-garden.webp";
import room from "./assets/video-call.webp";
import type { Booking, EventRow, MemberPlan } from "@/features/events/queries";
import type { ProfileEditor } from "@/features/account/helpers";
import type { CardKey } from "@/features/account/helpers";
import type { BillingView } from "@/features/billing/billing-view";
import type { BringGuestView } from "@/features/guest-invites/guest-invites";
import type { Profile } from "@/features/members/queries";
import type { BellView, NotificationsView, PushView } from "@/features/notifications/types";
import type { OwnLexicon } from "@/features/lexicon/prompts";
import type { EventPassport } from "@/features/events/passport";
import type { OwnPortfolio } from "@/features/portfolio/portfolio";
import type { ProfileStats } from "@/features/leads/types";
import { ownGuestbooks } from "./community-fixtures";
import { welcomeLexicon, welcomeProfile } from "./feature-fixtures";
import type { Seed } from "./Seeded";
import type { AccountAuthClient } from "@/features/account/account-auth";
import type { PushDriver } from "@/features/notifications/push-driver";

/** One profile in each standing: approved and filled in, approved with nothing yet, waiting on a review, declined; and an admin's account with no membership. */
export const accountProfiles: Record<"full" | "fresh" | "pending" | "declined" | "admin", Profile> = {
  full: {
    ...welcomeProfile, id: "acct-full", full_name: "Ines Moreau", role_title: "Ceramicist", business: "Moreau Studio", specialty: "Tableware",
    neighborhood: "Astoria", website: "https://moreau.example", bio: "I throw small-batch tableware for restaurants and the people who love them. Ask me about glaze.",
    looking_for: "Chefs opening a first room, and a florist to share a market table", directory_visible: true, card_color: "mint",
  },
  fresh: { ...welcomeProfile, id: "acct-fresh", full_name: "Dana Ruiz", role_title: "", business: "", neighborhood: "", catalogue_number: 44 },
  pending: { ...welcomeProfile, id: "acct-pending", full_name: "June Park", status: "pending", catalogue_number: null, member_since: null, card_color: "lilac" },
  declined: { ...welcomeProfile, id: "acct-declined", full_name: "Maya Okafor", status: "declined", catalogue_number: null, member_since: null, card_color: "rose" },
  admin: { ...welcomeProfile, id: "acct-admin", full_name: "Vera Stone", role_title: "Club manager", business: "", status: "pending", catalogue_number: null, member_since: null },
};

/** A card editor over a profile with no page behind it: nothing is kept, and the cards stay open or shut as asked. */
export const editorFor = (card: Profile, open: CardKey[] = []): ProfileEditor => ({
  card, set: () => {}, isEditing: (key) => open.includes(key), toggle: () => {}, add: () => {},
});

const at = (days: number, hour = 19) => {
  const d = new Date("2026-12-15T12:00:00-05:00");
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};
const event = (id: string, title: string, days: number, more: Partial<EventRow> = {}): EventRow => ({
  id, slug: id, full: false, title, description: "", location: "The Reading Room", mode: null, neighborhood: "Astoria", starts_at: at(days), kind: "gathering", ...more,
});

/** Upcoming events, one of each kind the Events card answers differently. */
export const accountEvents: EventRow[] = [
  event("supper", "Neighbors’ Supper", 3, { ends_at: at(3, 21), description: "A long table, a pot of soup and twelve chairs. Bring a dish if you like." }),
  event("studio", "Open Studio Night", 6, { location: "Moreau Studio", full: true }),
  event("pricing", "Pricing Your Work, a workshop", 9, { neighborhood: "Greenpoint", location: "", mode: "online" as EventRow["mode"] }),
  event("market", "Winter Makers’ Market", 12, { ticketed: true, location: "The Hall on 31st" }),
  event("swap", "Book Swap", 16, { full: true }),
  event("walk", "Morning Walk & Coffee", 20, { neighborhood: "", location: "Astoria Park", atDoor: { memberPrice: null } }),
];
/** Her answers: going to one, maybe on another, on a full one's waitlist. */
export const accountPlans: MemberPlan[] = [
  { eventId: "supper", status: "GOING", waitlisted: false },
  { eventId: "pricing", status: "MAYBE", waitlisted: false },
  { eventId: "swap", status: null, waitlisted: true },
];

const booking = (status: Booking["status"]): Booking => ({
  id: `b-${status}`, user_id: "x", preferred_date: "2027-01-12", preferred_time: "Morning", notes: "", status, created_at: "", payment_id: null, included_year: null,
});
export const headshotBookings = { requested: booking("requested"), confirmed: booking("confirmed"), declined: booking("declined") };

/** Her Lexicon with a few answers in, one of them on her card. */
export const accountLexicon: OwnLexicon = {
  ...welcomeLexicon,
  answers: {
    live_now: { kind: "place", place: "Astoria" },
    what_i_do: { kind: "line", text: "Small-batch tableware for restaurants and homes" },
    business_story: { kind: "story", text: "My grandmother kept a kiln in her garage in Lyon. I was nine the first time she let me open it." },
    services: { kind: "list", items: ["Restaurant tableware", "Wheel lessons"] },
    can_help: { kind: "list", items: ["Choosing a kiln", "Tableware for a first room", "Glaze recipes"] },
    coffee_or_tea: { kind: "choice", choice: "tea" },
  },
  cardPrompts: ["what_i_do"],
  currently: "Glazing the spring collection",
  star: { points: { cover: true, story: true, business: true, favorites: false, looking: false }, lit: 3, full: false },
};

/** The portfolio photos of the "My profile" specimens, then their reads: filled in (`acct-full`, `acct-business`) and with nothing yet (`acct-fresh`). Fictional. */
export const portfolioPhotos = [
  { id: 1, url: coffee, alt: "Members around a coffee table" }, { id: 2, url: garden, alt: "A workshop in a garden" }, { id: 3, url: room, alt: "A room on a call" },
];
const profileSeeds = (id: string, filled: boolean): Seed[] => [
  [["portfolio", "own", id], { open: true, photos: filled ? portfolioPhotos : [] } satisfies OwnPortfolio],
  [["rsvps", id, "passport"], { kinds: filled ? [0, 6, 2, 1, 0, 0, 0, 0] : [0, 0, 0, 0, 0, 0, 0, 0], other: 0 } satisfies EventPassport],
  [["guestbook", "own", id], filled ? { ...ownGuestbooks.full, approved: [...ownGuestbooks.full.approved, ...ownGuestbooks.full.pending] } : ownGuestbooks.empty],
];

const billingOn: BillingView = {
  enabled: true, status: "active", tier: "member", price: "$85 a year", nextChargeAt: Date.parse("2027-11-02T12:00:00Z"), endsAt: null,
  cancelFrom: Date.parse("2027-11-02T12:00:00Z"), chargesUntilEnd: false, payLink: null, choices: [], cardSaved: false, upgrade: null, portal: true,
};

const groups: NotificationsView["groups"] = [
  { group: "security", label: "Your account", about: "Sign-in links and password changes.", required: "Always on: they keep your account safe.", email: "now", modes: ["now"], chosen: false, inApp: true },
  { group: "events", label: "Events", about: "Changes to events you’re going to, and a seat opening up.", required: null, email: "now", modes: ["now", "daily", "weekly", "off"], chosen: true, inApp: true },
  { group: "replies", label: "Replies", about: "Replies to your posts and loves on them.", required: null, email: "daily", modes: ["now", "daily", "weekly", "off"], chosen: false, inApp: false },
  { group: "community", label: "The community", about: "The week’s question and what neighbors post.", required: null, email: "weekly", modes: ["daily", "weekly", "off"], chosen: false, inApp: null },
];
export const notificationsView: NotificationsView = { member: true, groups, admin: null, newsletter: "on" };
const newsAt = Date.parse("2026-12-24T15:00:00Z");
/** Her bell: three unread, then read ones. */
export const bellView: BellView = {
  unread: 3,
  items: [
    { id: 6, group: "messages", label: "Someone wrote to you", text: "You have a new message through your profile.", link: "/account#leads", at: newsAt, read: false },
    { id: 5, group: "events", label: "Events", text: "An event you said you’d come to has new details.", link: "/account#events", at: newsAt - 7_200_000, read: false },
    { id: 4, group: "payments", label: "Payments and tickets", text: "Your ticket is confirmed.", link: "/account#events", at: newsAt - 90_000_000, read: false },
    { id: 3, group: "community", label: "Community", text: "This week’s Lexicon question is up.", link: "/account#weekly", at: newsAt - 260_000_000, read: true },
    { id: 2, group: "messages", label: "Someone wrote to you", text: "A member would like to meet you for a coffee. The email has her note.", link: "/account", at: newsAt - 800_000_000, read: true },
    { id: 1, group: "decisions", label: "Your application", text: "You’re in. Welcome to the Collective.", link: "/account", at: newsAt - 1_600_000_000, read: true },
  ],
};
const pushOff: PushView = { publicKey: null } as PushView;

/**
 * Push on, with two devices, and this browser's standing as the browser would answer it (`hereQuery`'s key), so the
 * section draws without asking the browser. The key is a made-up string: nothing here subscribes to anything.
 */
const pushKey = "specimen-public-key";
const pushDevices: PushView["devices"] = [
  { id: 1, endpoint: "https://push.invalid/this-laptop", label: "Chrome on a Mac", createdAt: Date.parse("2026-11-02T15:00:00Z"), lastSuccessAt: null },
  { id: 2, endpoint: "https://push.invalid/her-phone", label: "Safari on an iPhone", createdAt: Date.parse("2026-12-09T15:00:00Z"), lastSuccessAt: null },
];
const pushOn: PushView = {
  publicKey: pushKey, member: true, devices: pushDevices, adminGroups: [],
  groups: [{ group: "events", label: "Events", push: true }, { group: "replies", label: "Replies", push: false }],
};
const pushSeeds = (here: "on" | "blocked"): Seed[] => [
  [["notifications", "prefs"], notificationsView],
  [["notifications", "push"], here === "on" ? pushOn : { ...pushOn, devices: pushDevices.slice(1) }],
  [["notifications", "push", "here", pushKey, (here === "on" ? pushDevices : pushDevices.slice(1)).map((d) => d.endpoint)],
    { here, endpoint: here === "on" ? pushDevices[0].endpoint : null }],
];
export const pushOnSeeds = pushSeeds("on");
export const pushBlockedSeeds = pushSeeds("blocked");

/** Bring a guest, in each state an event page can show it. */
export const guestViews: Record<"locked" | "open" | "invited" | "accepted", BringGuestView> = {
  locked: { state: "locked", locked: "Bringing a guest comes with the Member and Business plans." },
  open: { state: "open", title: "Neighbors’ Supper" },
  invited: { state: "invited", title: "Neighbors’ Supper", guest: { name: "Rosa Delgado", email: "rosa@guest.invalid" }, acceptedAt: null },
  accepted: { state: "invited", title: "Neighbors’ Supper", guest: { name: "Rosa Delgado", email: "rosa@guest.invalid" }, acceptedAt: "2026-12-14T15:00:00Z" },
};

/** Every read the account specimens make, by the query keys the components use. The `acct-*` ids keep them apart. */
export const accountSeeds: Seed[] = [
  [["viewer"], { signedIn: true, member: true, admin: false }],
  [["events"], accountEvents],
  [["rsvps", "acct-full", "plans"], accountPlans],
  [["booking", "acct-full"], headshotBookings.confirmed],
  [["booking", "acct-requested"], headshotBookings.requested],
  [["booking", "acct-declined-b"], headshotBookings.declined],
  [["booking", "acct-fresh"], null],
  ...(["acct-full", "acct-fresh", "acct-requested", "acct-declined-b"].map((id) => [["booking", id, "payment"], { cents: null, confirming: false }] as const)),
  [["rsvps", "acct-fresh", "plans"], []],
  [["lexicon", "own", "acct-full"], accountLexicon],
  [["lexicon", "own", "acct-fresh"], welcomeLexicon],
  [["lexicon-ai", "helper", "acct-full"], { left: 4 }],
  ...profileSeeds("acct-full", true), ...profileSeeds("acct-business", true), ...profileSeeds("acct-fresh", false),
  [["lexicon", "own", "acct-business"], accountLexicon],
  [["lexicon", "own", "acct-pending"], welcomeLexicon],
  [["lexicon", "own", "acct-admin"], welcomeLexicon],
  [["leads", "stats", "acct-business"], { open: true, month: { views: 48, leads: 3 }, weeks: [] } satisfies ProfileStats],
  [["badges"], { "catalogue-31": ["founding"] }],
  [["billing", "acct-full"], billingOn],
  [["billing", "acct-fresh"], { ...billingOn, enabled: false }],
  [["intros", "acct-full", "Astoria"], []],
  [["market", "own", "acct-full"], { items: [], visibility: "members", limit: 6, offers: false }],
  [["notifications", "prefs"], notificationsView],
  [["notifications", "push"], pushOff],
  ...((Object.keys(guestViews) as (keyof typeof guestViews)[]).map((k) => [["guest-invites", "event", `acct-${k}`], guestViews[k]] as const)),
];

/** The workbench's stand-in for Better Auth on /account's settings rows: it says this member has a password and
 *  refuses every change, so a specimen never changes or deletes whoever is signed in to the dev server. */
export const inertAccountAuth = async (): Promise<AccountAuthClient> => ({
  listAccounts: async () => ({ data: [{ providerId: "credential" }], error: null }),
  changePassword: async () => ({ data: null, error: { code: "SPECIMEN", status: 0, message: "The specimen sends nothing." } }),
  deleteUser: async () => ({ data: null, error: { code: "SPECIMEN", status: 0, message: "The specimen sends nothing." } }),
}) as unknown as AccountAuthClient;

/** The workbench's stand-in for this browser's push: turning on is refused and turning off touches no real
 *  subscription, so a specimen never unsubscribes the browser it runs in. */
export const inertPush: PushDriver = { turnOn: async () => "denied", turnOff: async () => null };
