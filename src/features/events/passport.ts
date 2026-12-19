// Her event passport (client-safe): the events she has been to, counted by the canvas calendar's kinds.
import { CANVAS_KINDS } from "@/features/cal/event-state";

/** What each of CANVAS_KINDS is called, one and many, in that order. */
const NAMES = [
  ["Zoom", "Zooms"], ["coffee", "coffees"], ["panel", "panels"], ["market", "markets"], ["meetup", "meetups"], ["workshop", "workshops"], ["incubator session", "incubator sessions"], ["happy hour", "happy hours"],
] as const;

/** `kinds[i]` counts CANVAS_KINDS[i]; `other` the events that name none of them. */
export type EventPassport = { kinds: number[]; other: number };

/** An event's kind is its category's, else its title's ("Sunday Coffee" filed under a neighborhood is a coffee). */
export function passportOf(events: readonly { title: string; category?: string | null }[]): EventPassport {
  const kinds = CANVAS_KINDS.map(() => 0);
  let other = 0;
  for (const e of events) {
    const named = (words: string) => CANVAS_KINDS.findIndex((kind) => kind.test(words));
    const kind = [e.category ?? "", e.title].map(named).find((i) => i >= 0);
    if (kind === undefined) other++; else kinds[kind]!++;
  }
  return { kinds, other };
}

/** "6 coffees · 2 panels · 1 market", most first, or null before her first. */
export function passportLine({ kinds, other }: EventPassport): string | null {
  const known = kinds.map((n, i) => ({ n, name: NAMES[i]![n === 1 ? 0 : 1] })).filter((k) => k.n > 0).sort((a, b) => b.n - a.n);
  const rest = other > 0 ? [`${other} ${known.length ? "other " : ""}${other === 1 ? "event" : "events"}`] : [];
  return [...known.map((k) => `${k.n} ${k.name}`), ...rest].join(" · ") || null;
}
