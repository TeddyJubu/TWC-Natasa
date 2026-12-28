// Server-only: the Business extras of a profile (SYE-78; the Lexicon spec §8 Extras, "a lead form and profile views
// and clicks"; Tiers §2 Profile, Business: "lead form, profile stats"). Both are gated by entitlements.ts ("leadForm",
// "profileStats") on the profile owner's stored tier, never on anything the browser sends.
//
// The lead form: an approved member who may read the directory sends a listed Business member a short plain-text
// message from her page. It is stored for the owner, who reads, marks and deletes it on /account, and emailed to her
// through the outbox (topic `lead:<id>`, at most OWNER_MAILS_PER_DAY a day; the rest wait on /account). The sender's
// name is her own profile's, never typed; neither side ever learns the other's address, and a page without a lead form
// (not Business, not listed, not there at all) answers alike, so it is no oracle. Rate limited per sender, per pair and
// in memory; either account's deletion takes the lead and its unsent mail (erase-person.ts).
//
// Profile stats: one row a day (New York) per Business member of views of her page by approved members (a count, never
// who; her own, an admin's and a pending reader's are never counted; one per reader a day in this process)
// and lead-form sends, kept STATS_DAYS. A view is recorded by the page once it is shown (`recordView`, a POST the
// profile's lead form makes on mount), never by the profile read, which the router also runs to preload on hover.
// "Say hi" is a plain link with no server event, so it is not counted.
import type { Ctx } from "@/server/context.server";
import { appUrl } from "@/server/config";
import { tx, type DB } from "@/server/db";
import { AccessError, isAdmin, isMember, requireSession, type SignedIn } from "@/server/guard";
import { replays } from "@/server/replays";
import { HttpError, rateLimit } from "@/server/request";
import { bad, isObject } from "@/server/validate";
import { notify } from "@/server/notify";
import { retireEmails } from "@/server/outbox";
import { may } from "@/server/entitlements";
import { reachOf, readsMember } from "@/server/reach";
import { tierHas } from "@/features/membership/plans";
import { catalogueFromSlug, memberSlug } from "@/features/members/map";
import { LEAD_MAX, type Lead, type LeadForm, type OwnLeads, type ProfileStats, type StatsWeek } from "./types";

const DAY_MS = 86_400_000;
/** How long the daily numbers are kept. */
export const STATS_DAYS = 400;
/** How many weeks her stats show. */
export const STATS_WEEKS = 12;
/** Leads one member may send in a day, all owners together, and to one owner. */
export const LEADS_PER_SENDER_DAY = 10;
export const LEADS_PER_PAIR_DAY = 2;
/** Lead emails one owner gets in a day; more are stored and wait on /account. */
export const OWNER_MAILS_PER_DAY = 10;

/** 5 sends per sender per 10 minutes, before the database's daily counts. */
const sends = rateLimit(5, 10 * 60 * 1000);
/** A message sent again because its answer was lost is the one already there. */
const sentOnce = replays<{ sent: true }>();

/** The day in New York, as the stats rows key it. */
export const nyDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

type Owner = { id: string; tier: string; full_name: string };

/** A listed approved member behind a slug, other than the reader and within her reach, whose tier has the lead form; else undefined. */
function leadOwner(db: DB, me: SignedIn, slug: unknown): Owner | undefined {
  const n = typeof slug === "string" ? catalogueFromSlug(slug) : null;
  if (n === null) return undefined;
  const row = db.prepare(`select id, tier, full_name from profiles where catalogue_number = ? and status = 'approved' and directory_visible = 1`)
    .get(n) as Owner | undefined;
  return row && row.id !== me.id && tierHas(row.tier, "leadForm") && reachOf(db, me)(row.id) ? row : undefined;
}

