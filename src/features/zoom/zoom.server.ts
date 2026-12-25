// Server-only: the members' Zoom calendar (migration 0075, docs/agents/cal-events.md). A member whose tier has "Speak,
// host or pitch an idea" asks to host one of the club's Zooms in a month of the twelve ahead; an admin confirms,
// declines or takes it back, and settles the day. Members see confirmed hosts by name and only that a month is waiting,
// never who asked. Nothing here reaches Cal: the event itself is the admin's to add in Events. Each change, its audit
// row and its emails land in one transaction.
import { randomUUID } from "node:crypto";
import { logAudit } from "@/server/audit-log";
import { appUrl } from "@/server/config";
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { requireFeature } from "@/server/entitlements";
import { AccessError, requireAdmin, requireSession } from "@/server/guard";
import { firstName, notify, notifyAdmins, oneLine } from "@/server/notify";
import { retireEmails } from "@/server/outbox";
import { bad, isObject, oneOf, str } from "@/server/validate";
import { shiftMonth } from "@/features/cal/time";
import {
  MONTHS_AHEAD, NOTE_MAX, TOPIC_MAX, dayName, monthName, openMonths, thisMonth, zoomToday, type AdminZoomHost, type MyStandingZoom, type MyZoom, type ZoomMonth, type ZoomStatus,
} from "./zoom";
import { adminZoomMail, adminZoomWithdrawnMail, zoomConfirmedMail, zoomDayMail, zoomDeclinedMail, zoomTakenBackMail } from "./zoom-mail";

/** Requests one member may send in 24 hours: each is an alert to the admins, whose inbox has a day's cap (outbox.ts). */
export const ASKS_PER_DAY = 5;
const DAY_MS = 86_400_000;

type Row = {
  id: string; user_id: string; month: string; topic: string; note: string; preferred_date: string | null; preferred_time: string | null;
  zoom_date: string | null; zoom_time: string | null; status: ZoomStatus; created_at: number;
};
/** A request with the member behind it: her name as her profile has it, and whether she is still in. */
type Asked = Row & { name: string; email: string; tier: string | null; active: number };
const ASKED = `select z.*, coalesce(nullif(trim(p.full_name), ''), u.name, '') as name, lower(u.email) as email, p.tier,
    (p.status is 'approved' or exists (select 1 from user_roles r where r.user_id = u.id and r.role = 'admin')) as active
  from zoom_hosts z join "user" u on u.id = z.user_id left join profiles p on p.id = z.user_id`;

/** What every mail about a request is filed under, so one that no longer holds is never sent, and all go with her. */
const topicOf = (id: string) => `zoom-host:${id}`;
const nameOf = (name: string) => oneLine(name) || "A member";
const asked = (db: DB, id: string) => db.prepare(`${ASKED} where z.id = ?`).get(id) as Asked | undefined;
const gone = () => new AccessError("We couldn’t find that request. It may have been removed; reload the page.", 404);

// ---- A member's side ----

/** Her own request as she reads it: the day she asked for, or the club's once confirmed. */
function ownOf(r: Row): MyZoom {
  const settled = r.status === "confirmed";
  return {
    id: r.id, topic: r.topic, note: r.note, status: r.status as MyZoom["status"],
    date: settled ? r.zoom_date : r.preferred_date, time: settled ? r.zoom_time : r.preferred_time,
  };
}

/**
 * Her own standing requests from this month on, and nothing of anyone else's. Her tier isn't asked: a host who has since
 * moved to a plan without the calendar is still shown to members, so she must still find her way out (withdrawZoom).
 */
export function myZooms({ db, actor }: Ctx, now = new Date()): MyStandingZoom[] {
  const me = requireSession(actor);
  return (db.prepare("select * from zoom_hosts where user_id = ? and month >= ? and status in ('requested', 'confirmed') order by month").all(me.id, thisMonth(now)) as Row[])
    .map((r) => ({ month: r.month, ...ownOf(r) }));
}

