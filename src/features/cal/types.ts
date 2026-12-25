// The Cal integration's shapes and field rules, shared by the browser and the server. No secrets, no server imports.

export const RSVP_STATUSES = ["GOING", "MAYBE", "NOT_GOING"] as const;
export type RsvpStatus = (typeof RSVP_STATUSES)[number];
export const MAX_PLUS_ONES = 10;
export const MAX_GUESTS = 10;

/**
 * What any visitor may see of an event: an allowlist, so a new upstream field never reaches the browser by accident.
 * `coverImageUrl` is the address stored in Cal, which the admin form saves back; `coverSrc` is our same-origin copy,
 * the only one a page may put in an `<img>` (the CSP allows no other).
 */
export type CalEvent = {
  uid: string; slug: string; title: string; description: string | null; category: string | null;
  coverImageUrl: string | null; coverSrc?: string | null; startTime: string; endTime: string; timeZone: string; location: string | null;
  capacity: number | null; status: "SCHEDULED" | "CANCELLED"; host: { name: string | null; username: string | null };
  goingCount: number; maybeCount: number; spotsLeft: number | null; attendees: string[];
  /** Set when people RSVP elsewhere; our counts and names are then left out. */
  rsvp?: OutsideRsvp | null;
  /**
   * How people come (audit A-35, task E-9): the admin's stored answer, or for an event saved before it, the server's
   * reading of Cal's text. `location` is then only ever where to go (a place's address) or "Online", never a link.
   */
  mode?: EventMode | null;
  /** The call's link or dial-in, only in an approved member's or admin's copy. */
  joinDetails?: string | null;
  /** Who it's for, as an admin set it (SYE-54); null or absent: not said, and visitors RSVP as guests as before. */
  access?: EventAccess | null;
  /** Only approved members and admins see it. Set on their own list and the event's page, never on a public list (which has none). */
  membersOnly?: boolean;
};
/**
 * Who an event is for (membership spec §3): included for members of its constellation, open to guests through the
 * guest RSVP, or ticketed. Prices are the admin's own words ("$30"), never worked out here; a blank one is not shown.
 */
export const EVENT_ACCESS = ["members", "guests", "ticketed"] as const;
export type EventAccessKind = (typeof EVENT_ACCESS)[number];
/** `atDoor`: a ticketed event paid in person at the door (SYE-69), which keeps the member and guest RSVP. */
/**
 * Who an event is for. On a ticketed event, `memberPrice` and `guestPrice` are the labels shown (#159's free text, or an
 * amount written as "$30"); `memberCents` and `guestCents` are there when the label is an amount (SYE-79), and
 * `online` when the admin chose to sell tickets on the site, which excludes `atDoor`.
 */
export type EventAccess = {
  kind: EventAccessKind; memberPrice: string | null; guestPrice: string | null; atDoor?: true;
  memberCents?: number; guestCents?: number; online?: true;
};

/** The most a ticket may cost, in cents ($1,000). */
export const MAX_TICKET_CENTS = 100_000;
/** The least a card can be charged (Stripe's minimum for USD): a ticket sold online costs at least this. */
export const MIN_ONLINE_CENTS = 50;

/** An amount typed as 30, 30.00, $30 or $12.50, in cents; null for anything else (a label such as "$15, Zelle"). */
export function priceCents(text: string): number | null {
  const m = /^\$?\s*(\d{1,4})(?:\.(\d{2}))?$/.exec(text.trim());
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number(m[2] ?? 0);
  return cents <= MAX_TICKET_CENTS ? cents : null;
}

