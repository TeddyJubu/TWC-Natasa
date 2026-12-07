// The canvas program's facts for a real event (docs/design-canvas/, EVENTS + EV_FIELD). Cal stores no
// constellation, so it is read from what the admin wrote, and an event that doesn't say gets no tag.
import { queensOptions } from "@/features/applications/schema";
import { byEventDay, isFull, placeText } from "@/features/cal/event-state";
import type { CalEvent, EventMode } from "@/features/cal/types";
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

/** The one constellation an event's title names, else its place's; "all" for one for everyone (online, or it says so). */
function constellationOf(e: Pick<CalEvent, "title" | "location" | "mode">) {
  if (ALL.test(e.title)) return "all" as const;
  // Read from the place as everyone is sent it, so a member and a visitor see the same colour.
  const place = placeText(e);
  const online = e.mode === undefined ? /^online\b/i.test(place ?? "") : e.mode === "online";
  return named(e.title) ?? named(place ?? "") ?? (online ? ("all" as const) : undefined);
}

// Canvas EV_FIELD; it has no event in the two constellations not yet led, so those take the plain fields left over.
const FIELD = { NB: "twc-c-ev-mint", WQ: "twc-c-lilac", SB: "twc-c-ev-sky", UP: "twc-c-butter", DT: "twc-c-blush" } as const;

/**
 * The colour an event wears wherever it is a programme row or a title band (home, /events, /calendar's list, the embed,
 * its own page): its constellation's field, periwinkle for one for everyone or one that names none. One function, so
 * one event is one colour on every page; the month grid's chips are the other meaning, its kind (`kindClass`).
 */
export function eventField(e: Pick<CalEvent, "title" | "location" | "mode">): string {
  const con = constellationOf(e);
  return con && con !== "all" ? FIELD[con.short] : "twc-c-ev-peri";
}

/** The one constellation an event belongs to, by name; null for one for everyone or one that names none. */
export function constellationName(e: Pick<CalEvent, "title" | "location" | "mode">): string | null {
  const con = constellationOf(e);
  return con && con !== "all" ? con.name : null;
}

/** The place's name as a list shows it ("Online" for a call, never its link); its address is on the event's page. */
export const placeName = (e: { location: string | null | undefined; mode?: EventMode | null }) => placeText(e)?.split(",")[0].trim() || null;

export type ProgramRow = {
  field: string; tag?: string; weekday: string; date: string; month: string; time: string; where: string | null; note: string | null;
};

export function programRow(e: CalEvent): ProgramRow {
  const con = constellationOf(e);
  const own = con && con !== "all" ? con : undefined;
  const at = new Date(e.startTime);
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: e.timeZone, ...o }).format(at);
  return {
    field: eventField(e),
    tag: own ? own.name : con === "all" ? "All constellations" : undefined,
    weekday: fmt({ weekday: "short" }), date: fmt({ day: "numeric" }), month: fmt({ month: "long" }),
    time: fmt({ hour: "numeric", minute: "2-digit" }).replace(/\s?([AP]M)$/, (_, m: string) => ` ${m.toLowerCase()}`),
    where: placeName(e),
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
