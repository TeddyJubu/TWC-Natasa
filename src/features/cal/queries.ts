// The browser's side of Cal: cached reads, and the posts that keep Cal's error codes for the forms.
import * as React from "react";
import { queryOptions, useQueries, type QueryClient } from "@tanstack/react-query";
import {
  adminBusinessesFn, adminCalBookingsFn, adminCalEventFn, adminCalEventsFn, adminCalEventTypesFn, adminCalRsvpsFn, adminCalWaitlistFn, calBookingFn,
  calEventFn, calEventsFn, calEventTypeFn, calEventTypesFn, calSlotsFn, memberCalEventsFn, memberEventRsvpFn,
} from "./fns";
import { newAttempt, postApi } from "@/app/api";
import { pinlessOn } from "@/app/site-preview";
import { shiftMonth } from "./time";
import type { BookingStatusFilter, EventList, EventTab, GuestRsvpView, RsvpInput, RsvpResult, RsvpStatus } from "./types";

const FRESH = 60_000;
/**
 * A page's Cal read is tried once: when Cal isn't answering, the page says so with its "Try again" at the first failure,
 * instead of a skeleton through silent retries (a route loader would wait through them too).
 */
const ONCE = false;

export type EventsParams = { tab?: EventTab | "all"; category?: string; month?: string; after?: string; q?: string; skip?: number; take?: number; business?: string };

/** One shape for both lists, so a month grid can take either; their keys never meet. */
const listQuery = (list: "events" | "member-events", params: EventsParams) =>
  queryOptions({
    queryKey: ["cal", list, params],
    queryFn: () => (list === "events" ? calEventsFn : memberCalEventsFn)({ data: params }),
    staleTime: FRESH,
    retry: ONCE,
  });
export const calEventsQuery = (params: EventsParams = {}) => listQuery("events", params);
/** The public list plus members-only events, for approved members and admins. */
export const memberEventsQuery = (params: EventsParams = {}) => listQuery("member-events", params);
/**
 * The home page's program: the next few events. It has no banner to say a read failed (it falls back to its no-dates
 * line), so this one read keeps the client's retries and a passing failure mends itself.
 */
export const calProgramQuery = () => {
  const query = calEventsQuery({ tab: "upcoming", take: 8 });
  // On the open home without the PIN (pinlessOn): no dates, without asking (the calendar is behind the PIN).
  const queryFn = (): Promise<EventList> => (pinlessOn() ? Promise.resolve({ events: [], total: 0, categories: [], host: null }) : calEventsFn({ data: { tab: "upcoming", take: 8 } }));
  return { ...query, queryFn, retry: 3 };
};
/** Events in a month, at most, for the month views. */
export const MONTH_LIMIT = 100;
export type MonthFilters = { category?: string; q?: string; business?: string };
/** One month's events (every tab), for the month grids on /events and /calendar. */
export const calMonthQuery = (month: string, filters: MonthFilters = {}, list = calEventsQuery) =>
  list({ ...filters, tab: "all", month, take: MONTH_LIMIT });
/** The next upcoming event, the first of the upcoming list: where a month view opens, and whether anything is ahead. */
export const calNextQuery = (business?: string, list = calEventsQuery) => list({ tab: "upcoming", take: 1, ...(business ? { business } : {}) });
/**
 * What an empty month points at: the first event in a later month that isn't cancelled, under the page's filters and
 * within the list's reach (public, or with members-only events), whether or not it has ended. So the offer never
 * goes back, and from a past month it is the next event after that month, not the next upcoming one.
 */
export const calAfterQuery = (month: string, filters: MonthFilters = {}, list = calEventsQuery) =>
  list({ ...filters, tab: "all", after: month, take: 1 });
/** The month and its neighbours: a month grid's leading and trailing days belong to the months either side. */
export const gridMonths = (month: string) => [shiftMonth(month, -1), month, shiftMonth(month, 1)];

/**
 * A month grid's events: its own month's and its neighbours', so the days before the 1st and after the last carry their
 * events too. `month` undefined (still deciding where to open) fetches nothing. A neighbour that fails is only left blank;
 * the month's own failure is the error. `initial` holds a loader's months, keyed by month; `list` is who it is for.
 */
