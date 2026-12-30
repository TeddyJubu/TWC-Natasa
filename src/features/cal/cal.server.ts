// Server-only: everything that talks to Cal. The API key stays here; what leaves is built field by field (toPublicEvent,
// toPublicBooking), so attendee emails, notes and hidden events can't reach a public page by accident.
import { CalAccounts, clientFromEnv, type CalClient } from "@teddyjubu/cal-agent-tools";
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { coverPath } from "@/server/covers";
import { appUrl } from "@/server/email";
import { isAdmin, isMember, requireAdmin, requireMember, type Actor } from "@/server/guard";
import { decide, notify, notifyAdmins, oneLine, type Notice } from "@/server/notify";
import { logAudit } from "@/server/audit-log";
import { retireEmails } from "@/server/outbox";
import { TICKET_HOLDS, TICKET_STANDS, closeTicketPages, expireTicketCheckouts, refundEventTickets, ticketHolders, ticketsToRefund, type TicketRefunds } from "@/features/tickets/queue.server";
import { paymentsEnabled } from "@/server/stripe.server";
import { extendGuestInvitations, extendGuestLinks, guestLink, invitedGuests, inviters, mintGuestLink, releaseGuestLink, takeGuestLink } from "./guest-links.server";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { replays } from "@/server/replays";
import { hashToken } from "@/features/member-links/member-links.server";
import { checkSize, clientIp, HttpError, rateLimit, refusal } from "@/server/request";
import { bad, isObject, str } from "@/server/validate";
import { cancelledMail, changedFacts, changedMail, cleanNote, rsvpMail, uniqueRecipients, type EventFacts, type Recipient } from "./event-mail.server";
import {
  claimVersion, draftUids, eventAccess, eventPlaces, eventVersion, eventVersions, membersOnlyUids, outsideRsvps, setDraft, setMembersOnly, setOutsideRsvp, restorePlace, setAccess, setPlace,
  factsTold, keepFactsTold, settledUids, type KeptPlace,
} from "./event-settings.server";
import { matchCategory } from "./event-copy";
import { lastDay, locationKind, publicLocation } from "./event-state";
import { formatRange, monthKey } from "./time";
import { recordEventMirror } from "./notion-mirror.server";
import { passportOf, type EventPassport } from "@/features/events/passport";
import { constellationName } from "@/app/canvas/program";
import { startRuns, stopEventRuns } from "@/features/automations/engine.server";
import { tellGuestRsvp } from "@/features/notifications/tell.server";
import {
  checkBooking, checkEvent, checkEventType, checkRsvp, EVENT_CHANGED, guestsWelcome, ticketsOnSale, ticketsSoon, isEmail, notAnAddress, isTimeZone, MAX_GUESTS, RSVP_PLACE_NAME, MAX_PLUS_ONES, RSVP_STATUSES,
  type AdminBooking, type AdminCalEvent, type AdminEventList, type BookingField, type BookingStatusFilter, type CalEvent,
  type CalEventDetail, type CalSlot, type EventAccess, type EventInput, type EventMode, type MemberEventRsvp, type WaitlistEntry, type CheckResult, type EditableEventType, type EventTypeInput, type EventList, type EventTab, type OutsideRsvp, type OwnerRsvp,
  type EventVisibility, type GuestRsvpView, type PublicBooking, type PublicEventType, type RsvpCode, type RsvpResult, type RsvpStatus, type SlotsByDay,
} from "./types";

const REQUEST_TIMEOUT = 10_000;
const LIST_TTL = 60_000;
/** How long a failed read is remembered, so a hung or failing Cal costs one request a few seconds, not every request. */
const FAILURE_TTL = 10_000;
/** How old the last good copy may be and still be served when a refresh fails (audit A-32). */
const STALE_MAX = 6 * 60 * 60_000;
/** How long a page waits on a refresh before it is given the last good copy instead (audit A-85: a hung Cal held each reader for 10 s). */
const SLOW_REFRESH = 1_500;
const PAGE = 100;
// ponytail: reads at most this many of each period into memory; page through the API when a calendar outgrows it.
const MAX_PAGES = 10;

/** A refusal the visitor can act on; `code` drives the RSVP form's states. */
export class CalError extends HttpError {
  readonly code: RsvpCode | "FORBIDDEN" | "SLOT_TAKEN" | "ALREADY_BOOKED" | "EVENT_CHANGED" | "RSVP_TAKEN" | "NOT_WAITING";
  constructor(message: string, status: number, code: CalError["code"]) {
    super(message, status);
    this.code = code;
  }
}
const unavailable = () => new CalError("The calendar isn’t responding right now. Please try again in a moment.", 503, "UNAVAILABLE");
const notFound = (what = "That") => new CalError(`${what} wasn’t found.`, 404, "NOT_FOUND");

/** Cal's error as a typed one. Bodies can hold personal details, so only the status is ever logged. */
export function toCalError(error: unknown): CalError {
  if (error instanceof CalError) return error;
  const m = /^Cal API (\d{3}): ([\s\S]*)$/.exec((error as Error | null)?.message ?? "");
  if (!m) {
    console.error("[cal] request failed:", (error as Error | null)?.name ?? "unknown");
    return unavailable();
  }
  const status = Number(m[1]);
  const body = m[2];
  if (status === 400) {
    if (/emails_must_be_unique/i.test(body)) return new CalError("That guest is already on this booking. An address with a +tag counts as the same person.", 400, "BAD_REQUEST");
    if (/seatUid/i.test(body)) return notFound("That booking");
    if (/capacity/i.test(body)) return new CalError("Capacity can’t be lower than the number of people already going.", 400, "BAD_REQUEST");
    if (/slug/i.test(body)) return new CalError("Another event already uses that web address.", 400, "BAD_REQUEST");
    if (/cancelled or has ended/i.test(body)) return new CalError("This event has been cancelled or has ended.", 400, "BAD_REQUEST");
    if (/available|already has booking|no_available/i.test(body)) return new CalError("That time was just taken. Please pick another.", 400, "SLOT_TAKEN");
    return new CalError("Please check those details and try again.", 400, "BAD_REQUEST");
  }
  if (status === 401 || status === 403) {
    console.error("[cal] refused:", status);
    return new CalError("The calendar refused that request.", 403, "FORBIDDEN");
  }
  if (status === 404) return notFound();
  if (status === 409) {
    if (/exists/i.test(body)) return new CalError("This email has already RSVP’d.", 409, "RSVP_EXISTS");
    if (/full/i.test(body)) return new CalError("This event is full.", 409, "EVENT_FULL");
    return new CalError("That time was just taken. Please pick another.", 409, "SLOT_TAKEN");
  }
  if (status === 429) return new CalError("Too many tries. Please wait a moment and try again.", 429, "RATE_LIMITED");
  console.error("[cal] upstream status:", status);
  return unavailable();
}

type Account = { name: string | null; client: CalClient; webUrl: string | null };
type Connection = { env: string; value: CalClient | CalAccounts; webUrls: Record<string, string | undefined> };
let connection: Connection | null = null;

function connect(): Connection {
  const { CAL_API_KEY, CAL_API_URL, CAL_WEB_URL, CAL_ACCOUNTS, CAL_DEFAULT_ACCOUNT } = process.env;
  const env = JSON.stringify([CAL_API_KEY, CAL_API_URL, CAL_WEB_URL, CAL_ACCOUNTS, CAL_DEFAULT_ACCOUNT]);
  if (connection?.env === env) return connection;
  if (!CAL_API_KEY && !CAL_ACCOUNTS) throw unavailable();
  try {
    const webUrls: Connection["webUrls"] = {};
    if (CAL_ACCOUNTS) {
      for (const [name, entry] of Object.entries(JSON.parse(CAL_ACCOUNTS) as Record<string, { webUrl?: string }>)) webUrls[name] = entry.webUrl ?? CAL_WEB_URL;
    }
    // An empty CAL_ACCOUNTS (a blank line in app.env) is no accounts: the library would read it as JSON and refuse it.
    const settings = { ...process.env };
    if (!CAL_ACCOUNTS) delete settings.CAL_ACCOUNTS;
    connection = { env, value: clientFromEnv(settings), webUrls };
    return connection;
  } catch {
    console.error("[cal] invalid Cal configuration");
    throw unavailable();
  }
}

/** The configured businesses by name (never their keys). Empty for a single-business setup. */
export function businesses(): string[] {
  const { value } = connect();
  return value instanceof CalAccounts ? [...value.names] : [];
}

function account(business?: string): Account {
  const { value, webUrls } = connect();
  if (value instanceof CalAccounts) {
    if (business && !value.names.includes(business)) throw notFound("That business");
    const name = business ?? value.defaultAccount;
    return { name, client: value.client(name), webUrl: webUrls[name] ?? null };
  }
  return { name: null, client: value, webUrl: process.env.CAL_WEB_URL ?? null };
}

/** Only the club's own calendar is mirrored to its Notion events calendar; another business's events are not the club's to list there. */
const clubCalendar = (acc: Account) => acc.name === account().name;

type Options = Parameters<CalClient["request"]>[1];
type Resource = Parameters<CalClient["request"]>[0];

async function raw(acc: Account, resource: Resource, options?: Options): Promise<{ data: unknown; pagination?: { hasNextPage?: boolean; totalItems?: number } }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // ponytail: CalClient takes no AbortSignal, so a hung request is abandoned, not aborted.
    return (await Promise.race([
      acc.client.request(resource, options),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), REQUEST_TIMEOUT); }),
    ])) as { data: unknown };
  } catch (error) {
    throw toCalError(error);
  } finally {
    clearTimeout(timer);
  }
}
const call = async <T,>(acc: Account, resource: Resource, options?: Options) => (await raw(acc, resource, options)).data as T;

// ponytail: in memory, one process (like rateLimit); a restart just refetches.
const cache = new Map<string, { at: number; ttl: number; value: Promise<unknown> }>();
/** The last answer that came back, by key, for the reads that may be served stale (`keepLast`). */
const lastGood = new Map<string, { at: number; value: unknown }>();
/** When each business (its key prefix) last had a write: a copy from before it is never handed to a slow refresh's readers. */
const writtenAt = new Map<string, number>();
/** Answers handed out from `lastGood` because a refresh failed: fine for a page, never for the members' feed. */
const servedStale = new WeakSet<object>();
/**
 * A read shared for `ttl`. A failed one is remembered for FAILURE_TTL, so the requests behind it fail at once instead
 * of each waiting out a hung Cal; with `keepLast`, the last good answer (at most STALE_MAX old) is served instead of
 * the failure, until a refresh after FAILURE_TTL brings a new one. With `keepLast` and a good copy, a refresh that
 * hasn't answered within SLOW_REFRESH hands its readers that copy (marked stale, so the feeds still refuse it) and
 * goes on in the background; its answer replaces the copy when it comes. Never a copy from before the business's last
 * write (any `invalidate`, `writtenAt`), one dropped meanwhile or one past STALE_MAX by then: the read after a write
 * still waits for Cal.
 */
function cached<T>(key: string, load: () => Promise<T>, ttl = LIST_TTL, keepLast = false): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value as Promise<T>;
  if (cache.size > 500) cache.clear();
  const entry = { at: Date.now(), ttl, value: Promise.resolve() as Promise<unknown> };
  const good = keepLast ? lastGood.get(key) : undefined;
  let slow: ReturnType<typeof setTimeout> | undefined;
  entry.value = load().then(
    (value) => {
      clearTimeout(slow);
      // Only the read still in the cache may set it: one dropped by a write, or overtaken, is already out of date.
      if (keepLast && cache.get(key) === entry) {
        lastGood.set(key, { at: Date.now(), value });
        entry.value = Promise.resolve(value);
      }
      return value;
    },
    (error: unknown) => {
      clearTimeout(slow);
      entry.at = Date.now();
      entry.ttl = FAILURE_TTL;
      const good = keepLast ? lastGood.get(key) : undefined;
      if (good && Date.now() - good.at <= STALE_MAX) {
        console.error("[cal] refresh failed; serving the last good copy");
        if (good.value && typeof good.value === "object") servedStale.add(good.value);
        entry.value = Promise.resolve(good.value);
        return good.value;
      }
      // The readers behind it get the failure, not a copy a slow refresh handed out that has aged out since.
      const failed = Promise.reject(error);
      failed.catch(() => undefined);
      entry.value = failed;
      throw error;
    },
  );
  entry.value.catch(() => undefined);
  const prefix = key.slice(0, key.indexOf(":") + 1);
  /** The copy a slow refresh may hand out now: still the last good one, from after the last write, within STALE_MAX. */
  const usable = () => !!good && lastGood.get(key) === good && good.at > (writtenAt.get(prefix) ?? 0) && Date.now() - good.at <= STALE_MAX;
  if (usable()) {
    const stale = new Promise<unknown>((resolve) => {
      slow = setTimeout(() => {
        if (!good || !usable()) return;
        console.error("[cal] refresh is slow; serving the last good copy");
        if (good.value && typeof good.value === "object") servedStale.add(good.value);
        resolve(good.value);
      }, SLOW_REFRESH);
    });
    entry.value = Promise.race([entry.value, stale]);
    entry.value.catch(() => undefined);
  }
  cache.set(key, entry);
  return entry.value as Promise<T>;
}
/**
 * Visitors' reads (open times, a manage link's booking), kept apart from the lists for VISITOR_TTL: many different
 * ones only push out the oldest of their own, never the event list (audit A-13).
 */
const visitorCache = new Map<string, { at: number; value: Promise<unknown> }>();
function visitorCached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = visitorCache.get(key);
  if (hit && Date.now() - hit.at < VISITOR_TTL) return hit.value as Promise<T>;
  visitorCache.delete(key);
  if (visitorCache.size >= 500) visitorCache.delete(visitorCache.keys().next().value as string);
  const value = load();
  visitorCache.set(key, { at: Date.now(), value });
  value.catch(() => visitorCache.delete(key));
  return value;
}
/** A time Cal just called taken: the business's open times are read again, not served from the visitor cache. */
function dropSlots(acc: Account) {
  const prefix = `${acc.name ?? ""}:slots:`;
  for (const key of visitorCache.keys()) if (key.startsWith(prefix)) visitorCache.delete(key);
}
async function slotTaken<T>(acc: Account, run: Promise<T>): Promise<T> {
  try {
    return await run;
  } catch (error) {
    const { code, status } = toCalError(error);
    if (code === "SLOT_TAKEN") dropSlots(acc);
    // No answer, or Cal's own failure: the booking may have been made or moved all the same, so the next look asks Cal.
    else if (status >= 500) invalidate(acc, true);
    throw error;
  }
}
/** Guest additions to one booking, and seats at one event, one at a time, so two at once can't both fit under the cap. */
const guestQueues = new Map<string, Promise<unknown>>();
function oneAtATime<T>(key: string, run: () => Promise<T>): Promise<T> {
  const next = (guestQueues.get(key) ?? Promise.resolve()).catch(() => undefined).then(run);
  guestQueues.set(key, next);
  void next.catch(() => undefined).then(() => { if (guestQueues.get(key) === next) guestQueues.delete(key); });
  return next;
}
/**
 * One seat at an event at a time: Cal's owner endpoint takes an answer past the capacity, so what is left is read and the
 * answer written with no other of ours between them. Never one inside another: the second would wait for the first.
 */
const seatAtATime = <T,>(uid: string, run: () => Promise<T>): Promise<T> => oneAtATime(`seat:${uid}`, run);
/**
 * Bookings and moves already made, by the page's own mark for each (`attempt`) and what it asked for: a press sent again
 * because the answer was lost on its way back gets that answer, never a second booking or "That time was just taken".
 * The mark is random and known to her page alone, so an email and a time open nothing. In memory: a restart forgets them.
 */
const once = replays<Promise<{ uid: string; seatUid: string | null }>>();
/** One guest however Cal reads her address: case and a +tag in the local part don't make a second guest. */
const guestKey = (email: string) => email.trim().toLowerCase().replace(/\+[^@]*@/, "@");
/**
 * Everything cached for one business, after any change to it, with its last good copies: a copy from before a write
 * (an event hidden, its attendees turned off) is never served again. `keepLast` is for a refresh that changed nothing.
 */
function invalidate(acc: Account, keepLast = false) {
  const prefix = `${acc.name ?? ""}:`;
  writtenAt.set(prefix, Date.now());
  for (const store of [cache, visitorCache]) for (const key of store.keys()) if (key.startsWith(prefix)) store.delete(key);
  if (!keepLast) for (const key of lastGood.keys()) if (key.startsWith(prefix)) lastGood.delete(key);
}
export const clearCalCache = () => {
  cache.clear();
  visitorCache.clear();
  lastGood.clear();
  writtenAt.clear();
};

export type RawEvent = CalEvent & { hidden?: boolean; showAttendees?: boolean; [key: string]: unknown };

/**
 * The public view of an event, field by field. Attendees are first names, and only when the owner shows them.
 * `coverImageUrl` stays the real address (the admin form saves it back to Cal); pages show `coverSrc`, our own copy.
 * With `rsvp` (people answer on Partiful or Luma) our counts, places and names would be wrong, so none of them leave.
 * A video call's link is never public (owner's decision, 2026-12-04): unless `insider` (an approved member or admin
 * asked), a location that isn't a physical place leaves as "Online" (`publicLocation`); a guest gets the link only by
 * email, with her Going or Maybe (`confirmGuest`, task E-15b), and on her own link's page.
 */
/**
 * Tickets are on sale on a page only while card payments are on, and never on an event whose RSVPs are on Partiful or
 * Luma (Get tickets would refuse it, RSVP_ELSEWHERE); until then an online event reads "Tickets open soon".
 */
function onSaleHere(access: EventAccess | undefined, rsvp: OutsideRsvp | null): EventAccess | null {
  if (!access?.online || (paymentsEnabled() && !rsvp)) return access ?? null;
  const { online: _, ...rest } = access;
  return rest;
}

