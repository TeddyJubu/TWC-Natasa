// Showcase only: made-up events, RSVPs and bookings for the Events specimens (src/showcase/library/events-*.tsx), dated
// from today so "upcoming" and "past" stay true. No member, no club address, no Cal: every person is invented and every
// address is at example.com. Covers are this repository's own photographs, served from our origin (`coverSrc`).
import coffee from "@/assets/photography/home/tile-coffee-group.webp";
import workshop from "@/assets/photography/home/tile-group-garden.webp";
import type { AdminCalEvent, CalEvent, OwnerRsvp, PublicBooking, PublicEventType, WaitlistEntry } from "@/features/cal/types";

const DAY = 86_400_000;
/** Today plus `days`, at `hour`:00 in New York (the club's zone), as Cal sends it. */
export function at(days: number, hour = 18, minutes = 0): string {
  const d = new Date(Date.now() + days * DAY);
  const ymd = d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const offset = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "longOffset" })
    .formatToParts(d).find((p) => p.type === "timeZoneName")?.value.replace("GMT", "") || "-05:00";
  return new Date(`${ymd}T${String(hour).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00${offset}`).toISOString();
}

const base: CalEvent = {
  uid: "specimen-supper", slug: "spring-supper-club", title: "Spring supper club", category: "Supper",
  description: "A long table, a set menu and the people you keep meaning to meet. Bring a friend if you like.",
  coverImageUrl: null, coverSrc: coffee, startTime: at(9, 19), endTime: at(9, 22), timeZone: "America/New_York",
  location: "The Back Room, 12 Example Street", capacity: 24, status: "SCHEDULED", host: { name: "Ada Example", username: "ada" },
  goingCount: 14, maybeCount: 3, spotsLeft: 10, attendees: ["Ada E.", "Bea S.", "Cleo M.", "Dana R."], mode: "in_person", access: null,
};

/** One per state a person meets: open, nearly full, full, cancelled, ended, online, ticketed, members only, RSVP elsewhere. */
export const EVENTS = {
  open: base,
  fewLeft: { ...base, uid: "specimen-workshop", slug: "print-workshop", title: "Riso print workshop", category: "Workshop", coverSrc: workshop, startTime: at(4, 10), endTime: at(4, 13), capacity: 12, goingCount: 10, spotsLeft: 2, location: "Studio Two, 40 Sample Avenue" },
  full: { ...base, uid: "specimen-walk", slug: "sunrise-walk", title: "Sunrise walk and coffee", category: "Outdoors", coverSrc: null, startTime: at(2, 7), endTime: at(2, 9), capacity: 16, goingCount: 16, spotsLeft: 0, location: "North gate, Example Park" },
  cancelled: { ...base, uid: "specimen-cancelled", slug: "rooftop-film", title: "Rooftop film night", category: "Film", coverSrc: null, startTime: at(6, 20), endTime: at(6, 23), status: "CANCELLED" as const },
  past: { ...base, uid: "specimen-past", slug: "winter-salon", title: "Winter salon", category: "Talk", startTime: at(-12, 18), endTime: at(-12, 20), goingCount: 21, spotsLeft: 3 },
  online: { ...base, uid: "specimen-online", slug: "founders-call", title: "Founders’ morning call", category: "Talk", coverSrc: null, startTime: at(1, 9), endTime: at(1, 10), location: "Online", mode: "online" as const, capacity: null, spotsLeft: null },
  ticketed: { ...base, uid: "specimen-ticketed", slug: "spring-gala", title: "Spring gala", category: "Party", startTime: at(20, 19), endTime: at(20, 23), access: { kind: "ticketed" as const, memberPrice: "$30", guestPrice: "$45", memberCents: 3000, guestCents: 4500 } },
  membersOnly: { ...base, uid: "specimen-members", slug: "members-breakfast", title: "Members’ breakfast", category: "Supper", coverSrc: null, startTime: at(11, 8), endTime: at(11, 10), access: { kind: "members" as const, memberPrice: null, guestPrice: null } },
  elsewhere: { ...base, uid: "specimen-luma", slug: "market-day", title: "Makers’ market day", category: "Market", coverSrc: null, startTime: at(15, 11), endTime: at(15, 17), rsvp: { place: "partiful" as const, url: "https://partiful.com/e/example", lumaId: null } },
} satisfies Record<string, CalEvent>;

export const UPCOMING: CalEvent[] = [EVENTS.online, EVENTS.full, EVENTS.fewLeft, EVENTS.cancelled, EVENTS.open, EVENTS.membersOnly, EVENTS.elsewhere, EVENTS.ticketed];

