// Showcase only: fictional data for the admin specimens on /components. No real member, no real address: every name is
// made up and every address is at example.com.
import type {
  AdminApplication, AdminBooking, AdminMember, AdminNeighborhood, AdminNote, BillingStanding, ImportedMember, InboxMessage, LoggedAction,
  MailState, NewsletterSubscriber, Registered2026,
} from "@/features/admin/queries";
import type { AdminHome } from "@/features/admin/home/home";
import type { ActivityPage } from "@/features/admin/activity.server";
import type { AdminFormState } from "@/features/forms-state/forms-state.server";
import type { AdminForm } from "@/features/forms/queries";
import type { AdminGuestWaiver } from "@/features/guest-invites/guest-invites";
import type { AdminHighlights } from "@/features/highlights/highlights";
import type { LeadForm, OwnLeads } from "@/features/leads/types";
import type { AdminReview, AdminSpotlight, LinkState, PastReview } from "@/features/member-links/queries";
import type { Neighborhood } from "@/features/neighborhoods/queries";
import type { AdminWeeks } from "@/features/weekly/weekly";
import type { AdminZoomHost } from "@/features/zoom/zoom";
import type { Seed } from "./Seeded";

const profile = (id: string, full_name: string, over: Partial<AdminMember> = {}): AdminMember => ({
  id, full_name, role_title: "", business: "", neighborhood: "Astoria", specialty: "", bio: "", looking_for: "", website: "",
  avatar_path: null, business_logo_url: null, cover_path: null, directory_visible: true, public_profile: false, directory_public: false, status: "approved", catalogue_number: 12,
  member_since: "2026-03-01T12:00:00Z", card_color: "mustard", created_at: "2026-03-01T12:00:00Z", updated_at: "2026-11-01T12:00:00Z",
  tier: "member", founding: false, ambassador: false, currently: "", email: null, applicationEmail: null, newsletter: null, applications: 1,
  admin: false, awarded: [], waiting_photos: [], ...over,
});

export const adminMembers: AdminMember[] = [
  profile("m-ines", "Ines Moreau", { email: "ines@example.com", business: "Moreau Studio", role_title: "Ceramicist", catalogue_number: 31, founding: true, newsletter: { consent: 1 } }),
  profile("m-marisol", "Marisol Vega", { email: "marisol@example.com", business: "Vega Florals", neighborhood: "Sunnyside", catalogue_number: 14, tier: "business", awarded: ["host"] }),
  profile("m-priya", "Priya Shah", { email: "priya@example.com", applicationEmail: "priya.studio@example.com", neighborhood: "Long Island City", catalogue_number: 8, applications: 2 }),
  profile("m-dana", "Dana Okafor", { email: "dana@example.com", status: "pending", catalogue_number: null, directory_visible: false }),
  profile("m-lu", "Lu Chen", { email: "lu@example.com", status: "declined", catalogue_number: null, neighborhood: null }),
];

export const adminImported: ImportedMember[] = [
  { id: "imp-1", email: "rosa.old@example.com", full_name: "Rosa Lind", business: "Lind Letterpress", neighborhood: "Woodside", member_since: "2023-05-01", avatar_path: null },
];

const answers = { industry: ["Food"], business_practice: "A small bakery with a Saturday stall", why: "To meet the neighbors who make things.", plan: "member" };
const application = (id: string, full_name: string, over: Partial<AdminApplication> = {}): AdminApplication => ({
  id, user_id: null, email: `${id}@example.com`, full_name, neighborhood: "Astoria", answers, status: "pending",
  created_at: "2026-12-01T15:00:00Z", reviewed_at: null, reviewed_by: null, closed_as: null, closed_at: null, closed_by: null, duplicate: null, card: null, photo_path: null, awaits_account: false, ...over,
});
export const adminApplications: AdminApplication[] = [
  application("a-dana", "Dana Okafor", { user_id: "m-dana", email: "dana@example.com" }),
  application("a-theo", "Theo Brandt", { neighborhood: "Sunnyside", duplicate: "applications" }),
  application("a-priya", "Priya Shah", { user_id: "m-priya", email: "priya.studio@example.com", status: "approved", reviewed_at: "2026-11-20T12:00:00Z", created_at: "2026-11-18T15:00:00Z" }),
  application("a-lu", "Lu Chen", { user_id: "m-lu", email: "lu@example.com", status: "declined", reviewed_at: "2026-11-10T12:00:00Z", created_at: "2026-11-08T15:00:00Z" }),
];