export function toPublicEvent(e: RawEvent, business?: string | null, rsvp: OutsideRsvp | null = null, insider = false, kept?: KeptPlace, access?: EventAccess): CalEvent {
  const ours = rsvp === null;
  const place = eventPlace(e, kept);
  return {
    uid: e.uid, slug: e.slug, title: e.title, description: e.description ?? null, category: e.category ?? null,
    coverImageUrl: e.coverImageUrl ?? null, coverSrc: coverPath(e.uid, e.coverImageUrl, business), startTime: e.startTime, endTime: e.endTime, timeZone: e.timeZone,
    location: place.shown, mode: place.mode, ...(insider ? { joinDetails: place.joinDetails } : {}),
    capacity: ours ? e.capacity ?? null : null, status: e.status, host: { name: e.host?.name ?? null, username: e.host?.username ?? null },
    goingCount: ours ? e.goingCount ?? 0 : 0, maybeCount: ours ? e.maybeCount ?? 0 : 0, spotsLeft: ours ? e.spotsLeft ?? null : null,
    attendees: !ours || e.showAttendees === false ? [] : (e.attendees ?? []).map((name) => String(name).trim().split(/\s+/)[0]).filter(Boolean),
    rsvp, access: onSaleHere(access, rsvp),
  };
}

/**
 * Where an event is and how people join it (audit A-35, task E-9). With the admin's stored answer (`kept`), `shown` is
 * the address, or "Online" for an online event, and the call's details are only what she saved here: nothing is read
 * from the text. An event saved before E-9 is read from Cal's text as it always was (`publicLocation`) until an admin
 * saves it: a link or anything that isn't a plain place is "Online", and that text is its joining details.
 */
export function eventPlace(e: Pick<RawEvent, "location">, kept?: KeptPlace): { mode: EventMode | null; shown: string | null; joinDetails: string | null } {
  const text = e.location?.trim() || null;
  if (kept) {
    // Cal's text is the address only when it could be one: a copy read from Cal just before a save replaced its call
    // link with the address (or a list cached from then) must never show that link as where the event is.
    const address = kept.mode === "online" || !text || notAnAddress(text) ? null : text;
    return { mode: kept.mode, shown: kept.mode === "online" ? "Online" : address, joinDetails: kept.mode === "in_person" ? null : kept.joinDetails };
  }
  if (!text) return { mode: null, shown: null, joinDetails: null };
  const shown = publicLocation(text);
  const online = locationKind(text) !== "place";
  // Cal's internal `integrations:*` value is no link anyone can use, so it is never handed out.
  return { mode: online ? "online" : "in_person", shown, joinDetails: online && shown !== text && !/^integrations:/i.test(text) ? text : null };
}

/** The admin's view keeps the real numbers, whoever takes the RSVPs: the form saves the capacity back to Cal. */
const toAdminEvent = (db: DB, business?: string | null) => {
  const inner = membersOnlyUids(db);
  const drafts = draftUids(db);
  const outside = outsideRsvps(db);
  const versions = eventVersions(db);
  const places = eventPlaces(db);
  const access = eventAccess(db);
  return (e: RawEvent): AdminCalEvent => ({
    ...toPublicEvent(e, business, null, true, places.get(e.uid), access.get(e.uid)),
    // The editor shows what is stored, sales switched on or not.
    access: access.get(e.uid) ?? null,
    // An event saved before E-9 keeps Cal's text as it is, so a save that leaves the place alone writes it back unchanged.
    ...(places.has(e.uid) ? { placeKept: true } : { location: e.location?.trim() || null, placeKept: false }),
    rsvp: outside.get(e.uid) ?? null,
    visibility: drafts.has(e.uid) ? "draft" : inner.has(e.uid) ? "members" : e.hidden === true ? "link" : "public",
    showAttendees: e.showAttendees !== false,
    version: versions.get(e.uid) ?? 0,
  });
};
/** The stored event as the fields a save carries: what an update is laid over, so a field that wasn't sent stays as it is. */
const storedFields = (e: AdminCalEvent) => ({
  title: e.title, slug: e.slug, description: e.description, category: e.category, coverImageUrl: e.coverImageUrl,
  startTime: e.startTime, endTime: e.endTime, timeZone: e.timeZone, location: e.location, capacity: e.capacity,
  visibility: e.visibility, showAttendees: e.showAttendees,
  ...(e.placeKept && e.mode ? { mode: e.mode, joinDetails: e.joinDetails ?? null } : {}),
});

/** Lists that stopped at MAX_PAGES with more left: fine for a page of results, never for the members' feed. */
const truncated = new WeakSet<RawEvent[]>();
/** Every event of a period: the API returns at most 100 at a time. */
async function period(acc: Account, name: EventTab): Promise<RawEvent[]> {
  const out: RawEvent[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const batch = await call<RawEvent[]>(acc, "community-events", { query: { period: name, take: PAGE, skip: page * PAGE } });
    out.push(...batch);
    if (batch.length < PAGE) return out;
  }
  truncated.add(out);
  return out;
}
const allEvents = (acc: Account) =>
  cached(`${acc.name ?? ""}:events`, async () => {
    const [upcoming, past] = await Promise.all([period(acc, "upcoming"), period(acc, "past")]);
    const all = [...new Map([...upcoming, ...past].map((e) => [e.uid, e])).values()];
    if (truncated.has(upcoming) || truncated.has(past)) truncated.add(all);
    return all;
  }, LIST_TTL, true);

export const isPast = (e: Pick<CalEvent, "endTime">, now = Date.now()) => Date.parse(e.endTime) <= now;

/** A day in New York, as YYYY-MM-DD. */
const nyDay = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(ms);
/** The next date on New York's calendar (YYYY-MM-DD), never the date 24 hours on, which skips one as clocks spring forward. */
export function nyTomorrow(ms: number): string {
  const [y, m, d] = nyDay(ms).split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + 1)).toISOString().slice(0, 10);
}

/** One event as the notifications name it: its title, its time and where, as a visitor reads them (never a call's link). */
export type NoticeEvent = { uid: string; slug: string; title: string; when: string; where: string | null };
const noticeEvent = (e: RawEvent, business: string | null | undefined, kept?: KeptPlace): NoticeEvent => {
  const shown = toPublicEvent(e, business, null, false, kept);
  return { uid: e.uid, slug: e.slug, title: oneLine(e.title), when: formatRange(e.startTime, e.endTime, e.timeZone, "en-US"), where: shown.location ? oneLine(shown.location) : null };
};

/**
 * The club calendar's scheduled events, drafts left out, that start tomorrow in New York, each with the addresses of
 * everyone Going (TWCN-19's day-before reminder). Cal is read fresh for each one's RSVPs; a failed read throws.
 */
export async function eventsTomorrow(db: DB, now = Date.now()): Promise<(NoticeEvent & { going: string[]; elsewhere?: { name: string; url: string } })[]> {
  const acc = account();
  const [drafts, places, outside] = [draftUids(db), eventPlaces(db), outsideRsvps(db)];
  const tomorrow = nyTomorrow(now);
  const due = (await allEvents(acc)).filter((e) => e.status === "SCHEDULED" && !drafts.has(e.uid) && nyDay(Date.parse(e.startTime)) === tomorrow);
  const out: Awaited<ReturnType<typeof eventsTomorrow>> = [];
  for (const e of due) {
    const rsvps = await call<OwnerRsvp[]>(acc, "community-events", { path: `/${encodeURIComponent(e.uid)}/rsvps` });
    const rsvp = outside.get(e.uid);
    out.push({ ...noticeEvent(e, acc.name, places.get(e.uid)), ...(rsvp && { elsewhere: { name: RSVP_PLACE_NAME[rsvp.place], url: rsvp.url } }), going: rsvps.filter((r) => r.status === "GOING").map((r) => r.email.trim().toLowerCase()) });
  }
  return out;
}

/**
 * The events listed for members (public or members-only, scheduled and still to come) whose uids are given: the ones
 * created or published lately, for the weekly summary's new events. Each with the constellation its title or place
 * names (the canvas's reading, `constellationName`), or null.
 */
export async function upcomingListed(db: DB, uids: ReadonlySet<string>, now = Date.now()): Promise<(NoticeEvent & { constellation: string | null })[]> {
  if (!uids.size) return [];
  const acc = account();
  const [show, places] = [forMembers(db), eventPlaces(db)];
  return (await allEvents(acc))
    .filter((e) => uids.has(e.uid) && show(e) && e.status === "SCHEDULED" && Date.parse(e.startTime) > now)
    .map((e) => ({ ...noticeEvent(e, acc.name, places.get(e.uid)), constellation: constellationName(toPublicEvent(e, acc.name, null, false, places.get(e.uid))) }));
}

/**
 * `after` (a month, YYYY-MM) is the empty month's question, "what comes next?": only events in a later month, in their
 * own zone, and never a cancelled one, whether or not they have ended, ordered by that month first (then by start), so
 * with tab "all" and take 1 it is the first event of the nearest later month, wherever its zone puts the instant.
 */
export type EventFilter = { tab?: EventTab | "all"; category?: string; month?: string; after?: string; q?: string; now?: number };
const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

const fold = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** A visitor's search reads only what she is shown: the address or "Online", never the call's details, so no search can probe them. */
const matches = (e: RawEvent, q: string, insider: boolean, kept?: KeptPlace) => {
  const place = eventPlace(e, kept);
  return fold([e.title, e.description, place.shown, insider && place.joinDetails, e.category].filter(Boolean).join(" ")).includes(fold(q));
};

/** Who a list is for. Link-only events and drafts are in neither (both are hidden in Cal): a link-only one is reachable
 * only by its direct link, a draft only by an admin (`openTo`). A draft or members-only one stays off even if someone
 * clears "hidden" inside Cal. */
type Listed = (db: DB) => (e: RawEvent) => boolean;
const publicly: Listed = (db) => {
  const [inner, drafts] = [membersOnlyUids(db), draftUids(db)];
  return (e) => e.hidden !== true && !inner.has(e.uid) && !drafts.has(e.uid);
};
const forMembers: Listed = (db) => {
  const [inner, drafts] = [membersOnlyUids(db), draftUids(db)];
  return (e) => (e.hidden !== true || inner.has(e.uid)) && !drafts.has(e.uid);
};
const isInsider = ({ db, actor }: Ctx) => isMember(db, actor?.id) || isAdmin(db, actor);
/** The addresses `isInsider` lets in: approved members' and admins', lower case. */
const insiderEmails = (db: DB) => new Set((db.prepare(`select lower(u.email) as email from "user" u left join profiles p on p.id = u.id
  where p.status = 'approved' or exists (select 1 from user_roles r where r.user_id = u.id and r.role = 'admin')`).all() as { email: string }[]).map((r) => r.email));

export function filterListed(events: RawEvent[], { tab = "upcoming", category, month, after, q, now = Date.now() }: EventFilter, show: (e: RawEvent) => boolean, insider = false, places: ReadonlyMap<string, KeptPlace> = new Map()): RawEvent[] {
  const direction = tab === "past" ? -1 : 1;
  return events
    .filter(show)
    .filter((e) => tab === "all" || (tab === "past") === isPast(e, now))
    .filter((e) => !category || e.category === category)
    .filter((e) => !q?.trim() || matches(e, q.trim(), insider, places.get(e.uid)))
    .filter((e) => !month || (monthKey(e.startTime, e.timeZone) <= month && month <= lastDay(e).slice(0, 7)))
    .filter((e) => after === undefined || (MONTH_KEY.test(String(after)) && e.status !== "CANCELLED" && monthKey(e.startTime, e.timeZone) > after))
    .sort((a, b) => (after === undefined ? 0 : monthKey(a.startTime, a.timeZone).localeCompare(monthKey(b.startTime, b.timeZone)))
      || direction * (Date.parse(a.startTime) - Date.parse(b.startTime)));
}
const categoriesOf = (events: { category: string | null }[]) =>
  [...new Set(events.flatMap((e) => (e.category?.trim() ? [e.category.trim()] : [])))].sort((a, b) => a.localeCompare(b));

const clamp = (value: unknown, fallback: number, max: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, max) : fallback;
};
const me = (acc: Account) => cached(`${acc.name ?? ""}:me`, () => call<{ username: string; name?: string | null }>(acc, "me"), 5 * LIST_TTL);

export type ListInput = EventFilter & { business?: string; skip?: number; take?: number };

/**
 * Where each event is, for one member: while tickets to an event are sold here, its call's link is part of what the
 * ticket buys, so only an admin, a ticket holder and someone the host has down as coming get it. For anyone else the
 * joining details are left out of the page, her lists, their search and her calendar.
 */
async function placesFor(db: DB, acc: Account, who: { id: string; email: string } | null, events: RawEvent[]): Promise<ReadonlyMap<string, KeptPlace>> {
  const places = new Map(eventPlaces(db));
  if (!who || isAdmin(db, who)) return places;
  const access = eventAccess(db);
  await Promise.all(events.filter((e) => access.get(e.uid)?.online).map(async (e) => {
    const { mode, joinDetails } = eventPlace(e, places.get(e.uid));
    if (!joinDetails || holdsTicket(db, e.uid, who.id)) return;
    const answer = await ownRsvp(acc, e.uid, who.email).catch(() => undefined); // Cal can't say: no link
    if (!answer || answer.status === "NOT_GOING") places.set(e.uid, { mode: mode ?? "online", joinDetails: null });
  }));
  return places;
}

/** `who`: the member a members' list is for; a public one has none. */
async function listFor(db: DB, input: ListInput, listed: Listed, who: Actor = null): Promise<EventList> {
  const insider = who !== null;
  const acc = account(input.business);
  const [events, host] = await Promise.all([allEvents(acc), me(acc).catch(() => null)]);
  const show = listed(db); // read after Cal answered, so an event closed meanwhile stays out
  const outside = outsideRsvps(db);
  const places = await placesFor(db, acc, who, events.filter(show));
  const access = eventAccess(db);
  const inner = insider ? membersOnlyUids(db) : undefined; // the members' list says which are theirs alone; a public one has none
  const { now: _clock, ...filters } = input;
  const shown = filterListed(events, filters, show, insider, places);
  const skip = clamp(input.skip, 0, 100_000);
  const take = clamp(input.take, 24, PAGE) || 24;
  return {
    events: shown.slice(skip, skip + take).map((e) => ({
      ...toPublicEvent(e, acc.name, outside.get(e.uid), insider, places.get(e.uid), access.get(e.uid)), ...(inner?.has(e.uid) ? { membersOnly: true } : {}),
    })),
    total: shown.length,
    categories: categoriesOf(events.filter(show)),
    host: host?.name ?? events.find(show)?.host?.name ?? null,
  };
}
/** The public list: the same for everyone, members included. */
export const listPublicEvents = (db: DB, input: ListInput = {}): Promise<EventList> => listFor(db, input, publicly);
/** Public and members-only events, for /calendar. */
export async function listMemberEvents({ db, actor }: Ctx, input: ListInput = {}): Promise<EventList> {
  requireMember(db, actor);
  return listFor(db, input, forMembers, actor);
}

/** How far back the members' feed reaches. */
export const FEED_DAYS = 30;
/**
 * The members' private feed (/api/calendar/<token>.ics, src/features/calendar-feed/): public and members-only events of
 * the club's calendar that ended at most FEED_DAYS ago, cancelled ones included (the feed marks them), oldest first;
 * never a link-only one. `actor` is the link's owner, so a link whose owner is no longer approved is refused here too.
 * Calendar apps delete whatever a refresh stops listing, so the feed answers 503 rather than an incomplete calendar:
 * Cal down (with nothing cached) throws its 503, and so does a list cut short at MAX_PAGES. It does use the same
 * 60-second list cache as every page: a copy up to a minute old is complete, so at worst a change shows on the next
 * refresh (Google's own refresh takes hours), whereas a cut-short list would remove members' events from their calendars.
 */
export async function memberFeedEvents({ db, actor }: Ctx, now = Date.now()): Promise<CalEvent[]> {
  requireMember(db, actor);
  return feedEvents(db, forMembers, actor, now);
}

/**
 * The public feed (/calendar.ics, audit A-33): the listed events of the club's calendar that ended at most FEED_DAYS
 * ago, cancelled ones included, oldest first, as a visitor sees them (a call's link is "Online"); never a link-only,
 * members-only or draft one. Like the members' feed, it throws a 503 rather than give an incomplete calendar.
 */
export async function publicFeedEvents(db: DB, now = Date.now()): Promise<CalEvent[]> {
  return feedEvents(db, publicly, null, now);
}

async function feedEvents(db: DB, listed: Listed, who: Actor, now: number): Promise<CalEvent[]> {
  const acc = account();
  const events = await allEvents(acc);
  if (truncated.has(events)) {
    console.error("[cal] a calendar feed needs every event, and Cal has more than MAX_PAGES pages");
    throw unavailable();
  }
  // A stale copy would replace subscribers' newer copies; a 503 lets their calendar apps keep what they have.
  if (servedStale.has(events)) throw unavailable();
  const show = listed(db);
  const outside = outsideRsvps(db);
  const access = eventAccess(db);
  const from = now - FEED_DAYS * 86_400_000;
  const kept = events.filter((e) => show(e) && Date.parse(e.endTime) >= from);
  const places = await placesFor(db, acc, who, kept);
  return kept
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime))
    .map((e) => toPublicEvent(e, acc.name, outside.get(e.uid), who !== null, places.get(e.uid), access.get(e.uid)));
}

/**
 * One event by slug or uid. A hidden one is reachable this way, marked `unlisted` for `noindex`; a members-only one
 * only by a member or admin, and for anyone else exactly like an event that doesn't exist.
 */
export async function getPublicEvent(c: Ctx, slugOrUid: string, business?: string): Promise<CalEventDetail> {
  const acc = account(business);
  const event = (await allEvents(acc)).find((e) => e.slug === slugOrUid || e.uid === slugOrUid);
  const membersOnly = !!event && membersOnlyUids(c.db).has(event.uid);
  if (!event || (membersOnly && !isInsider(c)) || !openTo(c.db, event.uid, c.actor)) throw notFound("That event");
  const draft = draftUids(c.db).has(event.uid);
  const places = await placesFor(c.db, acc, isInsider(c) ? c.actor : null, [event]);
  return { ...toPublicEvent(event, acc.name, outsideRsvps(c.db).get(event.uid), isInsider(c), places.get(event.uid), eventAccess(c.db).get(event.uid)), unlisted: membersOnly || event.hidden === true, membersOnly, ...(draft ? { draft } : {}) };
}