/** A sender: an approved member whose plan has the enquiry form (`enquire`, never the guest tier), with the name her profile has. */
function senderOf(db: DB, actor: Ctx["actor"]): { me: SignedIn; name: string } | null {
  if (!actor || !isMember(db, actor.id) || !may(db, actor, "enquire")) return null;
  const row = db.prepare(`select p.full_name, u.name from profiles p join "user" u on u.id = p.id where p.id = ?`).get(actor.id) as { full_name: string; name: string } | undefined;
  const name = (row?.full_name.trim() || row?.name.trim() || "").slice(0, 120);
  return name ? { me: actor, name } : null;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || "her";

/** The lead form on a profile, or null when this reader may not send one there (the page then shows none). */
export function leadForm({ db, actor }: Ctx, slug: unknown): LeadForm | null {
  const sender = senderOf(db, actor);
  if (!sender) return null;
  const owner = leadOwner(db, sender.me, slug);
  return owner ? { to: firstName(owner.full_name), from: sender.name } : null;
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
function messageText(v: unknown): string {
  // A tab from a paste is a space.
  const pasted = typeof v === "string" ? v.replace(/\t/g, " ") : v;
  if (typeof pasted !== "string" || CONTROL.test(pasted)) throw bad("message");
  const t = pasted.replace(/\r\n?|[\u2028\u2029]/g, "\n").trim();
  if (!t) throw new AccessError("Please write a message first.", 400);
  if ((t.match(/\n/g) ?? []).length > 10) throw new AccessError("Please keep your message to a few lines.", 400);
  if ([...t].length > LEAD_MAX) throw new AccessError(`Please keep your message to ${LEAD_MAX} characters.`, 400);
  return t;
}

/** The oldest New York day kept: STATS_DAYS calendar days before today there, counted on the date, never in 24-hour steps across a clock change. */
export function oldestDay(now: number): string {
  const d = new Date(`${nyDay(now)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - STATS_DAYS);
  return d.toISOString().slice(0, 10);
}

function bump(db: DB, owner: string, column: "views" | "leads", now: number) {
  const day = nyDay(now);
  db.prepare(`insert into profile_stats_daily (owner_id, day, ${column}) values (?, ?, 1)
    on conflict (owner_id, day) do update set ${column} = ${column} + 1`).run(owner, day);
  db.prepare("delete from profile_stats_daily where owner_id = ? and day < ?").run(owner, oldestDay(now));
}

/** A member sends a lead from a Business member's page. Refused alike for any page without a lead form for her. */
export function sendLead({ db, actor }: Ctx, input: unknown, now = Date.now()): { sent: true } {
  const me = requireSession(actor);
  const sender = senderOf(db, me);
  if (!sender) throw new AccessError("Members only.");
  if (!isObject(input) || Object.keys(input).some((k) => k !== "slug" && k !== "message" && k !== "attempt")) throw bad("message");
  const message = messageText(input.message);
  const owner = leadOwner(db, me, input.slug);
  if (!owner) throw new AccessError("We couldn’t find that member.", 404);
  return sentOnce(input.attempt, [me.id, owner.id], message, () => storeLead(db, me, sender, owner, message, now));
}

function storeLead(db: DB, me: SignedIn, sender: NonNullable<ReturnType<typeof senderOf>>, owner: NonNullable<ReturnType<typeof leadOwner>>, message: string, now: number): { sent: true } {
  if (!sends(me.id)) throw new HttpError("You’ve sent a lot of messages just now. Please try again later.", 429);
  const since = now - DAY_MS;
  const count = (sql: string, ...args: (string | number)[]) => (db.prepare(sql).get(...args) as { n: number }).n;
  if (count("select count(*) as n from profile_leads where sender_id = ? and created_at > ?", me.id, since) >= LEADS_PER_SENDER_DAY) {
    throw new AccessError(`You can send ${LEADS_PER_SENDER_DAY} messages a day. Try again tomorrow.`, 409, "RATE_LIMITED");
  }
  if (count("select count(*) as n from profile_leads where sender_id = ? and owner_id = ? and created_at > ?", me.id, owner.id, since) >= LEADS_PER_PAIR_DAY) {
    throw new AccessError(`You’ve written to ${firstName(owner.full_name)} today. Try again tomorrow.`, 409, "RATE_LIMITED");
  }
  tx(db, () => {
    const id = (db.prepare("insert into profile_leads (owner_id, sender_id, sender_name, message, created_at) values (?, ?, ?, ?, ?) returning id")
      .get(owner.id, me.id, sender.name, message, now) as { id: number }).id;
    bump(db, owner.id, "leads", now);
    // Kept for her summary counts too (TWCN-19): her choice of a daily or weekly email never lets more through.
    const mailed = count("select count(*) as n from outbox where topic like 'lead:%' and recipient = (select lower(trim(email)) from \"user\" where id = ?) and created_at > ?", owner.id, since)
      + count("select count(*) as n from notification_digest where topic like 'lead:%' and user_id = ? and created_at > ?", owner.id, since);
    // Past her day's cap no email goes; her bell still rings.
    const capped = mailed >= OWNER_MAILS_PER_DAY;
    const to = (db.prepare(`select email from "user" where id = ?`).get(owner.id) as { email: string }).email;
    const slug = listedSlug(db, me.id);
    notify(db, {
      kind: "message.lead", to, userId: owner.id, topic: `lead:${id}`, person: sender.name, ...(capped ? { noEmail: true as const } : {}),
      subject: `A message from ${sender.name} through your profile`,
      text: [
        `${sender.name}, a member of the Collective, wrote to you through the lead form on your profile:`, "", message, "",
        ...(slug ? [`Her page: ${appUrl()}/members/${slug}`] : []),
        `All your messages: ${appUrl()}/account#leads`, "",
        "Replying to this email reaches the club, not her: write to her from her page or the directory.",
      ].join("\n"),
    }, now);
  });
  return { sent: true };
}

