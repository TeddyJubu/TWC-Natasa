// The canvas program's facts for a real event (docs/design-canvas/, EVENTS + EV_FIELD). Cal stores no
// constellation, so it is read from what the admin wrote, and an event that doesn't say gets no tag.
import { queensOptions } from "@/features/applications/schema";
import { isEnded, isFull, placeText } from "@/features/cal/event-state";
import { ticketsOnSale, ticketsSoon, type CalEvent, type EventMode } from "@/features/cal/types";
import { dayKey } from "@/features/cal/time";
import { CONSTELLATIONS } from "./constellations";

const PLACES = CONSTELLATIONS.map((c) => {
  const names = [c.name, ...c.hoods.split(" — "), ...(c.short === "WQ" ? [...queensOptions, "WQWC"] : c.short === "NB" ? ["NBWC"] : [])];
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

// Canvas EV_FIELD; it has no event in the two Manhattan constellations, so those take the plain fields left over.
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

/** A program card's facts (canvas `evCards`): its date as the card stacks it, its constellation's short name, its hours,
 *  and the foot's one word. Every card opens the event's own page, where the RSVP is. */
export type ProgramCard = ProgramRow & { day: string; short?: string; hours: string; go: string };

const clock = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(iso)).replace(/\s?([AP]M)$/, (_, m: string) => ` ${m.toLowerCase()}`);

/** "7:00–9:00 pm", "10:00 am–1:00 pm", the start alone when it has no later end, and the end's day when it ends on
 *  another one in its own zone ("9:00 am–Sun 15 Dec, 5:00 pm"), as the event page's `formatRange` does. */
export function hoursOf(e: Pick<CalEvent, "startTime" | "endTime" | "timeZone">): string {
  const from = clock(e.startTime, e.timeZone);
  if (!(Date.parse(e.endTime) > Date.parse(e.startTime))) return from;
  const to = clock(e.endTime, e.timeZone);
  if (dayKey(e.startTime, e.timeZone) !== dayKey(e.endTime, e.timeZone)) {
    const day = new Intl.DateTimeFormat("en-GB", { timeZone: e.timeZone, weekday: "short", day: "numeric", month: "short" }).format(new Date(e.endTime)).replace(",", "");
    return `${from}–${day}, ${to}`;
  }
  const [fromTime, fromHalf] = from.split(" ");
  return fromHalf === to.split(" ")[1] ? `${fromTime}–${to}` : `${from}–${to}`;
}

/** The foot's word, as the event page's RSVP panel answers (`rsvp.tsx`): tickets sold on the site are bought there;
 *  a ticketed event not yet on sale (and not paid at the door) takes no RSVP and has no waitlist, so it says Details. */
function goOf(e: CalEvent): { go: string; ticketed: boolean } {
  if (e.status === "CANCELLED" || isEnded(e)) return { go: "Details", ticketed: false };
  // Sold out: checkout refuses a new ticket, so the card doesn't offer one.
  if (ticketsOnSale(e.access)) return { go: isFull(e) ? "Details" : "Tickets", ticketed: true };
  if (ticketsSoon(e.access)) return { go: "Details", ticketed: true };
  return { go: isFull(e) ? "Waitlist" : "RSVP", ticketed: false };
}

export function programCard(e: CalEvent): ProgramCard {
  const r = programRow(e), over = e.status !== "CANCELLED" && isEnded(e), con = constellationOf(e), { go, ticketed } = goOf(e);
  const month = new Intl.DateTimeFormat("en-US", { timeZone: e.timeZone, month: "short" }).format(new Date(e.startTime));
  return {
    ...r, day: `${r.date} ${month}`, short: con === "all" ? "All" : con?.short, hours: hoursOf(e), go,
    // A ticketed event's page has no waitlist, so the card doesn't send her to one: a full one is simply sold out.
    note: over ? "Ended" : ticketed && r.note !== "Cancelled" ? (isFull(e) ? "Sold out" : null) : r.note,
  };
}