/** The cover behind `/media/covers/<uid>`: the same reach as the event page, by uid only. */
export async function coverSource(c: Ctx, uid: string, business?: string): Promise<{ url: string; unlisted: boolean; membersOnly: boolean; draft?: boolean } | null> {
  const event = (await allEvents(account(business))).find((e) => e.uid === uid);
  const membersOnly = membersOnlyUids(c.db).has(uid);
  if (!event?.coverImageUrl || (membersOnly && !isInsider(c)) || !openTo(c.db, uid, c.actor)) return null;
  return { url: event.coverImageUrl, unlisted: membersOnly || event.hidden === true, membersOnly, ...(draftUids(c.db).has(uid) ? { draft: true } : {}) };
}

/** Listed events for the sitemap: never a hidden or members-only one. An unreachable calendar simply adds nothing. */
export async function sitemapEvents(db: DB): Promise<{ slug: string; updated: string }[]> {
  try {
    const events = await allEvents(account());
    return events.filter(publicly(db)).filter((e) => e.status === "SCHEDULED").map((e) => ({ slug: e.slug, updated: e.startTime }));
  } catch {
    return [];
  }
}

// ---- The gatherings cards on /account, /feed and the neighborhood pages ----

export type GatheringRow = { id: string; slug: string; full: boolean; title: string; description: string; location: string; mode: EventMode | null; neighborhood: string; starts_at: string; ends_at?: string; kind: string; rsvp?: OutsideRsvp | null; membersOnly?: boolean; ticketed?: boolean;
  /** Its tickets are sold on its page now. */
  onSale?: boolean;
  /** Paid at the door (SYE-69): the member price as typed (null when none), so a seat is never taken without knowing it costs money. */
  atDoor?: { memberPrice: string | null } };

/** `inner` (the members-only uids) is passed only for members, to mark the members-only ones. A card shows where, never a call's link. */
const toGathering = (outside: ReadonlyMap<string, OutsideRsvp>, places: ReadonlyMap<string, KeptPlace>, inner?: ReadonlySet<string>, access?: ReadonlyMap<string, EventAccess>) => (e: RawEvent): GatheringRow => {
  const rsvp = outside.get(e.uid) ?? null;
  const place = eventPlace(e, places.get(e.uid));
  return {
    id: e.uid, slug: e.slug, full: !rsvp && e.capacity != null && e.spotsLeft != null && e.spotsLeft <= 0, title: e.title, description: e.description ?? "",
    location: place.shown ?? "", mode: place.mode,
    // ponytail: a Cal event's category doubles as its neighborhood; add a real field if the two ever need to differ.
    neighborhood: e.category ?? "", starts_at: e.startTime, ...(e.endTime ? { ends_at: e.endTime } : {}), kind: "gathering", rsvp,
    ...(inner?.has(e.uid) ? { membersOnly: true } : {}),
    // Nobody answers a ticketed event until tickets exist (SYE-54): the card says so instead of offering a seat. One
    // paid at the door (SYE-69) takes answers like any other.
    ...(ticketsSoon(access?.get(e.uid)) ? { ticketed: true } : {}),
    // Sold on the site (SYE-79): the card leads to its page, where the ticket is bought.
    ...(ticketsOnSale(onSaleHere(access?.get(e.uid), rsvp)) ? { onSale: true } : {}),
    ...(access?.get(e.uid)?.atDoor ? { atDoor: { memberPrice: access.get(e.uid)!.memberPrice } } : {}),
  };
};
async function upcomingFor(db: DB, acc: Account, from: string, listed: Listed): Promise<RawEvent[]> {
  const events = await allEvents(acc);
  return filterListed(events, { tab: "upcoming", now: Date.parse(from) || Date.now() }, listed(db))
    .filter((e) => e.status === "SCHEDULED" && Date.parse(e.startTime) >= (Date.parse(from) || 0));
}

export async function publicGatherings(db: DB, from: string): Promise<GatheringRow[]> {
  const events = await upcomingFor(db, account(), from, publicly);
  return events.map(toGathering(outsideRsvps(db), eventPlaces(db), undefined, eventAccess(db)));
}
export async function memberGatherings({ db, actor }: Ctx, from?: string): Promise<GatheringRow[]> {
  requireMember(db, actor);
  const events = await upcomingFor(db, account(), from ?? new Date().toISOString(), forMembers);
  return events.map(toGathering(outsideRsvps(db), eventPlaces(db), membersOnlyUids(db), eventAccess(db)));
}

const rsvpsOf = (acc: Account, uid: string, ttl?: number) =>
  cached(`${acc.name ?? ""}:rsvps:${uid}`, () => call<OwnerRsvp[]>(acc, "community-events", { path: `/${encodeURIComponent(uid)}/rsvps` }), ttl);
const ownRsvp = async (acc: Account, uid: string, email: string, ttl?: number) =>
  (await rsvpsOf(acc, uid, ttl)).find((r) => r.email.toLowerCase() === email.toLowerCase());
const memberName = (db: DB, who: { id: string; email: string }) => {
  const profile = db.prepare("select full_name from profiles where id = ?").get(who.id) as { full_name?: string } | undefined;
  return profile?.full_name?.trim() || who.email.split("@")[0];
};

/** Her answer on one upcoming event: Going or Maybe in Cal, and/or a place on our waitlist. `ticket`: she holds one she paid for, whatever she answered. */
export type MemberPlan = { eventId: string; status: "GOING" | "MAYBE" | null; waitlisted: boolean; ticket?: true };

/**
 * Her answers on the next 20 upcoming events (all the cards show), in one call: Going or Maybe from Cal, matched by
 * her account's email, and her waitlist places in one read. Only her own rows leave the server; an event she hasn't
 * answered (or can't make) is left out, unless she (`holder`) has a ticket to it.
 */
// The account card shows her next 20; the profile's "This month" reads every event in its own window instead, so a 21st
// event she is going to still shows and nothing past the window is asked about.
async function plansOf(db: DB, email: string, window: { cap: number; until?: number; holder?: string } = { cap: 20 }): Promise<MemberPlan[]> {
  const acc = account();
  // ponytail: one read per event that has any answer, cached a minute.
  const upcoming = await upcomingFor(db, acc, new Date().toISOString(), forMembers);
  // An answer given here before the event moved its RSVPs says nothing now.
  const outside = outsideRsvps(db);
  const events = upcoming.filter((e) => !outside.has(e.uid) && (window.until === undefined || Date.parse(e.startTime) <= window.until)).slice(0, window.cap);
  const waiting = new Set(
    (db.prepare("select event_uid from event_waitlist where email = ?").all(email.trim().toLowerCase()) as { event_uid: string }[]).map((r) => r.event_uid),
  );
  const plans = await Promise.all(events.map(async (e): Promise<MemberPlan | null> => {
    const answered = (e.goingCount ?? 0) + (e.maybeCount ?? 0) > 0;
    const mine = answered ? (await ownRsvp(acc, e.uid, email))?.status : undefined;
    const status = mine === "GOING" || mine === "MAYBE" ? mine : null;
    const waitlisted = waiting.has(e.uid);
    const ticket = window.holder !== undefined && holdsTicket(db, e.uid, window.holder);
    return status || waitlisted || ticket ? { eventId: e.uid, status, waitlisted, ...(ticket ? { ticket } : {}) } : null;
  }));
  return plans.filter((p): p is MemberPlan => p !== null);
}

/** Her plans for /account's Events card: Going, Maybe and waitlist places on upcoming events. */
export async function memberPlans({ db, actor }: Ctx): Promise<MemberPlan[]> {
  const who = requireMember(db, actor);
  return plansOf(db, who.email, { cap: 20, holder: who.id });
}

/** An event that is over gets its answers asked for again only this often: nobody answers it any more. */
const PAST_RSVPS_TTL = 10 * LIST_TTL;

/**
 * Her event passport on "My profile" (the canvas's "6 coffees · 2 panels · 1 market"): the events that are over and that
 * she said she was going to, counted by kind. From her RSVPs alone, since nobody records who came, and the page says so;
 * a cancelled event, a draft and one that took its RSVPs elsewhere never count. Only her own counts leave the server.
 */
export async function memberPassport({ db, actor }: Ctx): Promise<EventPassport> {
  const who = requireMember(db, actor);
  const acc = account();
  const [drafts, outside] = [draftUids(db), outsideRsvps(db)];
  const over = (await allEvents(acc)).filter((e) => isPast(e) && e.status === "SCHEDULED" && (e.goingCount ?? 0) > 0 && !drafts.has(e.uid) && !outside.has(e.uid));
  const attended: RawEvent[] = [];
  // ponytail: one cached read per event that is over, ten at a time; keep her past answers here if the list ever gets long.
  for (let i = 0; i < over.length; i += 10) {
    const some = over.slice(i, i + 10);
    const mine = await Promise.all(some.map((e) => ownRsvp(acc, e.uid, who.email, PAST_RSVPS_TTL)));
    attended.push(...some.filter((_, j) => mine[j]?.status === "GOING"));
  }
  return passportOf(attended);
}

/** Uids of the upcoming events she is going to. Her email is matched here; other guests never leave the server. */
export async function memberRsvps({ db, actor }: Ctx): Promise<string[]> {
  const who = requireMember(db, actor);
  return (await plansOf(db, who.email)).filter((p) => p.status === "GOING").map((p) => p.eventId);
}

/**
 * The events one member said she's going to in the next FEED_DAYS, for her profile's "This month" tab. The caller has
 * already decided the reader may see that tab (`profileMonth`); only the cards' facts leave here, never a guest list.
 */
export async function goingSoon(db: DB, email: string, now = Date.now()): Promise<GatheringRow[]> {
  const until = now + FEED_DAYS * 86_400_000;
  const going = new Set((await plansOf(db, email, { cap: Infinity, until })).filter((p) => p.status === "GOING").map((p) => p.eventId));
  if (going.size === 0) return [];
  const events = await upcomingFor(db, account(), new Date(now).toISOString(), forMembers);
  return events.filter((e) => going.has(e.uid) && Date.parse(e.startTime) <= until)
    .map(toGathering(outsideRsvps(db), eventPlaces(db), membersOnlyUids(db)));
}

/** A draft is the admins' alone (audit A-39): for anyone else it is an event that doesn't exist. */
function openTo(db: DB, uid: string, actor: Actor): boolean {
  return !draftUids(db).has(uid) || isAdmin(db, actor);
}
function notDraft(db: DB, uid: string, actor: Actor) {
  if (!openTo(db, uid, actor)) throw notFound("That event");
}

/** An event takes RSVPs in one place: with an outside link, ours are closed to visitors, members and admins alike. */
function takenHere(db: DB, uid: string) {
  const rsvp = outsideRsvps(db).get(uid);
  if (rsvp) throw new CalError(`RSVPs for this event are on ${RSVP_PLACE_NAME[rsvp.place]}.`, 409, "RSVP_ELSEWHERE");
}

/** Her own answer for one event (the event page): only her row leaves the server, never anyone else's. */
export async function memberEventRsvp({ db, actor }: Ctx, input: unknown): Promise<MemberEventRsvp> {
  const who = requireMember(db, actor);
  const uid = uidOf(isObject(input) ? input.eventId : undefined);
  notDraft(db, uid, who);
  const mine = await ownRsvp(account(), uid, who.email);
  return { status: mine?.status ?? null, plusOnes: mine?.plusOnes ?? 0, waitlisted: onWaitlist(db, uid, who.email), ...(holdsTicket(db, uid, who.id) ? { ticket: true } : refundOf(db, uid, who.id)) };
}

/** Whether she has paid for a ticket to it on the site and still holds it (SYE-79): a refunded one is no longer hers. */
/** One bought signed out is hers too, by her account's own confirmed address. */
const holdsTicket = (db: DB, uid: string, userId: string) =>
  !!db.prepare(`select 1 from event_tickets where event_uid = ? and ${TICKET_HOLDS}
    and (user_id = ? or (user_id is null and email = (select lower(trim(email)) from "user" where id = ? and emailVerified = 1)))`).get(uid, userId, userId);

/** Her ticket's refund that hasn't gone through, when she holds no other: the page then never says she came without one. */
function refundOf(db: DB, uid: string, userId: string): Pick<MemberEventRsvp, "refund"> {
  const row = db.prepare(`select status from event_tickets where event_uid = ? and status in ('refunding', 'refund_failed')
    and (user_id = ? or (user_id is null and email = (select lower(trim(email)) from "user" where id = ? and emailVerified = 1))) order by created_at desc limit 1`).get(uid, userId, userId) as { status: string } | undefined;
  return row ? { refund: row.status === "refunding" ? "under_way" : "failed" } : {};
}

/** Seats Cal still counts as free that other people are paying for, or have paid for and wait for: not hers to take. */
const heldByBuyers = (db: DB, uid: string, email: string) =>
  (db.prepare("select count(*) as n from event_tickets where event_uid = ? and coalesce(email, '') <> ? and (status = 'paid' or (status = 'open' and expires_at > ?))")
    .get(uid, email.trim().toLowerCase(), Date.now()) as { n: number }).n;

/**
 * A signed-in member answers for herself: always her own email, so she can't change anyone else's RSVP. `going` is
 * the /account cards' yes/no; `status` is the event page's three answers. The owner endpoint overwrites the whole
 * RSVP, so her note is sent again as she left it, and so are the guests of an answer already Going; any other answer
 * brings none. Going takes her off the waitlist.
 */
export async function setMemberRsvp({ db, actor }: Ctx, input: unknown): Promise<void> {
  const who = requireMember(db, actor);
  if (!isObject(input)) throw bad("RSVP");
  const status = typeof input.going === "boolean" ? (input.going ? "GOING" : "NOT_GOING") : input.status;
  if (!RSVP_STATUSES.includes(status as RsvpStatus)) throw bad("RSVP");
  const uid = uidOf(input.eventId);
  return seatAtATime(uid, () => answerAsMember(db, who, uid, status as RsvpStatus));
}

async function answerAsMember(db: DB, who: { id: string; email: string }, uid: string, status: RsvpStatus): Promise<void> {
  notDraft(db, uid, who);
  takenHere(db, uid);
  // Can't go stays open, so an answer given before tickets were set can always be withdrawn.
  // Her own ticket stays hers after a Can't go (no refund), so Going again is only her answer, never a second payment.
  if (status !== "NOT_GOING" && !(status === "GOING" && holdsTicket(db, uid, who.id))) notTicketed(db, uid);
  const acc = account();
  const mine = await ownRsvp(acc, uid, who.email);
  // Cal's owner endpoint, which this writes through, takes an answer past the capacity: a seat is hers only while there
  // is one, however old the page she pressed on. An answer already Going keeps its seat.
  if (status === "GOING" && mine?.status !== "GOING") {
    const event = await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` });
    if (event.capacity != null && event.spotsLeft != null && event.spotsLeft - heldByBuyers(db, uid, who.email) < 1) {
      invalidate(acc);
      throw new CalError("This event is full.", 409, "EVENT_FULL");
    }
  }
  await call(acc, "community-events", {
    path: `/${encodeURIComponent(uid)}/rsvps`,
    body: {
      // plusOnes always: left out, Cal keeps the guests of an earlier Going and seats them again with the next one.
      name: memberName(db, who), email: who.email, status, plusOnes: status === "GOING" && mine?.status === "GOING" ? mine.plusOnes : 0,
      ...(mine?.note ? { note: mine.note } : {}),
    },
  });
  invalidate(acc);
  if (status === "GOING") leaveWaitlist(db, uid, who.email);
  if (status === "NOT_GOING") withdrawn(db, uid, who.email);
  // Email automations that start when a member says she's going: only when her answer becomes Going, once per event
  // (the event's uid is the run's subject); only an approved member is enrolled, and it never throws. When her answer
  // stops being Going, her runs for this event stop where they are, so no "see you there" follows a Can't go.
  if (status === "GOING" && mine?.status !== "GOING") startRuns(db, "event.going", { userId: who.id, subject: uid });
  else if (status !== "GOING") stopEventRuns(db, uid, who.id);
  await alertOpenSpot(db, acc, uid);
}

// ---- Waitlists (event_waitlist, 0021): Cal has no waitlist status, so who waits for a full event is kept here ----

const onWaitlist = (db: DB, uid: string, email: string) =>
  !!db.prepare("select 1 from event_waitlist where event_uid = ? and email = ?").get(uid, email.trim().toLowerCase());
function leaveWaitlist(db: DB, uid: string, email: string) {
  db.prepare("delete from event_waitlist where event_uid = ? and email = ?").run(uid, email.trim().toLowerCase());
}

/**
 * A place on the waitlist exists only while the event is scheduled, ahead and full. The event is read fresh: the
 * visitor has usually just been told "full" by Cal, and a minute-old copy could still show a spot. A second join with
 * the same email changes nothing, so nobody can rename someone else's place.
 */
async function joinWaitlist(db: DB, acc: Account, uid: string, person: { name: string; email: string; userId: string | null }) {
  // One event, read fresh: whether it is full now decides the place, and the whole list is never fetched for it. Once
  // Cal has answered, the pages' copy of the list is dropped, so they don't go on offering an RSVP Cal now calls full;
  // a read that fails leaves it, since nothing was learnt (a 404 was: the event is gone).
  const event = await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` }).catch((error: unknown) => {
    const failure = toCalError(error);
    if (failure.status !== 404) throw failure;
    invalidate(acc, true); // Cal says it is gone: the pages stop offering it
    throw notFound("That event");
  });
  invalidate(acc, true);
  if (event.status !== "SCHEDULED" || isPast(event)) throw new CalError("This event has been cancelled or has ended.", 400, "BAD_REQUEST");
  if (event.capacity == null || event.spotsLeft == null || event.spotsLeft > 0) {
    throw new CalError("There are still spots open, so you can RSVP instead.", 409, "SPOTS_OPEN");
  }
  // Full again: the next spot that opens is news.
  db.prepare("delete from event_spot_alerts where event_uid = ?").run(uid);
  db.prepare(
    `insert into event_waitlist (event_uid, email, name, user_id) values (?, ?, ?, ?)
     on conflict (event_uid, email) do update set user_id = coalesce(event_waitlist.user_id, excluded.user_id)`,
  ).run(uid, person.email.trim().toLowerCase(), person.name.trim().slice(0, 120), person.userId);
}

