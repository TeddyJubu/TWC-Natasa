// Server-only: the "Today" brief, one read for Eve's opening panel and for her own `get_today_brief`: what waits on the
// admin, what is on the club's calendar in the next seven New York days, and what went wrong. Every list is built from
// the reads the admin pages already use (the lists behind Home's counts, the events list, the billing and outbox
// figures), capped at five with how many more there are and the page that holds the rest.
//
// What it never holds: a note, a message's words, a phone number, an address (street or email) or a token. A name, a
// record's id and a few fixed words are all a line says, so what a member wrote can't reach a button's message or a card.
// A source that can't be read (Cal is a network call, given a few seconds) leaves its part out with a plain line, and
// never fails or slows the other parts.
import type { Ctx } from "@/server/context.server";
import { requireAdmin } from "@/server/guard";
import * as admin from "@/features/admin/admin.server";
import { isWaiting, waitedFor } from "@/features/admin/format";
import { paymentsOf, runningOf } from "@/features/admin/home/home.server";
import { failedBillingJobs, type FailedJob } from "@/features/billing/jobs.server";
import * as cal from "@/features/cal/cal.server";
import { dayKey, formatTime } from "@/features/cal/time";
import { INBOX_KINDS } from "@/features/contact/inbox-kinds";
import { adminReviews } from "@/features/member-links/member-links.server";
import { adminZoomHosts } from "@/features/zoom/zoom.server";
import { monthName } from "@/features/zoom/zoom";
import { PEOPLE_LISTS } from "./ops/people-lists.server";
import { BRIEF_DAYS, BRIEF_SHOWN, type BriefEvent, type BriefList, type BriefWaiting, type BriefWrong, type TodayBrief, type WaitingKind } from "./today";

const NEW_YORK = "America/New_York";
/** How long Cal gets before "Coming up" is left out: the brief opens with the chat, so it can't wait on a slow calendar. */
export const CAL_WAIT_MS = 4_000;
/** The calendar's page, and how many pages one brief reads at most (a week is rarely more than one). */
const CAL_PAGE = 100;
const CAL_PAGES = 3;
/** A billing job that gave up stays in the brief this long; older ones are in Activity. */
const FAILED_JOB_DAYS = 14;
const DAY_MS = 24 * 60 * 60_000;

/** A name or title as one short line: no line breaks or control characters, so it reads as one thing and can't shape a message. */
const tidy = (text: unknown, max: number, empty: string): string => {
  const line = (typeof text === "string" ? text : "").replace(/[\p{Cc}\u2028\u2029]/gu, " ").replace(/\s+/g, " ").trim();
  if (!line) return empty;
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};
const NAME_MAX = 60;
const person = (text: unknown) => tidy(text, NAME_MAX, "Someone");

/** The tables keep two spellings of UTC ("2026-12-20T10:00:00.000Z" and "2026-12-20 10:00:00"); both read as the instant they are. */
function instant(at: string | number): number {
  if (typeof at === "number") return at;
  return Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d)?$/.test(at) ? `${at.replace(" ", "T")}Z` : at);
}
/** Whole New York days between two instants. */
function daysBetween(then: number, now: number): number {
  const key = (ms: number) => dayKey(new Date(ms).toISOString(), NEW_YORK);
  const day = (k: string) => Date.parse(`${k}T00:00:00Z`);
  return Math.round((day(key(now)) - day(key(then))) / DAY_MS);
}
/** "Tue, Dec 29" for a calendar date (YYYY-MM-DD), whatever zone the server is in. */
const dayShort = (day: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(Date.parse(`${day}T12:00:00Z`));
const addDays = (key: string, days: number) => new Date(Date.parse(`${key}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** Runs `read`, or says in the log (its error's name only) that it couldn't and gives back what the caller leaves out. */
function attempt<T>(what: string, read: () => T, fallback: T): T {
  try {
    return read();
  } catch (error) {
    console.error(`[eve] brief: ${what} couldn't be read:`, (error as Error)?.name ?? "Error");
    return fallback;
  }
}

/** Waits at most `ms` for `work`, then gives up on it (the call carries on unseen). */
function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const cap = <T>(all: T[], rest: string, problem?: string): BriefList<T> => ({
  items: all.slice(0, BRIEF_SHOWN), more: Math.max(all.length - BRIEF_SHOWN, 0), rest, ...(problem ? { problem } : {}),
});
const said = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] ?? "");

