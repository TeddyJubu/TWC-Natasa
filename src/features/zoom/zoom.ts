// The members' Zoom calendar: its shapes, its limits and its words for a month and a day (client-safe). A month is
// 'YYYY-MM', a day 'YYYY-MM-DD' and a time 'HH:MM', all New York's; the club's Zooms have no set weekday or number a
// month, so nothing here says one.
import { monthKey, shiftMonth } from "@/features/cal/time";

export const ZOOM_ZONE = "America/New_York";
/** How many months ahead a member can ask for. */
export const MONTHS_AHEAD = 12;
export const TOPIC_MAX = 120;
export const NOTE_MAX = 500;

export type ZoomStatus = "requested" | "confirmed" | "declined" | "withdrawn";

/** A Zoom with a confirmed host, as every member sees it. */
export type ZoomHost = { id: string; name: string; topic: string; date: string | null; time: string | null; mine: boolean };
/** Her own standing request (or the club's no to it) for a month: the day and time she asked for, or the club's once confirmed. */
export type MyZoom = { id: string; topic: string; note: string; date: string | null; time: string | null; status: "requested" | "confirmed" | "declined" };
/** Her standing request with its month, as she reads it off the calendar too (her plan no longer has it). */
export type MyStandingZoom = MyZoom & { month: string };
/**
 * One month. `open`: she can ask for it (the twelve months ahead; this month only shows what is settled). `waiting`:
 * someone has asked and the club hasn't answered, never who or how many.
 */
export type ZoomMonth = { month: string; open: boolean; waiting: boolean; hosts: ZoomHost[]; mine: MyZoom | null };

/** One request as an admin reads it. `active`: she is still a member (or an admin), so it can be confirmed. */
export type AdminZoomHost = {
  id: string; userId: string; name: string; email: string; tier: string | null; active: boolean;
  month: string; past: boolean; topic: string; note: string;
  preferredDate: string | null; preferredTime: string | null; date: string | null; time: string | null;
  status: "requested" | "confirmed" | "declined"; createdAt: number;
};

/** This month in New York. */
export const thisMonth = (now = new Date()) => monthKey(now.toISOString(), ZOOM_ZONE);
/** The months a member can ask for: the twelve after this one. */
export const openMonths = (now = new Date()): string[] => Array.from({ length: MONTHS_AHEAD }, (_, i) => shiftMonth(thisMonth(now), i + 1));

const utc = (day: string) => new Date(`${day}T12:00:00Z`);
/** "January 2027" */
export const monthName = (month: string) => utc(`${month}-01`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
/** "6:30 PM" */
export const timeName = (time: string) => new Date(`2026-01-01T${time}:00Z`).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
/** "Wednesday, January 13, 6:30 PM New York time", as much of it as is set; null with no day. */
export const dayName = (date: string | null, time: string | null): string | null =>
  date && `${utc(date).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}${time ? `, ${timeName(time)} New York time` : ""}`;
/** A month's first and last day, for a date field. */
export const monthSpan = (month: string) => ({ min: `${month}-01`, max: new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).toISOString().slice(0, 10) });