export function useGridEvents(month: string | undefined, filters: MonthFilters, initial?: Readonly<Record<string, EventList>>, list = calEventsQuery) {
  const months = month ? gridMonths(month) : [];
  const results = useQueries({ queries: months.map((m) => ({ ...calMonthQuery(m, filters, list), initialData: initial?.[m] })) });
  const own = results[1];
  const [before, during, after] = [results[0]?.data, own?.data, results[2]?.data];
  const events = React.useMemo(() => {
    const byUid = new Map([before, during, after].flatMap((d) => d?.events ?? []).map((e) => [e.uid, e]));
    return [...byUid.values()].sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  }, [before, during, after]);
  return {
    /** Everything on the grid, the neighbours' days included. */
    events,
    /** Only the month's own events, for a list under the grid. */
    monthEvents: own?.data?.events ?? [],
    data: own?.data,
    isPending: !own || own.isPending,
    isError: !!own?.isError,
    error: own?.error ?? null,
    refetch: () => results.forEach((r) => void r.refetch()),
  };
}

/** The server's words for an event that isn't there, or isn't there for this viewer. */
export const isEventNotFound = (error: unknown) => /wasn.t found/i.test((error as Error | null)?.message ?? "");
export const calEventQuery = (slug: string, business?: string) =>
  queryOptions({
    queryKey: ["cal", "event", slug, business ?? null], queryFn: () => calEventFn({ data: { slug, business } }), staleTime: FRESH,
    retry: ONCE,
  });
export const calEventTypesQuery = (business?: string) =>
  queryOptions({ queryKey: ["cal", "event-types", business ?? null], queryFn: () => calEventTypesFn({ data: { business } }), staleTime: FRESH, retry: ONCE });
export const calEventTypeQuery = (slug: string, business?: string) =>
  queryOptions({ queryKey: ["cal", "event-type", slug, business ?? null], queryFn: () => calEventTypeFn({ data: { slug, business } }), staleTime: FRESH, retry: ONCE });
/** Open times change as people book, so these are never served from cache without a refetch. */
export const calSlotsQuery = (input: { eventTypeId: number; start: string; end: string; timeZone: string; bookingUid?: string; business?: string }) =>
  queryOptions({ queryKey: ["cal", "slots", input], queryFn: () => calSlotsFn({ data: input }), staleTime: 0, retry: ONCE });
export const calBookingQuery = (uid: string, seat?: string | null, business?: string) =>
  queryOptions({ queryKey: ["cal", "booking", uid, seat ?? null, business ?? null], queryFn: () => calBookingFn({ data: { uid, seat, business } }), retry: false });

export const adminBusinessesQuery = queryOptions({ queryKey: ["cal", "admin", "businesses"], queryFn: () => adminBusinessesFn(), staleTime: FRESH });
export const adminCalEventsQuery = (params: { tab: EventTab; skip: number; take?: number; business?: string }) =>
  queryOptions({ queryKey: ["cal", "admin", "events", params], queryFn: () => adminCalEventsFn({ data: params }) });
export const adminCalEventQuery = (uid: string, business?: string) =>
  queryOptions({ queryKey: ["cal", "admin", "event", uid, business ?? null], queryFn: () => adminCalEventFn({ data: { uid, business } }) });
export const adminCalRsvpsQuery = (uid: string, business?: string) =>
  queryOptions({ queryKey: ["cal", "admin", "rsvps", uid, business ?? null], queryFn: () => adminCalRsvpsFn({ data: { uid, business } }) });
export const adminCalWaitlistQuery = (uid: string) =>
  queryOptions({ queryKey: ["cal", "admin", "waitlist", uid], queryFn: () => adminCalWaitlistFn({ data: { uid } }) });
/** A signed-in member's own answer on the event page. Under ["rsvps"], so every RSVP change refreshes it. */
export const memberEventRsvpQuery = (eventUid: string) =>
  queryOptions({ queryKey: ["rsvps", "event", eventUid], queryFn: () => memberEventRsvpFn({ data: { eventId: eventUid } }), retry: ONCE });
export const adminCalBookingsQuery = (params: { status: BookingStatusFilter; skip: number; business?: string }) =>
  queryOptions({ queryKey: ["cal", "admin", "bookings", params], queryFn: () => adminCalBookingsFn({ data: params }) });
export const adminCalEventTypesQuery = (business?: string) =>
  queryOptions({ queryKey: ["cal", "admin", "event-types", business ?? null], queryFn: () => adminCalEventTypesFn({ data: { business } }) });

/** After any change: every Cal read, plus the gatherings cards on /account, /feed and the neighborhood pages. */
export function invalidateCal(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["cal"] }),
    queryClient.invalidateQueries({ queryKey: ["events"] }),
    queryClient.invalidateQueries({ queryKey: ["public-events"] }),
    queryClient.invalidateQueries({ queryKey: ["rsvps"] }),
  ]);
}