/** Cents as a price reads on the page: $30, or $12.50 when there are cents. */
export const formatCents = (cents: number) => `$${Math.floor(cents / 100)}${cents % 100 ? `.${String(cents % 100).padStart(2, "0")}` : ""}`;
export const EVENT_ACCESS_LABEL: Record<EventAccessKind, string> = {
  members: "Included for members of its constellation",
  guests: "Open to guests",
  ticketed: "Ticketed",
};
/** A list's one word on who an event is for. */
export const ACCESS_TAG: Record<EventAccessKind, string> = { members: "Included for members", guests: "Guests welcome", ticketed: "Ticketed" };
/** A ticketed event with no way to answer yet: no tickets exist, so nobody RSVPs ("Tickets open soon"). One paid at the door takes answers. */
export const ticketsSoon = (access: EventAccess | null | undefined) => access?.kind === "ticketed" && !access.atDoor;
/** Tickets sold on the site (SYE-79): the page carries `online` only while card payments are on. Buying is the RSVP. */
export const ticketsOnSale = (access: EventAccess | null | undefined) => access?.kind === "ticketed" && !!access.online;
/** Visitors answer here only when the event is open to guests, is paid at the door, or says nothing about who it is for. */
export const guestsWelcome = (access: EventAccess | null | undefined) => !access || access.kind === "guests" || (access.kind === "ticketed" && !!access.atDoor);
// Call providers' hosts: one of these anywhere in the text is a call, even without a path ("meet.google.com, code 1234").
// The host must end there: "daily.co.uk" or "webex.com.au" is somebody's own site, not the provider.
export const CALL_HOST = /(?:^|[^a-z0-9])(zoom\.us|zoom\.com|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|jit\.si|gotomeeting\.com|gotomeet\.me|bluejeans\.com|daily\.co|discord\.gg|skype\.com)(?![a-z0-9-]|\.[a-z0-9])/i;
/**
 * Text no address may hold (E-9): a link, a web address with a path, a call provider's host, or Cal's internal
 * `integrations:*` value. An address is shown to everyone, so the editor refuses it, and the server never shows a
 * location like this as one (a copy of Cal's text from before a save, read in the moment the stored mode changed).
 */
export const notAnAddress = (text: string) => LINK_TEXT.test(text.trim()) || CALL_HOST.test(text);
/** A link in text: a scheme, `www.`, a host with a path, or Cal's `integrations:*`. Shared with `locationKind`. */
export const LINK_TEXT = /^integrations:|:\/\/|^www\.|\b[\w-]+(\.[\w-]+)+\/\S/i;
/** In person (an address), online (a call) or both. */
export const EVENT_MODES = ["in_person", "online", "hybrid"] as const;
export type EventMode = (typeof EVENT_MODES)[number];
/** A detail page's event; `unlisted` puts `noindex` on the page, `membersOnly` marks an internal event, `draft` one only admins see. */
export type CalEventDetail = CalEvent & { unlisted: boolean; membersOnly: boolean; draft?: true };
/** Who can see an event: only admins (a draft, audit A-39), anyone with its link, approved members and admins, or everyone. */
export const EVENT_VISIBILITIES = ["draft", "link", "members", "public"] as const;
export type EventVisibility = (typeof EVENT_VISIBILITIES)[number];
/** Where people RSVP when it isn't on our site. */
export const RSVP_PLACES = ["partiful", "luma"] as const;
export type RsvpPlace = (typeof RSVP_PLACES)[number];
export const RSVP_PLACE_NAME: Record<RsvpPlace, string> = { partiful: "Partiful", luma: "Luma" };
/** `lumaId` (`evt-…`) is Luma's own event id: with it, its form can open on our page. */
export type OutsideRsvp = { place: RsvpPlace; url: string; lumaId: string | null };
const RSVP_HOSTS = new Map<string, RsvpPlace>([
  ["partiful.com", "partiful"], ["www.partiful.com", "partiful"],
  ["luma.com", "luma"], ["www.luma.com", "luma"], ["lu.ma", "luma"], ["www.lu.ma", "luma"],
]);

/** An event's own page. Anything else there (Luma's Manage page, a guest's ticket or join link) is for one person only. */
const EVENT_PATH: Record<RsvpPlace, RegExp> = {
  partiful: /^\/e\/[\w-]+\/?$/,
  luma: /^\/(event\/evt-[A-Za-z0-9]+|(?!(home|create|discover|signin)\/?$)[\w.~-]+)\/?$/,
};