export const adminNotes: AdminNote[] = [
  { id: "n1", application_id: "a-dana", member_id: null, author_name: "Ada Example", body: "Met her at the Astoria market; lovely work.", created_at: "2026-12-02T10:00:00Z" },
  { id: "n2", application_id: null, member_id: "m-ines", author_name: "Ada Example", body: "Offered to host a glazing evening in spring.", created_at: "2026-11-15T10:00:00Z" },
];

export const adminLoggedActions: LoggedAction[] = [
  { id: "la1", application_id: null, member_id: "m-ines", kind: "call", action_date: "2026-11-20", note: "Talked about the spring pop-up.", removed_at: null, author_name: "Ada Example", created_at: "2026-11-20T10:00:00Z", updated_at: "2026-11-20T10:00:00Z" },
];

export const decisionMails: Record<string, MailState> = {
  "welcome:a-priya": { state: "sent", at: "2026-11-20T12:05:00Z" },
  "decline:application:a-lu": { state: "failed", at: "2026-11-10T12:05:00Z" },
};

const message = (id: string, over: Partial<InboxMessage>): InboxMessage => ({
  id, kind: "contact", name: "Rosa Lind", email: "rosa@example.com", topic: "press", business: null, collaboration_type: null, constellation: null,
  event_type: null, place: null, guests: null, message: "Hello! I write for a neighborhood paper and would love to talk about the Collective.",
  status: "new", created_at: "2026-12-10T15:00:00Z", replied_at: null, replied_by: null, ...over,
});
export const adminInbox: InboxMessage[] = [
  message("i1", {}),
  message("i2", { kind: "partnership", name: "Ana Ruiz", email: "ana@example.com", topic: null, business: "Ruiz Bakery", collaboration_type: "supply", message: "We bake for events and would love to supply your next salon.", created_at: "2026-12-09T15:00:00Z" }),
  message("i3", { kind: "event_proposal", name: "Theo Brandt", email: "theo@example.com", topic: null, constellation: "North Brooklyn", event_type: "Workshop", message: "A pottery evening for twelve.", created_at: "2026-12-08T15:00:00Z", replied_at: "2026-12-08T18:00:00Z", replied_by: "Ada Example" }),
  message("i4", { name: "June Park", email: "june@example.com", status: "archived", created_at: "2026-11-01T15:00:00Z" }),
];

export const adminNeighborhoods: AdminNeighborhood[] = [
  { slug: "astoria", name: "Astoria", color: "#ff9a1f", logo_path: null, logoUrl: null, sort_order: 1, active: true, created_at: "2026-01-01T00:00:00Z" },
  { slug: "sunnyside", name: "Sunnyside", color: "#9b64ff", logo_path: null, logoUrl: null, sort_order: 2, active: true, created_at: "2026-01-01T00:00:00Z" },
  { slug: "woodside", name: "Woodside", color: "#2f9dff", logo_path: null, logoUrl: null, sort_order: 3, active: false, created_at: "2026-01-01T00:00:00Z" },
];
export const neighborhoods: Neighborhood[] = adminNeighborhoods.map(({ slug, name, color, logoUrl, active }) => ({ slug, name, color, logoUrl, active }));

