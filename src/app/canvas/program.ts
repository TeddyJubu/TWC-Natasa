// The canvas program's facts for a real event (docs/design-canvas/, EVENTS + EV_FIELD). Cal stores no
// constellation, so it is read from what the admin wrote, and an event that doesn't say gets no tag.
import { queensOptions } from "@/features/applications/schema";
import { byEventDay, isFull, locationKind } from "@/features/cal/event-state";
import type { CalEvent } from "@/features/cal/types";
import { CONSTELLATIONS } from "./constellations";

const PLACES = CONSTELLATIONS.map((c) => {
  const names = [c.name, ...c.hoods.split(" — "), ...(c.short === "WQ" ? queensOptions : c.short === "NB" ? ["NBWC"] : [])];
  return { c, re: new RegExp(`\\b(${names.join("|")})\\b`, "i") };
});
const named = (text: string) => {
  const hits = PLACES.filter((p) => p.re.test(text));
  return hits.length === 1 ? hits[0].c : undefined;
};
const ALL = /\ball[- ]constellations?\b/i;

/** Where it is, as a visitor may read it: a place's name, a call as "Online" or the admin's own "Online · …" words
 *  (never a link or a meeting number), nothing for any other link. */
function whereOf(location: string | null): string | null {
  const place = location?.trim();
  if (!place) return null;
  const kind = locationKind(place);
  if (kind === "place" || (/^online\b/i.test(place) && !/:|www\.|@|\.\w+\/|\d{3}/i.test(place))) return place;
  return kind === "online" || /zoom|meet\.google|teams/i.test(place) ? "Online" : null;
}

/** The one constellation an event's title names, else its place's; "all" for one for everyone (online, or it says so). */
function constellationOf(e: Pick<CalEvent, "title" | "location">) {
  if (ALL.test(e.title)) return "all" as const;
  return named(e.title) ?? named(e.location ?? "") ?? (/^online\b/i.test(whereOf(e.location) ?? "") ? ("all" as const) : undefined);
}

// Canvas EV_FIELD; it has no event in the two constellations not yet led, so those take the plain fields left over.
const FIELD = { NB: "twc-c-ev-mint", WQ: "twc-c-lilac", SB: "twc-c-ev-sky", UP: "twc-c-butter", DT: "twc-c-blush" } as const;

export type ProgramRow = {
  field: string; tag?: string; weekday: string; date: string; month: string; time: string; where: string | null; note: string | null;
};

export function programRow(e: CalEvent): ProgramRow {
  const con = constellationOf(e);
  const own = con && con !== "all" ? con : undefined;
  const at = new Date(e.startTime);
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: e.timeZone, ...o }).format(at);
  return {
    field: own ? FIELD[own.short] : "twc-c-ev-peri",
    tag: own ? own.name : con === "all" ? "All constellations" : undefined,
    weekday: fmt({ weekday: "short" }), date: fmt({ day: "numeric" }), month: fmt({ month: "long" }),
    time: fmt({ hour: "numeric", minute: "2-digit" }).replace(/\s?([AP]M)$/, (_, m: string) => ` ${m.toLowerCase()}`),
    where: whereOf(e.location)?.split(",")[0].trim() || null, // the place's name; its address is on the event's page
    note: e.status === "CANCELLED" ? "Cancelled" : isFull(e) ? "Full: see the waitlist" : null,
  };
}

export type ProgramDay = { key: string; events: CalEvent[] };

/** The events on a calendar page: Sunday-first weeks, only those with an event, each event on its day in its own zone.
 *  `wide` marks the weekdays with an event anywhere; the others are drawn as slivers. */
export function programWeeks(events: CalEvent[]): { wide: boolean[]; weeks: ProgramDay[][] } {
  const byDay = byEventDay(events);
  const wide = [0, 1, 2, 3, 4, 5, 6].map((d) => [...byDay.keys()].some((key) => new Date(key).getUTCDay() === d));
  const shift = (key: string, days: number) => new Date(Date.parse(key) + days * 86_400_000).toISOString().slice(0, 10);
  const sundays = [...new Set([...byDay.keys()].map((key) => shift(key, -new Date(key).getUTCDay())))].sort();
  return { wide, weeks: sundays.map((sunday) => wide.map((_, d) => ({ key: shift(sunday, d), events: byDay.get(shift(sunday, d)) ?? [] }))) };
}