/**
 * A Partiful or Luma event page, as its address alone: a link copied from someone's own invitation carries their
 * guest key in the query, so the query and hash are dropped. Null for anything else.
 */
export function outsideLink(value: string): { place: RsvpPlace; url: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    return null;
  }
  const { protocol, hostname, port, username, password, origin, pathname } = parsed;
  const place = RSVP_HOSTS.get(hostname);
  const url = origin + pathname;
  if (!place || protocol !== "https:" || port || username || password || !EVENT_PATH[place].test(pathname) || url.length > 500) return null;
  return { place, url };
}
/**
 * `waiting`: how many are on its waitlist (event_waitlist), on the admin list and event page. `version` counts its
 * saves from this site (event_settings, 0026): a change names the version it was loaded at, and is refused once the
 * event has moved on.
 */
/** `placeKept`: how people come was saved here (E-9); false for an event saved before, whose `location` is Cal's text as it was. */
export type AdminCalEvent = CalEvent & { visibility: EventVisibility; showAttendees: boolean; version: number; waiting?: number; placeKept?: boolean;
  /** Cancelled in Cal, ahead or with tickets still paid, and the site never told its people: stopped midway, or cancelled in Cal itself. */ cancelUnfinished?: true };
/** What a change is told when it comes from an older copy of the event, or names no version at all (nothing says what it was based on). */
export const EVENT_CHANGED = "This event changed since you opened it. Check it, then save again.";
export type EventList = { events: CalEvent[]; total: number; categories: string[]; host: string | null };
export type AdminEventList = { events: AdminCalEvent[]; total: number; categories: string[] };
export type EventTab = "upcoming" | "past";

export type OwnerRsvp = {
  uid: string; name: string; email: string; status: RsvpStatus; plusOnes: number; note: string | null;
  createdAt: string; updatedAt: string;
};
/** What a guest's own link (`/rsvp`, task E-15b) shows: the event, her answer, and how to join while she is coming. */
export type GuestRsvpView = {
  /** `membersOnly`: its page opens only for signed-in members, so it isn't linked here. */
  event: CalEvent; business: string | null; membersOnly: boolean; rsvp: { name: string; email: string; status: RsvpStatus; plusOnes: number } | null; joinDetails: string | null;
};
/** `emailed`: a confirmation with her own link is on its way (task E-15b); `joining`: it says how to join. */
export type RsvpResult = { uid: string; status: RsvpStatus; plusOnes: number; emailed?: boolean; joining?: boolean };
export type RsvpCode = "EVENT_FULL" | "SPOTS_OPEN" | "RSVP_EXISTS" | "RSVP_ELSEWHERE" | "RATE_LIMITED" | "NOT_FOUND" | "BAD_REQUEST" | "UNAVAILABLE" | "ENDED" | "NOT_FOR_GUESTS" | "TICKETS_SOON";
/** A signed-in member's own answer for one event, and whether she is waiting for a place (event_waitlist, 0021). */
export type MemberEventRsvp = { status: RsvpStatus | null; plusOnes: number; waitlisted: boolean;
  /** She holds a ticket paid for on the site (SYE-79): hers whatever she answers, so going again never asks her to pay twice. */
  ticket?: boolean;
  /** Her ticket is being refunded, or that refund failed: her answer stands only until the money has gone back. */
  refund?: "under_way" | "failed" };
/** One person waiting for a place at a full event, for the admin only. */
export type WaitlistEntry = { id: number; name: string; email: string; member: boolean; createdAt: string };

export type BookingField = {
  slug: string; type: string; label: string; required: boolean; placeholder: string | null; options: string[];
};
export type PublicEventType = {
  id: number; slug: string; title: string; description: string | null; lengthInMinutes: number;
  seatsPerSlot: number | null; guestsAllowed: boolean; fields: BookingField[];
};
export type EditableEventType = PublicEventType & { hidden: boolean; showAttendeeInfo: boolean; showAvailabilityCount: boolean };
export type CalSlot = { start: string; seatsBooked: number | null; seatsRemaining: number | null; seatsTotal: number | null };
export type SlotsByDay = Record<string, CalSlot[]>;