export const adminBookings: AdminBooking[] = [
  { id: "b1", user_id: "m-ines", preferred_date: "2026-12-18", preferred_time: "Morning", notes: "Natural light, please.", status: "requested", created_at: "2026-12-01T12:00:00Z", payment_id: "t1", included_year: null, payment_status: "seated", payment_cents: 7500, payment_refunded_cents: 0 },
  { id: "b2", user_id: "m-marisol", preferred_date: "2026-12-20", preferred_time: "Afternoon", notes: "", status: "confirmed", created_at: "2026-11-28T12:00:00Z", payment_id: null, included_year: "2026", payment_status: null, payment_cents: null, payment_refunded_cents: null },
];

export const adminReviews: AdminReview[] = [
  { id: "r1", member_id: "m-ines", full_name: "Ines Moreau", answers: { business_practice: "Moreau Studio", profession_role: "Ceramicist and teacher", website_social: "moreau.example.com" }, created_at: "2026-12-05T12:00:00Z" },
];
export const reviewHistory: Record<string, PastReview[]> = {
  "m-ines": [{ ...adminReviews[0]!, status: "done", handled_at: "2026-06-02T12:00:00Z", created_at: "2026-06-01T12:00:00Z", id: "r0" }],
};
export const adminSpotlights: AdminSpotlight[] = [
  { id: "s1", full_name: "Marisol Vega", business: "Vega Florals", neighborhood: "Sunnyside", answers: { favorite: "The Saturday market", advice: "Say yes to the small jobs." }, created_at: "2026-12-03T12:00:00Z", imported: false, member_id: "m-marisol", email: "marisol@example.com" },
];
export const reviewLinks: Record<string, LinkState> = {
  "m-ines": { state: "active", created_at: "2026-12-01T12:00:00Z", expires_at: "2026-12-31T12:00:00Z", used_at: null },
  "m-marisol": { state: "used", created_at: "2026-11-01T12:00:00Z", expires_at: "2026-11-30T12:00:00Z", used_at: "2026-11-04T12:00:00Z" },
};

export const adminNewsletter: NewsletterSubscriber[] = [
  { id: "nl1", email: "june@example.com", full_name: "June Park", source: "website", consent: 1, subscribed_at: "2026-12-11T12:00:00Z" },
  { id: "nl2", email: "rosa@example.com", full_name: "Rosa Lind", source: "beehiiv", consent: null, subscribed_at: "2026-10-02T12:00:00Z" },
];

export const adminActivity: ActivityPage = {
  entries: [
    { key: "a1", at: "2026-12-12T15:20:00Z", actor: "Ada Example", text: "Approved Priya Shah’s application" },
    { key: "a2", at: "2026-12-11T10:05:00Z", actor: "Ada Example", text: "Added a note to Dana Okafor’s application" },
    { key: "a3", at: "2026-12-10T08:00:00Z", actor: "The site", text: "A welcome email to Priya Shah failed" },
  ],
  more: true,
};
/** Show older activity asks for two pages at once (the count is cumulative): the same three, then older ones, and no more. */
export const adminActivityTwoPages: ActivityPage = {
  entries: [
    ...adminActivity.entries,
    { key: "a4", at: "2026-12-08T17:40:00Z", actor: "Ada Example", text: "Set Dana Okafor’s neighborhood to Astoria" },
    { key: "a5", at: "2026-12-06T09:15:00Z", actor: "Ada Example", text: "Declined Sam Reyes’s application, with the email" },
  ],
  more: false,
};

const standing = (over: Partial<BillingStanding> = {}): BillingStanding => ({
  tierSource: "payment", cohort: null, nonprofitVerifiedAt: null, confirmed: true, syncPending: false,
  registeredBy2026: { account: "2026-03-01T12:00:00Z", application: "2026-02-20T12:00:00Z" }, tier: "member", payments: true,
  subscription: null, trial: null, price: null, ...over,
});
export const adminStandings: Record<string, BillingStanding> = {
  "m-ines": standing(),
  "m-marisol": standing({ tier: "business", subscription: { plan: "business_yearly", status: "active", periodEnd: Date.parse("2027-11-01T12:00:00Z"), cancelAt: null, paidAt: Date.parse("2026-12-01T12:00:00Z"), paidCents: 30000, refundableUntil: Date.parse("2026-12-15T12:00:00Z"), refundPending: false, cancelPending: false } }),
};
export const adminRegistered2026: Registered2026[] = [
  { id: "m-ines", name: "Ines Moreau", email: "ines@example.com", business: "Moreau Studio", cohort: "registered_2026", account: "2026-03-01T12:00:00Z", application: "2026-02-20T12:00:00Z" },
];

