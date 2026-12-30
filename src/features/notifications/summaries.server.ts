// Server-only: the scheduled side of the notifications (TWCN-19, PR 3; docs/agents/notifications.md), all only while
// NOTIFY_NEW is "on". One sweep, hourly in this process (src/server.ts), does each part once it is 09:00 in New York:
// the day-before event reminders, the Monday look at new members and events in each constellation, each member's daily
// summary (and Monday's weekly one) of what she chose to get that way, and the admins' morning summary. Each part
// fails alone and logs one line; nothing is sent twice for a day, a week or an event.
import { tx, type DB } from "@/server/db";
import { appUrl } from "@/server/config";
import { logAudit } from "@/server/audit-log";
import { emailChoice, firstName, newNotificationsOn, notify, notifyAdmins, notifySummary } from "@/server/notify";
import { unsubscribeLine } from "@/server/unsubscribe";
import { conOf } from "@/features/directory/people";
import { CONSTELLATIONS, type ConId } from "@/features/directory/constellations";
import { eventsTomorrow, upcomingListed } from "@/features/cal/cal.server";
import { readsDirectory } from "@/server/entitlements";
import { isGroup, type Group } from "./catalogue";
import { tellMissingCards } from "./missing-card.server";
import { adminSummaryMail, newEventMail, newMemberMail, reminderMail, summaryMail, type Waiting } from "./texts";

type Env = Record<string, string | undefined>;
const DAY_MS = 86_400_000;
/** Each part runs from this hour in New York. */
export const SEND_HOUR = 9;
/** A reminder's record of having been sent is kept this long. */
const REMINDERS_KEPT_DAYS = 30;

/** The day in New York (YYYY-MM-DD), its hour and whether it is a Monday. */
export function newYork(now: Date): { day: string; hour: number; monday: boolean } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short",
  }).formatToParts(now).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), monday: parts.weekday === "Mon" };
}

/**
 * 09:00 in New York on `now`'s day (`now` itself before that): a summary is the morning's, so one sent late, after a
 * restart or a slow hour, still holds only what was waiting then, and what comes in later waits for the next one.
 */
export function morningOf(now: Date): Date {
  const [hour, minute] = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(now).filter((p) => p.type === "hour" || p.type === "minute").map((p) => Number(p.value)) as [number, number];
  const since = (hour - SEND_HOUR) * 60 + minute;
  return since <= 0 ? now : new Date(Math.floor(now.getTime() / 60_000) * 60_000 - since * 60_000);
}

/** The members a notice may go to by address: approved and confirmed, with a name to greet. */
type Member = { id: string; email: string; full_name: string | null; neighborhood: string | null };
const members = (db: DB) => db.prepare(`select u.id, lower(u.email) as email, p.full_name, p.neighborhood from "user" u join profiles p on p.id = u.id
  where p.status = 'approved' and u.emailVerified = 1`).all() as Member[];

/**
 * Day-before reminders: each member Going to an event that starts tomorrow, once per event. Stored under the event's own
 * topic, so a cancel, a move or her Can't go takes back one still waiting (cal.server.ts `moveTopic`).
 */
export async function sendReminders(db: DB, now: Date): Promise<number> {
  // Old records go first, so a quiet calendar or a Cal outage never keeps them past their days.
  db.prepare("delete from event_reminders where sent_at < ?").run(now.getTime() - REMINDERS_KEPT_DAYS * DAY_MS);
  const events = await eventsTomorrow(db, now.getTime());
  if (!events.length) return 0;
  const byEmail = new Map(members(db).map((m) => [m.email, m]));
  let sent = 0;
  for (const e of events) {
    for (const email of e.going) {
      const m = byEmail.get(email);
      if (!m) continue;
      sent += tx(db, () => {
        if (db.prepare("select 1 from event_reminders where event_uid = ? and user_id = ?").get(e.uid, m.id)) return 0;
        db.prepare("insert into event_reminders (event_uid, user_id, sent_at) values (?, ?, ?)").run(e.uid, m.id, now.getTime());
        notify(db, { kind: "event.reminder", to: m.email, userId: m.id, topic: `event:${e.uid}`, ...reminderMail(appUrl(), firstName(m.full_name ?? ""), e) }, now.getTime());
        return 1;
      });
    }
  }
  return sent;
}

const conNameOf = (id: ConId) => CONSTELLATIONS.find((c) => c.id === id)!.name;
const conIdOf = (name: string) => CONSTELLATIONS.find((c) => c.name === name)?.id;

