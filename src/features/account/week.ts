// The days of "This week" on "My profile" (WeekStrip.tsx): Monday to Sunday in New York time.
import { isoToNyLocal } from "@/features/events/format";

const DAY = 86_400_000;
/** The New York day of a moment. */
export const dayOf = (iso: string) => isoToNyLocal(iso).slice(0, 10);
/** Days are counted on their own calendar, at noon UTC, so no clock change moves one. */
const noon = (day: string) => Date.parse(`${day}T12:00:00Z`);
/** A day in words: "Sat", "19", "Dec". */
export const name = (day: string, o: Intl.DateTimeFormatOptions) => new Date(noon(day)).toLocaleDateString("en-US", { timeZone: "UTC", ...o });

/** Monday to Sunday around `today` ("2026-12-19"), in order. */
export function weekOf(today: string): string[] {
  const monday = noon(today) - ((new Date(noon(today)).getUTCDay() + 6) % 7) * DAY;
  return Array.from({ length: 7 }, (_, i) => new Date(monday + i * DAY).toISOString().slice(0, 10));
}
/** "Dec 14 – 20", "Dec 28 – Jan 3". */
export function weekRange(days: string[]) {
  const first = days[0]!, last = days[6]!;
  const month = (d: string) => name(d, { month: "short" }), day = (d: string) => name(d, { day: "numeric" });
  return `${month(first)} ${day(first)} – ${month(first) === month(last) ? "" : `${month(last)} `}${day(last)}`;
}