export const formsState: AdminFormState[] = [
  { kind: "application", open: true, message: "", updated_at: "2026-11-10T00:00:00Z", updated_by: null },
  { kind: "review", open: false, message: "Reviews open again in January.", updated_at: "2026-11-10T00:00:00Z", updated_by: null },
];
const form = (id: string, over: Partial<AdminForm>): AdminForm => ({
  id, name: "Salon RSVP", slug: "salon-rsvp", old_slugs: [], open: true, closed_message: "", state: "open", opens_at: null, closes_at: null, max_responses: null, confirm: false,
  intro: "Tell us you’re coming to the winter salon.", thanks: "", one_per_email: true, version: 3,
  questions: [
    { key: "name", type: "short", label: "Your name", required: true },
    { key: "email", type: "email", label: "Email address", required: true },
    { key: "bring", type: "radio", label: "Bringing a guest?", choices: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] },
  ],
  total: 0, newest_at: null, responses: [], ...over,
});
export const adminForms: AdminForm[] = [
  form("f-salon", {
    total: 7, newest_at: "2026-12-12T18:00:00Z",
    responses: ["June Park", "Rosa Lind", "Theo Brandt", "Ana Ruiz", "Lu Chen", "Dana Okafor", "Priya Shah"].map((name, i) => ({
      id: `fr${i}`, created_at: `2026-12-${String(12 - i).padStart(2, "0")}T18:00:00Z`,
      entries: [{ key: "name", label: "Your name", value: name }, { key: "email", label: "Email address", value: `${name.split(" ")[0]!.toLowerCase()}@example.com` }, { key: "bring", label: "Bringing a guest?", value: i % 2 ? "Yes" : "No" }],
    })),
  }),
  form("f-swap", { name: "Spring plant swap", slug: "plant-swap", state: "scheduled", opens_at: "2027-03-01T14:00:00Z" }),
  form("f-old", { name: "Summer picnic (a very long name that wraps onto a second line)", slug: "summer-picnic", open: false, state: "closed", total: 23, newest_at: "2026-08-02T18:00:00Z" }),
];

export const adminHighlights: AdminHighlights = {
  current: "2026-12-14",
  picks: [{ week: "2026-12-14", memberId: "m-marisol", name: "Marisol Vega", pickedBy: "Ada Example", pickedAt: "2026-12-10T12:00:00Z" }],
  candidates: [
    {
      id: "m-marisol", name: "Marisol Vega", catalogueNumber: 14, tier: "business", star: { points: { cover: true, story: true, business: true, favorites: true, looking: true }, lit: 5, full: true },
      lastPicked: "2025-11-03", guaranteed: true, overdue: true,
      facts: { name: "Marisol Vega", role: "Florist", business: "Vega Florals", neighborhood: "Sunnyside", constellation: "Western Queens", website: "vega.example.com", currently: "Planning the winter wreath class", profileUrl: "/members/marisol-vega-14", answers: [{ label: "Favorite corner", text: "The market on Skillman", visibility: "members" }] },
    },
    {
      id: "m-ines", name: "Ines Moreau", catalogueNumber: 31, tier: "member", star: { points: { cover: true, story: true, business: true, favorites: true, looking: true }, lit: 5, full: true },
      lastPicked: null, guaranteed: false, overdue: false,
      facts: { name: "Ines Moreau", role: "Ceramicist", business: "Moreau Studio", neighborhood: "Astoria", constellation: "Western Queens", website: "", currently: "", profileUrl: "/members/ines-moreau-31", answers: [] },
    },
  ],
};

