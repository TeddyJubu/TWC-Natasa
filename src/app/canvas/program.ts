// The canvas program's facts for a real event (docs/design-canvas/, EVENTS + EV_FIELD). Cal stores no constellation and no
// price, so both are read from what the admin wrote, and an event that doesn't say gets no tag and no access lines.
import { queensOptions } from "@/features/applications/schema";
import { isFull, locationKind } from "@/features/cal/event-state";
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

type Kind = { re: RegExp; access: string[]; cta: string; members?: true };
// The club's own words for each way to take part (Experiences.tsx). An event of no known kind claims nothing.
const KINDS: Kind[] = [
  { re: /\bzooms?\b/i, access: ["Included in membership"], cta: "Join to attend", members: true },
  { re: /\bmeet-?ups?\b/i, access: ["Included in membership"], cta: "Join to attend", members: true },
  { re: /\bcoffees?\b/i, access: ["Included in membership", "First visit free for invited guests"], cta: "Come as a guest" },
  { re: /\bhappy hours?\b/i, access: ["Included in membership", "First visit free for invited guests"], cta: "Come as a guest" },
  { re: /\bincubator\b/i, access: ["Members only", "Separate paid program"], cta: "Join to attend", members: true },
  { re: /\bpanels?\b/i, access: ["Ticketed, member pricing", "Open to guests"], cta: "Get tickets" },
  { re: /\bworkshops?\b/i, access: ["Ticketed, member pricing", "Guest access by event"], cta: "Get tickets" },
];
/** By its category, else its title. A headshot session has no kind: whether it costs anything is undecided (AGENTS.md). */
const kindOf = (e: Pick<CalEvent, "title" | "category">) =>
  /headshot/i.test(`${e.title} ${e.category ?? ""}`) ? undefined : KINDS.find((k) => k.re.test(e.category?.trim() || e.title));

export type ProgramRow = {
  field: string; tag?: { short: string; name: string }; weekday: string; date: string; month: string; time: string; access: string[]; where: string | null;
  cta: string; to: "event" | "membership";
};

export function programRow(e: CalEvent, member: boolean): ProgramRow {
  const con = constellationOf(e), kind = kindOf(e);
  const at = new Date(e.startTime);
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: e.timeZone, ...o }).format(at);
  const own = con && con !== "all" ? con : undefined;
  const access = !kind || e.status === "CANCELLED" ? []
    : kind.members && kind.access.length === 1 // open to one constellation: say which, and claim nothing when it names none
      ? (own ? [...kind.access, `${own.name} members`] : con === "all" && ALL.test(e.title) ? ["Business members", "All-Constellation Access"] : [])
      : kind.access;
  return {
    field: own ? FIELD[own.short] : "twc-c-ev-peri",
    tag: own ? { short: own.short, name: own.name } : con === "all" ? { short: "All", name: "All constellations" } : undefined,
    weekday: fmt({ weekday: "short" }), date: fmt({ day: "numeric" }), month: fmt({ month: "long" }),
    time: fmt({ hour: "numeric", minute: "2-digit" }).replace(/\s?([AP]M)$/, (_, m: string) => ` ${m.toLowerCase()}`),
    access,
    where: e.status === "CANCELLED" ? "Cancelled" : whereOf(e.location),
    ...(e.status === "CANCELLED" ? { cta: "Details", to: "event" }
      : isFull(e) ? { cta: "Full: see the waitlist", to: "event" }
      : member ? { cta: "Save a seat", to: "event" }
      : kind ? { cta: kind.cta, to: kind.members ? "membership" : "event" }
      : { cta: "Details and RSVP", to: "event" }),
  };
}