const waitingCount = (db: DB, uid: string) =>
  (db.prepare("select count(*) as n from event_waitlist where event_uid = ?").get(uid) as { n: number }).n;

/**
 * After any change that can free or take a seat (an RSVP, a capacity change): if a full event with people waiting now
 * has a spot, the admins hear it once (event_spot_alerts, 0022) and can add the first person from the event page; once
 * it is seen full again, the next spot is news again. Never fails the change that called it. One check at a time per
 * event, each reading Cal after the one before it has set or cleared the marker, so an older read that saw the event
 * full can't clear a newer opening's marker and send the alert twice; the email goes out after the queue moves on, so
 * a slow send never holds back the next check.
 */
async function alertOpenSpot(db: DB, acc: Account, uid: string): Promise<void> {
  const check = (spotChecks.get(uid) ?? Promise.resolve()).then(() => openSpotNews(db, acc, uid));
  const done = check.then(() => undefined);
  spotChecks.set(uid, done);
  void done.then(() => { if (spotChecks.get(uid) === done) spotChecks.delete(uid); });
  const mail = await check;
  if (!mail) return;
  try {
    notifyAdmins(db, { ...mail, kind: "admin.spot_open" });
  } catch (error) {
    console.error("[cal] spot alert:", (error as Error).message);
  }
}
const spotChecks = new Map<string, Promise<void>>();

/** Reads the event and sets or clears its marker; the alert to send when this is a new opening. Never throws. */
async function openSpotNews(db: DB, acc: Account, uid: string): Promise<{ subject: string; text: string } | null> {
  try {
    const waiting = waitingCount(db, uid);
    if (!waiting || outsideRsvps(db).has(uid)) return null;
    const event = await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` });
    if (event.status !== "SCHEDULED" || isPast(event)) return null;
    // No limit any more is room for everyone waiting, news like a spot.
    const limited = event.capacity != null && event.spotsLeft != null;
    // Seen full again (the open spot was taken): the next spot that opens is news again (audit A-31).
    if (limited && event.spotsLeft! <= 0) {
      db.prepare("delete from event_spot_alerts where event_uid = ?").run(uid);
      return null;
    }
    if (!db.prepare("insert into event_spot_alerts (event_uid) values (?) on conflict do nothing").run(uid).changes) return null;
    const spots = !limited ? "no limit on spots now" : event.spotsLeft === 1 ? "1 spot open" : `${event.spotsLeft} spots open`;
    return {
      subject: oneLine(`A spot opened: ${event.title}`),
      text: `${oneLine(event.title)} has ${spots} and ${waiting} ${waiting === 1 ? "person" : "people"} on the waitlist.

`
        + `Add the first in line from the event's page: ${appUrl()}/admin/events/${encodeURIComponent(uid)}
`,
    };
  } catch (error) {
    console.error("[cal] spot alert:", (error as Error).message);
    return null;
  }
}

/** A member joins or leaves the waitlist of a full event, as herself. */
export async function setMemberWaitlist({ db, actor }: Ctx, input: unknown): Promise<void> {
  const who = requireMember(db, actor);
  if (!isObject(input) || typeof input.on !== "boolean") throw bad("waitlist");
  const uid = uidOf(input.eventId);
  notDraft(db, uid, who);
  takenHere(db, uid);
  if (!input.on) return leaveWaitlist(db, uid, who.email);
  notTicketed(db, uid);
  await joinWaitlist(db, account(), uid, { name: memberName(db, who), email: who.email, userId: who.id });
}

/** Who is waiting for a place, first come first, for the admin's event page. */
export function adminWaitlist({ db, actor }: Ctx, input: unknown): WaitlistEntry[] {
  requireAdmin(db, actor);
  const uid = uidOf(isObject(input) ? input.uid : undefined);
  const rows = db.prepare("select id, name, email, user_id, created_at from event_waitlist where event_uid = ? order by created_at, id").all(uid) as {
    id: number; name: string; email: string; user_id: string | null; created_at: string;
  }[];
  return rows.map((r) => ({ id: r.id, name: r.name, email: r.email, member: r.user_id !== null, createdAt: r.created_at }));
}

// ---- Admin ----

const uidOf = (value: unknown) => {
  const uid = str(value, "event", 64);
  if (!/^[\w-]+$/.test(uid)) throw bad("event");
  return uid;
};
const checked = <T,>(result: CheckResult<T>): T => {
  if (result.ok) return result.value;
  throw new CalError(Object.values(result.errors)[0] ?? "Please check those details.", 400, "BAD_REQUEST");
};
const businessOf = (input: unknown) => (isObject(input) && typeof input.business === "string" && input.business ? input.business : undefined);

export function adminBusinesses({ db, actor }: Ctx): string[] {
  requireAdmin(db, actor);
  return businesses();
}

/**
 * An event's input with its category in the spelling of one already in use, as the editor corrects it before sending
 * (matchCategory): whoever saves, "happy hour" never adds a second Happy Hour. Kept as typed when the list can't be read.
 */
export async function knownCategory<T>(input: T): Promise<T> {
  const event = isObject(input) && isObject(input.event) ? input.event : null;
  if (!event || typeof event.category !== "string" || !event.category.trim()) return input;
  try {
    const category = matchCategory(event.category, categoriesOf(await allEvents(account(businessOf(input)))));
    return { ...input, event: { ...event, category } };
  } catch {
    return input;
  }
}

/** Events by uid on the club's own calendar, for what is kept here by uid alone (tickets): those Cal holds, none when it can't be read. */
export async function eventsByUid(uids: Iterable<string>): Promise<Map<string, RawEvent>> {
  const found = new Map<string, RawEvent>();
  try {
    const wanted = new Set(uids);
    for (const e of await allEvents(account())) if (wanted.has(e.uid)) found.set(e.uid, e);
  } catch { /* each ticket still reads by its event's uid */ }
  return found;
}

export async function adminEvents({ db, actor }: Ctx, input: unknown): Promise<AdminEventList> {
  requireAdmin(db, actor);
  const acc = account(businessOf(input));
  const tab: EventTab = isObject(input) && input.tab === "past" ? "past" : "upcoming";
  const direction = tab === "past" ? -1 : 1;
  // Our own facts are read before Cal's, here and in adminEvent: a save in between then shows as an older version
  // (refused, and loaded again), never as a newer one over fields it doesn't describe.
  const view = toAdminEvent(db, acc.name);
  const all = await allEvents(acc);
  const shown = all.filter((e) => (tab === "past") === isPast(e)).sort((a, b) => direction * (Date.parse(a.startTime) - Date.parse(b.startTime)));
  const skip = clamp(isObject(input) ? input.skip : 0, 0, 100_000);
  const take = clamp(isObject(input) ? input.take : 25, 25, PAGE) || 25;
  return {
    events: shown.slice(skip, skip + take).map((e) => ({ ...view(e), waiting: waitingCount(db, e.uid) })),
    total: shown.length, categories: categoriesOf(all),
  };
}

/**
 * Changes on their way to Cal, by event. Between a save taking its version and Cal having its fields, a read would
 * pair the new version with the old fields, and a save from that copy would pass as current; so the event's own page
 * waits for the change to land (or fail) first. In memory: the app is one process.
 */
const landing = new Map<string, Promise<void>>();
const landingKey = (acc: Account, uid: string) => `${acc.name ?? ""}:${uid}`;
function underWay<T>(acc: Account, uid: string, change: Promise<T>): Promise<T> {
  const key = landingKey(acc, uid);
  const done = change.then(() => undefined, () => undefined).finally(() => { if (landing.get(key) === done) landing.delete(key); });
  landing.set(key, done);
  return change;
}

export async function adminEvent({ db, actor }: Ctx, input: unknown): Promise<AdminCalEvent> {
  requireAdmin(db, actor);
  const uid = uidOf(isObject(input) ? input.uid : undefined);
  const acc = account(businessOf(input));
  await landing.get(landingKey(acc, uid));
  const view = toAdminEvent(db, acc.name);
  const event = await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` });
  return { ...view(event), waiting: waitingCount(db, uid), ...(cancelUnfinished(db, event) ? { cancelUnfinished: true as const } : {}) };
}

type Stands = ReadonlyMap<string, "waiting" | "invited">;
/**
 * Everyone with a stake in an event: Going and Maybe from Cal (read fresh), then the waitlist, then the friends whose
 * invitation still waits. `stands` says which of the last two someone with no answer is. `answered` is the
 * addresses that are Going or Maybe: only they may be sent a call's link, someone only waiting reads "Online".
 */
async function peopleOn(db: DB, acc: Account, uid: string): Promise<{ people: Recipient[]; answered: ReadonlySet<string>; stands: Stands }> {
  const rsvps = (await call<OwnerRsvp[]>(acc, "community-events", { path: `/${encodeURIComponent(uid)}/rsvps` })).filter((r) => r.status !== "NOT_GOING");
  const waiting = db.prepare("select name, email from event_waitlist where event_uid = ? order by created_at, id").all(uid) as Recipient[];
  const invited = invitedGuests(db, uid);
  const answered = new Set(rsvps.map((r) => r.email.trim().toLowerCase()));
  const stands: Stands = new Map([
    ...invited.map((g) => [g.email.trim().toLowerCase(), "invited"] as const), ...waiting.map((w) => [w.email.trim().toLowerCase(), "waiting"] as const),
  ].filter(([email]) => !answered.has(email)));
  return { people: uniqueRecipients([...rsvps, ...waiting, ...invited]), answered, stands };
}
const nobody = { people: [] as Recipient[], answered: new Set<string>(), stands: new Map() as Stands };
/** Everyone a cancel tells: those on it, and the member of each invitation still waiting. */
const toldOfIt = (db: DB, uid: string, people: Recipient[]) => (people.length ? uniqueRecipients([...people, ...inviters(db, uid)]) : people);

/** Who of these a change's mail reaches, as notify() will decide it: a guest always, a member unless her Events email is off. */
const toldOfChange = (db: DB, people: Recipient[]) => people.filter((p) => decide(db, { kind: "event.changed", to: p.email }).send);

/**
 * How many a cancel emails, as cancelAdminEvent will queue them: those on it whom notify() lets through, and everyone
 * holding a paid ticket, on the list or not, whose refund mail is always sent. Read only: nothing is refunded here.
 */
function toldOfCancel(db: DB, uid: string, people: Recipient[]): number {
  const paid = new Set((db.prepare(`select distinct lower(trim(email)) as email from event_tickets
    where event_uid = ? and ${TICKET_STANDS} and email is not null and cents > refunded_cents`).all(uid) as { email: string }[]).map((t) => t.email));
  const on = new Set(people.map((p) => p.email.trim().toLowerCase()));
  return people.filter((p) => paid.has(p.email.trim().toLowerCase()) || decide(db, { kind: "event.cancelled", to: p.email }).send).length
    + [...paid].filter((e) => !on.has(e)).length;
}

/** Why a change that would email people stops before anything is written: who they are couldn't be read (audit A-06). */
const RECIPIENTS_UNREAD = "We couldn’t read who’s on this event to tell them, so nothing was changed. Please try again in a moment.";
/** peopleOn for a change about to be made: a failed read refuses the change, never sends it to nobody. */
async function peopleToTell(db: DB, acc: Account, uid: string) {
  try {
    return await peopleOn(db, acc, uid);
  } catch (error) {
    console.error("[cal] recipients unread:", error instanceof CalError ? error.status : "unknown");
    throw new CalError(RECIPIENTS_UNREAD, 503, "UNAVAILABLE");
  }
}

/**
 * What a move's mails and a guest's confirmations (`confirmGuest`) are stored under in the outbox (migration 0036), so
 * a cancel, a later move or a withdrawal can retire them. A cancel's mails carry none: nothing that comes after a cancel takes its notice back.
 */
const moveTopic = (uid: string) => `event:${uid}`;

/**
 * The mails for one change, stored in the outbox in one transaction (audit section 4.4); the worker sends them. With a
 * topic, each replaces any unsent mail under it to the same person: the newest details are the ones she gets.
 */
/**
 * Where a notice about an event leads on her bell: its page by uid, which an edit to its web address never changes, and
 * `business` only for another business's calendar (the club's own is read without one, so its RSVP stays a member's).
 */
function eventPage(acc: Account, uid: string): `/${string}` {
  const { value } = connect();
  const other = value instanceof CalAccounts && acc.name !== null && acc.name !== value.defaultAccount;
  return `/events/${encodeURIComponent(uid)}${other ? `?business=${encodeURIComponent(acc.name!)}` : ""}`;
}

function enqueueAll(db: DB, mails: (Omit<Notice, "topic">)[], topic?: string, link?: Notice["link"]): number {
  return tx(db, () => {
    let queued = 0;
    for (const mail of mails) {
      if (topic) retireEmails(db, topic, mail.to);
      // Her choice for the Events group decides (notify.ts); a guest's always goes. Counted only when it went.
      if (notify(db, { ...mail, topic, ...(link ? { link } : {}) })) queued++;
    }
    return queued;
  });
}

/** Not Going any more, by whichever way she said so: a member's event emails stop, as they do from her own account. */
function stopGoing(db: DB, uid: string, email: string) {
  const her = db.prepare(`select id from "user" where lower(email) = ?`).get(email.trim().toLowerCase()) as { id: string } | undefined;
  if (her) stopEventRuns(db, uid, her.id);
}

/** She said she can't go: an event mail still waiting for her (which may hold the call's link) is never sent. */
function withdrawn(db: DB, uid: string, email: string) {
  retireEmails(db, moveTopic(uid), email);
}

/** A change's fields laid over the event as stored: what was sent changes, everything else stays. */
const laidOver = (stored: AdminCalEvent, event: Record<string, unknown>) =>
  ({ ...storedFields(stored), ...Object.fromEntries(Object.entries(event).filter(([, value]) => value !== undefined)) });
/** An event's facts for its mails: where it is as everyone is shown it, and the call's details for those who answered. */
const factsOf = (e: RawEvent, kept?: KeptPlace) => {
  const place = eventPlace(e, kept);
  return { title: e.title, slug: e.slug, startTime: e.startTime, endTime: e.endTime, timeZone: e.timeZone, location: place.shown, joinDetails: place.joinDetails };
};
/** The place a change saves: its own when it says how people come, else what is kept (an event saved before E-9 has none). */
const keptAfter = (after: Pick<EventInput, "mode" | "joinDetails">, kept?: KeptPlace): KeptPlace | undefined =>
  after.mode ? { mode: after.mode, joinDetails: after.mode === "in_person" ? null : after.joinDetails ?? null } : kept;
/** Whether a change moves an upcoming, scheduled event (its time, place or call): everyone on it is then emailed. */
const moves = (before: RawEvent, after: Pick<EventInput, "startTime" | "endTime" | "location" | "mode" | "joinDetails">, kept?: KeptPlace, told?: EventFacts) =>
  before.status === "SCHEDULED" && !isPast(before)
  && changedFacts(told ?? factsOf(before, kept), factsOf({ ...before, startTime: after.startTime, endTime: after.endTime, location: after.location }, keptAfter(after, kept)));
const OWN_CALENDAR_ONLY = "Members-only events work only on the club’s own calendar.";
const NOT_FOR_GUESTS = "Guests can’t RSVP to this event here.";
const TICKETS_SOON = "Tickets for this event open soon.";
const ACCESS_OWN_CALENDAR = "Who it’s for works only on the club’s own calendar.";

/**
 * The names of the fields a save changes (never their values: the admins' log keeps ids and names only, task SYE-71).
 * A new event names the fields it was given; a change, those that differ from the event as stored.
 */
export function changedFields(stored: AdminCalEvent | null, change: EventInput): string[] {
  // Where it is and the call's details as the admin's copy reads them, also for an event saved before they were kept here.
  const prev: Record<string, unknown> = stored
    ? { ...storedFields(stored), mode: stored.mode ?? null, joinDetails: stored.joinDetails ?? null, rsvp: stored.rsvp ?? null, access: stored.access ?? null }
    : {};
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  return Object.entries(change)
    .filter(([key, value]) => value !== undefined && (stored ? !same(value, prev[key]) : value !== null && value !== ""))
    .map(([key]) => key)
    .sort();
}
const VISIBILITY_KIND: Record<EventVisibility, string> = {
  public: "event.published", link: "event.link_only", members: "event.members_only", draft: "event.drafted",
};
/** A save's one kind in the admins' log: what it mainly did, the field names in its detail saying the rest. */
export function saveKind(created: boolean, change: EventInput, fields: string[]): string {
  if (created) return "event.created";
  if (fields.includes("visibility")) return VISIBILITY_KIND[change.visibility];
  if (fields.length === 1 && fields[0] === "access") return "event.access_changed";
  return "event.updated";
}

/** What a change to an event would do: the event as stored, its fields after, whether it is made on the stored version, and how many people would be emailed. */
export type ChangePreview = { before: AdminCalEvent; after: EventInput; current: boolean; emailed: number };

/**
 * Saves an event. When an upcoming, scheduled event moves (time or place), everyone on it is emailed the new details;
 * `notified` says how many, for the admin's toast.
 *
 * A change (`uid`) is laid over the event as Cal has it now: only the fields that were sent change, and Cal still gets
 * the whole record. It names the `version` it was loaded at and is refused with EVENT_CHANGED once the event has moved
 * on; one that names none is refused the same way, since nothing says what it was based on.
 *
 * `agreed` is Eve's Confirm on a change: it is shown what is about to happen (the event as stored, its fields after,
 * and how many people will be emailed) before anything is written, and throws if that is no longer what the admin's
 * card said. The emails then go to the people that were counted for it.
 */