export const adminWeeks: AdminWeeks = {
  current: "2026-12-14",
  weeks: [
    { week: "2026-12-14", question: "What’s the best thing you made this year?", tab: "fun", choices: [], answers: 4, current: true, editable: false, saved: "2026-12-10T15:00:00.000Z" },
    { week: "2026-12-21", question: "Coffee or tea at the studio?", tab: "fun", choices: ["Coffee", "Tea", "Neither"], answers: 0, current: false, editable: true, saved: "2026-12-10T15:00:00.000Z" },
  ],
};

export const adminZoomHosts: AdminZoomHost[] = [
  { id: "z1", userId: "m-ines", name: "Ines Moreau", email: "ines@example.com", tier: "member", active: true, month: "2027-01", past: false, topic: "Pricing handmade work", note: "Happy to share my spreadsheet.", preferredDate: "2027-01-14", preferredTime: "18:30", date: null, time: null, status: "requested", createdAt: Date.parse("2026-12-01T12:00:00Z") },
  { id: "z2", userId: "m-marisol", name: "Marisol Vega", email: "marisol@example.com", tier: "business", active: true, month: "2027-02", past: false, topic: "Flowers for small budgets", note: "", preferredDate: null, preferredTime: null, date: "2027-02-11", time: "19:00", status: "confirmed", createdAt: Date.parse("2026-11-20T12:00:00Z") },
];

export const guestWaiver: AdminGuestWaiver = {
  body: "I join this event as a guest of a member. I take part at my own risk and will follow the host’s house rules.",
  updatedAt: "2026-11-01T12:00:00Z", invited: 5, accepted: 3,
};

export const leadForm: LeadForm = { to: "Marisol", from: "Ines Moreau" };
export const ownLeads: OwnLeads = {
  open: true,
  leads: [
    { id: 1, from: { name: "Ines Moreau", slug: "ines-moreau-31" }, message: "Could you do the flowers for our studio open day in March?\nAbout twenty guests.", at: Date.parse("2026-12-10T12:00:00Z"), read: false },
    { id: 2, from: { name: "Rosa Lind" }, message: "Loved your wreath class!", at: Date.parse("2026-11-20T12:00:00Z"), read: true },
  ],
};

/** The counts the sidebar and Home read, as the lists above would give them. */
export const adminCounts = { inbox: 3, applications: 2, reviews: 1, bookings: 1, zoom: 1, mail: true, welcomePaused: false };