/** Cal's posts throw the app's one client error, a `Refusal` with Cal's code; `NETWORK` means no answer (`postApi`). */
export const postCal = <T>(path: string, body: object): Promise<T> => postApi<T>(path, body);

export const sendRsvp = (eventUid: string, input: RsvpInput & { business?: string }) =>
  postCal<RsvpResult>(`/api/gatherings/${encodeURIComponent(eventUid)}/rsvp`, input);
/** A guest's own link: `readGuestRsvp` shows her answer, `changeGuestRsvp` changes it once (task E-15b). */
export const readGuestRsvp = (token: string) => postCal<GuestRsvpView>("/api/gatherings/manage", { token });
export const changeGuestRsvp = (token: string, status: RsvpStatus, plusOnes?: number) =>
  postCal<{ status: RsvpStatus; plusOnes?: number; emailed: boolean; joinDetails?: string | null }>("/api/gatherings/manage", { token, status, ...(plusOnes === undefined ? {} : { plusOnes }) });
/** "Email me my link": her link to change an answer this address already gave (task E-15b). */
export const askForLink = (eventUid: string, input: { email: string; business?: string }) =>
  postCal<{ sent: true }>(`/api/gatherings/${encodeURIComponent(eventUid)}/rsvp-link`, input);
export const joinWaitlist = (eventUid: string, input: { name: string; email: string; business?: string }) =>
  postCal<{ waitlisted: true }>(`/api/gatherings/${encodeURIComponent(eventUid)}/waitlist`, input);
/**
 * One booking's (or one move's) own mark, sent with every press of it: when an answer is lost on the way back and she
 * presses again, the server answers what the first press did instead of "That time was just taken".
 */
export { newAttempt };
export const sendBooking = (input: object) => postCal<{ uid: string; seatUid: string | null }>("/api/book", input);
export const manageBooking = (uid: string, input: object) =>
  postCal<{ uid: string; seatUid: string | null }>(`/api/booking/${encodeURIComponent(uid)}`, input);

const rsvpKey = (eventUid: string, email: string) => `twc-rsvp:${eventUid}:${email.trim().toLowerCase()}`;

/** The RSVP uid proves "this is me" on a later change. Storage can be blocked, which only means asking again. */
export function storedRsvp(eventUid: string, email: string): string | undefined {
  try {
    return window.localStorage.getItem(rsvpKey(eventUid, email)) ?? undefined;
  } catch {
    return undefined;
  }
}
export type LastRsvp = { email: string; name: string; status: RsvpStatus; plusOnes: number };
export function storeRsvp(eventUid: string, rsvp: LastRsvp, rsvpUid: string) {
  try {
    window.localStorage.setItem(rsvpKey(eventUid, rsvp.email), rsvpUid);
    window.localStorage.setItem(`twc-rsvp-last:${eventUid}`, JSON.stringify({ ...rsvp, email: rsvp.email.trim().toLowerCase() }));
  } catch {
    // Private windows can refuse; the RSVP itself is saved.
  }
}
/** What this device last sent for this event, to show it again. */
export function lastRsvp(eventUid: string): LastRsvp | undefined {
  try {
    const raw = window.localStorage.getItem(`twc-rsvp-last:${eventUid}`);
    const value = raw ? (JSON.parse(raw) as Partial<LastRsvp>) : null;
    return value?.email && value.status ? { email: value.email, name: value.name ?? "", status: value.status, plusOnes: value.plusOnes ?? 0 } : undefined;
  } catch {
    return undefined;
  }
}

/** Her answer changed through her emailed link: what this device shows for it follows, if it is hers. */
export function keepChangedRsvp(eventUid: string, email: string, status: RsvpStatus, plusOnes?: number) {
  // As on the event's own page: Going and Can't go have taken her off the waitlist, so this device stops saying she waits.
  if (status !== "MAYBE" && waitlistedHere(eventUid) === email.trim().toLowerCase()) forgetWaitlist(eventUid);
  const kept = lastRsvp(eventUid);
  if (!kept || kept.email !== email.trim().toLowerCase()) return;
  try {
    window.localStorage.setItem(`twc-rsvp-last:${eventUid}`, JSON.stringify({ ...kept, status, plusOnes: status === "GOING" ? plusOnes ?? kept.plusOnes : 0 }));
  } catch {
    // Private windows can refuse; the event's page then shows what it kept.
  }
}

