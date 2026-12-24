// The public gatherings pages' URL state and small event rules, shared by their components.
import { dayKey, isMonth, monthKey } from "./time";
import { CALL_HOST, LINK_TEXT, type CalEvent, type EventMode } from "./types";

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

export const monthName = (month: string, withYear = false) =>
  new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1, 15))
    .toLocaleDateString("en-US", { month: "long", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });

/**
 * What an event's location is: a physical `place` (worth a map search), a `url` (a link of its own), or `online` (a
 * video call or Cal's internal `integrations:*` value), which has no map and no address to open.
 */
export function locationKind(location: string): "place" | "url" | "online" {
  const text = location.trim();
  if (/^https?:\/\/\S+$/i.test(text)) return "url";
  if (LINK_TEXT.test(text) || /^[\w-]+(\.[\w-]+)*\.(com|org|net|us|io|co|me|app|live|tv|gg|ly|club|video|team)$/i.test(text) || CALL_HOST.test(text) || /\b(zoom|online|virtual|google meet|ms teams|microsoft teams|webinar|livestream)\b/i.test(text)) return "online";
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

/** An evening that runs past midnight is still that evening's: only an end past this hour of the morning is a day of its own. */
const NIGHT_MS = 6 * 3_600_000;
/** The last day an event is on, where it happens (YYYY-MM-DD): its first, unless it runs into a later day's morning. */
export function lastDay(e: Pick<CalEvent, "startTime" | "endTime" | "timeZone">): string {
  const first = dayKey(e.startTime, e.timeZone);
  const end = Date.parse(e.endTime) - NIGHT_MS;
  const last = Number.isFinite(end) ? dayKey(new Date(end).toISOString(), e.timeZone) : "";
  return last > first ? last : first;
}

/** The most days one event is drawn on: a wrong year in Cal never fills the map. */
const MOST_DAYS = 62;
/** Group a page of events by the days they happen where they happen: one over several days is under each of them. */
export function byEventDay<T extends Pick<CalEvent, "startTime" | "endTime" | "timeZone">>(events: T[]): Map<string, T[]> {
  const days = new Map<string, T[]>();
  for (const e of events) {
    let key = dayKey(e.startTime, e.timeZone);
    const last = lastDay(e);
    for (let n = 0; n === 0 || (key <= last && n < MOST_DAYS); n++) {
      days.set(key, [...(days.get(key) ?? []), e]);
      if (!key) break;
      key = new Date(Date.parse(`${key}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    }
  }
  return days;
}

/**
 * Kind colours, for the month grid's chips, its legend and the phone's day list only (rows and title bands wear the
 * event's constellation, `eventField` in app/canvas/program.ts). The index is the class: `.twc-kind--N` in
 * twc-public.css. 0 to 7 are the canvas calendar's eight kinds in the canvas's own accents, matched by their word in
 * the category, whatever its case or number ("Coffee Connection" and "Coffee Connections" are coffees). 8 to 12 are the canvas colours left for a
 * category the canvas doesn't know (`KIND_EXTRAS`: event-kind green, sage, event-kind mint, slate, event-kind
 * periwinkle), so there are KIND_COLOURS = 13 distinct colours; stone, plain `.twc-kind`, is the shared neutral.
 */
export const CANVAS_KINDS = [/\bzoom\b/i, /\bcoffee\b/i, /\bpanel\b/i, /\bmarket\b/i, /\bmeet-?up\b/i, /\bworkshop\b/i, /\bincubator\b/i, /\bhappy[- ]hour\b/i] as const;
export const KIND_EXTRAS = 5;
export const KIND_COLOURS = CANVAS_KINDS.length + KIND_EXTRAS;
const NEUTRAL = "twc-kind";
const classOf = (kind: number) => `${NEUTRAL} ${NEUTRAL}--${kind}`;
/** The canvas kind some words name, by index, or -1: the first they name, a plural ("Happy Hours") read as its one. */
const canvasKind = (words: string) => {
  const one = words.replace(/\b(zoom|coffee|panel|market|meet-?up|workshop|incubator|hour)s\b/gi, "$1");
  return CANVAS_KINDS.findIndex((word) => word.test(one));
};

/**
 * The seven kinds /calendar's legend always names, in the canvas's words and order (its `calendar()`); `kind` is the index
 * into CANVAS_KINDS. A market, the eighth, is on it only when the grid has one.
 */
export const LEGEND_KINDS = [
  { kind: 0, name: "Constellation Zooms" }, { kind: 1, name: "Coffee Connections" }, { kind: 4, name: "Constellation Meetups" },
  { kind: 2, name: "Expert Panels" }, { kind: 5, name: "Hands-on Workshops" }, { kind: 6, name: "Incubator Growth Sessions" },
  { kind: 7, name: "Happy Hours" },
].map((k) => ({ ...k, className: classOf(k.kind) }));
const LEGEND_NAMES: ReadonlyMap<number, string> = new Map(LEGEND_KINDS.map((k) => [k.kind, k.name]));

/** What an event counts as on the month grid: its category, or with none the canvas kind its title names; "" when it says neither. */
export const eventKind = (e: Pick<CalEvent, "category" | "title">): string => e.category?.trim() || (LEGEND_NAMES.get(canvasKind(e.title)) ?? "");

/**
 * The month grid's colours: `kindClasses` over the page's category list, with the legend's seven kept for their kinds, so
 * no other category wears a colour the legend gives to one of them.
 */
export function gridKinds(categories: readonly (string | null | undefined)[]): Map<string, string> {
  const out = kindClasses(categories, true);
  for (const { name, className } of LEGEND_KINDS) if (!out.has(name)) out.set(name, className);
  return out;
}

/**
 * Each category's kind class, from the page's whole category list (the one the server sends for the filter), so a
 * colour means exactly one category and is the same in every month, on the chips and in the legend. In sorted order:
 * a category that names a canvas kind takes that kind's colour (the first to name it; a second one is treated as
 * unknown); then every other category takes the next colour nobody in the list has, the extras first and then the
 * colours of canvas kinds the list doesn't use. Categories past the last colour all share stone, the only field
 * that may mean more than one category, so the legend and each such chip name them. A new category in Cal needs no code.
 * `legend` (the month grid, `gridKinds`) keeps the colours of LEGEND_KINDS for those kinds, used or not, and a category
 * named exactly as the legend names a kind is that kind before any other that names it.
 */
export function kindClasses(categories: readonly (string | null | undefined)[], legend = false): Map<string, string> {
  const names = [...new Set(categories.flatMap((c) => (c?.trim() ? [c.trim()] : [])))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const taken = new Map<number, string>();
  const unknown: string[] = [];
  const own = (name: string) => LEGEND_KINDS.some((k) => k.name === name);
  for (const name of legend ? [...names.filter(own), ...names.filter((n) => !own(n))] : names) {
    const kind = canvasKind(name);
    if (kind >= 0 && !taken.has(kind)) taken.set(kind, name);
    else unknown.push(name);
  }
  const free = [...Array.from({ length: KIND_EXTRAS }, (_, i) => CANVAS_KINDS.length + i), ...CANVAS_KINDS.map((_, i) => i)].filter((n) => !taken.has(n) && !(legend && LEGEND_NAMES.has(n)));
  const out = new Map<string, string>([...taken].map(([n, name]) => [name, classOf(n)]));
  unknown.forEach((name, i) => out.set(name, i < free.length ? classOf(free[i]!) : NEUTRAL));
  return out;
}

/** One category's class from `kindClasses`' answer: stone for no category, or one the list doesn't hold. */
export const kindClass = (category: string | null | undefined, classes: ReadonlyMap<string, string>) => classes.get(category?.trim() ?? "") ?? NEUTRAL;
/** True when the category has no colour of its own (it shares stone), so its chip has to name it. */
export const sharesNeutral = (category: string | null | undefined, classes: ReadonlyMap<string, string>) => !!category?.trim() && kindClass(category, classes) === NEUTRAL;

export const calendarEntry = (event: CalEvent, link?: string) => ({
  // The place and how to join both: a hybrid event's address stays beside the call's link.
  uid: event.uid, title: event.title, description: event.description,
  location: [event.location, link ?? event.joinDetails].filter((part, i, all) => part && all.indexOf(part) === i).join(" · ") || null,
  startTime: event.startTime, endTime: event.endTime,
  url: typeof window === "undefined" ? undefined : `${window.location.origin}/events/${encodeURIComponent(event.slug)}`,
});