/**
 * Monday's look back over the week: each listed member welcomed in it, and each members' event created or published in
 * it, told to the members of the same constellation (to her bell, and by default to her weekly summary). Once a week:
 * the week's row in the admins' log (`notify.community_week`) says it was done.
 */
export async function announceWeek(db: DB, now: Date, week: string): Promise<number> {
  if (db.prepare("select 1 from audit_log where kind = 'notify.community_week' and json_extract(detail, '$.week') = ?").get(week)) return 0;
  // From where the last week's look stopped (so a week of 169 hours, as the clocks fall back, leaves no gap), else a week.
  const last = db.prepare("select json_extract(detail, '$.until') as until from audit_log where kind = 'notify.community_week' order by at desc, id desc limit 1").get() as { until: number | null } | undefined;
  const since = typeof last?.until === "number" && last.until < now.getTime() ? last.until : now.getTime() - 7 * DAY_MS;
  const [from, to] = [new Date(since).toISOString(), now.toISOString()];
  const joined = db.prepare(`select distinct p.id, p.full_name, p.neighborhood from admin_actions a
    left join applications ap on ap.id = a.application_id
    join profiles p on p.id = coalesce(a.member_id, ap.user_id)
    where a.action = 'approved' and a.created_at > ? and a.created_at <= ? and p.status = 'approved' and p.directory_visible = 1 and p.catalogue_number is not null`)
    .all(from, to) as { id: string; full_name: string | null; neighborhood: string | null }[];
  const uids = new Set((db.prepare(`select distinct subject_id as uid from audit_log
    where kind in ('event.created', 'event.published', 'event.members_only') and subject_type = 'event' and at > ? and at <= ?`)
    .all(from, to) as { uid: string }[]).map((r) => r.uid));
  const events = (await upcomingListed(db, uids, now.getTime())).filter((e) => e.constellation);
  let told = 0;
  // Stored as this morning's, so the weekly summary the same sweep sends holds them.
  const at = morningOf(now).getTime();
  tx(db, () => {
    for (const m of members(db)) {
      const con = m.neighborhood ? conOf(m.neighborhood) : undefined;
      if (!con) continue;
      const first = firstName(m.full_name ?? "");
      // New members' names only to one who may read the directory.
      for (const j of readsDirectory(db, { id: m.id, email: m.email }) ? joined : []) {
        if (j.id === m.id || !j.neighborhood || conOf(j.neighborhood) !== con || !j.full_name) continue;
        if (notify(db, { kind: "community.new_member", topic: `new-member:${j.id}`, to: m.email, userId: m.id, person: j.full_name, constellation: con, ...newMemberMail(appUrl(), first, j.full_name, conNameOf(con)) }, at)) told++;
      }
      for (const e of events) {
        if (conIdOf(e.constellation!) !== con) continue;
        if (notify(db, { kind: "community.new_event", to: m.email, userId: m.id, constellation: con, ...newEventMail(appUrl(), first, e, e.constellation!) }, at)) told++;
      }
    }
    logAudit(db, { actor: null, kind: "notify.community_week", detail: { week, until: now.getTime(), members: joined.length, events: events.length, told } });
  });
  return told;
}

/**
 * Each member's summary for the period (`daily` each day, `weekly` on Mondays): what she chose to get that way, in one
 * email with each group's one-click line, then deleted. Once per period: its outbox topic says it went. An account
 * that is no longer in has hers deleted unsent.
 */
export function sendSummaries(db: DB, mode: "daily" | "weekly", period: string, now: Date): number {
  const topic = `summary:${mode}:${period}`;
  const until = morningOf(now).getTime();
  const who = db.prepare(`select distinct d.user_id as id, lower(u.email) as email, p.full_name, p.status,
      exists (select 1 from user_roles r where r.user_id = u.id and r.role = 'admin') as admin
    from notification_digest d join "user" u on u.id = d.user_id left join profiles p on p.id = u.id
    where d.mode = ? and d.created_at <= ?`).all(mode, until) as { id: string; email: string; full_name: string | null; status: string | null; admin: number }[];
  let sent = 0;
  for (const w of who) {
    tx(db, () => {
      const items = db.prepare("select id, grp, subject, body from notification_digest where user_id = ? and mode = ? and created_at <= ? order by created_at, id")
        .all(w.id, mode, until) as { id: number; grp: string; subject: string; body: string }[];
      const drop = () => db.prepare(`delete from notification_digest where id in (${items.map(() => "?").join(",")})`).run(...items.map((i) => i.id));
      if (w.status !== "approved" && !w.admin) return drop();
      if (db.prepare("select 1 from outbox where topic = ? and recipient = ?").get(topic, w.email)) return;
      // Her choice as it is now: a group whose email she turned off since (in settings or by one click) sends nothing.
      const groups = [...new Set(items.map((i) => i.grp))].filter(isGroup).filter((g) => emailChoice(db, w.id, g) !== "off") as Group[];
      const kept = items.filter((i) => (groups as string[]).includes(i.grp));
      if (!kept.length) return drop();
      const mail = summaryMail(appUrl(), firstName(w.full_name ?? ""), mode, kept.map((i) => ({ subject: i.subject, text: i.body })), groups.map((g) => unsubscribeLine(w.id, g)));
      notifySummary(db, { to: w.email, ...mail, topic }, { userId: w.id, groups }, now.getTime());
      drop();
      sent++;
    });
  }
  return sent;
}

