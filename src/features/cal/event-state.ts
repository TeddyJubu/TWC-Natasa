// The public gatherings pages' URL state and small event rules, shared by their components.
import { dayKey, isMonth, monthKey } from "./time";
import type { CalEvent, EventMode } from "./types";

export type GatheringsView = "grid" | "list" | "calendar";
export type GatheringsSearch = { tab?: "past"; view?: "list" | "calendar"; category?: string; month?: string; q?: string; business?: string };

const short = (value: unknown, max: number) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined);

/**
 * The page's state lives in the URL; a default is left out so the plain address stays plain. Every key comes back,
 * undefined when its value is bad: the router lays this over the raw search, so a key left out would keep the bad
 * value (audit A-43).
 */
export function parseGatheringsSearch(raw: Record<string, unknown>): GatheringsSearch {
  return {
    tab: raw.tab === "past" ? "past" : undefined,
    view: raw.view === "list" || raw.view === "calendar" ? raw.view : undefined,
    category: categoryParam(raw.category),
    month: isMonth(raw.month) ? raw.month : undefined,
    q: short(raw.q, 100),
    business: businessParam(raw.business),
  };
}
/** A business slug from the address, or undefined: every event route reads it the same way. */
export const businessParam = (value: unknown) => short(value, 80);
/** A category from the address, trimmed, or undefined when blank. */
export const categoryParam = (value: unknown) => short(value, 80);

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
const CALL_HOST = /(?:^|[^a-z0-9])(zoom\.us|zoom\.com|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|jit\.si|gotomeeting\.com|gotomeet\.me|bluejeans\.com|daily\.co|discord\.gg|skype\.com)(?![a-z0-9-]|\.[a-z0-9])/i;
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
/**
 * Where an event is, as the server sent it (E-9): with `mode`, its `location` is already only the address or "Online"
 * and is never read again for a link; a copy from before `mode` (an older page's cache) is read as it always was.
 */
export function placeText(e: { location: string | null | undefined; mode?: EventMode | null }): string | null {
  return e.mode === undefined ? whereOf(e.location) : e.location?.trim() || null;
}
/** Whether people come online, by the stored mode; a copy from before it is read from its text. */
export const comesOnline = (e: { location: string | null | undefined; mode?: EventMode | null }) =>
  e.mode === undefined ? isOnline(e.location) : e.mode === "online" || e.mode === "hybrid";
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
 * Kind colours, for the month grid's chips, its legend and the phone's day list only (rows and title bands wear the
 * event's constellation, `eventField` in app/canvas/program.ts). The index is the class: `.twc-kind--N` in
 * twc-public.css. 0 to 7 are the canvas calendar's eight kinds in the canvas's own accents, matched by their word in
 * the category, whatever its case ("Coffee Connection" is a coffee). 8 to 12 are the canvas colours left for a
 * category the canvas doesn't know (`KIND_EXTRAS`: event-kind green, sage, event-kind mint, slate, event-kind
 * periwinkle), so there are KIND_COLOURS = 13 distinct colours; stone, plain `.twc-kind`, is the shared neutral.
 */
export const CANVAS_KINDS = [/\bzoom\b/i, /\bcoffee\b/i, /\bpanel\b/i, /\bmarket\b/i, /\bmeet-?up\b/i, /\bworkshop\b/i, /\bincubator\b/i, /\bhappy[- ]hour\b/i] as const;
export const KIND_EXTRAS = 5;
export const KIND_COLOURS = CANVAS_KINDS.length + KIND_EXTRAS;
const NEUTRAL = "twc-kind";

/**
 * Each category's kind class, from the page's whole category list (the one the server sends for the filter), so a
 * colour means exactly one category and is the same in every month, on the chips and in the legend. In sorted order:
 * a category that names a canvas kind takes that kind's colour (the first to name it; a second one is treated as
 * unknown); then every other category takes the next colour nobody in the list has, the extras first and then the
 * colours of canvas kinds the list doesn't use. Categories past the last colour all share stone, the only field
 * that may mean more than one category, so the legend and each such chip name them. A new category in Cal needs no code.
 */
export function kindClasses(categories: readonly (string | null | undefined)[]): Map<string, string> {
  const names = [...new Set(categories.flatMap((c) => (c?.trim() ? [c.trim()] : [])))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const taken = new Map<number, string>();
  const unknown: string[] = [];
  for (const name of names) {
    const kind = CANVAS_KINDS.findIndex((word) => word.test(name));
    if (kind >= 0 && !taken.has(kind)) taken.set(kind, name);
    else unknown.push(name);
  }
  const free = [...Array.from({ length: KIND_EXTRAS }, (_, i) => CANVAS_KINDS.length + i), ...CANVAS_KINDS.map((_, i) => i)].filter((n) => !taken.has(n));
  const out = new Map<string, string>([...taken].map(([n, name]) => [name, `${NEUTRAL} ${NEUTRAL}--${n}`]));
  unknown.forEach((name, i) => out.set(name, i < free.length ? `${NEUTRAL} ${NEUTRAL}--${free[i]}` : NEUTRAL));
  return out;
}

/** One category's class from `kindClasses`' answer: stone for no category, or one the list doesn't hold. */
export const kindClass = (category: string | null | undefined, classes: ReadonlyMap<string, string>) => classes.get(category?.trim() ?? "") ?? NEUTRAL;
/** True when the category has no colour of its own (it shares stone), so its chip has to name it. */
export const sharesNeutral = (category: string | null | undefined, classes: ReadonlyMap<string, string>) => !!category?.trim() && kindClass(category, classes) === NEUTRAL;