// ---------- Waiting ----------

type Line = BriefWaiting & { at: number };
/** What each source gives: the words of a line and when it came. */
type Raw = Pick<BriefWaiting, "id" | "name" | "what" | "noun" | "note"> & { at: string | number };
const PAGES: Record<WaitingKind, string> = { applications: "/admin/applications", inbox: "/admin/inbox", reviews: "/admin/reviews", bookings: "/admin/bookings", zoom: "/admin/zoom" };
const SOURCES: Record<WaitingKind, string> = {
  applications: "Applications", inbox: "Messages", reviews: "Member reviews", bookings: "Headshot requests", zoom: "Zoom host requests",
};

function waitingOf(c: Ctx, now: number): BriefList<BriefWaiting> {
  const unread: string[] = [];
  const read = (kind: WaitingKind, lines: () => Raw[]): Line[] => {
    const rows = attempt(SOURCES[kind], lines, null);
    if (!rows) { unread.push(SOURCES[kind]); return []; }
    return rows.map(({ at, ...row }) => {
      const when = instant(at);
      return { ...row, kind, page: PAGES[kind], at: when, waited: waitedFor(daysBetween(when, now)) };
    });
  };
  const lines: Line[] = [
    ...read("applications", () => admin.adminApplications(c).filter(isWaiting).map((a) => ({
      id: a.id, name: person(a.full_name), what: "Application", noun: "application", note: "", at: a.created_at,
    }))),
    ...read("inbox", () => admin.adminInbox(c).filter((m) => m.status === "new").map((m) => {
      const kind = Object.hasOwn(INBOX_KINDS, m.kind) ? INBOX_KINDS[m.kind] : null;
      return { id: m.id, name: person(m.name), what: kind?.title ?? "Message", noun: (kind?.title ?? "message").toLowerCase(), note: "", at: m.created_at };
    })),
    ...read("reviews", () => adminReviews(c).map((r) => ({
      id: r.id, name: person(r.full_name), what: "Member review", noun: "member review", note: "", at: r.created_at,
    }))),
    ...read("bookings", () => {
      const name = c.db.prepare("select full_name from profiles where id = ?");
      return admin.adminBookings(c).filter((b) => b.status === "requested").map((b) => ({
        id: b.id, name: person((name.get(b.user_id) as { full_name: string | null } | undefined)?.full_name), what: "Headshot request", noun: "headshot request",
        note: `for ${dayShort(b.preferred_date)}`, at: b.created_at,
      }));
    }),
    ...read("zoom", () => adminZoomHosts(c, new Date(now)).filter((z) => z.status === "requested").map((z) => ({
      id: z.id, name: person(z.name), what: "Zoom host", noun: "Zoom host request", note: `for ${monthName(z.month)}`, at: z.createdAt,
    }))),
  ];
  // Longest first; the record's id settles two that came at once.
  lines.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const problem = unread.length ? `${said(unread)} couldn’t be read just now.` : undefined;
  return cap(lines.map(({ at: _at, ...line }) => line), "/admin", problem);
}

// ---------- Coming up ----------