/** What the holder of a manage link sees: their own booking, never another attendee's details. */
export type PublicBooking = {
  uid: string; seatUid: string | null; title: string; eventTypeId: number; eventTypeSlug: string | null;
  start: string; end: string; duration: number; status: string; location: string | null; hostName: string | null;
  attendeeName: string | null; timeZone: string; guestsAllowed: boolean;
  /** The booking that replaced this one when it was moved; its own status is then "cancelled". */
  movedTo?: string | null;
};
export type BookingStatusFilter = "upcoming" | "past" | "cancelled" | "unconfirmed";
export type AdminBooking = {
  uid: string; title: string; start: string; end: string; status: string; location: string | null;
  eventTypeSlug: string | null; cancellationReason: string | null;
  attendees: { name: string; email: string; timeZone: string; notes: string | null }[]; guests: string[];
};

export type CheckResult<T> = { ok: true; value: T } | { ok: false; errors: Record<string, string> };
const fail = <T,>(errors: Record<string, string>): CheckResult<T> => ({ ok: false, errors });

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isEmail = (value: string) => value.length <= 254 && EMAIL.test(value);
export const isHttpUrl = (value: string) => {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};
export const isTimeZone = (value: string) => {
  if (!value) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};
export const slugify = (value: string) =>
  value.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

export type RsvpInput = { name: string; email: string; status: RsvpStatus; plusOnes?: number; note?: string; rsvpUid?: string };

/** The RSVP rules from Cal's API. `plusOnes` left out keeps the stored value, so it is only sent when given. */
export function checkRsvp(raw: unknown): CheckResult<RsvpInput> {
  const input = record(raw) ?? {};
  const errors: Record<string, string> = {};
  const name = text(input.name);
  const email = text(input.email).toLowerCase();
  const status = input.status as RsvpStatus;
  if (!name) errors.name = "Please add your name.";
  else if (name.length > 120) errors.name = "That name is too long.";
  if (!isEmail(email)) errors.email = "Please enter a valid email.";
  if (!RSVP_STATUSES.includes(status)) errors.status = "Please choose going, maybe or can’t go.";
  const plus = input.plusOnes;
  if (plus !== undefined && (!Number.isInteger(plus) || (plus as number) < 0 || (plus as number) > MAX_PLUS_ONES)) {
    errors.plusOnes = `Bring between 0 and ${MAX_PLUS_ONES} guests.`;
  }
  const note = text(input.note);
  if (note.length > 1000) errors.note = "Please keep the note under 1,000 characters.";
  const rsvpUid = text(input.rsvpUid);
  if (rsvpUid && !/^[\w-]{1,64}$/.test(rsvpUid)) errors.rsvpUid = "Please start your RSVP again.";
  if (Object.keys(errors).length) return fail(errors);
  return {
    ok: true,
    value: {
      name, email, status,
      ...(plus === undefined ? {} : { plusOnes: plus as number }),
      ...(note ? { note } : {}),
      ...(rsvpUid ? { rsvpUid } : {}),
    },
  };
}

function checkOutsideRsvp(raw: unknown): CheckResult<OutsideRsvp | null> {
  if (raw === null) return { ok: true, value: null };
  const input = record(raw) ?? {};
  const place = input.place as RsvpPlace;
  if (!RSVP_PLACES.includes(place)) return fail({ rsvpUrl: "Please choose where people RSVP." });
  const link = outsideLink(text(input.url));
  if (link?.place !== place) return fail({ rsvpUrl: `Paste the event’s public https:// link from ${RSVP_PLACE_NAME[place]}, the one guests open.` });
  const embed = place === "luma" ? text(input.lumaId) : "";
  const lumaId = /\bevt-[A-Za-z0-9]+/.exec(embed)?.[0] ?? null;
  if ((embed && !lumaId) || (lumaId && lumaId.length > 64)) return fail({ lumaId: "Paste Luma’s embed code, or its event ID (it starts with evt-)." });
  return { ok: true, value: { place, url: link.url, lumaId } };
}