function listedSlug(db: DB, id: string): string | undefined {
  const row = db.prepare("select full_name, catalogue_number from profiles where id = ? and status = 'approved' and directory_visible = 1 and catalogue_number is not null")
    .get(id) as { full_name: string; catalogue_number: number } | undefined;
  return row ? memberSlug({ name: row.full_name.trim() || "member", catalogueNumber: row.catalogue_number }) : undefined;
}

/** The owner herself: an approved member; anyone else is refused. */
function ownerOf(db: DB, actor: Ctx["actor"]): { me: SignedIn; tier: string } {
  const me = requireSession(actor);
  if (!isMember(db, me.id)) throw new AccessError("Members only.");
  const row = db.prepare("select tier from profiles where id = ?").get(me.id) as { tier: string } | undefined;
  if (!row) throw new AccessError("We couldn’t find your profile.", 404);
  return { me, tier: row.tier };
}

type LeadRow = { id: number; sender_id: string; sender_name: string; message: string; created_at: number; read_at: number | null };

/** Her leads, newest first. */
export function ownLeads({ db, actor }: Ctx): OwnLeads {
  const { me, tier } = ownerOf(db, actor);
  const rows = db.prepare("select id, sender_id, sender_name, message, created_at, read_at from profile_leads where owner_id = ? order by created_at desc, id desc")
    .all(me.id) as LeadRow[];
  const leads: Lead[] = rows.map((r) => {
    const slug = listedSlug(db, r.sender_id);
    return { id: r.id, from: { name: r.sender_name, ...(slug && { slug }) }, message: r.message, at: r.created_at, read: r.read_at !== null };
  });
  return { open: tierHas(tier, "leadForm"), leads };
}

function leadId(input: unknown, keys: string[]): number {
  if (!isObject(input) || Object.keys(input).some((k) => !keys.includes(k))) throw bad("lead");
  const id = input.id;
  if (typeof id !== "number" || !Number.isInteger(id) || id < 1) throw bad("lead");
  return id;
}

/** Marks one of her leads read or unread; someone else's is not found. */
export function markLead(c: Ctx, input: unknown, now = Date.now()): OwnLeads {
  const { me } = ownerOf(c.db, c.actor);
  const id = leadId(input, ["id", "read"]);
  const read = (input as { read?: unknown }).read;
  if (typeof read !== "boolean") throw bad("lead");
  const changed = c.db.prepare("update profile_leads set read_at = ? where id = ? and owner_id = ?").run(read ? now : null, id, me.id).changes;
  if (!changed) throw new AccessError("We couldn’t find that message.", 404);
  return ownLeads(c);
}

/** Deletes one of her leads and its email, sent or not. */
export function deleteLead(c: Ctx, input: unknown): OwnLeads {
  const { me } = ownerOf(c.db, c.actor);
  const id = leadId(input, ["id"]);
  tx(c.db, () => {
    const changed = c.db.prepare("delete from profile_leads where id = ? and owner_id = ?").run(id, me.id).changes;
    if (!changed) throw new AccessError("We couldn’t find that message.", 404);
    // Its email goes too, sent or not: once the lead is gone nothing else could find it to erase the sender's words.
    retireEmails(c.db, `lead:${id}`);
    c.db.prepare("delete from outbox where topic = ? and status in ('sent', 'failed', 'capped')").run(`lead:${id}`);
  });
  return ownLeads(c);
}