/** Home's figures (home/home.ts), for a club a little larger than the lists above: a year of growth, and payments on. */
export const adminHome: AdminHome = {
  members: {
    approved: 148, joined30: 12, notSignedUp: 23,
    growth: [
      ["2026-01", 4, 62], ["2026-02", 6, 68], ["2026-03", 9, 77], ["2026-04", 5, 82], ["2026-05", 8, 90], ["2026-06", 3, 93],
      ["2026-07", 2, 95], ["2026-08", 4, 99], ["2026-09", 14, 113], ["2026-10", 11, 124], ["2026-11", 14, 138], ["2026-12", 10, 148],
    ].map(([month, joined, total]) => ({ month, joined, total }) as AdminHome["members"]["growth"][number]),
    constellations: [{ id: "nb", members: 58 }, { id: "wq", members: 34 }, { id: "sb", members: 27 }, { id: "uptown", members: 8 }, { id: "downtown", members: 16 }],
    elsewhere: 5, tiers: { guest: 31, member: 92, business: 22, nonprofit: 3 }, founding: { nb50: 41, wq12: 9 },
  },
  payments: { on: true, live: 96, received30Cents: 214500, renewals30: 7, pastDue: 2 },
  community: {
    question: { week: "2026-12-14", question: "What’s the best thing you made this year?", answers: 24 },
    highlights: [{ week: "2026-12-14", name: "Marisol Vega" }, { week: "2026-12-21", name: null }],
    posts: 18, replies: 46, roomMessages: 132, guestbookNotes: 9, introductions: 4, newsletter: 11,
  },
  running: { outbox: { waiting: 3, failedDay: 0, stuck: false }, automations: { on: 2, draft: 1, off: 1, emails7: 14 }, gmail: "connected" },
  counts: { applications: 171, withoutPhoto: 19, newsletter: 612, neighborhoods: 41, forms: 6, spotlights: 12 },
};
/** The same page for a club that has just opened: nothing has happened yet, payments are off, and the mail is stuck. */
export const adminHomeNew: AdminHome = {
  members: {
    ...adminHome.members, approved: 1, joined30: 1, notSignedUp: 0,
    growth: adminHome.members.growth.map(({ month }, i) => ({ month, joined: i === 11 ? 1 : 0, total: i === 11 ? 1 : 0 })),
    constellations: adminHome.members.constellations.map(({ id }) => ({ id, members: id === "wq" ? 1 : 0 })), elsewhere: 0,
    tiers: { guest: 0, member: 1, business: 0, nonprofit: 0 }, founding: { nb50: 0, wq12: 1 },
  },
  payments: { on: false },
  community: {
    question: null, highlights: [{ week: "2026-12-14", name: null }, { week: "2026-12-21", name: null }],
    posts: 0, replies: 0, roomMessages: 0, guestbookNotes: 0, introductions: 0, newsletter: 0,
  },
  running: { outbox: { waiting: 9, failedDay: 4, stuck: true }, automations: { on: 0, draft: 0, off: 0, emails7: 0 }, gmail: "disconnected" },
  counts: { applications: 0, withoutPhoto: 0, newsletter: 0, neighborhoods: 41, forms: 0, spotlights: 0 },
};

/** Every admin read, seeded: a specimen draws a real panel without asking the server for anything. */
export const adminSeeds: Seed[] = [
  [["admin", "counts"], adminCounts],
  [["admin", "home"], adminHome],
  [["admin", "inbox"], adminInbox],
  [["admin", "applications"], adminApplications],
  [["admin", "members"], adminMembers],
  [["admin", "imported-members"], adminImported],
  [["admin", "notes"], adminNotes],
  [["admin", "logged-actions"], adminLoggedActions],
  [["admin", "decision-mails"], decisionMails],
  [["admin", "neighborhoods"], adminNeighborhoods],
  [["neighborhoods"], neighborhoods],
  [["admin", "bookings"], adminBookings],
  [["admin", "reviews"], adminReviews],
  [["admin", "reviews", "history"], reviewHistory],
  [["admin", "spotlights"], adminSpotlights],
  [["admin", "review-links"], reviewLinks],
  [["admin", "spotlight-links"], {}],
  [["admin", "newsletter"], adminNewsletter],
  [["admin", "actions", "activity", { query: "", pages: 1 }], adminActivity],
  [["admin", "actions", "activity", { query: "", pages: 2 }], adminActivityTwoPages],
  [["admin", "standings"], adminStandings],
  [["admin", "registered-2026"], adminRegistered2026],
  [["admin", "forms-state"], formsState],
  [["admin", "form-responses"], adminForms],
  [["admin", "form-copy", "application"], {}],
  [["admin", "form-copy", "contact"], { intro: "Write to us about anything: a member, an event, an idea." }],
  [["highlights", "admin"], adminHighlights],
  [["weekly", "admin"], adminWeeks],
  [["zoom", "admin"], adminZoomHosts],
  [["guest-invites", "admin"], guestWaiver],
  [["leads", "form", "marisol-vega-14"], leadForm],
  [["leads", "own", "m-marisol"], ownLeads],
  [["leads", "stats", "m-marisol"], { open: true, month: { views: 18, leads: 1 }, weeks: [{ week: "2026-12-07", views: 18, leads: 1 }, { week: "2026-11-30", views: 11, leads: 0 }] }],
];
