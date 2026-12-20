// The days of "Next seven days" (Week.tsx), and which of them an event is on: its own day, in its own time zone.
import { dayKey, formatDay, formatTime, zoneLabel } from "@/features/cal/time";
import type { AdminCalEvent } from "@/features/cal/types";

/** The club's own zone: what "today" means on Home. */
export const CLUB_ZONE = "America/New_York";
const DAY = 86_400_000;

/** A day ("2026-12-20") as a printed diary names it. */
export type DiaryDay = { key: string; weekday: string; /** "Dec 20" */ date: string; /** "20" */ number: string };

export function diaryDay(key: string): DiaryDay {
  const [weekday = "", date = ""] = formatDay({ iso: `${key}T12:00:00Z`, timeZone: "UTC", locale: "en-US" }).split(", ");
  return { key, weekday, date, number: date.split(" ")[1] ?? "" };
}

/** Today and the six days after it, in New York. Counted at noon UTC, so no clock change skips one. */
export function sevenDays(now: number): DiaryDay[] {
  const noon = Date.parse(`${dayKey(new Date(now).toISOString(), CLUB_ZONE)}T12:00:00Z`);
  return Array.from({ length: 7 }, (_, i) => diaryDay(new Date(noon + i * DAY).toISOString().slice(0, 10)));
}

/** The day an event is on; one that began before today and isn't over is on today. */
export function dayOfEvent(e: AdminCalEvent, today: string): string {
  const day = dayKey(e.startTime, e.timeZone);
  return day && day < today ? today : day;
}

const clock = (iso: string, timeZone: string) => formatTime({ iso, timeZone, locale: "en-US" }).replace(":00", "");

/** "6:30 PM" in the event's own zone, which is named when it isn't the club's; "On now" once it has begun. */
export function eventTime(e: AdminCalEvent, now: number): string {
  if (Date.parse(e.startTime) <= now) return "On now";
  const time = clock(e.startTime, e.timeZone);
  return e.timeZone === CLUB_ZONE ? time : `${time} ${zoneLabel({ iso: e.startTime, timeZone: e.timeZone, locale: "en-US" })}`;
}
