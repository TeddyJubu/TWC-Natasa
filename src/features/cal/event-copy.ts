// What Duplicate makes of an event, and how a typed category is spelled: one set of rules for the admin's editor and
// for Eve's duplicate_event on the server. No React, no server imports.
import { locationKind, publicLocation } from "./event-state";
import { isoToWall, wallToIso } from "./time";
import type { AdminCalEvent, EventMode } from "./types";

const squash = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
/** A typed category takes the spelling of one already in use ("happy hour" → "Happy Hour"), so a typo-in-case adds no second colour. */
export function matchCategory(typed: string, known: readonly string[]): string {
  const found = known.find((k) => squash(k) === squash(typed));
  return found ?? typed.trim().replace(/\s+/g, " ");
}

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const WALL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const wallPlus = (wall: string, ms: number) => new Date(Date.parse(`${wall}:00Z`) + ms).toISOString().slice(0, 16);
/**
 * A duplicate's times: the original's day and time a week on, and on again until it starts after `nowWall` (all wall
 * times in the event's zone, `YYYY-MM-DDTHH:mm`), so copying last month's Coffee Connection lands on the next one.
 * A time that isn't one ("" from `isoToWall`) leaves both blank for the admin to fill in.
 */
export function nextWeekly(start: string, end: string, nowWall: string): { start: string; end: string } {
  if (!WALL.test(start) || !WALL.test(end)) return { start: "", end: "" };
  let weeks = 1;
  while (wallPlus(start, weeks * WEEK) <= nowWall && weeks < 520) weeks++;
  return { start: wallPlus(start, weeks * WEEK), end: wallPlus(end, weeks * WEEK) };
}

/**
 * How people come, as the editor starts it (E-9): what was saved, or for an event saved before, a reading of its old
 * location that only fills the fields in. The admin's save is what makes it a stored fact. A new event starts in person.
 */
export function placeFields(source?: AdminCalEvent): { mode: EventMode; address: string; joinDetails: string } {
  if (source?.placeKept && source.mode) {
    return { mode: source.mode, address: source.mode === "online" ? "" : source.location ?? "", joinDetails: source.joinDetails ?? "" };
  }
  const old = source?.location?.trim() ?? "";
  if (!old || locationKind(old) === "place") return { mode: "in_person", address: old, joinDetails: "" };
  // A link-free "Online" says nothing about how to join; anything else is the call's details.
  // Cal's internal `integrations:*` value is no link anyone can use, as the server reads it too.
  return { mode: "online", address: "", joinDetails: publicLocation(old) === old || /^integrations:/i.test(old) ? "" : old };
}

/** A copy keeps its title, so its web address gets the new date (`start`, a wall time) unless the admin typed one. */
export const copySlug = (title: string, start: string) => `${title} ${start.slice(0, 10)}`;

/**
 * The new event Duplicate makes of `source` when nothing in the editor is touched, for checkEvent and the save: a
 * draft, a week on, with a web address of its own and its RSVPs on this site. `date` (YYYY-MM-DD, in the event's own
 * zone) puts it on that day instead, at the same time and for as long.
 */
export function eventCopy(source: AdminCalEvent, { date, now = Date.now() }: { date?: string; now?: number } = {}): Record<string, unknown> {
  const zone = source.timeZone;
  const [start, end] = [isoToWall(source.startTime, zone), isoToWall(source.endTime, zone)];
  const shift = date ? Date.parse(`${date}T00:00:00Z`) - Date.parse(`${start.slice(0, 10)}T00:00:00Z`) : NaN;
  const times = date
    ? Number.isFinite(shift) && WALL.test(end) ? { start: wallPlus(start, shift), end: wallPlus(end, shift) } : { start: "", end: "" }
    : nextWeekly(start, end, isoToWall(new Date(now).toISOString(), zone));
  const { mode, address, joinDetails } = placeFields(source);
  return {
    title: source.title, slug: copySlug(source.title, times.start), description: source.description, category: source.category, coverImageUrl: source.coverImageUrl,
    mode, location: address, joinDetails, timeZone: zone, capacity: source.capacity, visibility: "draft", showAttendees: source.showAttendees,
    access: source.access ?? null, rsvp: null, startTime: wallToIso(times.start, zone) ?? "", endTime: wallToIso(times.end, zone) ?? "",
  };
}