const PRICE_MAX = 40;
function checkAccess(raw: unknown): CheckResult<EventAccess | null> {
  if (raw === null) return { ok: true, value: null };
  const input = record(raw) ?? {};
  const kind = input.kind as EventAccessKind;
  if (!EVENT_ACCESS.includes(kind)) return fail({ access: "Please choose who it’s for." });
  if (kind !== "ticketed") return { ok: true, value: { kind, memberPrice: null, guestPrice: null } };
  const memberPrice = text(input.memberPrice);
  const guestPrice = text(input.guestPrice);
  const errors: Record<string, string> = {};
  if (memberPrice.length > PRICE_MAX) errors.memberPrice = `Please keep the price under ${PRICE_MAX} characters.`;
  if (guestPrice.length > PRICE_MAX) errors.guestPrice = `Please keep the price under ${PRICE_MAX} characters.`;
  if (!memberPrice && !guestPrice) errors.memberPrice = "Add the member price, the guest price or both.";
  const atDoor = input.atDoor === true, online = input.online === true;
  const [memberCents, guestCents] = [priceCents(memberPrice), priceCents(guestPrice)];
  if (atDoor && online) errors.online = "Choose one: tickets sold online, or paid at the door.";
  if (online) {
    const amount = "For tickets sold online, write an amount of at least $0.50, such as 30 or 12.50.";
    if (memberPrice && (memberCents === null || memberCents < MIN_ONLINE_CENTS)) errors.memberPrice = amount;
    if (guestPrice && (guestCents === null || guestCents < MIN_ONLINE_CENTS)) errors.guestPrice = amount;
  }
  if (Object.keys(errors).length) return fail(errors);
  return { ok: true, value: {
    kind,
    memberPrice: memberCents !== null ? formatCents(memberCents) : memberPrice || null,
    guestPrice: guestCents !== null ? formatCents(guestCents) : guestPrice || null,
    ...(memberCents !== null ? { memberCents } : {}), ...(guestCents !== null ? { guestCents } : {}),
    ...(atDoor ? { atDoor: true as const } : {}), ...(online ? { online: true as const } : {}),
  } };
}

export type EventInput = {
  title: string; slug?: string; description: string | null; category: string | null; coverImageUrl: string | null;
  startTime: string; endTime: string; timeZone: string; location: string | null; capacity: number | null;
  visibility: EventVisibility; showAttendees: boolean;
  /** Left out keeps what is stored; null is our own RSVP. */
  rsvp?: OutsideRsvp | null;
  /**
   * How people come (E-9). With it, `location` is the address (none for online, where Cal is sent "Online") and
   * `joinDetails` the call's link or dial-in, kept here and never in Cal. Left out (an older form), `location` is sent
   * to Cal as typed and what is stored about the place stays.
   */
  mode?: EventMode;
  joinDetails?: string | null;
  /** Who it's for. Left out keeps what is stored; null says nothing. */
  access?: EventAccess | null;
};

/** /events/propose and /events/host are the site's own forms: an event there could never be opened. */
const isOwnPage = (slug: string) => slug === "propose" || slug === "host";

/**
 * The event editor's rules, checked again on the server. Capacity against the Going count is Cal's check (a 400).
 * `creating`: a new event with no web address gets the one Cal makes from its title, so that is checked too; a change
 * that names none keeps the stored one.
 */