/**
 * What this device keeps for an event (her RSVP's uid, her last answer, her call link, her waitlist address) lasts
 * until the event ends: `keepUntil` records the end before anything is kept (nothing is kept when it can't be), the
 * event's own page refreshes it (`refreshKeep`, so a moved event keeps its answer), `forgetEndedRsvps` drops every
 * event a week past it (`SWEEP_GRACE_MS`), and `forgetRsvp` drops one event's at once ("Not you? Forget this device", or an event seen ended),
 * so a shared device doesn't keep showing the last guest's name, address and link. What was kept before there was an
 * end to record is given `LEGACY_KEEP_MS` from the first sweep that finds it.
 */
const ENDS = "twc-rsvp-ends:";
const LEGACY_KEEP_MS = 30 * 86_400_000;
/**
 * How long past its recorded end another event's page waits before dropping it: an event moved later keeps its answer
 * for a week, while its own page (which knows the new end) refreshes the date or drops it the moment it ends.
 */
const SWEEP_GRACE_MS = 7 * 86_400_000;
/** How often this tab saw an event's RSVP forgotten, here or in another tab: an answer sent before it stores nothing. */
const forgets = new Map<string, number>();
export const forgetCount = (eventUid: string) => forgets.get(eventUid) ?? 0;
export const noteForgotten = (eventUid: string) => { forgets.set(eventUid, forgetCount(eventUid) + 1); };
const endsKey = (eventUid: string) => `${ENDS}${eventUid}`;
const keysOf = (storage: Storage) => Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((k): k is string => k !== null);
/** The event a kept key belongs to, or null for a key that isn't one of these. */
export function eventOf(key: string): string | null {
  for (const prefix of ["twc-rsvp-last:", "twc-rsvp-link:", "twc-waitlist:", ENDS]) if (key.startsWith(prefix)) return key.slice(prefix.length);
  const rsvp = /^twc-rsvp:([^:]+):/.exec(key);
  return rsvp ? rsvp[1] : null;
}
export function keepUntil(eventUid: string, endTime: string): boolean {
  try {
    window.localStorage.setItem(endsKey(eventUid), endTime);
    return true;
  } catch {
    return false;
  }
}
export function refreshKeep(eventUid: string, endTime: string) {
  try {
    if (keysOf(window.localStorage).some((key) => eventOf(key) === eventUid)) keepUntil(eventUid, endTime);
  } catch {
    // Storage that can't be read kept nothing to refresh.
  }
}
export function forgetRsvp(eventUid: string) {
  noteForgotten(eventUid);
  try {
    const storage = window.localStorage;
    for (const key of keysOf(storage)) if (eventOf(key) === eventUid) storage.removeItem(key);
  } catch {
    // Storage that can't be read kept nothing to forget.
  }
}
export function forgetEndedRsvps(now = Date.now()) {
  try {
    const storage = window.localStorage;
    const events = new Set(keysOf(storage).map(eventOf).filter((uid): uid is string => uid !== null));
    for (const uid of events) {
      const kept = storage.getItem(endsKey(uid));
      if (kept === null) {
        // A deadline, not an end: the sweep's week is taken off it, so it goes on the day it says.
        if (!keepUntil(uid, new Date(now + LEGACY_KEEP_MS - SWEEP_GRACE_MS).toISOString())) forgetRsvp(uid);
        continue;
      }
      const ends = Date.parse(kept);
      if (!Number.isFinite(ends) || ends + SWEEP_GRACE_MS <= now) forgetRsvp(uid);
    }
  } catch {
    // As above.
  }
}

/** The email this device put on an event's waitlist, to say so again on the next visit. */
export function waitlistedHere(eventUid: string): string | undefined {
  try {
    return window.localStorage.getItem(`twc-waitlist:${eventUid}`) ?? undefined;
  } catch {
    return undefined;
  }
}
/** She is going now, or can't come, so the place she waited in is gone. */
export function forgetWaitlist(eventUid: string) {
  try {
    window.localStorage.removeItem(`twc-waitlist:${eventUid}`);
  } catch {
    // Blocked storage kept nothing.
  }
}
export function rememberWaitlist(eventUid: string, email: string) {
  try {
    window.localStorage.setItem(`twc-waitlist:${eventUid}`, email.trim().toLowerCase());
  } catch {
    // Private windows can refuse; the place itself is saved.
  }
}
