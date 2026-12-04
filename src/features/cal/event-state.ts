// The public gatherings pages' URL state and small event rules, shared by their components.
import { dayKey, monthKey } from "./time";
import type { CalEvent } from "./types";

export type GatheringsView = "grid" | "list" | "calendar";
export type GatheringsSearch = { tab?: "past"; view?: "list" | "calendar"; category?: string; month?: string; q?: string; business?: string };

const short = (value: unknown, max: number) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined);

/** The page's state lives in the URL; a default is left out so the plain address stays plain. */
export function parseGatheringsSearch(raw: Record<string, unknown>): GatheringsSearch {
  const month = typeof raw.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw.month) ? raw.month : undefined;
  return {
    ...(raw.tab === "past" ? { tab: "past" as const } : {}),
    ...(raw.view === "list" || raw.view === "calendar" ? { view: raw.view } : {}),
    ...(short(raw.category, 80) ? { category: short(raw.category, 80) } : {}),
    ...(month ? { month } : {}),
    ...(short(raw.q, 100) ? { q: short(raw.q, 100) } : {}),
    ...(short(raw.business, 80) ? { business: short(raw.business, 80) } : {}),
  };
}

export const isEnded = (e: Pick<CalEvent, "endTime">) => Date.parse(e.endTime) <= Date.now();
export const isFull = (e: Pick<CalEvent, "spotsLeft" | "capacity">) => e.capacity !== null && e.spotsLeft !== null && e.spotsLeft <= 0;
/** Open spots on a capped, upcoming event that isn't full yet; null when there is nothing to count. */
export const spotsLeft = (e: Pick<CalEvent, "capacity" | "spotsLeft" | "status" | "endTime">) =>
  e.capacity !== null && e.spotsLeft !== null && e.spotsLeft > 0 && e.status !== "CANCELLED" && !isEnded(e) ? e.spotsLeft : null;

/**
 * The month a calendar opens on when the address names none: this month, unless nothing is left in it, then the month
 * of the next upcoming event (`next`, the first of the upcoming list), so the grid never opens empty with dates ahead.
 */
export function openingMonth(current: string, next?: Pick<CalEvent, "startTime" | "timeZone">): string {
  const month = next && monthKey(next.startTime, next.timeZone);
  return month && month > current ? month : current;
}

/**
 * What the upcoming list covers: `month` only when every upcoming event is listed and all are in that one month;
 * otherwise the first and last listed months (`complete` false while more are still to load, so the last isn't known).
 */
export function upcomingSpan(events: readonly Pick<CalEvent, "startTime" | "timeZone">[], total: number):
  { month?: string; from: string; to: string; complete: boolean } | undefined {
  if (!events.length) return undefined;
  const months = events.map((e) => monthKey(e.startTime, e.timeZone)).sort();
  const from = months[0];
  const to = months[months.length - 1];
  const complete = events.length >= total;
  return { ...(complete && from === to ? { month: from } : {}), from, to, complete };
}

/**
 * What an event's location is: a physical `place` (worth a map search), a `url` (a link of its own), or `online` (a
 * video call or Cal's internal `integrations:*` value), which has no map and no address to open.
 */
// Call providers' hosts: one of these anywhere in the text is a call, even without a path ("meet.google.com, code 1234").
// The host must end there: "daily.co.uk" or "webex.com.au" is somebody's own site, not the provider.
const CALL_HOST = /(?:^|[^a-z0-9_-])(zoom\.us|zoom\.com|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|jit\.si|gotomeeting\.com|gotomeet\.me|bluejeans\.com|daily\.co|discord\.gg|skype\.com)(?![a-z0-9-]|\.[a-z0-9])/i;
export function locationKind(location: string): "place" | "url" | "online" {
  const text = location.trim();
  if (/^https?:\/\/\S+$/i.test(text)) return "url";
  if (/^integrations:|:\/\/|^www\.|\b[\w-]+(\.[\w-]+)+\/\S|^[\w-]+(\.[\w-]+)*\.(com|org|net|us|io|co|me|app|live|tv|gg|ly|club|video|team)$/i.test(text) || CALL_HOST.test(text) || /\b(zoom|online|virtual|google meet|ms teams|microsoft teams|webinar|livestream)\b/i.test(text)) return "online";
  return "place";
}

/**
 * Where it is, as a visitor may read it: a place's name, a call as "Online" or the admin's own "Online · …" words
 * (never a link or a meeting number), nothing for any other link. Every list shows this.
 */
export function whereOf(location: string | null | undefined): string | null {
  const place = location?.trim();
  if (!place) return null;
  const kind = locationKind(place);
  if (kind === "place" || (/^online\b/i.test(place) && !/:|www\.|@|\.\w+\/|\d{3}/i.test(place))) return place;
  return kind === "online" || /zoom|meet\.google|teams/i.test(place) ? "Online" : null;
}

/**
 * The location that may leave the server for someone who isn't an approved member or admin: a physical place as it
 * is, anything else (a call's link, a meeting number, any web address) as "Online" or the admin's own link-free
 * "Online · …" words. The link itself reaches a guest only in the answer to her Going or Maybe.
 */
export function publicLocation(location: string | null | undefined): string | null {
  const place = location?.trim();
  if (!place) return null;
  return whereOf(place) ?? "Online";
}
/** True when there is no room to walk into: a call, a link, or the word "Online". */
export const isOnline = (location: string | null | undefined) => !!location?.trim() && locationKind(location) !== "place";

/** A map search for a physical place: Google's documented search URL, opened in a new tab. */
export const mapSearchUrl = (place: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.trim())}`;

/** Group a page of events by the day they happen where they happen. */
export function byEventDay<T extends Pick<CalEvent, "startTime" | "timeZone">>(events: T[]): Map<string, T[]> {
  const days = new Map<string, T[]>();
  for (const e of events) {
    const key = dayKey(e.startTime, e.timeZone);
    days.set(key, [...(days.get(key) ?? []), e]);
  }
  return days;
}

/**
 * An event's kind colour, for the month grid's chips and its legend only (rows and title bands wear the event's
 * constellation, `eventField` in app/canvas/program.ts). The canvas calendar's eight kinds each take the canvas's own
 * accent, matched by their word in the category, whatever its case ("Coffee Connection" is a coffee); only a category
 * the canvas doesn't know falls back to a hash of its name onto the same eight, so a new category in Cal needs no
 * code. An event with none gets stone. The index is the class: `.twc-kind--N` in twc-public.css.
 */
export const CANVAS_KINDS = [/\bzoom\b/i, /\bcoffee\b/i, /\bpanel\b/i, /\bmarket\b/i, /\bmeet-?up\b/i, /\bworkshop\b/i, /\bincubator\b/i, /\bhappy[- ]hour\b/i] as const;
export function kindClass(category: string | null | undefined) {
  if (!category) return "twc-kind";
  const known = CANVAS_KINDS.findIndex((word) => word.test(category));
  if (known >= 0) return `twc-kind twc-kind--${known}`;
  let hash = 0;
  for (const ch of category) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return `twc-kind twc-kind--${hash % CANVAS_KINDS.length}`;
}