export function checkEvent(raw: unknown, creating = false): CheckResult<EventInput> {
  const input = record(raw) ?? {};
  const errors: Record<string, string> = {};
  const title = text(input.title);
  if (!title) errors.title = "Please add a title.";
  else if (title.length > 200) errors.title = "Please keep the title under 200 characters.";
  const slug = slugify(text(input.slug));
  if (text(input.slug) && !slug) errors.slug = "Use letters or numbers in the web address.";
  else if (isOwnPage(slug)) errors.slug = "The site already has a page at that web address. Choose another.";
  else if (creating && !slug && isOwnPage(slugify(title))) errors.slug = "The site already has a page at the web address this title makes. Type another here.";
  const description = text(input.description);
  if (description.length > 10_000) errors.description = "Please keep the description under 10,000 characters.";
  const category = text(input.category);
  if (category.length > 80) errors.category = "Please keep the category under 80 characters.";
  const coverImageUrl = text(input.coverImageUrl);
  if (coverImageUrl && !isHttpUrl(coverImageUrl)) errors.coverImageUrl = "Use an http:// or https:// image address.";
  const startTime = text(input.startTime);
  const endTime = text(input.endTime);
  const start = Date.parse(startTime);
  const end = Date.parse(endTime);
  if (Number.isNaN(start)) errors.startTime = "Please choose a start.";
  if (Number.isNaN(end)) errors.endTime = "Please choose an end.";
  else if (!Number.isNaN(start) && end <= start) errors.endTime = "The end must be after the start.";
  const timeZone = text(input.timeZone);
  if (!isTimeZone(timeZone)) errors.timeZone = "Please choose a time zone.";
  const location = text(input.location);
  if (location.length > 300) errors.location = "Please keep the location under 300 characters.";
  const modeGiven = input.mode !== undefined && input.mode !== null && input.mode !== "";
  const mode = input.mode as EventMode;
  if (modeGiven && !EVENT_MODES.includes(mode)) errors.mode = "Please choose how people come.";
  const joinDetails = modeGiven && mode !== "in_person" ? text(input.joinDetails) : "";
  if (joinDetails.length > 500) errors.joinDetails = "Please keep the joining details under 500 characters.";
  if (modeGiven && mode !== "online") {
    // In person may wait for its address; both needs one, or it is only online.
    if (!location) { if (mode === "hybrid") errors.location = "Please add the address."; }
    // The address is shown to everyone: a link or a call's host typed there would be public.
    else if (notAnAddress(location)) errors.location = "Put the call’s link or code in Joining details: the address is shown to everyone.";
  }
  const rawCapacity = input.capacity;
  const capacity = rawCapacity === null || rawCapacity === undefined || rawCapacity === "" ? null : Number(rawCapacity);
  if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1)) errors.capacity = "Use a whole number, or leave it blank for unlimited.";
  const visibility = input.visibility as EventVisibility;
  if (!EVENT_VISIBILITIES.includes(visibility)) errors.visibility = "Please choose who can see it.";
  const rsvp = input.rsvp === undefined ? undefined : checkOutsideRsvp(input.rsvp);
  if (rsvp && !rsvp.ok) Object.assign(errors, rsvp.errors);
  const access = input.access === undefined ? undefined : checkAccess(input.access);
  if (access && !access.ok) Object.assign(errors, access.errors);
  if (Object.keys(errors).length) return fail(errors);
  return {
    ok: true,
    value: {
      title, ...(slug ? { slug } : {}), description: description || null, category: category || null,
      coverImageUrl: coverImageUrl || null, startTime: new Date(start).toISOString(), endTime: new Date(end).toISOString(),
      timeZone, location: modeGiven ? (mode === "online" ? "Online" : location || null) : location || null, capacity, visibility,
      showAttendees: input.showAttendees !== false,
      ...(rsvp?.ok ? { rsvp: rsvp.value } : {}),
      ...(access?.ok ? { access: access.value } : {}),
      ...(modeGiven ? { mode, joinDetails: joinDetails || null } : {}),
    },
  };
}

export type BookingInput = {
  eventTypeId: number; start: string; name: string; email: string; timeZone: string; notes?: string; guests: string[];
  responses: Record<string, string | string[] | boolean>;
};

