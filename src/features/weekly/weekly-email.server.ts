// Server-only: the Monday email for the weekly Lexicon question (Nataša's spec §11, PLAN.md phase 2; migration 0051).
// Off unless the server setting WEEKLY_EMAIL is "on" (weeklyEmailOn). While it is on, the sweep (startWeeklyEmail, from
// src/server.ts, hourly) queues one outbox mail per week, from 09:00 on Monday in New York (a member not reached that day is reached at a later
// sweep before the week ends), to each
// approved member with a confirmed address who has not answered this week's question, has not switched the email off
// (weekly_email_off, the checkbox on /account) and has not said no to collective email (a newsletter_subscribers row
// with consent 0). The outbox sends it within its caps, and a sweep keeps at most half the hourly cap waiting, so the
// rest of the club's mail is never stuck behind it; its topic 'weekly:<week>' is how a later sweep knows she has had
// this week's, so a restart or a second sweep never sends it twice. No week with no question set sends anything. A mail
// not yet sent goes when it no longer holds: the setting turned off, the question reworded or removed, her answer
// given, her email switched off (retireWeeklyEmail).
import { logAudit } from "@/server/audit-log";
import { weeklyEmailOn } from "@/server/config";
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { appUrl } from "@/server/email";
import { requireMember } from "@/server/guard";
import { emailChoice, emailOnSql, firstName, notify, oneLine, setEmailChoice } from "@/server/notify";
import { outboxCaps } from "@/server/outbox";
import { bad, isObject } from "@/server/validate";
import { mondayOf, type WeeklyEmailSetting } from "./weekly";

type Env = Record<string, string | undefined>;

/** The hour (New York) from which Monday's mail goes out, the Sunday hour after which none is queued (so a mail held by
 * the hourly cap still goes while the week's question takes answers), and how often the sweep looks. */
export const SEND_HOUR = 9;
export const LAST_HOUR = 20;
export const SWEEP_MS = 60 * 60_000;
export const SUBJECT = "This week’s Lexicon question";
export const topicOf = (week: string) => `weekly:${week}`;

/** Whether this week's mail may be queued: from Monday at SEND_HOUR in New York until Sunday at LAST_HOUR there. */
export function inSendWindow(now: Date): boolean {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", hourCycle: "h23" }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  const day = part("weekday"), hour = Number(part("hour"));
  return day === "Mon" ? hour >= SEND_HOUR : day === "Sun" ? hour < LAST_HOUR : true;
}

/** The mail's plain text: the question, its choices when it has them, where to answer and where to stop these. */
export function weeklyText(name: string, question: string, choices: string[]): string {
  const account = `${appUrl()}/account#weekly`;
  return [
    `Hi ${firstName(name)},`,
    "",
    "This week’s Lexicon question:",
    "",
    oneLine(question),
    ...(choices.length ? ["", `Pick one: ${choices.map(oneLine).join(" · ")}`] : []),
    "",
    `Answer it in one tap: ${account}`,
    "",
    "Your answer shows on your profile and in the feed to whoever may see that tab of your lexicon.",
    "",
    `You’re getting this because you’re a member and haven’t answered yet. To stop the Monday email, untick “Email me on Mondays” at ${account}`,
    "",
    "The Women's Collective",
    "",
  ].join("\n");
}

type Recipient = { id: string; email: string; full_name: string };

/** Who is owed the mail, as SQL on `u` ("user") and `p` (profiles): the sweep's rule, and when the checkbox is offered. */
const ELIGIBLE = `p.status = 'approved' and u.emailVerified = 1
  and not exists (select 1 from newsletter_subscribers n where lower(n.email) = lower(u.email) and n.consent = 0)`;

/**
 * Deletes the weekly mails still waiting, of one week or all, to one address or all, inside the caller's transaction,
 * so a mail that no longer holds is never sent. One being sent right now is left to settle: the provider call can't be
 * taken back, and its row stays the week's record, so the next sweep never sends her a second. Returns how many went.
 */
export function retireWeeklyEmail(db: DB, { week, recipient }: { week?: string; recipient?: string } = {}): number {
  return Number(db.prepare(
    `delete from outbox where kind = 'email' and status = 'pending'
       and ${week ? "topic = ?" : "topic glob 'weekly:*'"} and (? is null or recipient = lower(trim(?)))`,
  ).run(...(week ? [topicOf(week)] : []), recipient ?? null, recipient ?? null).changes);
}

/** Her address as the outbox stores it. */
const addressOf = (db: DB, id: string) => (db.prepare(`select email from "user" where id = ?`).get(id) as { email: string } | undefined)?.email;
export const retireHerWeeklyEmail = (db: DB, id: string, week?: string) => {
  const recipient = addressOf(db, id);
  return recipient ? retireWeeklyEmail(db, { week, recipient }) : 0;
};