/** The club's events from today through the sixth day after it, New York days, in the order they start. */
async function comingOf(c: Ctx, now: number): Promise<BriefList<BriefEvent>> {
  const today = dayKey(new Date(now).toISOString(), NEW_YORK);
  const until = addDays(today, BRIEF_DAYS);
  const found: BriefEvent[] = [];
  try {
    await within((async () => {
      for (let page = 0, skip = 0; page < CAL_PAGES; page++) {
        const { events, total } = await cal.adminEvents(c, { tab: "upcoming", skip, take: CAL_PAGE });
        for (const e of events) {
          const day = dayKey(e.startTime, NEW_YORK);
          if (day >= until) return; // the list is in the order they start: everything after this is later
          // A draft isn't the club's yet, and a cancelled event is off.
          if (e.status === "CANCELLED" || e.visibility === "draft") continue;
          found.push({
            uid: e.uid, title: tidy(e.title, 80, "An event"), going: e.rsvp ? null : e.goingCount ?? 0, page: `/admin/events/${encodeURIComponent(e.uid)}`,
            day: day <= today ? "Today" : day === addDays(today, 1) ? "Tomorrow" : new Intl.DateTimeFormat("en-US", { timeZone: NEW_YORK, weekday: "short", month: "short", day: "numeric" }).format(Date.parse(e.startTime)),
            time: formatTime({ iso: e.startTime, timeZone: NEW_YORK, locale: "en-US" }),
          });
        }
        skip += events.length;
        if (!events.length || skip >= total) return;
      }
    })(), CAL_WAIT_MS);
  } catch (error) {
    console.error("[eve] brief: events couldn't be read:", (error as Error)?.name ?? "Error");
    return cap([], "/admin/events", "Events couldn’t be read just now.");
  }
  return cap(found, "/admin/events");
}

// ---------- Went wrong ----------

/** What a billing job was for, as the member's own thing that couldn't be finished. */
const JOB: Record<FailedJob["kind"], string> = {
  start_subscription: "membership couldn’t be started", sync_subscription: "membership couldn’t be synced with Stripe",
  refund: "refund couldn’t be finished", cancel_now: "membership couldn’t be ended",
};

function wrongOf(c: Ctx, now: number): BriefList<BriefWrong> {
  const unread: string[] = [];
  const lines: BriefWrong[] = [];
  const failedEmails = attempt("emails", () => runningOf(c.db, now).outbox.failedDay, null);
  if (failedEmails === null) unread.push("Emails");
  else if (failedEmails > 0) lines.push({ text: `${failedEmails === 1 ? "1 email" : `${failedEmails} emails`} couldn’t be delivered in the last day`, page: `/admin/activity?q=${encodeURIComponent("gave up sending")}` });

  const jobs = attempt("billing jobs", () => failedBillingJobs(c), null);
  if (jobs === null) unread.push("Billing jobs");
  else for (const j of jobs) {
    if (instant(j.failed_at) < now - FAILED_JOB_DAYS * DAY_MS) continue;
    lines.push({ text: `${j.full_name ? `${person(j.full_name)}’s` : "A member’s"} ${JOB[j.kind] ?? "billing job couldn’t be finished"}`, page: "/admin/members" });
  }

  // The count is cheap; the standings behind the names are not, so they are read only when someone is past due.
  const pastDue = attempt("payments", () => { const p = paymentsOf(c.db, now); return p.on ? p.pastDue : 0; }, null);
  if (pastDue === null) unread.push("Payments");
  else if (pastDue > 0) {
    const members = attempt("past due members", () => PEOPLE_LISTS.list_member_standings!.run(c, { pastDue: true }) as { full_name: string }[], null);
    if (members === null) unread.push("Members past due");
    else for (const m of members) lines.push({ text: `${person(m.full_name)}’s payment is overdue`, page: "/admin/members" });
  }
  return cap(lines, "/admin/activity", unread.length ? `${said(unread)} couldn’t be read just now.` : undefined);
}

/**
 * The brief. `now` is for tests. The calendar is asked first and the rest read while it answers, so a slow Cal costs the
 * time it takes, never more than `CAL_WAIT_MS`.
 */
export async function todayBrief(c: Ctx, now = Date.now()): Promise<TodayBrief> {
  requireAdmin(c.db, c.actor);
  const coming = comingOf(c, now);
  const waiting = attempt("what waits", () => waitingOf(c, now), cap<BriefWaiting>([], "/admin", "What’s waiting couldn’t be read just now."));
  const wrong = attempt("what went wrong", () => wrongOf(c, now), cap<BriefWrong>([], "/admin/activity", "What went wrong couldn’t be read just now."));
  return { waiting, coming: await coming, wrong };
}