export async function saveAdminEvent({ db, actor }: Ctx, sent: unknown, agreed?: (about: ChangePreview) => void): Promise<AdminCalEvent & { notified: number }> {
  const me = requireAdmin(db, actor);
  if (!isObject(sent)) throw bad("event");
  const acc = account(businessOf(sent));
  const uid = sent.uid === undefined ? null : uidOf(sent.uid);
  // A change must say what changes: anything but an object is refused before Cal is asked or a version taken.
  if (uid && !isObject(sent.event)) throw bad("event");
  const input: Record<string, unknown> = await knownCategory(sent);
  const before = uid ? await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` }) : null;
  const stored = before ? toAdminEvent(db, acc.name)(before) : null;
  const keptBefore = uid ? eventPlaces(db).get(uid) : undefined;
  const draftBefore = uid !== null && draftUids(db).has(uid);
  const change = checked(checkEvent(stored && isObject(input.event) ? laidOver(stored, input.event) : input.event, !uid));
  // How people come and the call's details are kept here, never in Cal (E-9): Cal is sent only the address or "Online".
  const { visibility, rsvp, mode, joinDetails, access, ...fields } = change;
  const members = visibility === "members";
  const draft = visibility === "draft";
  if (members && acc.name !== account().name) throw new CalError(OWN_CALENDAR_ONLY, 400, "BAD_REQUEST");
  if (access && access.kind !== "guests" && acc.name !== account().name) throw new CalError(ACCESS_OWN_CALENDAR, 400, "BAD_REQUEST");
  const body = { ...fields, hidden: visibility !== "public" };
  // Who a move must tell, read before anything is written: if it can't be read, the change is refused (audit A-06), and
  // it is who is told if the read after the write fails. Eve's Confirm: these are the most the save emails.
  // An event moved while it was a draft told nobody: leaving the draft is measured from what its people were last told.
  const told = uid ? factsTold(db, uid) : undefined;
  const toTell = uid && before && moves(before, change, keptBefore, told) && !draft ? await peopleToTell(db, acc, uid) : nobody;
  let counted: Awaited<ReturnType<typeof peopleOn>> | undefined;
  if (agreed && uid && before && stored) {
    // Everyone on it is told (her bell, whatever her email choice); the card counts only those emailed.
    counted = toTell;
    agreed({ before: stored, after: change, current: eventVersion(db, uid) === input.version, emailed: toldOfChange(db, toTell.people).length });
  }
  // Taken before anything is written, here or in Cal: of two saves made from the same copy, the second stops here.
  const version = uid ? claimVersion(db, uid, Number.isInteger(input.version) ? (input.version as number) : -1) : 0;
  if (version === null) throw new CalError(EVENT_CHANGED, 409, "EVENT_CHANGED");
  // Closing happens here before Cal, opening after it: a failure on the way leaves the event restricted.
  // Its open payment pages close with it, whatever Cal then answers: a payment on one would be for an event she can't open.
  if (uid && (members || draft)) {
    await expireTicketCheckouts(tx(db, () => {
      if (members) setMembersOnly(db, uid, true);
      if (draft) setDraft(db, uid, true);
      return closeTicketPages(db, uid, draft ? undefined : "guest");
    }));
  }
  if (uid && draft && before && !told && before.status === "SCHEDULED" && !isPast(before) && !draftBefore) keepFactsTold(db, uid, factsOf(before, keptBefore));
  // So is who it's for, when it shuts guests out; opening it waits for Cal, below.
  if (uid && access && !guestsWelcome(access)) setAccess(db, uid, access);
  // The place is kept before Cal is sent "Online" in place of a call's link, so an answer that never comes (Cal may
  // have saved it all the same) can't lose the link; a save that failed is then settled by placeAfterFailure.
  const place = mode ? { mode, joinDetails: mode === "in_person" ? null : joinDetails ?? null } : undefined;
  if (uid && place) setPlace(db, uid, place);
  const saved = uid
    ? await underWay(acc, uid, call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}`, method: "PATCH", body })).catch(async (error: unknown) => {
      const landed = before ? await afterFailure(db, acc, uid, version, error, body, before, keptBefore, !!place) : undefined;
      if (landed) return landed;
      throw error;
    })
    : await created(db, acc, body, { members, draft, place, access, rsvp });
  // What is kept here after Cal's answer lands with the admins' log row of the save, in one transaction (SYE-71).
  const pages = tx(db, () => {
    if (!uid || !members) setMembersOnly(db, saved.uid, members);
    if (!uid || !draft) setDraft(db, saved.uid, draft);
    if (uid && !draft && told) keepFactsTold(db, uid, null);
    if (rsvp !== undefined) setOutsideRsvp(db, saved.uid, rsvp);
    if (access !== undefined) setAccess(db, saved.uid, access);
    if (!uid && place) setPlace(db, saved.uid, place);
    // What the club's Notion calendar should show, stored with the save and sent after it commits; never fails the save.
    if (clubCalendar(acc)) {
      recordEventMirror(db, {
        uid: saved.uid, title: saved.title || body.title, startTime: saved.startTime || body.startTime, endTime: saved.endTime || body.endTime,
        timeZone: saved.timeZone || body.timeZone, state: draft ? "draft" : saved.status === "CANCELLED" ? "cancelled" : "live",
      });
    }
    const changed = changedFields(stored, change);
    logAudit(db, {
      actor: me.id, kind: saveKind(!uid, change, changed), subject: { type: "event", id: saved.uid },
      detail: { calendar: acc.name, fields: changed.join(",") },
    });
    // Whoever can't open the event any more can't be left paying for it on a page opened before.
    return uid && draft ? closeTicketPages(db, uid) : uid && members ? closeTicketPages(db, uid, "guest") : [];
  });
  invalidate(acc);
  await expireTicketCheckouts(pages);
  // Create and update answer without counts, so read the full owner view back.
  // The write stands whatever that read does: without it, what was there and what Cal answered say enough to go on, so
  // the save is never reported as failed, nor its guests left untold.
  const readBack = await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(saved.uid)}` })
    .catch(() => ({ ...before, ...saved, ...body, uid: saved.uid, slug: saved.slug || before?.slug } as RawEvent));
  // If someone saved after this one (the version has moved on again), what was read back may already be theirs: this
  // save then answers with what it wrote, so its editor meets their change as a change instead of taking it for its own.
  const overtaken = uid !== null && eventVersion(db, uid) !== version;
  const view = toAdminEvent(db, acc.name);
  // Guests are told about the event as it is now, also when a later save has already moved it on again.
  const current = view(readBack);
  // With the version this save took, not one read back: a later save's number must not sit on these fields.
  const mine = overtaken && place ? { ...eventPlace({ location: body.location }, place), placeKept: true } : null;
  const after = {
    ...(overtaken ? view({ ...readBack, ...body }) : current),
    // A later save's place may already be kept here: this one answers with its own, like its other fields.
    ...(mine ? { mode: mine.mode, location: mine.shown, joinDetails: mine.joinDetails, placeKept: true } : {}),
    version,
  };
  let notified = 0;
  // With a confirmed card, the move it was confirmed on decides, so the save emails no one the card left out.
  const factsBefore = told ?? factsOf(before ?? readBack, keptBefore);
  const factsNow = { ...factsOf(readBack, eventPlaces(db).get(saved.uid)), rsvp: current.rsvp };
  const moved = counted ? counted.people.length > 0 : changedFacts(factsBefore, factsNow);
  // A draft is no one's business but the admins': its new time or place, or a call's link, goes to nobody (A-39).
  if (before && !draft && before.status === "SCHEDULED" && current.status === "SCHEDULED" && !isPast(before) && moved) {
    // Read again after the write, so nobody who withdrew meanwhile gets the call link; never anyone the card didn't count.
    // If that read fails, the people read before are told without the link: whether each still comes isn't known.
    const fresh = await peopleOn(db, acc, current.uid).catch(() => ({ people: toTell.people, answered: new Set<string>(), stands: toTell.stands }));
    const agreedTo = counted && new Set(counted.people.map((p) => p.email.trim().toLowerCase()));
    const people = agreedTo ? fresh.people.filter((p) => agreedTo.has(p.email.trim().toLowerCase())) : fresh.people;
    const { answered, stands } = fresh;
    // A members-only event's page is a 404 to the guests on it.
    const inside = membersOnlyUids(db).has(current.uid) ? insiderEmails(db) : null;
    const holders = ticketHolders(db, current.uid);
    const reads = (p: Recipient) => ({ noPage: !!inside && !inside.has(p.email.trim().toLowerCase()), stands: stands.get(p.email.trim().toLowerCase()), ticket: holders.get(p.email.trim().toLowerCase()) });
    const forWaiting = <T extends EventFacts>(facts: T): T => ({ ...facts, joinDetails: null });
    notified = enqueueAll(db, people.map((p) => (answered.has(p.email) ? changedMail(factsBefore, factsNow, p, reads(p)) : changedMail(forWaiting(factsBefore), forWaiting(factsNow), p, reads(p)))), moveTopic(current.uid), eventPage(acc, current.uid));
  }
  // A guest's link lasts until the event ends, wherever it moved to.
  if (uid) extendGuestLinks(db, uid, Date.parse(readBack.endTime));
  if (uid) extendGuestInvitations(db, uid, Date.parse(readBack.startTime));
  if (uid) await alertOpenSpot(db, acc, uid);
  return { ...after, notified, waiting: waitingCount(db, after.uid) };
}

/**
 * Settles a save that failed (E-9). Cal is read again: when it holds the new time, place or title this save sent, the
 * write landed and only its answer was lost (a PATCH lands whole), so the save goes on as saved, guests told.
 * Otherwise, unless a later save has taken the event on, a place kept before writing to Cal (`placed`) goes back, so a retry is still a change
 * that tells the guests: a place kept before as it was (its call's details were only ever here); for an event saved
 * before E-9, whose link was in Cal's text, Cal's own refusal clears it, and anything else (a write that timed out may
 * still land and replace the text with "Online") keeps the reading it had, so its link is never left nowhere.
 */
async function afterFailure(
  db: DB, acc: Account, uid: string, version: number, error: unknown, sent: Pick<RawEvent, "title" | "startTime" | "endTime" | "location">,
  before: RawEvent, kept: KeptPlace | undefined, placed: boolean,
): Promise<RawEvent | undefined> {
  const now = await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` }).catch(() => undefined);
  if (eventVersion(db, uid) !== version) return undefined;
  const facts = (e: Pick<RawEvent, "title" | "startTime" | "endTime" | "location">) => [e.title?.trim(), Date.parse(e.startTime), Date.parse(e.endTime), e.location?.trim() || null];
  const wanted = facts(sent);
  const was = facts(before);
  if (now && wanted.some((v, i) => v !== was[i]) && facts(now).every((v, i) => v === wanted[i])) return now;
  if (!placed) return undefined;
  if (kept) restorePlace(db, uid, kept);
  else if (error instanceof CalError && error.status >= 400 && error.status < 500) restorePlace(db, uid, undefined);
  else {
    const had = eventPlace(before);
    if (had.mode) setPlace(db, uid, { mode: had.mode, joinDetails: had.joinDetails });
    else restorePlace(db, uid, undefined);
  }
  return undefined;
}

/**
 * Creates an event in Cal. When the answer never comes (Cal may have made it all the same), an event Cal now holds
 * under this title and start that it did not hold just before the create, with nothing kept about it here, is marked
 * draft, members-only, for whom it is and with its outside RSVP link: an event the admin meant to keep closed is never
 * left open to anyone with its link, and no event that was already there changes. Exactly one such event is the one just
 * made, so the save goes on with it, logged as any other, and a second press can't publish it twice; none or several,
 * or Cal's own refusal, and the error goes on. Without that first list (Cal down) nothing is marked or taken up.
 */
async function created(db: DB, acc: Account, body: { title: string; startTime: string }, restrict: { members: boolean; draft: boolean; place?: KeptPlace; access?: EventInput["access"]; rsvp?: EventInput["rsvp"] }): Promise<RawEvent> {
  invalidate(acc, true);
  const before: ReadonlySet<string> | null = await allEvents(acc).then((events) => new Set(events.map((e) => e.uid)), () => null);
  try {
    return await call<RawEvent>(acc, "community-events", { body });
  } catch (error) {
    if (before) {
      invalidate(acc, true);
      const start = Date.parse(body.startTime);
      const known = settledUids(db);
      const made = await allEvents(acc).catch(() => [] as RawEvent[]);
      const mine = made.filter((e) => !before.has(e.uid) && !known.has(e.uid) && e.title === body.title && Date.parse(e.startTime) === start);
      for (const e of mine) {
        if (restrict.members) setMembersOnly(db, e.uid, true);
        if (restrict.draft) setDraft(db, e.uid, true);
        if (restrict.place) setPlace(db, e.uid, restrict.place);
        if (restrict.access) setAccess(db, e.uid, restrict.access);
        if (restrict.rsvp) setOutsideRsvp(db, e.uid, restrict.rsvp);
      }
      const refused = error instanceof CalError && error.status >= 400 && error.status < 500;
      if (mine.length === 1 && !refused) return mine[0]!;
    }
    throw error;
  }
}

/**
 * An event Cal has cancelled with no cancel of it in the log: the site stopped between Cal's yes and its own part, or it
 * was cancelled in Cal itself. Cancelling it again does that part. A past one matters only for its paid tickets.
 */
const cancelUnfinished = (db: DB, event: RawEvent): boolean => event.status === "CANCELLED"
  && !db.prepare("select 1 from audit_log where kind = 'event.cancelled' and subject_id = ?").get(event.uid)
  && (!isPast(event) || ticketsToRefund(db, event.uid).tickets > 0);

/** `refunds`: the tickets paid online that the cancel refunds. */
export type CancelPreview = { event: AdminCalEvent; emailed: number; past: boolean; refunds: TicketRefunds };

/**
 * Cancels an event, emails everyone on it (with the admin's note, if any) and clears its waitlist. `agreed` is Eve's
 * Confirm: it is shown what is about to happen (the event and how many people will be emailed) before anything is
 * written, and throws if that is no longer what the admin's card said.
 */
export async function cancelAdminEvent({ db, actor }: Ctx, input: unknown, agreed?: (about: CancelPreview) => void): Promise<{ notified: number; refunded?: TicketRefunds }> {
  const me = requireAdmin(db, actor);
  const uid = uidOf(isObject(input) ? input.uid : undefined);
  const note = cleanNote(isObject(input) ? input.note : undefined);
  const acc = account(businessOf(input));
  const event = await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` });
  // Who to tell is read first: a cancel that couldn't tell anyone is refused, never sent to nobody (audit A-06).
  const finishing = cancelUnfinished(db, event);
  // An event moved while it was a draft told nobody: its cancel names the plan its people know.
  const told = factsTold(db, uid);
  const known = told ? { ...event, title: told.title, startTime: told.startTime, endTime: told.endTime, timeZone: told.timeZone } : event;
  const on = (event.status === "SCHEDULED" || finishing) && !isPast(event) ? await peopleToTell(db, acc, uid) : nobody;
  const people = toldOfIt(db, uid, on.people);
  // Why each is written to: a friend still invited, or the member who invited one, never said she was coming.
  const listed = new Set(on.people.map((p) => p.email.trim().toLowerCase()));
  const inviting = new Set(people.map((p) => p.email.trim().toLowerCase()).filter((email) => !listed.has(email)));
  const reason = (email: string) => (inviting.has(email) ? "inviter" : on.stands.get(email) === "invited" ? "invited" : undefined);
  agreed?.({ event: { ...toAdminEvent(db, acc.name)(event), ...(finishing ? { cancelUnfinished: true as const } : {}) }, emailed: toldOfCancel(db, uid, people), past: isPast(event), refunds: ticketsToRefund(db, uid) });
  if (!finishing) await call(acc, "community-events", { path: `/${encodeURIComponent(uid)}/cancel`, method: "POST", body: {} }).catch(async (error: unknown) => {
    // An answer that never came may still be a cancel: Cal says which. A cancel that landed goes on, so its people are
    // told, its waitlist cleared and its tickets refunded; a second press would find it cancelled and tell nobody.
    const lost = toCalError(error).status >= 500 && event.status === "SCHEDULED";
    const now = lost ? await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` }).catch(() => undefined) : undefined;
    if (now?.status !== "CANCELLED") throw error;
  });
  invalidate(acc);
  // The waitlist goes with the cancel, and the mails to everyone on it are stored in the same transaction, in place of
  // any move mail not yet sent (a move's details must never follow its cancel). The cancel's own mails carry no topic,
  // so neither a repeat cancel nor a guest's Can't go takes them back.
  const { notified, sessions, queued } = tx(db, () => {
    db.prepare("delete from event_waitlist where event_uid = ?").run(uid);
    db.prepare("delete from event_spot_alerts where event_uid = ?").run(uid);
    retireEmails(db, moveTopic(uid));
    for (const { id } of invitedGuests(db, uid)) retireEmails(db, `guest-invite:${id}`); // an invitation not yet sent
    // Every email automation run this event started stops with it: nobody is reminded of an event that won't happen.
    stopEventRuns(db, uid);
    // Tickets sold online (SYE-79): every paid one is refunded in full, and her cancel mail says so; one paid but not
    // yet on Cal's list (or on a past event) is told too, since no other mail tells her of that refund.
    const { told: refunds, sessions, queued } = refundEventTickets(db, uid, me.id, Date.now());
    const reached = new Set(people.map((p) => p.email.trim().toLowerCase()));
    const holders = [...refunds].filter(([email]) => !reached.has(email)).map(([email, t]) => ({ name: t.name, email }));
    const mails = enqueueAll(db, [...people, ...holders].map((p) => cancelledMail(known, p, note, refunds.get(p.email.trim().toLowerCase()), reason(p.email.trim().toLowerCase()))), undefined, eventPage(acc, uid));
    logAudit(db, { actor: me.id, kind: "event.cancelled", subject: { type: "event", id: uid }, detail: { calendar: acc.name, emailed: mails, note: mails > 0 && !!note } });
    // An event the club's Notion calendar shows is renamed "Cancelled — …" there; one it never showed is left out.
    if (clubCalendar(acc)) recordEventMirror(db, { uid, title: event.title, startTime: event.startTime, endTime: event.endTime, timeZone: event.timeZone, state: "cancelled" });
    return { notified: mails, sessions, queued };
  });
  // Its open ticket pages are closed at Stripe after the cancel is stored; one still paid is refunded at once.
  await expireTicketCheckouts(sessions);
  return { notified, ...(queued.tickets ? { refunded: queued } : {}) };
}