/** The twelve months ahead, each with its confirmed hosts, whether it waits on the club, and her own request; this month first when it holds one. */
export function zoomCalendar({ db, actor }: Ctx, now = new Date()): ZoomMonth[] {
  const me = requireFeature(db, actor, "speakHostPitch");
  const current = thisMonth(now);
  const rows = db.prepare(`${ASKED} where z.month between ? and ? and z.status <> 'withdrawn'
    order by z.zoom_date is null, z.zoom_date, z.zoom_time, z.created_at`).all(current, shiftMonth(current, MONTHS_AHEAD)) as Asked[];
  const months = [current, ...openMonths(now)].map((month): ZoomMonth => {
    const here = rows.filter((r) => r.month === month);
    const hers = here.filter((r) => r.user_id === me.id);
    // Her standing request, else the club's last no.
    const mine = hers.find((r) => r.status === "requested" || r.status === "confirmed") ?? hers.sort((a, b) => b.created_at - a.created_at)[0];
    return {
      month, open: month !== current, waiting: here.some((r) => r.status === "requested" && r.active === 1),
      // A host who has left the Collective isn't shown.
      hosts: here.filter((r) => r.status === "confirmed" && r.active === 1)
        .map((r) => ({ id: r.id, name: nameOf(r.name), topic: r.topic, date: r.zoom_date, time: r.zoom_time, mine: r.user_id === me.id })),
      mine: mine ? ownOf(mine) : null,
    };
  });
  const [first, ...ahead] = months as [ZoomMonth, ...ZoomMonth[]];
  return first.hosts.length || (first.mine && first.mine.status !== "declined") ? months : ahead;
}

/** A day in the month and a New York time, each optional; a time only with its day. */
function dayOf(month: string, input: { date?: unknown; time?: unknown }): { date: string | null; time: string | null } {
  const date = str(input.date ?? "", "date", 10) || null;
  const time = str(input.time ?? "", "time", 5) || null;
  if (date !== null) {
    const real = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
    if (!real) throw bad("date");
    if (date.slice(0, 7) !== month) throw new AccessError(`Please pick a day in ${monthName(month)}.`, 400);
  }
  if (time !== null) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw bad("time");
    if (date === null) throw new AccessError("Please pick a day to go with the time.", 400);
  }
  return { date, time };
}