/** The admin's copies: who can see each, its saves, its waitlist. */
const admin = (e: CalEvent, more: Partial<AdminCalEvent> = {}): AdminCalEvent => ({ ...e, visibility: "public", showAttendees: true, version: 3, waiting: 0, placeKept: true, ...more });
export const ADMIN_EVENTS = {
  open: admin(EVENTS.open),
  draft: admin({ ...EVENTS.open, uid: "specimen-draft", slug: "summer-picnic", title: "Summer picnic", goingCount: 0, maybeCount: 0, spotsLeft: 24, startTime: at(30, 12), endTime: at(30, 16) }, { visibility: "draft" }),
  full: admin(EVENTS.full, { waiting: 4 }),
  spotOpen: admin({ ...EVENTS.fewLeft, goingCount: 11, spotsLeft: 1 }, { waiting: 2 }),
  linkOnly: admin(EVENTS.membersOnly, { visibility: "link" }),
  members: admin(EVENTS.online, { visibility: "members", joinDetails: "https://meet.example.com/founders" }),
  cancelled: admin(EVENTS.cancelled),
  elsewhere: admin(EVENTS.elsewhere),
  past: admin(EVENTS.past),
};
export const ADMIN_LIST: AdminCalEvent[] = [ADMIN_EVENTS.members, ADMIN_EVENTS.full, ADMIN_EVENTS.spotOpen, ADMIN_EVENTS.cancelled, ADMIN_EVENTS.open, ADMIN_EVENTS.linkOnly, ADMIN_EVENTS.elsewhere, ADMIN_EVENTS.draft];

const rsvp = (n: number, name: string, status: OwnerRsvp["status"], plusOnes = 0, note: string | null = null): OwnerRsvp => ({
  uid: `specimen-rsvp-${n}`, name, email: `${name.split(" ")[0]!.toLowerCase()}@example.com`, status, plusOnes, note,
  createdAt: at(-3 + n / 10, 12), updatedAt: at(-2 + n / 10, 12),
});
export const RSVPS: OwnerRsvp[] = [
  rsvp(1, "Bea Sample", "GOING", 1, "Vegetarian, please."), rsvp(2, "Cleo Mock", "GOING"), rsvp(3, "Dana Rowe", "MAYBE"),
  rsvp(4, "Eli Stand", "NOT_GOING", 0, "Away that week, next time!"), rsvp(5, "Fern Model", "GOING", 2),
];
export const WAITLIST: WaitlistEntry[] = [
  { id: 1, name: "Gia Placeholder", email: "gia@example.com", member: true, createdAt: at(-1, 9) },
  { id: 2, name: "Hal Fixture", email: "hal@example.com", member: false, createdAt: at(-1, 14) },
];

export const APPOINTMENT: PublicEventType = {
  id: 9001, slug: "studio-visit", title: "Studio visit", lengthInMinutes: 30, seatsPerSlot: null, guestsAllowed: true,
  description: "Half an hour in the studio to talk through your project.",
  fields: [
    { slug: "topic", type: "select", label: "What is it about?", required: true, placeholder: null, options: ["A new project", "Membership", "Something else"] },
    { slug: "format", type: "radio", label: "How would you like to meet?", required: true, placeholder: null, options: ["In person", "On a call"] },
    { slug: "share", type: "boolean", label: "I’m happy for the host to share my answers with the team", required: false, placeholder: null, options: [] },
  ],
};
export const APPOINTMENTS: PublicEventType[] = [
  APPOINTMENT,
  { ...APPOINTMENT, id: 9002, slug: "portfolio-review", title: "Portfolio review", lengthInMinutes: 45, seatsPerSlot: 4, guestsAllowed: false, description: "A small group, four seats, each with a turn.", fields: [] },
  { ...APPOINTMENT, id: 9003, slug: "quick-call", title: "Quick call", lengthInMinutes: 15, description: null, fields: [] },
];

const booking = (status: string, days: number): PublicBooking => ({
  uid: `specimen-booking-${status}`, seatUid: null, title: "Studio visit between Ada Example and Bea Sample", eventTypeId: 9001,
  eventTypeSlug: "studio-visit", start: at(days, 14), end: at(days, 14, 30), duration: 30, status,
  location: "Studio Two, 40 Sample Avenue", hostName: "Ada Example", attendeeName: "Bea Sample", timeZone: "America/New_York", guestsAllowed: true,
});
export const BOOKINGS = { accepted: booking("accepted", 5), pending: booking("pending", 6), cancelled: booking("cancelled", 7), past: booking("accepted", -8) };
