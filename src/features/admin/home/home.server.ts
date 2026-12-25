// Server-only: what /admin shows beyond the lists that wait on a decision. One read, counted in SQL from tables the site
// already keeps; nothing here is a person's private word (the only names are the Monday Highlight picks, which are public).
import { requireAdmin } from "@/server/guard";
import type { Ctx } from "@/server/context.server";
import type { DB } from "@/server/db";
import { gmailConfig } from "@/server/gmail";
import { outboxHealth } from "@/server/outbox";
import { paymentsEnabled } from "@/server/stripe.server";
import { LIVE } from "@/features/billing/sync.server";
import { monthKey, shiftMonth } from "@/features/cal/time";
import { CONSTELLATIONS } from "@/features/directory/constellations";
import { conOf } from "@/features/directory/people";
import { gmailState } from "@/features/mail/sync.server";
import { addWeeks, mondayOf } from "@/features/weekly/weekly";
import { MONTH_DAYS, WEEK_DAYS, type AdminHome, type HomeCommunity, type HomeCounts, type HomeMembers, type HomePayments, type HomeRunning } from "./home";

const CLUB_ZONE = "America/New_York";
const DAY_MS = 24 * 60 * 60_000;
const GROWTH_MONTHS = 12;

const count = (db: DB, sql: string, ...args: (string | number)[]) => Number((db.prepare(sql).get(...args) as { n: number | null }).n ?? 0);
/** The tables keep text times in two spellings, UTC both; julianday() reads either. */
const SINCE = "julianday(?)";

/** One for every row: building a formatter for each is what would make this read slow in a club of thousands. */
const NEW_YORK_MONTH = new Intl.DateTimeFormat("en-CA", { timeZone: CLUB_ZONE, year: "numeric", month: "2-digit" });
/** The month someone joined, in New York; a record from the old site holds a date alone, which has no hour to shift. "" for no date. */
function monthOf(since: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(since)) return since.slice(0, 7);
  const at = Date.parse(since);
  return Number.isNaN(at) ? "" : NEW_YORK_MONTH.format(at);
}

function membersOf(db: DB, now: number): HomeMembers {
  const rows = db.prepare("select member_since, neighborhood, tier, founding_cohort from profiles where status = 'approved'").all() as
    { member_since: string | null; neighborhood: string | null; tier: string; founding_cohort: string | null }[];
  const thisMonth = monthKey(new Date(now).toISOString(), CLUB_ZONE);
  const months = Array.from({ length: GROWTH_MONTHS }, (_, i) => shiftMonth(thisMonth, i + 1 - GROWTH_MONTHS));
  const joined = new Map(months.map((m) => [m, 0]));
  const cons = new Map(CONSTELLATIONS.map((c) => [c.id, 0]));
  const tiers = { guest: 0, member: 0, business: 0, nonprofit: 0 };
  let before = 0, joined30 = 0, elsewhere = 0;
  for (const p of rows) {
    const month = p.member_since ? monthOf(p.member_since) : "";
    if (joined.has(month)) joined.set(month, joined.get(month)! + 1);
    else if (month < months[0]!) before++; // no date on file, too: she was here before we started counting
    if (p.member_since && Date.parse(p.member_since) > now - MONTH_DAYS * DAY_MS) joined30++;
    const con = p.neighborhood ? conOf(p.neighborhood) : undefined;
    if (con) cons.set(con, cons.get(con)! + 1); else elsewhere++;
    if (Object.hasOwn(tiers, p.tier)) tiers[p.tier as keyof typeof tiers]++;
  }
  let total = before;
  return {
    approved: rows.length, joined30,
    notSignedUp: count(db, "select count(*) as n from legacy_members where user_id is null"),
    growth: months.map((month) => ({ month, joined: joined.get(month)!, total: (total += joined.get(month)!) })),
    constellations: [...cons].map(([id, members]) => ({ id, members })), elsewhere, tiers,
    // Every seat taken, whoever holds it: the rule that refuses the 51st (standing.server.ts) counts the same way.
    founding: {
      nb50: count(db, "select count(*) as n from profiles where founding_cohort = 'nb50'"),
      wq12: count(db, "select count(*) as n from profiles where founding_cohort = 'wq12'"),
    },
  };
}