/** Asks to host a Zoom in one of the twelve months ahead: a topic, and if she likes a day, a time and a note. The admins are told. */
export function askToHost({ db, actor }: Ctx, input: unknown, now = new Date()): void {
  const me = requireFeature(db, actor, "speakHostPitch");
  if (!isObject(input)) throw bad("request");
  const month = str(input.month, "month", 7);
  if (!openMonths(now).includes(month)) throw new AccessError("You can ask for any of the next twelve months. Please pick one of those.", 400);
  const topic = oneLine(str(input.topic, "topic"));
  if (!topic) throw new AccessError("Please say what your Zoom is about.", 400);
  if ([...topic].length > TOPIC_MAX) throw new AccessError(`Please keep the topic to ${TOPIC_MAX} characters.`, 400);
  const note = str(input.note ?? "", "note").replace(/\r\n?/g, "\n").replace(/\0/g, "").trim();
  if ([...note].length > NOTE_MAX) throw new AccessError(`Please keep your note to ${NOTE_MAX} characters.`, 400);
  const { date, time } = dayOf(month, input);
  const at = now.getTime();
  tx(db, () => {
    const standing = db.prepare("select status from zoom_hosts where user_id = ? and month = ? and status in ('requested', 'confirmed')").get(me.id, month) as { status: ZoomStatus } | undefined;
    if (standing) throw new AccessError(standing.status === "confirmed" ? `You’re already hosting in ${monthName(month)}.` : `You’ve already asked for ${monthName(month)}. Withdraw that request to change it.`, 409);
    const today = (db.prepare("select count(*) as n from zoom_hosts where user_id = ? and created_at > ?").get(me.id, at - DAY_MS) as { n: number }).n;
    if (today >= ASKS_PER_DAY) throw new AccessError(`You can send ${ASKS_PER_DAY} requests a day. Please try again tomorrow.`, 409, "RATE_LIMITED");
    const id = randomUUID();
    db.prepare("insert into zoom_hosts (id, user_id, month, topic, note, preferred_date, preferred_time, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, me.id, month, topic, note, date, time, at);
    notifyAdmins(db, { kind: "admin.zoom_host", topic: topicOf(id), ...adminZoomMail(appUrl(), nameOf(asked(db, id)!.name), month) }, at);
  });
}

/**
 * Takes back her own request. A pending one simply goes, with the admins' alert if it is still unsent; a confirmed one
 * leaves the calendar, and the admins are told, since they may have added the event.
 */
export function withdrawZoom({ db, actor }: Ctx, input: unknown, now = new Date()): void {
  // Her own row only, whatever her tier or standing is now: stepping down is never refused.
  const me = requireSession(actor);
  if (!isObject(input)) throw bad("request");
  const id = str(input.id, "request", 64);
  const at = now.getTime();
  tx(db, () => {
    const row = asked(db, id);
    if (!row || row.user_id !== me.id) throw gone();
    if (row.status === "withdrawn") return;
    if (row.status === "declined") throw new AccessError("The club has already answered this request. Reload the page to see it.", 409);
    db.prepare("update zoom_hosts set status = 'withdrawn' where id = ?").run(id);
    retireEmails(db, topicOf(id));
    if (row.status !== "confirmed") return;
    logAudit(db, { actor: me.id, kind: "zoom.host_withdrew", subject: { type: "member", id: me.id }, detail: { request: id, month: row.month } });
    notifyAdmins(db, { kind: "admin.zoom_withdrawn", topic: topicOf(id), ...adminZoomWithdrawnMail(appUrl(), nameOf(row.name), { month: row.month, date: row.zoom_date, time: row.zoom_time }) }, at);
  });
}

// ---- The admin's side ----

/** Every request still standing or answered, the soonest month first: from a year back, and any still waiting. Withdrawn ones are gone. */
export function adminZoomHosts({ db, actor }: Ctx, now = new Date()): AdminZoomHost[] {
  requireAdmin(db, actor);
  const current = thisMonth(now);
  return (db.prepare(`${ASKED} where z.status = 'requested' or (z.status in ('confirmed', 'declined') and z.month >= ?)
    order by z.month, z.created_at`).all(shiftMonth(current, -MONTHS_AHEAD)) as Asked[]).map((r) => ({
    id: r.id, userId: r.user_id, name: nameOf(r.name), email: r.email, tier: r.tier, active: r.active === 1,
    month: r.month, past: r.month < current, topic: r.topic, note: r.note,
    preferredDate: r.preferred_date, preferredTime: r.preferred_time, date: r.zoom_date, time: r.zoom_time,
    status: r.status as AdminZoomHost["status"], createdAt: r.created_at,
  }));
}

type Decided = "zoom.confirmed" | "zoom.rescheduled" | "zoom.declined" | "zoom.taken_back";
export type ZoomPlan = { row: Asked; status: "confirmed" | "declined"; date: string | null; time: string | null; kind: Decided | null };

/**
 * What an admin's answer would do, refused as it would be; it writes nothing (Eve's card reads it too). `was` is the
 * status the admin was looking at: if another answer came in since, hers was to something else (a new day for a Zoom
 * that has been taken back would put it on again), so it is refused and she looks again. Left out, the
 * day is the one the member asked for, or a confirmed one's own; `""` or null is no day. `kind` is null when nothing
 * would change.
 */
export function zoomPlan(db: DB, input: unknown, now = new Date()): ZoomPlan {
  if (!isObject(input)) throw bad("request");
  const id = str(input.id, "request", 64);
  const status = oneOf(input.status, ["confirmed", "declined"] as const, "status");
  const was = oneOf(input.was, ["requested", "confirmed", "declined"] as const, "was");
  const row = asked(db, id);
  if (!row) throw gone();
  if (row.status === "withdrawn") throw new AccessError("She has withdrawn this request. Reload the page.", 409);
  if (row.status !== was) throw new AccessError(`This request is now ${row.status}: it was answered since you opened it, so nothing was changed. Reload the page and look again.`, 409);
  if (status === "declined") {
    return { row, status, date: null, time: null, kind: row.status === "declined" ? null : row.status === "confirmed" ? "zoom.taken_back" : "zoom.declined" };
  }
  if (row.month < thisMonth(now)) throw new AccessError(`${monthName(row.month)} has passed, so it can’t be confirmed.`, 409);
  if (row.active !== 1) throw new AccessError("She isn’t a member any more, so this can’t be confirmed. You can decline it.", 409);
  if (row.status === "declined" && db.prepare("select 1 from zoom_hosts where user_id = ? and month = ? and status in ('requested', 'confirmed')").get(row.user_id, row.month)) {
    throw new AccessError(`She has asked for ${monthName(row.month)} again since. Answer her newer request.`, 409);
  }
  // The day she was changing it from, as her page showed it: another admin's newer day is never written over unseen.
  if (row.status === "confirmed" && input.wasDate !== undefined && ((input.wasDate || null) !== row.zoom_date || (input.wasTime || null) !== row.zoom_time)) {
    throw new AccessError("The day of this Zoom was changed since you opened it, so nothing was changed. Reload the page and look again.", 409);
  }
  const held = row.status === "confirmed" ? { date: row.zoom_date, time: row.zoom_time } : { date: row.preferred_date, time: row.preferred_time };
  const set = dayOf(row.month, {
    date: input.date === undefined ? held.date : input.date,
    // A day changed without its time keeps no time of the day before.
    time: input.time === undefined ? (input.date === undefined || input.date === held.date ? held.time : null) : input.time,
  });
  const moved = set.date !== row.zoom_date || set.time !== row.zoom_time;
  // A confirmed Zoom that has been keeps its day; a new answer never names one already gone.
  if (set.date && set.date < zoomToday(now) && (row.status !== "confirmed" || moved)) {
    throw new AccessError(`${dayName(set.date, null)} has passed. Pick a day still ahead, or leave the day open.`, 409);
  }
  return { row, status, ...set, kind: row.status !== "confirmed" ? "zoom.confirmed" : moved ? "zoom.rescheduled" : null };
}

const MAIL = { "zoom.confirmed": zoomConfirmedMail, "zoom.rescheduled": zoomDayMail, "zoom.declined": zoomDeclinedMail, "zoom.taken_back": zoomTakenBackMail };

/**
 * Confirms a request (with the day and time the club settled on, or none yet), changes a confirmed one's day, declines
 * a request or takes back a confirmed one. The member is told of each real change; saving the same again changes
 * nothing. Nothing is written to Cal.
 */
export function decideZoomHost({ db, actor }: Ctx, input: unknown, now = new Date()): void {
  const admin = requireAdmin(db, actor);
  tx(db, () => {
    const { row, status, date, time, kind } = zoomPlan(db, input, now);
    if (!kind) return;
    db.prepare("update zoom_hosts set status = ?, zoom_date = ?, zoom_time = ?, decided_at = ?, decided_by = ? where id = ?").run(status, date, time, now.getTime(), admin.id, row.id);
    logAudit(db, { actor: admin.id, kind, subject: { type: "member", id: row.user_id }, detail: { request: row.id, month: row.month, date, time } });
    retireEmails(db, topicOf(row.id));
    if (row.active !== 1) return;
    notify(db, {
      kind: "zoom.decided", to: row.email, userId: row.user_id, topic: topicOf(row.id),
      ...MAIL[kind](appUrl(), firstName(row.name), { month: row.month, topic: row.topic, date, time }),
    }, now.getTime());
  });
}