/** What waits on the admins this morning: what came in after 09:00 is tomorrow's. */
export function waiting(db: DB, now: Date): Waiting {
  const until = morningOf(now).getTime();
  // From yesterday's 09:00, not 24 hours ago: the day the clocks go back is 25 hours long.
  const [day, iso] = [morningOf(new Date(until - DAY_MS / 2)).getTime(), new Date(until).toISOString()];
  return db.prepare(`select
    (select count(*) from applications where status = 'pending' and closed_as is null and created_at <= :iso) as applications,
    (select count(*) from member_reviews r join profiles p on p.id = r.member_id where r.status = 'new' and r.created_at <= :iso) as reviews,
    (select count(*) from inbox_messages where status = 'new' and created_at <= :iso) as inbox,
    (select count(*) from headshot_bookings where status = 'requested' and created_at <= :iso) as bookings,
    (select count(*) from zoom_hosts where status = 'requested' and created_at <= :until) as zoom,
    (select count(*) from outbox where status in ('failed', 'capped') and updated_at > :day and updated_at <= :until) as failedMail,
    (select count(*) from billing_jobs where status = 'failed' and updated_at > :day and updated_at <= :until) as failedJobs`).get({ day, until, iso }) as Waiting;
}

/** The admins' morning summary, only when something waits; once a day (its outbox topic). */
export function sendAdminSummary(db: DB, day: string, now: Date): boolean {
  const topic = `admin-summary:${day}`;
  if (db.prepare("select 1 from outbox where topic = ?").get(topic)) return false;
  const w = waiting(db, now);
  if (!Object.values(w).some((n) => n > 0)) return false;
  return tx(db, () => notifyAdmins(db, { kind: "admin.summary", ...adminSummaryMail(appUrl(), w), topic }, now.getTime()));
}

/** When Monday's summaries stop waiting for the week's news, New York time. */
const WEEK_HOUR = 15;

/** One run: each part once it is SEND_HOUR in New York; nothing while NOTIFY_NEW is off. */
export async function sweepNotifications(db: DB, now = new Date(), env: Env = process.env): Promise<void> {
  if (!newNotificationsOn(env)) return;
  const ny = newYork(now);
  if (ny.hour < SEND_HOUR) return;
  const part = async (name: string, run: () => unknown): Promise<boolean> => {
    try {
      await run();
      return true;
    } catch (error) {
      console.error(`[notify] ${name} failed:`, (error as Error | null)?.name ?? "error");
      return false;
    }
  };
  await part("reminders", () => sendReminders(db, now));
  // The week's news goes in the weekly summary, so a look back that failed (Cal down) holds the summary for the next
  // hour's try; from WEEK_HOUR on it goes without.
  const looked = !ny.monday || await part("community week", () => announceWeek(db, now, ny.day));
  await part("daily summaries", () => sendSummaries(db, "daily", ny.day, now));
  if (ny.monday && (looked || ny.hour >= WEEK_HOUR)) await part("weekly summaries", () => sendSummaries(db, "weekly", ny.day, now));
  await part("missing cards", () => tellMissingCards(db, now, env));
  await part("admin summary", () => sendAdminSummary(db, ny.day, now));
}

let timer: ReturnType<typeof setInterval> | null = null;
const SWEEP_MS = 60 * 60_000;

/** Runs the sweep now and hourly in this process (src/server.ts); never keeps it alive. Twice does nothing. */
export function startNotificationSweep(db: DB): void {
  if (timer) return;
  const run = () => void sweepNotifications(db);
  timer = setInterval(run, SWEEP_MS);
  timer.unref();
  run();
}

/** For tests. */
export function stopNotificationSweep(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