export function paymentsOf(db: DB, now: number): HomePayments {
  if (!paymentsEnabled()) return { on: false };
  const month = now - MONTH_DAYS * DAY_MS;
  return {
    on: true,
    live: count(db, `select count(distinct user_id) as n from subscriptions where status in (${LIVE.map(() => "?").join(", ")})`, ...LIVE),
    received30Cents: count(db, "select sum(latest_paid_cents) as n from subscriptions where latest_paid_at > ? and latest_paid_at <= ?", month, now),
    renewals30: count(db, "select count(*) as n from subscriptions where status in ('trialing', 'active') and cancel_at is null and current_period_end > ? and current_period_end <= ?", now, now + MONTH_DAYS * DAY_MS),
    pastDue: count(db, "select count(*) as n from subscriptions where status = 'past_due'"),
  };
}

function communityOf(db: DB, now: number): HomeCommunity {
  const monday = mondayOf(new Date(now)), next = addWeeks(monday, 1);
  const since = new Date(now - WEEK_DAYS * DAY_MS).toISOString();
  const lately = (table: string, at = "created_at", also = "") => count(db, `select count(*) as n from ${table} where julianday(${at}) > ${SINCE}${also}`, since);
  const pick = (week: string) => ({
    week,
    name: (db.prepare("select p.full_name as name from monday_highlights h join profiles p on p.id = h.member_id where h.week = ?").get(week) as { name: string } | undefined)?.name ?? null,
  });
  const question = db.prepare(`select q.week, q.question, (select count(*) from weekly_answers a where a.week = q.week) as answers
    from weekly_questions q where q.week = ?`).get(monday) as HomeCommunity["question"] | undefined;
  return {
    question: question ? { ...question } : null, highlights: [pick(monday), pick(next)],
    posts: lately("feed_posts"), replies: lately("feed_replies"), roomMessages: lately("room_messages"),
    guestbookNotes: lately("guestbook_notes"), introductions: lately("referrals"), newsletter: lately("newsletter_subscribers", "subscribed_at"),
  };
}

/** As the Mail page reads it (mail.server.ts): connected only with the account the settings name, and not refused by Google. */
function gmailOf(db: DB): HomeRunning["gmail"] {
  const config = gmailConfig(), state = gmailState(db);
  if (!config) return "off";
  return state && state.sync_error !== "disconnected" && state.account === config.account ? "connected" : "disconnected";
}

export function runningOf(db: DB, now: number): HomeRunning {
  const by = Object.fromEntries((db.prepare("select status, count(*) as n from automations group by status").all() as { status: string; n: number }[]).map((r) => [r.status, r.n]));
  return {
    outbox: {
      waiting: count(db, "select count(*) as n from outbox where status in ('pending', 'sending', 'queued', 'posting', 'erase_queued', 'erasing')"),
      // As the status check counts them: an address that refuses our mail is about that address (outboxHealth).
      failedDay: count(db, "select count(*) as n from outbox where status = 'failed' and last_error is not 'suppressed' and updated_at > ?", now - DAY_MS),
      stuck: outboxHealth(db, now) === "stuck",
    },
    automations: {
      on: by.on ?? 0, draft: by.draft ?? 0, off: by.off ?? 0,
      emails7: count(db, "select count(*) as n from outbox where topic glob 'automation:*' and created_at > ?", now - WEEK_DAYS * DAY_MS),
    },
    gmail: gmailOf(db),
  };
}

const countsOf = (db: DB): HomeCounts => ({
  applications: count(db, "select count(*) as n from applications"),
  withoutPhoto: count(db, "select count(*) as n from profiles where status = 'approved' and coalesce(avatar_path, '') = ''"),
  newsletter: count(db, "select count(*) as n from newsletter_subscribers"),
  neighborhoods: count(db, "select count(*) as n from neighborhoods where active = 1"),
  forms: count(db, "select count(*) as n from custom_forms"),
  spotlights: count(db, "select count(*) as n from spotlight_answers"),
});

/** The figures on /admin. What waits on a decision is not here: Home reads those lists themselves (waiting.ts). */
export function adminHome({ db, actor }: Ctx, now = Date.now()): AdminHome {
  requireAdmin(db, actor);
  return { members: membersOf(db, now), payments: paymentsOf(db, now), community: communityOf(db, now), running: runningOf(db, now), counts: countsOf(db) };
}