/** Her stats: this month so far, and the last STATS_WEEKS weeks (Monday, New York), newest first; closed on a tier without them. */
export function profileStats({ db, actor }: Ctx, now = Date.now()): ProfileStats {
  const { me, tier } = ownerOf(db, actor);
  if (!tierHas(tier, "profileStats")) return { open: false };
  const weeks: StatsWeek[] = [];
  const today = nyDay(now);
  const dow = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  let monday = Date.parse(`${today}T12:00:00Z`) - dow * DAY_MS;
  const between = (from: string, to: string) => {
    const row = db.prepare("select coalesce(sum(views), 0) as views, coalesce(sum(leads), 0) as leads from profile_stats_daily where owner_id = ? and day between ? and ?")
      .get(me.id, from, to) as { views: number; leads: number };
    return { views: row.views, leads: row.leads };
  };
  for (let i = 0; i < STATS_WEEKS; i++, monday -= 7 * DAY_MS) {
    const from = new Date(monday).toISOString().slice(0, 10);
    weeks.push({ week: from, ...between(from, new Date(monday + 6 * DAY_MS).toISOString().slice(0, 10)) });
  }
  return { open: true, month: between(`${today.slice(0, 7)}-01`, today), weeks };
}

const seen = new Map<string, Set<string>>();

/**
 * Counts one view of a Business member's page: only by an approved member who may open it, never her own or
 * an admin's (an admin with a member profile included), and once per reader a day in this process. Nothing about the
 * reader is stored.
 */
export function countView(db: DB, actor: Ctx["actor"], owner: { id: string; tier: string }, now = Date.now()): void {
  if (!actor || actor.id === owner.id || !tierHas(owner.tier, "profileStats")) return;
  if (isAdmin(db, actor) || !isMember(db, actor.id) || !readsMember(db, actor, owner.id)) return;
  const day = nyDay(now);
  if (!seen.has(day)) {
    seen.clear();
    seen.set(day, new Set());
  }
  const today = seen.get(day)!;
  const key = `${owner.id}:${actor.id}`;
  if (today.has(key)) return;
  if (today.size > 100_000) today.clear();
  today.add(key);
  tx(db, () => bump(db, owner.id, "views", now));
}

/** The profile page, shown: counts the view when it is one (countView), for a listed member's page only; answers alike. */
export function recordView({ db, actor }: Ctx, input: unknown, now = Date.now()): { ok: true } {
  const me = requireSession(actor);
  if (!isObject(input) || Object.keys(input).some((k) => k !== "slug")) throw bad("page");
  const n = typeof input.slug === "string" ? catalogueFromSlug(input.slug) : null;
  if (n === null) return { ok: true };
  const owner = db.prepare("select id, tier from profiles where catalogue_number = ? and status = 'approved' and directory_visible = 1").get(n) as { id: string; tier: string } | undefined;
  if (owner) countView(db, me, owner, now);
  return { ok: true };
}

/**
 * Removes every member's daily counts older than STATS_DAYS, whether or not her page is ever counted again (a page
 * nobody visits would otherwise keep them past the retention the legal notes state). Returns how many rows went.
 */
export function pruneProfileStats(db: DB, now = Date.now()): number {
  return Number(db.prepare("delete from profile_stats_daily where day < ?").run(oldestDay(now)).changes);
}

let pruneTimer: ReturnType<typeof setInterval> | null = null;

/** Runs the prune now and once a day in this process (src/server.ts); never keeps the process alive. Twice does nothing. */
export function startStatsPrune(db: DB): void {
  if (pruneTimer) return;
  const run = () => {
    try {
      pruneProfileStats(db);
    } catch (error) {
      console.error("[profile-stats] prune failed:", (error as Error | null)?.name ?? "error");
    }
  };
  pruneTimer = setInterval(run, DAY_MS);
  pruneTimer.unref();
  run();
}

/** For tests. */
export function stopStatsPrune(): void {
  if (pruneTimer) clearInterval(pruneTimer);
  pruneTimer = null;
}