export function checkBooking(raw: unknown): CheckResult<BookingInput> {
  const input = record(raw) ?? {};
  const errors: Record<string, string> = {};
  const eventTypeId = Number(input.eventTypeId);
  if (!Number.isInteger(eventTypeId) || eventTypeId < 1) errors.eventTypeId = "Please choose what to book.";
  const startMs = Date.parse(text(input.start));
  if (Number.isNaN(startMs)) errors.start = "Please choose a time.";
  const name = text(input.name);
  if (!name) errors.name = "Please add your name.";
  else if (name.length > 120) errors.name = "That name is too long.";
  const email = text(input.email).toLowerCase();
  if (!isEmail(email)) errors.email = "Please enter a valid email.";
  const timeZone = text(input.timeZone);
  if (!isTimeZone(timeZone)) errors.timeZone = "Please choose a time zone.";
  const notes = text(input.notes);
  if (notes.length > 1000) errors.notes = "Please keep the notes under 1,000 characters.";
  const guests = Array.isArray(input.guests) ? input.guests.map((g) => text(g).toLowerCase()).filter(Boolean) : [];
  if (guests.length > MAX_GUESTS) errors.guests = `You can add up to ${MAX_GUESTS} guests.`;
  else if (guests.some((g) => !isEmail(g))) errors.guests = "One of those guest emails doesn’t look right.";
  else if (new Set(guests).size !== guests.length || guests.includes(email)) errors.guests = "Each guest needs their own email.";
  const responses: BookingInput["responses"] = {};
  for (const [key, value] of Object.entries(record(input.responses) ?? {}).slice(0, 30)) {
    if (!/^[\w-]{1,64}$/.test(key)) continue;
    if (typeof value === "boolean") responses[key] = value;
    else if (typeof value === "string" && value.length <= 2000) responses[key] = value;
    else if (Array.isArray(value)) responses[key] = value.filter((v): v is string => typeof v === "string").slice(0, 30).map((v) => v.slice(0, 200));
  }
  if (Object.keys(errors).length) return fail(errors);
  return {
    ok: true,
    value: {
      eventTypeId, start: new Date(startMs).toISOString(), name, email, timeZone, guests, responses,
      ...(notes ? { notes } : {}),
    },
  };
}

export type EventTypeInput = {
  id?: number; title: string; slug: string; description: string; lengthInMinutes: number; seatsPerSlot: number | null;
  showAttendeeInfo: boolean; showAvailabilityCount: boolean;
};

export function checkEventType(raw: unknown): CheckResult<EventTypeInput> {
  const input = record(raw) ?? {};
  const errors: Record<string, string> = {};
  const id = input.id === undefined ? undefined : Number(input.id);
  if (id !== undefined && (!Number.isInteger(id) || id < 1)) errors.id = "That appointment type wasn’t found.";
  const title = text(input.title);
  if (!title) errors.title = "Please add a title.";
  const slug = slugify(text(input.slug) || title);
  if (!slug) errors.slug = "Use letters or numbers in the web address.";
  const lengthInMinutes = Number(input.lengthInMinutes);
  if (!Number.isInteger(lengthInMinutes) || lengthInMinutes < 5 || lengthInMinutes > 720) errors.lengthInMinutes = "Use a length from 5 to 720 minutes.";
  const seats = input.seatsPerSlot === null || input.seatsPerSlot === undefined || input.seatsPerSlot === "" ? null : Number(input.seatsPerSlot);
  if (seats !== null && (!Number.isInteger(seats) || seats < 1 || seats > 1000)) errors.seatsPerSlot = "Use 1 to 1,000 seats, or leave it blank.";
  if (Object.keys(errors).length) return fail(errors);
  return {
    ok: true,
    value: {
      ...(id === undefined ? {} : { id }), title, slug, description: text(input.description).slice(0, 2000), lengthInMinutes,
      seatsPerSlot: seats, showAttendeeInfo: input.showAttendeeInfo === true, showAvailabilityCount: input.showAvailabilityCount !== false,
    },
  };
}