/**
 * Queues this week's mail to every member owed it and returns how many were queued: 0 when the setting is off, outside
 * the week's window (before Monday 09:00 or from Sunday 20:00), or with no question set. A mail of an earlier
 * week still waiting goes first: its question no longer takes answers. One audit_log row (the week and the count) records a sweep that queued any.
 */
export function sweepWeeklyEmail(db: DB, now = new Date(), env: Env = process.env): number {
  if (!weeklyEmailOn(env)) {
    tx(db, () => retireWeeklyEmail(db));
    return 0;
  }
  const week = mondayOf(now);
  tx(db, () => db.prepare("delete from outbox where kind = 'email' and status = 'pending' and topic glob 'weekly:*' and topic <> ?").run(topicOf(week)));
  if (!inSendWindow(now)) return 0;
  const q = db.prepare("select question, choices from weekly_questions where week = ?").get(week) as { question: string; choices: string } | undefined;
  if (!q) return 0;
  let choices: string[] = [];
  try {
    const list: unknown = JSON.parse(q.choices);
    if (Array.isArray(list)) choices = list.filter((c): c is string => typeof c === "string");
  } catch { /* none */ }
  const topic = topicOf(week);
  return tx(db, () => {
    const waiting = (db.prepare("select count(*) as n from outbox where topic glob 'weekly:*' and status in ('pending', 'sending')").get() as { n: number }).n;
    const room = Math.max(0, Math.ceil(outboxCaps(env).perHour / 2) - waiting);
    if (!room) return 0;
    // Her Community choice on Account → Notifications too (TWCN-19), read from the same default table as notify().
    const community = emailOnSql("u.id", "community");
    const owed = db.prepare(
      `select u.id, lower(u.email) as email, p.full_name
       from "user" u join profiles p on p.id = u.id
       where ${ELIGIBLE}
         and not exists (select 1 from weekly_answers w where w.week = ? and w.user_id = u.id)
         and not exists (select 1 from weekly_email_off o where o.user_id = u.id)
         and ${community.sql}
         and not exists (select 1 from outbox x where x.topic = ? and x.recipient = lower(u.email))
       order by u.id limit ?`,
    ).all(week, ...community.params, topic, room) as Recipient[];
    const at = now.getTime();
    for (const r of owed) notify(db, { kind: "community.weekly_question", to: r.email, userId: r.id, subject: SUBJECT, text: weeklyText(r.full_name ?? "", q.question, choices), topic }, at);
    if (owed.length) logAudit(db, { actor: null, kind: "weekly.email.queued", detail: { week, mails: owed.length } });
    return owed.length;
  });
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Runs the sweep now and every SWEEP_MS in this process (src/server.ts); never keeps it alive. Twice does nothing. */
export function startWeeklyEmail(db: DB): void {
  if (timer) return;
  const run = () => {
    try {
      sweepWeeklyEmail(db);
    } catch (error) {
      console.error("[weekly-email] failed:", (error as Error | null)?.name ?? "error");
    }
  };
  timer = setInterval(run, SWEEP_MS);
  timer.unref();
  run();
}

/** For tests. */
export function stopWeeklyEmail(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

// ---------- Her setting ----------

export function weeklyEmailSetting({ db, actor }: Ctx): WeeklyEmailSetting {
  const me = requireMember(db, actor);
  const eligible = !!db.prepare(`select 1 from "user" u join profiles p on p.id = u.id where u.id = ? and ${ELIGIBLE}`).get(me.id);
  // On only while neither this switch nor her Community choice on Account → Notifications (or its unsubscribe link) says no.
  const off = !!db.prepare("select 1 from weekly_email_off where user_id = ?").get(me.id) || emailChoice(db, me.id, "community") === "off";
  return { offered: weeklyEmailOn() && eligible, on: !off };
}

/** Switches her Monday email on or off (`{ on: boolean }`); returns the setting as it now stands. */
export function setWeeklyEmail(c: Ctx, input: unknown): WeeklyEmailSetting {
  const me = requireMember(c.db, c.actor);
  if (!isObject(input) || typeof input.on !== "boolean") throw bad("on");
  if (input.on) tx(c.db, () => {
    c.db.prepare("delete from weekly_email_off where user_id = ?").run(me.id);
    // Ticking it again undoes a Community "No email" too: the box says what she gets.
    if (emailChoice(c.db, me.id, "community") === "off") setEmailChoice(c.db, me.id, "community", null);
  });
  else tx(c.db, () => {
    c.db.prepare("insert into weekly_email_off (user_id) values (?) on conflict(user_id) do nothing").run(me.id);
    retireHerWeeklyEmail(c.db, me.id);
  });
  return weeklyEmailSetting(c);
}