/** What a change to an event would do, for Eve's confirm card: saveAdminEvent's own reading of it, with nothing written. */
export async function changePreview({ db, actor }: Ctx, input: unknown): Promise<ChangePreview> {
  requireAdmin(db, actor);
  if (!isObject(input) || !isObject(input.event)) throw bad("event");
  const uid = uidOf(input.uid);
  const acc = account(businessOf(input));
  await landing.get(landingKey(acc, uid));
  const raw = await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` });
  const before = toAdminEvent(db, acc.name)(raw);
  const after = checked(checkEvent(laidOver(before, (await knownCategory(input)).event as Record<string, unknown>)));
  if (after.visibility === "members" && acc.name !== account().name) throw new CalError(OWN_CALENDAR_ONLY, 400, "BAD_REQUEST");
  const emailed = moves(raw, after, eventPlaces(db).get(uid), factsTold(db, uid)) && after.visibility !== "draft" ? toldOfChange(db, (await peopleOn(db, acc, uid)).people).length : 0;
  return { before, after, current: eventVersion(db, uid) === input.version, emailed };
}

/** What cancelling would do, for Eve's confirm card: the event, and how many people cancelAdminEvent would email. */
export async function cancelPreview({ db, actor }: Ctx, input: unknown): Promise<CancelPreview> {
  requireAdmin(db, actor);
  const uid = uidOf(isObject(input) ? input.uid : undefined);
  const acc = account(businessOf(input));
  const event = await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` });
  const people = toldOfIt(db, uid, ((event.status === "SCHEDULED" || cancelUnfinished(db, event)) && !isPast(event) ? await peopleOn(db, acc, uid) : nobody).people);
  return { event: { ...toAdminEvent(db, acc.name)(event), ...(cancelUnfinished(db, event) ? { cancelUnfinished: true as const } : {}) }, emailed: toldOfCancel(db, uid, people), past: isPast(event), refunds: ticketsToRefund(db, uid) };
}

export async function adminRsvps({ db, actor }: Ctx, input: unknown): Promise<OwnerRsvp[]> {
  requireAdmin(db, actor);
  const uid = uidOf(isObject(input) ? input.uid : undefined);
  return call<OwnerRsvp[]>(account(businessOf(input)), "community-events", { path: `/${encodeURIComponent(uid)}/rsvps` });
}

/** The owner's RSVP can overwrite any guest by email, so it exists only here, behind requireAdmin. */
export async function addAdminRsvp({ db, actor }: Ctx, input: unknown): Promise<void> {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("RSVP");
  const uid = uidOf(input.uid);
  return seatAtATime(uid, () => addRsvp(db, me, uid, input));
}

async function addRsvp(db: DB, me: { id: string }, uid: string, input: Record<string, unknown>): Promise<void> {
  const { rsvpUid: _ignored, ...body } = checked(checkRsvp(input.rsvp));
  takenHere(db, uid);
  // The waitlist's own "Add as going": someone who has left it since the page was drawn is no longer asking for a place.
  if (input.waitlisted === true && !db.prepare("select 1 from event_waitlist where event_uid = ? and email = ?").get(uid, body.email.trim().toLowerCase())) {
    throw new CalError("She’s no longer on the waitlist, so she wasn’t added.", 409, "NOT_WAITING");
  }
  const acc = account(businessOf(input));
  if (body.status !== "NOT_GOING") {
    const event = await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` });
    if (event.status === "CANCELLED") throw new CalError("This event has been cancelled, so nobody can be added to it.", 400, "BAD_REQUEST");
    // Going over the capacity is the admin's to choose, so a page drawn before the event filled up has to ask first.
    if (input.waitlisted === true && input.over !== true && event.capacity != null && event.spotsLeft != null && event.spotsLeft < 1) {
      invalidate(acc);
      throw new CalError("This event is full.", 409, "EVENT_FULL");
    }
  }
  await call(acc, "community-events", { path: `/${encodeURIComponent(uid)}/rsvps`, body });
  invalidate(acc);
  // No local write says what Cal now holds, so the log row follows Cal's answer: the answer given, never who.
  tx(db, () => {
    logAudit(db, { actor: me.id, kind: "event.rsvp_set", subject: { type: "event", id: uid }, detail: { calendar: acc.name, status: body.status } });
    if (body.status === "GOING") leaveWaitlist(db, uid, body.email);
    else stopGoing(db, uid, body.email);
    if (body.status === "NOT_GOING") withdrawn(db, uid, body.email);
  });
  await alertOpenSpot(db, acc, uid);
  // Whoever an admin adds (a waitlisted guest given a seat) is told, with her own link to change it (task E-15b).
  await confirmGuest(db, acc, uid, businessOf(input), body);
}

// ---- Tickets sold online (SYE-79, src/features/tickets): the event as it is now, and the seat a paid ticket buys ----

/**
 * The event a ticket is bought for, read fresh from Cal: scheduled, ahead, open to this buyer (a members-only event or
 * a draft is not there for a visitor), its RSVPs taken here. Its `spotsLeft` is Cal's now, not a cached list's.
 */
export async function ticketEvent(db: DB, eventId: unknown, actor: Actor): Promise<RawEvent> {
  const uid = uidOf(eventId);
  if (membersOnlyUids(db).has(uid) && !isMember(db, actor?.id) && !isAdmin(db, actor)) throw notFound("That event");
  notDraft(db, uid, actor);
  takenHere(db, uid);
  const event = await call<RawEvent>(account(), "community-events", { path: `/${encodeURIComponent(uid)}` }).catch((error: unknown) => {
    throw toCalError(error);
  });
  if (event.status !== "SCHEDULED" || isPast(event)) throw new CalError("This event has been cancelled or has ended.", 400, "BAD_REQUEST");
  return event;
}

/** The answer an address has on one of the club's events, as Cal holds it now (read fresh), or null. */
export async function rsvpAnswer(eventId: string, email: string): Promise<RsvpStatus | null> {
  return (await rsvpOf(uidOf(eventId), email))?.status ?? null;
}

async function rsvpOf(uid: string, email: string): Promise<OwnerRsvp | undefined> {
  const rsvps = await call<OwnerRsvp[]>(account(), "community-events", { path: `/${encodeURIComponent(uid)}/rsvps` }).catch((error: unknown) => {
    throw toCalError(error);
  });
  return rsvps.find((r) => r.email.trim().toLowerCase() === email.trim().toLowerCase());
}

/**
 * A paid ticket's seat: her Cal answer Going, written as an admin's is. Her answer is read first: Going already is her
 * seat (nothing rewritten, so a note an organiser left on it stays), and any other answer of hers is turned to Going
 * with its note kept, as the member RSVP keeps it. An address that was only typed (`typed`, a buyer with no account)
 * never overwrites an answer already there: anything but Going is 409 `RSVP_TAKEN`. A guest is sent her link to change
 * it, as any guest is. Throws Cal's refusal: a full, cancelled or ended event is a 4xx the ticket can't wait out.
 */
export async function seatTicket(db: DB, eventId: string, who: { name: string; email: string }, guest: boolean, typed = guest): Promise<RawEvent> {
  const uid = uidOf(eventId);
  return seatAtATime(uid, () => seat(db, uid, who, guest, typed));
}

async function seat(db: DB, uid: string, who: { name: string; email: string }, guest: boolean, typed: boolean): Promise<RawEvent> {
  const acc = account();
  const event = await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` }).catch((error: unknown) => {
    throw toCalError(error);
  });
  if (event.status !== "SCHEDULED" || isPast(event)) throw new CalError("This event has been cancelled or has ended.", 400, "BAD_REQUEST");
  const mine = await rsvpOf(uid, who.email);
  if (mine && mine.status !== "GOING" && typed) throw new CalError("This address has already answered for this event.", 409, "RSVP_TAKEN");
  // Cal's owner endpoint takes an answer past the capacity: a last seat someone took back while she paid is refunded here.
  if (mine?.status !== "GOING" && event.capacity != null && event.spotsLeft != null && event.spotsLeft < 1) throw new CalError("This event is full.", 409, "EVENT_FULL");
  if (mine?.status !== "GOING") {
    await call(acc, "community-events", {
      path: `/${encodeURIComponent(uid)}/rsvps`, body: { name: who.name, email: who.email, status: "GOING", plusOnes: 0, ...(mine?.note ? { note: mine.note } : {}) },
    }).catch((error: unknown) => {
      // Cal saying she has already answered is her seat only when that answer is Going (a retry after a lost answer).
      const failure = toCalError(error);
      if (failure.code !== "RSVP_EXISTS") throw failure;
      return rsvpAnswer(uid, who.email).then((answer) => {
        if (answer !== "GOING") throw new CalError("This address has already answered for this event.", 409, "RSVP_TAKEN");
      });
    });
    invalidate(acc);
  }
  tx(db, () => leaveWaitlist(db, uid, who.email));
  if (guest) await confirmGuest(db, acc, uid, undefined, { ...who, status: "GOING" });
  return event;
}

/**
 * A refunded ticket's seat goes back (an admin's refund, or one made in Stripe's dashboard): her Cal answer turns to
 * Can't go, its name and note kept, a move mail not yet sent (the call's details) never goes and a member's event emails
 * stop, as for any Can't go.
 * No answer, one already Can't go, or a cancelled or ended event leave nothing to give back.
 */
export async function releaseTicketSeat(db: DB, eventId: string, email: string): Promise<void> {
  const uid = uidOf(eventId);
  const acc = account();
  const release = () => tx(db, () => { withdrawn(db, uid, email); stopGoing(db, uid, email); });
  const mine = await rsvpOf(uid, email);
  if (!mine || mine.status === "NOT_GOING") return release();
  await call(acc, "community-events", {
    path: `/${encodeURIComponent(uid)}/rsvps`, body: { name: mine.name, email: mine.email, status: "NOT_GOING", plusOnes: 0, ...(mine.note ? { note: mine.note } : {}) },
  }).catch((error: unknown) => {
    const failure = toCalError(error);
    if (failure.code !== "BAD_REQUEST" && failure.code !== "NOT_FOUND") throw failure;
  });
  invalidate(acc);
  release();
}

// ---- Bring a guest (task SYE-70, src/features/guest-invites/) ----

/**
 * One event on the club's own calendar, read fresh, as a visitor's copy (no call details), for a member's guest
 * invitation and the guest's accept page. A draft is not there for them.
 */
export async function invitedEvent(db: DB, eventUid: unknown): Promise<CalEvent> {
  const uid = uidOf(eventUid);
  if (draftUids(db).has(uid)) throw notFound("That event");
  const acc = account();
  const event = await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` }).catch((error: unknown) => {
    const failure = toCalError(error);
    throw failure.status === 404 ? notFound("That event") : failure;
  });
  return toPublicEvent(event, acc.name, outsideRsvps(db).get(uid), false, eventPlaces(db).get(uid), eventAccess(db).get(uid));
}

/**
 * An invited guest who accepted is Going: the owner endpoint, as for a guest an admin adds, then her confirmation with
 * her own link to change it (confirmGuest). The caller has checked the invitation. An answer she already gave herself
 * as Going or Maybe is never overwritten (her guests and note stay); Can't go, or none, becomes Going. Throws only when
 * the RSVP itself fails: once it is in, a confirmation that can't be stored reads as not emailed.
 */
/** Whether Cal has her as Going or Maybe now, read fresh: what an RSVP that failed may have done after all. */
export async function invitedGuestComing(eventUid: string, email: string): Promise<boolean> {
  const uid = uidOf(eventUid);
  const rsvps = await call<OwnerRsvp[]>(account(), "community-events", { path: `/${encodeURIComponent(uid)}/rsvps` });
  return rsvps.some((r) => r.email.trim().toLowerCase() === email && r.status !== "NOT_GOING");
}

export async function rsvpInvitedGuest(db: DB, eventUid: string, who: { name: string; email: string }): Promise<{ emailed: boolean }> {
  const uid = uidOf(eventUid);
  takenHere(db, uid);
  notTicketed(db, uid);
  const acc = account();
  const mine = (await call<OwnerRsvp[]>(acc, "community-events", { path: `/${encodeURIComponent(uid)}/rsvps` }))
    .find((r) => r.email.trim().toLowerCase() === who.email);
  const coming = !!mine && mine.status !== "NOT_GOING";
  if (!coming) {
    await call(acc, "community-events", {
      path: `/${encodeURIComponent(uid)}/rsvps`, body: { name: who.name, email: who.email, status: "GOING", plusOnes: 0, ...(mine?.note ? { note: mine.note } : {}) },
    });
    invalidate(acc);
    leaveWaitlist(db, uid, who.email);
  }
  return confirmGuest(db, acc, uid, undefined, { name: mine?.name ?? who.name, email: who.email, status: mine && coming ? mine.status : "GOING" }).catch(() => ({ emailed: false }));
}

const BOOKING_FILTERS: readonly BookingStatusFilter[] = ["upcoming", "past", "cancelled", "unconfirmed"];
type RawAttendee = { name?: string; email?: string; timeZone?: string; seatUid?: string; bookingFieldsResponses?: Record<string, unknown> };
type RawBooking = {
  uid: string; title?: string; start: string; end: string; duration?: number; status: string; location?: string | null; meetingUrl?: string | null;
  eventTypeId?: number; eventType?: { id?: number; slug?: string }; hosts?: { name?: string }[]; attendees?: RawAttendee[];
  guests?: string[]; cancellationReason?: string | null; seatUid?: string; rescheduledToUid?: string | null;
};
/** A readable place: Cal's internal `integrations:*` values mean nothing to a guest. */
const placeOf = (b: RawBooking) => [b.meetingUrl, b.location].find((v) => v && !v.startsWith("integrations:")) ?? null;

export async function adminBookings({ db, actor }: Ctx, input: unknown): Promise<{ bookings: AdminBooking[]; hasMore: boolean }> {
  requireAdmin(db, actor);
  const acc = account(businessOf(input));
  const status = isObject(input) && BOOKING_FILTERS.includes(input.status as BookingStatusFilter) ? (input.status as BookingStatusFilter) : "upcoming";
  const take = clamp(isObject(input) ? input.take : 25, 25, PAGE) || 25;
  const skip = clamp(isObject(input) ? input.skip : 0, 0, 100_000);
  const res = await raw(acc, "bookings", { query: { status, take, skip } });
  const rows = (res.data ?? []) as RawBooking[];
  return {
    hasMore: res.pagination?.hasNextPage ?? rows.length === take,
    bookings: rows.map(toAdminBooking),
  };
}

/** Cal also lists each guest as an attendee; the admin table shows them once, under Guests. */
export function toAdminBooking(b: RawBooking): AdminBooking {
  const guests = b.guests ?? [];
  const isGuest = new Set(guests.map((g) => g.toLowerCase()));
  return {
    uid: b.uid, title: b.title ?? "Appointment", start: b.start, end: b.end, status: b.status, location: placeOf(b),
    eventTypeSlug: b.eventType?.slug ?? null, cancellationReason: b.cancellationReason || null,
    attendees: (b.attendees ?? []).filter((a) => !isGuest.has((a.email ?? "").toLowerCase())).map((a) => ({
      name: a.name ?? "", email: a.email ?? "", timeZone: a.timeZone ?? "",
      notes: typeof a.bookingFieldsResponses?.notes === "string" ? a.bookingFieldsResponses.notes : null,
    })),
    guests,
  };
}

type RawField = { slug?: string; type?: string; label?: string; required?: boolean; placeholder?: string; hidden?: boolean; isDefault?: boolean; options?: unknown[] };
type RawEventType = {
  id: number; slug: string; title: string; description?: string | null; lengthInMinutes: number; hidden?: boolean;
  disableGuests?: boolean; bookingFields?: RawField[];
  seats?: { disabled?: boolean; seatsPerTimeSlot?: number; showAttendeeInfo?: boolean; showAvailabilityCount?: boolean };
};
const seatsOf = (t: RawEventType) => (t.seats && t.seats.disabled !== true ? t.seats.seatsPerTimeSlot ?? null : null);
const optionValue = (o: unknown) => (typeof o === "string" ? o : String((o as { value?: unknown; label?: unknown }).value ?? (o as { label?: unknown }).label ?? ""));

/** Only an event type's own questions; Cal's default fields are the form's fixed ones. */
const fieldsOf = (t: RawEventType): BookingField[] =>
  (t.bookingFields ?? []).filter((f) => !f.isDefault && !f.hidden && f.slug).map((f) => ({
    slug: f.slug!, type: f.type ?? "text", label: f.label || f.slug!, required: f.required === true,
    placeholder: f.placeholder ?? null, options: (f.options ?? []).map(optionValue).filter(Boolean),
  }));

/** Built field by field: no price or currency leaves (a price on a page comes from plans.ts, never from Cal). */
export function toPublicEventType(t: RawEventType): PublicEventType {
  const seatsPerSlot = seatsOf(t);
  return {
    id: t.id, slug: t.slug, title: t.title, description: t.description ?? null, lengthInMinutes: t.lengthInMinutes,
    seatsPerSlot,
    guestsAllowed: t.disableGuests !== true && seatsPerSlot === null, fields: fieldsOf(t),
  };
}
const rawEventTypes = async (acc: Account) => {
  const { username } = await me(acc);
  return cached(`${acc.name ?? ""}:types`, () => call<RawEventType[]>(acc, "event-types", { query: { username } }));
};

export async function listEventTypes(business?: string): Promise<PublicEventType[]> {
  return (await rawEventTypes(account(business))).filter((t) => t.hidden !== true).map(toPublicEventType);
}
export async function getEventType(slug: string, business?: string): Promise<PublicEventType> {
  const found = (await rawEventTypes(account(business))).find((t) => t.slug === slug && t.hidden !== true);
  if (!found) throw notFound("That appointment");
  return toPublicEventType(found);
}

export async function adminEventTypes({ db, actor }: Ctx, input: unknown): Promise<EditableEventType[]> {
  requireAdmin(db, actor);
  return (await rawEventTypes(account(businessOf(input)))).map((t) => ({
    ...toPublicEventType(t), hidden: t.hidden === true,
    showAttendeeInfo: t.seats?.showAttendeeInfo === true, showAvailabilityCount: t.seats?.showAvailabilityCount !== false,
  }));
}

/**
 * What saving an appointment type would write, and the type as Cal holds it now when it changes one: with an `id`, what
 * was sent is laid over the stored type, so a field left out stays as stored instead of going to its default (audit A-03).
 * Read afresh, not from the list cache, so a change made in Cal within the last minute is not written back over.
 */
export type EventTypeChange = { now: EditableEventType | null; type: EventTypeInput };
export async function eventTypeChange(c: Ctx, input: unknown): Promise<EventTypeChange> {
  requireAdmin(c.db, c.actor);
  if (!isObject(input)) throw bad("appointment type");
  const sent = isObject(input.eventType) ? input.eventType : {};
  // A description sent as anything but text (or null, which clears it) is refused, never read as an empty one.
  if (sent.description !== undefined && sent.description !== null && typeof sent.description !== "string") throw bad("description");
  const id = sent.id === undefined ? undefined : Number(sent.id);
  if (id === undefined) return { now: null, type: checked(checkEventType(sent)) };
  const acc = account(businessOf(input));
  cache.delete(`${acc.name ?? ""}:types`);
  const now = (await adminEventTypes(c, input)).find((t) => t.id === id);
  if (!now) throw notFound("That appointment type");
  const stored = {
    title: now.title, slug: now.slug, description: now.description ?? "", lengthInMinutes: now.lengthInMinutes,
    seatsPerSlot: now.seatsPerSlot, showAttendeeInfo: now.showAttendeeInfo, showAvailabilityCount: now.showAvailabilityCount,
  };
  const given = Object.fromEntries(Object.entries(sent).filter(([, value]) => value !== undefined));
  // Only what was sent is checked: a stored description or length is written back as it is, never cut to what a new
  // one may hold or refused for a rule it was saved without, so a change to one field can't alter or block another.
  const type = checked(checkEventType({ ...stored, description: "", lengthInMinutes: 30, ...given }));
  return {
    now,
    type: { ...type, ...(given.description === undefined && { description: stored.description }), ...(given.lengthInMinutes === undefined && { lengthInMinutes: stored.lengthInMinutes }) },
  };
}

/**
 * `agreed` is Eve's Confirm: it is shown what this save read and is about to write, before it writes, and throws if
 * that is no longer what the admin's card said.
 */
export async function saveEventType(c: Ctx, input: unknown, agreed?: (about: EventTypeChange) => void): Promise<void> {
  const change = await eventTypeChange(c, input);
  agreed?.(change);
  const { id, seatsPerSlot, showAttendeeInfo, showAvailabilityCount, ...fields } = change.type;
  const seats = seatsPerSlot === null ? { disabled: true } : { seatsPerTimeSlot: seatsPerSlot, showAttendeeInfo, showAvailabilityCount };
  const acc = account(businessOf(input as Record<string, unknown>));
  if (id) await call(acc, "event-types", { path: `/${id}`, method: "PATCH", body: { ...fields, seats } });
  else await call(acc, "event-types", { body: { ...fields, ...(seatsPerSlot === null ? {} : { seats }) } });
  invalidate(acc, true); // appointments, not community events: the list's last good copy still holds
}

// ---- Booking, for visitors ----

const MAX_SLOT_RANGE = 62 * 24 * 60 * 60 * 1000;
/** Open times and a manage link's booking are each read again after this: a visitor's clicks reach Cal once. */
const VISITOR_TTL = 30_000;
// Audit A-13: the visitors' reads of Cal that take no body are limited per client too (the routes with a body have
// their own limits below). Generous for a person browsing months; a script meets a 429 long before Cal notices it.
const slotsLimit = rateLimit(120, 10 * 60_000);
const bookingReadLimit = rateLimit(60, 10 * 60_000);
/** The client behind the server function being run, for the limits above. */
export const requestClient = () => clientIp(getRequestHeaders() as unknown as Headers);

export type SlotsInput = { eventTypeId: number; start: string; end: string; timeZone: string; bookingUid?: string; business?: string };

/** Open times by day. A seated slot's `bookingUid` is dropped: that uid is the shared key to the whole session. */
export async function getSlots(input: SlotsInput, client?: string): Promise<SlotsByDay> {
  const start = Date.parse(input.start);
  const end = Date.parse(input.end);
  if (!Number.isInteger(input.eventTypeId) || Number.isNaN(start) || Number.isNaN(end) || end <= start || end - start > MAX_SLOT_RANGE) throw bad("dates");
  if (!isTimeZone(input.timeZone)) throw bad("time zone");
  if (input.bookingUid !== undefined) uidOf(input.bookingUid);
  if (client !== undefined && !slotsLimit(client)) throw limited();
  const acc = account(input.business);
  const key = `${acc.name ?? ""}:slots:${input.eventTypeId}:${new Date(start).toISOString()}:${new Date(end).toISOString()}:${input.timeZone}:${input.bookingUid ?? ""}`;
  return visitorCached(key, () => readSlots(acc, input, start, end));
}
async function readSlots(acc: Account, input: SlotsInput, start: number, end: number): Promise<SlotsByDay> {
  const listed = (await rawEventTypes(acc)).some((t) => t.id === input.eventTypeId && t.hidden !== true);
  if (!listed) {
    const moving = input.bookingUid ? await call<RawBooking>(acc, "bookings", { path: `/${encodeURIComponent(uidOf(input.bookingUid))}` }) : null;
    if ((moving?.eventTypeId ?? moving?.eventType?.id) !== input.eventTypeId) throw notFound("That appointment");
  }
  const data = await call<Record<string, (CalSlot & { bookingUid?: string })[]>>(acc, "slots", {
    query: {
      eventTypeId: input.eventTypeId, start: new Date(start).toISOString(), end: new Date(end).toISOString(), timeZone: input.timeZone,
      ...(input.bookingUid ? { bookingUidToReschedule: uidOf(input.bookingUid) } : {}),
    },
  });
  return Object.fromEntries(Object.entries(data ?? {}).map(([day, slots]) => [day, slots.map((s) => ({
    start: s.start, seatsBooked: s.seatsBooked ?? null, seatsRemaining: s.seatsRemaining ?? null, seatsTotal: s.seatsTotal ?? null,
  }))]));
}

/**
 * The booking behind a manage link. A seated session's uid is shared by everyone in it, so it opens nothing without
 * that person's own seat id, and acting on it touches only their seat.
 */
async function ownBooking(acc: Account, uid: string, seat?: string | null): Promise<{ booking: RawBooking; attendee: RawAttendee | undefined; seatUid: string | null }> {
  const booking = await call<RawBooking>(acc, "bookings", { path: `/${encodeURIComponent(uidOf(uid))}` });
  if (!booking || Array.isArray(booking) || !booking.uid) throw notFound("That booking");
  const attendees = booking.attendees ?? [];
  if (attendees.some((a) => a.seatUid)) {
    const attendee = attendees.find((a) => a.seatUid && a.seatUid === seat);
    if (!attendee) throw notFound("That booking");
    return { booking, attendee, seatUid: attendee.seatUid! };
  }
  return { booking, attendee: attendees[0], seatUid: null };
}

export function toPublicBooking(b: RawBooking, attendee: RawAttendee | undefined, seatUid: string | null, type?: RawEventType): PublicBooking {
  return {
    uid: b.uid, seatUid, title: type?.title ?? "Your appointment", eventTypeId: b.eventTypeId ?? b.eventType?.id ?? 0, eventTypeSlug: b.eventType?.slug ?? null,
    start: b.start, end: b.end, duration: b.duration ?? Math.round((Date.parse(b.end) - Date.parse(b.start)) / 60_000), status: b.status,
    // A group session's seat moves on its own, so only a booking of her own names the one that replaced it.
    movedTo: seatUid === null && typeof b.rescheduledToUid === "string" && b.rescheduledToUid ? b.rescheduledToUid : null,
    location: placeOf(b), hostName: b.hosts?.[0]?.name ?? null, attendeeName: attendee?.name ?? null, timeZone: attendee?.timeZone ?? "America/New_York",
    guestsAllowed: seatUid === null && type?.disableGuests !== true,
  };
}

export async function getPublicBooking(uid: string, seat?: string | null, business?: string, client?: string): Promise<PublicBooking> {
  uidOf(uid);
  // A seat id is Cal's short token: anything else opens nothing, and never becomes a cache key.
  if (seat != null && seat !== "" && !/^[\w-]{1,64}$/.test(seat)) throw notFound("That booking");
  if (client !== undefined && !bookingReadLimit(client)) throw limited();
  const acc = account(business);
  return visitorCached(`${acc.name ?? ""}:booking:${uid}:${seat ?? ""}`, () => readPublicBooking(acc, uid, seat));
}
async function readPublicBooking(acc: Account, uid: string, seat?: string | null): Promise<PublicBooking> {
  const { booking, attendee, seatUid } = await ownBooking(acc, uid, seat);
  const types = await rawEventTypes(acc).catch(() => [] as RawEventType[]);
  return toPublicBooking(booking, attendee, seatUid, types.find((t) => t.id === (booking.eventTypeId ?? booking.eventType?.id)));
}

const bookLimit = rateLimit(5, 10 * 60_000);
const manageLimit = rateLimit(15, 10 * 60_000);
// Per address: 30 answers across events, 10 on any one, so a new event id earns no more tries (audit A-13).
const rsvpLimit = rateLimit(30, 10 * 60_000, { perResource: 10 });
const MAX_BODY = 16 * 1024;

/** Runs a body-taking Cal route: every refusal as `{ error, code }`, nothing internal. */
async function respondCal(run: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json(await run());
  } catch (error) {
    if (error instanceof CalError) return Response.json({ error: error.message, code: error.code }, { status: error.status });
    return refusal(error);
  }
}
const readJson = async (request: Request) => {
  checkSize(request, MAX_BODY);
  return request.json().catch(() => null) as Promise<unknown>;
};
const limited = () => new CalError("Too many tries. Please wait a few minutes and try again.", 429, "RATE_LIMITED");

/** Where the server reaches Cal's web app: privately when it can, so the visitor's IP can be passed along. */
const webBase = (acc: Account) => (process.env.CAL_WEB_PRIVATE_URL || acc.webUrl || "").replace(/\/+$/, "");

/** Cal's public RSVP endpoint, proxied. Its per-IP limit gets this visitor's IP, on top of our own limit. */
export async function sendRsvp(uid: string, input: unknown, ip: string, business?: string): Promise<RsvpResult> {
  const value = checked(checkRsvp(input));
  const acc = account(business);
  const base = webBase(acc);
  if (!base) throw unavailable();
  let response: Response;
  try {
    response = await fetch(`${base}/api/community-events/${encodeURIComponent(uidOf(uid))}/rsvp`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(ip === "unknown" ? {} : { "cf-connecting-ip": ip }) },
      body: JSON.stringify(value),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
  } catch {
    throw unavailable();
  }
  const body = (await response.json().catch(() => null)) as { data?: RsvpResult; error?: string } | null;
  if (response.ok && body?.data && RSVP_STATUSES.includes(body.data.status as RsvpStatus)) {
    invalidate(acc);
    return { uid: body.data.uid, status: body.data.status, plusOnes: body.data.plusOnes };
  }
  const code = String(body?.error ?? "");
  if (response.status === 409) {
    return Promise.reject(/EXISTS/i.test(code)
      ? new CalError("This email has already RSVP’d from another device.", 409, "RSVP_EXISTS")
      : new CalError("This event is full.", 409, "EVENT_FULL"));
  }
  if (response.status === 429) throw limited();
  if (response.status === 404) throw notFound("That event");
  if (response.status === 400) throw new CalError("Please check your details. This event may also have been cancelled or ended.", 400, "BAD_REQUEST");
  console.error("[cal] rsvp status:", response.status);
  throw unavailable();
}

/** The visitors' routes know no caller, so a members-only event or a draft isn't there for them; members answer as themselves. */
function openToVisitors(db: DB, uid: string, answering = false) {
  if (membersOnlyUids(db).has(uidOf(uid)) || draftUids(db).has(uidOf(uid))) throw notFound("That event");
  // Who it's for (SYE-54): a members' or ticketed event takes no new guest answer until there is a way in for her. A
  // guest who answered before still gets her link again ("Email me my link"), so she can change it.
  if (answering && !guestsWelcome(eventAccess(db).get(uidOf(uid)))) throw new CalError(NOT_FOR_GUESTS, 409, "NOT_FOR_GUESTS");
  takenHere(db, uidOf(uid));
}

/** A ticketed event takes no answer from anyone until tickets exist (SYE-54), unless it is paid at the door (SYE-69): an admin can still add someone. */
function notTicketed(db: DB, uid: string) {
  const access = eventAccess(db).get(uid);
  if (!ticketsSoon(access)) return;
  if (access?.online && paymentsEnabled()) throw new CalError("This event has tickets now. Get yours on the event’s page.", 409, "TICKETS_SOON");
  throw new CalError(TICKETS_SOON, 409, "TICKETS_SOON");
}

export function rsvpRequest(request: Request, uid: string, db: DB): Promise<Response> {
  return respondCal(async () => {
    const ip = clientIp(request.headers);
    if (!rsvpLimit(ip, uidOf(uid))) throw limited();
    const input = await readJson(request);
    const who = checked(checkRsvp(input)); // before the event is looked up: a bad form gets one answer, whatever the address
    openToVisitors(db, uid, true);
    // In turn with every other seat we give, so she and a member can't both take the last one.
    const result = await seatAtATime(uidOf(uid), () => sendRsvp(uid, input, ip, businessOf(input)));
    // A seat after all, or she can't come: her waiting place is no longer needed.
    if (result.status !== "MAYBE" && isObject(input) && typeof input.email === "string") leaveWaitlist(db, uidOf(uid), input.email);
    if (result.status !== "GOING") stopGoing(db, uidOf(uid), who.email);
    // Can't go: an event mail still waiting for her, with the call's link in it, is never sent.
    if (result.status === "NOT_GOING" && isObject(input) && typeof input.email === "string") withdrawn(db, uidOf(uid), input.email);
    await alertOpenSpot(db, account(businessOf(input)), uidOf(uid));
    // The call's details go only by email now, with her link to change her answer (task E-15b), never in this answer.
    const confirmed = await confirmGuest(db, account(businessOf(input)), uidOf(uid), businessOf(input), { name: who.name, email: who.email, status: result.status, plusOnes: result.plusOnes });
    tellGuestRsvp(db, uidOf(uid), { name: who.name, email: who.email, status: result.status, plusOnes: result.plusOnes }, confirmed.title);
    return { ...result, emailed: confirmed.emailed, ...(confirmed.joining ? { joining: true } : {}) };
  });
}

// ---- A guest's confirmation and her own link (migration 0039; audit A-34, task E-15b; owner's answer to question 10) ----

const manageUrl = (token: string) => `${appUrl()}/rsvp#token=${token}`;
const GUEST_LINK_GONE = "This link has been used or has expired. Your newest email from us has a fresh one, or ask for one on the event's page.";

/**
 * Emails a guest what she answered, with her link to change it, and the call's details when she is Going or Maybe:
 * the one way a guest is given them (owner's answer, question 10), stored in the outbox, whose caps limit what any
 * one address is sent. It is stored under the event's topic, as a move's mails are: her newer answer replaces it
 * unsent, and so do a move (whose mail has the new details) and a cancel, so an old call's link is never sent. Nothing
 * for an event that can't be read, isn't scheduled or is still a draft (whose details go to no one but the admins,
 * A-39): her answer stands, and the event's page sends her link again. `joining`: the mail carries how to join.
 */
async function confirmGuest(
  db: DB, acc: Account, uid: string, business: string | undefined, who: { name: string; email: string; status: RsvpStatus; plusOnes?: number },
): Promise<{ emailed: boolean; joining?: boolean; title?: string }> {
  if (draftUids(db).has(uid)) return { emailed: false };
  const event = await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` }).catch(() => undefined);
  if (!event || event.status !== "SCHEDULED" || isPast(event)) return { emailed: false };
  const facts = factsOf(event, eventPlaces(db).get(uid));
  tx(db, () => {
    const token = mintGuestLink(db, uid, business, who.email, Date.parse(event.endTime));
    enqueueAll(db, [rsvpMail(facts, { name: who.name, email: who.email.trim().toLowerCase() }, who.status, manageUrl(token), { business, membersOnly: membersOnlyUids(db).has(uid), guests: who.plusOnes })], moveTopic(uid));
  });
  return { emailed: true, joining: who.status !== "NOT_GOING" && !!facts.joinDetails?.trim(), title: facts.title };
}


/** What a guest's link opens and changes: one limit for both, per client. */
const guestLinkLimit = rateLimit(30, 10 * 60_000);

/**
 * A guest's link (`/rsvp#<token>`): `{ token }` reads her answer, the event and, while she is Going or Maybe, the
 * call's details; `{ token, status, plusOnes? }` changes her answer through the owner endpoint, as an admin's does, which uses
 * the link (every link she holds for the event goes) and emails her a fresh one. Going is refused when the event has no
 * room for her and her guests, as Cal refuses it on the event's page. The same change sent again by a link it used (its
 * answer was lost) is answered as the first one was.
 */
export function guestRsvpRequest(request: Request, db: DB): Promise<Response> {
  return respondCal(async () => {
    if (!guestLinkLimit(clientIp(request.headers))) throw limited();
    const input = await readJson(request);
    const change = isObject(input) && typeof input.token === "string" && input.status !== undefined;
    return changedByLink(change ? hashToken(input.token as string) : null, [], change && [input.status, input.plusOnes ?? null], () => {
      const uid = change ? guestLink(db, input.token)?.event_uid : undefined;
      return uid ? seatAtATime(uid, () => guestRsvp(db, input)) : guestRsvp(db, input);
    });
  });
}
const changedByLink = replays<Promise<object>>();

async function guestRsvp(db: DB, input: unknown): Promise<object> {
  const link = guestLink(db, isObject(input) ? input.token : undefined);
  if (!link) throw new CalError(GUEST_LINK_GONE, 404, "NOT_FOUND");
  const uid = link.event_uid;
  const business = link.business ?? undefined;
  // The link is her standing: a members-only event an admin added her to opens too, a draft never does.
  // One whose RSVPs have moved elsewhere still opens, with that place's link; only a change is refused, below.
  if (draftUids(db).has(uid)) throw new CalError(GUEST_LINK_GONE, 404, "NOT_FOUND");
  const acc = account(business);
  const [event, rsvps] = await Promise.all([
    call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` }),
    call<OwnerRsvp[]>(acc, "community-events", { path: `/${encodeURIComponent(uid)}/rsvps` }),
  ]);
  const mine = rsvps.find((r) => r.email.trim().toLowerCase() === link.email);
  // Moved later, its links last until the new end (`extendGuestLinks`); over, it opens nothing, call details least of all.
  if (isPast(event)) throw new CalError("This event has ended.", 410, "ENDED");
  const status = isObject(input) ? input.status : undefined;
  if (status === undefined) {
    const coming = !!mine && mine.status !== "NOT_GOING" && event.status === "SCHEDULED";
    return {
      event: toPublicEvent(event, acc.name, outsideRsvps(db).get(uid), false, eventPlaces(db).get(uid), eventAccess(db).get(uid)), business: link.business,
      membersOnly: membersOnlyUids(db).has(uid),
      rsvp: mine ? { name: mine.name, email: link.email, status: mine.status, plusOnes: mine.plusOnes ?? 0 } : null,
      joinDetails: coming ? eventPlace(event, eventPlaces(db).get(uid)).joinDetails : null,
    } satisfies GuestRsvpView;
  }
  if (!RSVP_STATUSES.includes(status as RsvpStatus)) throw bad("RSVP");
  if (event.status !== "SCHEDULED") throw new CalError("This event was cancelled, so its answers can’t change.", 400, "BAD_REQUEST");
  if (outsideRsvps(db).has(uid)) throw new CalError("RSVPs for this event are taken elsewhere now.", 409, "RSVP_ELSEWHERE");
  // Ticketed since she answered: the seat she has (or her paid ticket's) stays hers, but no link takes a new free one.
  const hers = mine?.status === "GOING"
    || !!db.prepare(`select 1 from event_tickets where event_uid = ? and email = ? and ${TICKET_HOLDS}`).get(uid, link.email);
  if (status !== "NOT_GOING" && !(status === "GOING" && hers)) notTicketed(db, uid);
  const asked = isObject(input) ? input.plusOnes : undefined;
  if (asked !== undefined && !(Number.isInteger(asked) && (asked as number) >= 0 && (asked as number) <= MAX_PLUS_ONES)) throw new CalError(`Bring between 0 and ${MAX_PLUS_ONES} guests.`, 400, "BAD_REQUEST");
  // How many she brings is hers to say with a Going, but where seats are sold no link adds a free one.
  const brought = mine?.plusOnes ?? 0;
  const said = (asked as number | undefined) ?? brought;
  const plusOnes = status !== "GOING" ? 0 : ticketsSoon(eventAccess(db).get(uid)) ? Math.min(said, brought) : said;
  const seats = (mine?.status === "GOING" ? 1 + (mine.plusOnes ?? 0) : 0);
  if (status === "GOING" && event.capacity != null && event.spotsLeft != null && event.spotsLeft + seats - (seats >= 1 + plusOnes ? 0 : heldByBuyers(db, uid, link.email)) < 1 + plusOnes) {
    throw new CalError(plusOnes ? `There isn’t room left for you and ${plusOnes} ${plusOnes === 1 ? "guest" : "guests"}.` : "This event is full.", 409, "EVENT_FULL");
  }
  // Taken before Cal is asked, so two tabs can't both change it; given back when Cal refuses, so she can try again.
  const taken = takeGuestLink(db, link);
  if (!taken) throw new CalError(GUEST_LINK_GONE, 404, "NOT_FOUND");
  const name = mine?.name ?? link.email;
  try {
    // plusOnes always: left out, Cal keeps the guests a Going had when she changes to Maybe or Can't go.
    await call(acc, "community-events", {
      path: `/${encodeURIComponent(uid)}/rsvps`,
      body: { name, email: link.email, status, plusOnes, ...(mine?.note ? { note: mine.note } : {}) },
    });
  } catch (error) {
    releaseGuestLink(db, link, taken);
    throw error;
  }
  invalidate(acc);
  if (status !== "MAYBE") leaveWaitlist(db, uid, link.email);
  if (status !== "GOING") stopGoing(db, uid, link.email);
  if (status === "NOT_GOING") withdrawn(db, uid, link.email);
  await alertOpenSpot(db, acc, uid);
  const { emailed } = await confirmGuest(db, acc, uid, business, { name, email: link.email, status: status as RsvpStatus, plusOnes });
  // Whoever holds the link reads how to join while she is coming, so her calendar entry keeps it after a change too.
  return { status, emailed, ...(status === "GOING" ? { plusOnes } : {}), joinDetails: status === "NOT_GOING" ? null : eventPlace(event, eventPlaces(db).get(uid)).joinDetails };
}

/**
 * "Email me my link" (RSVP_EXISTS: this address answered from another browser). Sends her link only to an address
 * that has an answer on the event, and says the same whatever the address, so it tells nobody who has answered.
 */
export function guestLinkAgainRequest(request: Request, uid: string, db: DB): Promise<Response> {
  return respondCal(async () => {
    const ip = clientIp(request.headers);
    if (!rsvpLimit(ip, uidOf(uid))) throw limited();
    const input = await readJson(request);
    const email = isObject(input) && typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
    if (!isEmail(email)) throw bad("email");
    openToVisitors(db, uid);
    const business = businessOf(input);
    const acc = account(business);
    const rsvps = await call<OwnerRsvp[]>(acc, "community-events", { path: `/${encodeURIComponent(uidOf(uid))}/rsvps` });
    const mine = rsvps.find((r) => r.email.trim().toLowerCase() === email);
    // Not awaited: an address with an answer gets its answer as fast as one without, so the timing tells nothing either.
    if (mine) void confirmGuest(db, acc, uidOf(uid), business, { name: mine.name, email, status: mine.status, plusOnes: mine.plusOnes }).catch(() => undefined);
    return { sent: true };
  });
}

/** A visitor joins a full event's waitlist: the RSVP route's limit and size check, then name and email only. */
export function waitlistRequest(db: DB, request: Request, uid: string): Promise<Response> {
  return respondCal(async () => {
    const ip = clientIp(request.headers);
    if (!rsvpLimit(ip, uidOf(uid))) throw limited();
    const input = await readJson(request);
    const { name, email } = checked(checkRsvp(isObject(input) ? { name: input.name, email: input.email, status: "MAYBE" } : {}));
    openToVisitors(db, uid, true);
    await joinWaitlist(db, account(businessOf(input)), uidOf(uid), { name, email, userId: null });
    return { waitlisted: true };
  });
}

export async function createBooking(input: unknown, business?: string): Promise<{ uid: string; seatUid: string | null }> {
  const { eventTypeId, start, name, email, timeZone, notes, guests, responses } = checked(checkBooking(input));
  const acc = account(business);
  const type = (await rawEventTypes(acc)).find((t) => t.id === eventTypeId && t.hidden !== true);
  if (!type) throw notFound("That appointment");
  // Only this type's own questions go through, without blank answers.
  // ponytail: this Cal's API refuses a number field both as a number and as a string, so its answer travels in the notes.
  // Send it as a real field once the fork's bookingFieldsResponses validation is fixed.
  const answers: Record<string, string | string[] | boolean> = {};
  const numbers: string[] = [];
  for (const field of fieldsOf(type)) {
    const answer = responses[field.slug];
    const blank = answer === undefined || answer === "" || (Array.isArray(answer) && !answer.length);
    if (field.required && (blank || answer === false)) throw new CalError(`Please answer “${field.label}”.`, 400, "BAD_REQUEST");
    if (blank) continue;
    if (field.type === "number") {
      if (typeof answer !== "string" || !Number.isFinite(Number(answer))) throw new CalError(`Please enter a number for “${field.label}”.`, 400, "BAD_REQUEST");
      numbers.push(`${field.label}: ${Number(answer)}`);
    } else answers[field.slug] = answer;
  }
  const allNotes = [notes, ...numbers].filter(Boolean).join("\n");
  const useGuests = guests.length > 0 && toPublicEventType(type).guestsAllowed;
  return once(isObject(input) ? input.attempt : undefined, [acc.name ?? "", eventTypeId, start, email], [name, timeZone, allNotes, guests, answers], async () => {
    const booking = await slotTaken(acc, call<RawBooking>(acc, "bookings", {
      body: {
        eventTypeId, start, attendee: { name, email, timeZone },
        ...(useGuests ? { guests } : {}),
        bookingFieldsResponses: { ...answers, ...(allNotes ? { notes: allNotes } : {}) },
      },
    }));
    invalidate(acc, true);
    return { uid: booking.uid, seatUid: booking.seatUid ?? null };
  }, async (first) => {
    // The same time and address with other details: the booking stands as first sent, and she is told so, not shown it as if they were in it.
    await first;
    throw new CalError("You’re booked for this time already: your first try went through, without what you’ve changed since. Your confirmation email has a link to the booking.", 409, "ALREADY_BOOKED");
  });
}

export function bookRequest(request: Request): Promise<Response> {
  return respondCal(async () => {
    if (!bookLimit(clientIp(request.headers))) throw limited();
    const input = await readJson(request);
    return createBooking(input, businessOf(input));
  });
}

/** Reschedule, cancel or add guests: only for someone holding this booking's manage link. */
export async function manageBooking(uid: string, input: unknown, business?: string): Promise<{ uid: string; seatUid: string | null }> {
  if (!isObject(input)) throw bad("request");
  const acc = account(business);
  const seat = typeof input.seatUid === "string" ? input.seatUid : null;
  // Before her booking is read: a move already made has closed the one she holds the link to.
  if (input.action === "reschedule" && input.attempt !== undefined) {
    const { attempt, ...rest } = input;
    return once(attempt, [acc.name ?? "", uid, seat ?? "", String(input.start)], null, () => manageBooking(uid, rest, business));
  }
  const { booking, seatUid } = await ownBooking(acc, uid, seat);
  const path = `/${encodeURIComponent(booking.uid)}`;
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  const unchanged = { uid: booking.uid, seatUid };
  if (input.action === "cancel") {
    await slotTaken(acc, call(acc, "bookings", { path: `${path}/cancel`, body: { cancellationReason: reason || "Cancelled by the attendee", ...(seatUid ? { seatUid } : {}) } }));
    invalidate(acc, true);
    return unchanged;
  }
  if (input.action === "reschedule") {
    const start = Date.parse(str(input.start, "time", 40));
    if (Number.isNaN(start)) throw bad("time");
    const body = seatUid
      ? { start: new Date(start).toISOString(), seatUid }
      : { start: new Date(start).toISOString(), ...(reason ? { reschedulingReason: reason } : {}) };
    const moved = await slotTaken(acc, call<RawBooking>(acc, "bookings", { path: `${path}/reschedule`, body }));
    invalidate(acc, true);
    return { uid: moved.uid, seatUid: moved.seatUid ?? seatUid };
  }
  if (input.action === "guests") {
    if (seatUid) throw new CalError("Group sessions are booked one seat at a time.", 400, "BAD_REQUEST");
    const emails = Array.isArray(input.guests) ? input.guests.map((g) => String(g).trim().toLowerCase()).filter(Boolean) : [];
    if (!emails.length || emails.length > MAX_GUESTS || emails.some((e) => !isEmail(e))) {
      throw new CalError(`Add between 1 and ${MAX_GUESTS} valid guest emails.`, 400, "BAD_REQUEST");
    }
    // Cal emails each guest, so a booking holds MAX_GUESTS in all, however many times guests are added (audit A-19).
    // One addition at a time per booking, each counting the guests Cal has now.
    return oneAtATime(`${acc.name ?? ""}:${booking.uid}`, async () => {
      const now = await call<RawBooking>(acc, "bookings", { path });
      const had = new Set((now.guests ?? []).map((g) => guestKey(String(g))));
      const fresh = [...new Map(emails.map((g) => [guestKey(g), g])).entries()].filter(([key]) => !had.has(key)).map(([, g]) => g);
      if (!fresh.length) return unchanged;
      if (had.size + fresh.length > MAX_GUESTS) {
        const room = Math.max(0, MAX_GUESTS - had.size);
        throw new CalError(room ? `This booking has room for ${room} more guest${room === 1 ? "" : "s"}.` : `This booking already has ${MAX_GUESTS} guests.`, 400, "BAD_REQUEST");
      }
      await call(acc, "bookings", { path: `${path}/guests`, body: { guests: fresh.map((email) => ({ email })) } });
      invalidate(acc, true);
      return unchanged;
    });
  }
  throw bad("request");
}

export function manageRequest(request: Request, uid: string): Promise<Response> {
  return respondCal(async () => {
    if (!manageLimit(clientIp(request.headers))) throw limited();
    const input = await readJson(request);
    return manageBooking(uid, input, businessOf(input));
  });
}

// ---- Erasing a person from Cal, and old waitlists (audit A-22, task E-18; owner's answer to question 36) ----

/** Every account the site reads: each named business, or the one Cal account. Nothing when Cal isn't set up. */
function everyAccount(): Account[] {
  if (!process.env.CAL_API_KEY && !process.env.CAL_ACCOUNTS) return [];
  const names = businesses();
  return names.length ? names.map((name) => account(name)) : [account()];
}

/**
 * Her answers to upcoming events, on every calendar, become "can't go" with no guests, through the owner endpoint, so
 * no host counts on her and no event mail goes to her. Cal has no way to delete an answer: its row (her name, address
 * and note) stays in Cal, as the account page says. A spot she frees tells the admins, as any withdrawal does. Every
 * calendar is read in full before anything is written, so a calendar that can't be read, or a list cut short at
 * MAX_PAGES, throws with nothing changed. Cal has no transaction: a write that fails after others landed throws too,
 * and the answers already changed stay "can't go" (she asked to leave); her next try skips them and finishes the rest.
 * The count is how many answers changed.
 */
export async function eraseFromCal(db: DB, email: string): Promise<number> {
  const address = email.trim().toLowerCase();
  const todo: { acc: Account; uid: string; hers: OwnerRsvp }[] = [];
  for (const acc of everyAccount()) {
    const upcoming = await period(acc, "upcoming");
    if (truncated.has(upcoming)) throw unavailable();
    for (const event of upcoming) {
      if (event.status !== "SCHEDULED" || isPast(event)) continue;
      const rsvps = await call<OwnerRsvp[]>(acc, "community-events", { path: `/${encodeURIComponent(event.uid)}/rsvps` });
      const hers = rsvps.find((r) => r.email.trim().toLowerCase() === address);
      if (hers && hers.status !== "NOT_GOING") todo.push({ acc, uid: event.uid, hers });
    }
  }
  for (const { acc, uid, hers } of todo) {
    await call(acc, "community-events", {
      path: `/${encodeURIComponent(uid)}/rsvps`,
      body: { name: hers.name, email: hers.email, status: "NOT_GOING", plusOnes: 0 },
    });
    invalidate(acc);
    await alertOpenSpot(db, acc, uid).catch(() => undefined);
  }
  return todo.length;
}

/** How long a waitlist is kept after its event ends (owner's answer to question 36). */
export const WAITLIST_KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;

/**
 * Deletes the waitlists of events that ended more than WAITLIST_KEEP_DAYS ago, or that no calendar has any more. The
 * rows keep no event date, so each candidate event is read from Cal; only rows older than the limit can be candidates
 * (a row is made before its event ends). An event no calendar can be read for is left until the next run; one every
 * calendar answers "not found" for is gone. Returns how many rows went, recorded (the count only) in audit_log.
 */
export async function purgeOldWaitlists(db: DB, now = Date.now()): Promise<number> {
  const cutoff = now - WAITLIST_KEEP_DAYS * DAY_MS;
  const uids = (db.prepare("select distinct event_uid from event_waitlist where julianday(created_at) < julianday(?)")
    .all(new Date(cutoff).toISOString()) as { event_uid: string }[]).map((r) => r.event_uid);
  const done = await endedBefore(uids, cutoff);
  if (!done.length) return 0;
  return tx(db, () => {
    let removed = 0;
    for (const uid of done) removed += Number(db.prepare("delete from event_waitlist where event_uid = ?").run(uid).changes);
    if (removed) logAudit(db, { actor: null, kind: "waitlist.purged", detail: { rows: removed, events: done.length } });
    return removed;
  });
}

/**
 * Of these events, the ones that ended before `cutoff`, or that no calendar has any more (every calendar answers
 * "not found"). Each is read from Cal; one no calendar can be read for is left out, for the next run.
 */
export async function endedBefore(uids: string[], cutoff: number): Promise<string[]> {
  const accounts = everyAccount();
  if (!uids.length || !accounts.length) return [];
  const done: string[] = [];
  for (const uid of uids) {
    let ended: boolean | null = true;
    for (const acc of accounts) {
      try {
        const event = await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` });
        ended = Date.parse(event.endTime) < cutoff;
        break;
      } catch (error) {
        if (!(error instanceof CalError && error.status === 404)) {
          ended = null;
          break;
        }
      }
    }
    if (ended) done.push(uid);
  }
  return done;
}

let purgeTimer: ReturnType<typeof setInterval> | null = null;

/** Runs the waitlist purge a minute after start and then daily (src/server.ts); never keeps the process alive. */
export function startWaitlistPurge(db: DB): void {
  if (purgeTimer) return;
  const run = () => {
    purgeOldWaitlists(db).catch((error: unknown) => console.error("[waitlist-purge] failed:", (error as Error | null)?.name ?? "error"));
  };
  purgeTimer = setInterval(run, DAY_MS);
  purgeTimer.unref();
  setTimeout(run, 60_000).unref();
}
