// Server-only: what the feed reads beside a post's own row (migration 0093): reposts, saves, likes on replies, mentions,
// polls, mutes and reports. Each read takes the posts of one page and asks once, however many there are. Whether she may
// read a post at all has been asked before any of these (feed.server.ts).
import type { Ctx } from "@/server/context.server";
import type { DB } from "@/server/db";
import { areaNames, postReach, reachOf } from "@/server/reach";
import { mediaUrl, canSeeAvatarFolder } from "@/server/media";
import { memberSlug } from "@/features/members/map";
import type { Audience } from "./audience";
import type { Mention } from "./text";
import { REASONS, type ReportReason } from "./kinds";

/** The account under alias `a` is still in: approved, or an admin (as feed.server.ts's ACTIVE). */
const IN = "(a.status = 'approved' or exists (select 1 from user_roles r where r.user_id = a.id and r.role = 'admin'))";
const marks = (ids: string[]) => ids.map(() => "?").join(", ");

export type Reposts = { reposts: number; reposted: boolean };
export function repostsOf(db: DB, me: string, postIds: string[]): Map<string, Reposts> {
  const out = new Map(postIds.map((id): [string, Reposts] => [id, { reposts: 0, reposted: false }]));
  if (!postIds.length) return out;
  const rows = db.prepare(
    `select s.post_id, count(*) as n, max(s.member_id = ?) as mine from feed_reposts s join profiles a on a.id = s.member_id
     where s.post_id in (${marks(postIds)}) and ${IN} group by s.post_id`,
  ).all(me, ...postIds) as { post_id: string; n: number; mine: number }[];
  for (const r of rows) out.set(r.post_id, { reposts: r.n, reposted: r.mine === 1 });
  return out;
}

export const savedOf = (db: DB, me: string, postIds: string[]): Set<string> =>
  new Set(postIds.length ? (db.prepare(`select post_id as id from feed_saves where member_id = ? and post_id in (${marks(postIds)})`).all(me, ...postIds) as { id: string }[]).map((r) => r.id) : []);

/** Likes on replies: how many, and whether hers is one. */
export function replyLovesOf(db: DB, me: string, replyIds: string[]): Map<string, { loves: number; loved: boolean }> {
  if (!replyIds.length) return new Map();
  const rows = db.prepare(
    `select l.reply_id as id, count(*) as n, max(l.member_id = ?) as mine from feed_reply_loves l join profiles a on a.id = l.member_id
     where l.reply_id in (${marks(replyIds)}) and ${IN} group by l.reply_id`,
  ).all(me, ...replyIds) as { id: string; n: number; mine: number }[];
  return new Map(rows.map((r) => [r.id, { loves: r.n, loved: r.mine === 1 }]));
}

/** Whom these posts and their replies name, keyed by the reply's id or, for the post's own words, the post's. */
export function mentionsOf(c: Ctx, postIds: string[]): Map<string, Mention[]> {
  const out = new Map<string, Mention[]>();
  if (!postIds.length) return out;
  const reach = reachOf(c.db, c.actor);
  const rows = c.db.prepare(
    `select m.post_id, m.reply_id, m.name, a.id, a.full_name, a.catalogue_number as n, (a.status = 'approved' and a.directory_visible = 1 and a.catalogue_number is not null) as listed
     from feed_mentions m join profiles a on a.id = m.member_id where m.post_id in (${marks(postIds)}) order by m.id`,
  ).all(...postIds) as { post_id: string; reply_id: string | null; name: string; id: string; full_name: string; n: number; listed: number }[];
  for (const r of rows) {
    const key = r.reply_id ?? r.post_id;
    if (!out.has(key)) out.set(key, []);
    // Her page is linked only for a reader who may open it, as an author's is.
    out.get(key)!.push({ name: r.name, ...(r.listed && reach(r.id) ? { slug: memberSlug({ name: r.full_name, catalogueNumber: r.n }) } : {}) });
  }
  return out;
}

/** `votes` (one per choice) only once she may see them: she has voted, the poll has closed, or it is her own. */
export type Poll = { choices: string[]; closes: string; closed: boolean; total: number; voted: number | null; votes?: number[] };
export function pollsOf(db: DB, me: string, posts: { id: string; author_id: string; poll: string | null }[], now = Date.now()): Map<string, Poll> {
  const out = new Map<string, Poll>();
  const withPoll = posts.filter((p) => p.poll);
  if (!withPoll.length) return out;
  const ids = withPoll.map((p) => p.id);
  const rows = db.prepare(
    `select v.post_id as id, v.choice, count(*) as n, max(v.member_id = ?) as mine from feed_votes v join profiles a on a.id = v.member_id
     where v.post_id in (${marks(ids)}) and ${IN} group by v.post_id, v.choice`,
  ).all(me, ...ids) as { id: string; choice: number; n: number; mine: number }[];
  for (const p of withPoll) {
    const { choices, closes } = JSON.parse(p.poll!) as { choices: string[]; closes: string };
    const cast = rows.filter((r) => r.id === p.id);
    const voted = cast.find((r) => r.mine === 1)?.choice ?? null;
    const closed = Date.parse(closes) <= now;
    out.set(p.id, {
      choices, closes, closed, voted, total: cast.reduce((n, r) => n + r.n, 0),
      ...(voted !== null || closed || p.author_id === me ? { votes: choices.map((_, i) => cast.find((r) => r.choice === i)?.n ?? 0) } : {}),
    });
  }
  return out;
}

/** What members reported about these posts, for an admin: how many of them, and why. Never who. */
export type Reports = { count: number; reasons: string[] };
export function reportsOf(db: DB, postIds: string[]): Map<string, Reports> {
  const out = new Map<string, Reports>();
  if (!postIds.length) return out;
  const rows = db.prepare(`select post_id as id, reason, count(*) as n from feed_reports where post_id in (${marks(postIds)}) group by post_id, reason order by n desc, reason`)
    .all(...postIds) as { id: string; reason: ReportReason; n: number }[];
  for (const r of rows) {
    const was = out.get(r.id) ?? { count: 0, reasons: [] };
    out.set(r.id, { count: was.count + r.n, reasons: [...was.reasons, REASONS[r.reason]] });
  }
  return out;
}
export const reportedCount = (db: DB): number => (db.prepare("select count(distinct post_id) as n from feed_reports").get() as { n: number }).n;

/** A member as the feed names her where she can be picked or followed: her number finds her. */
export type FeedMember = { number: number; name: string; line: string; area: string; image?: string };
type MemberRow = { id: string; n: number; full_name: string; role_title: string; business: string; avatar_path: string | null };
const MEMBER = "a.id, a.catalogue_number as n, a.full_name, a.role_title, a.business, a.avatar_path";
const LISTED = "a.status = 'approved' and a.directory_visible = 1 and a.catalogue_number is not null and trim(a.full_name) <> ''";
const asMember = (c: Ctx, r: MemberRow, area: (id: string) => string): FeedMember => ({
  number: r.n, name: r.full_name, line: [r.role_title, r.business].filter(Boolean).join(", "), area: area(r.id),
  image: r.avatar_path && canSeeAvatarFolder(c.db, c.actor, r.id) ? mediaUrl("avatars", r.avatar_path) : undefined,
});

/** The listed members who read what `authorId` posts for this audience, herself left out: whom a post or a reply under it may name. */
export function readersOf(db: DB, authorId: string, audience: Audience): MemberRow[] {
  const rows = db.prepare(`select ${MEMBER} from profiles a where ${LISTED} and a.id <> ? order by a.full_name`).all(authorId) as MemberRow[];
  return rows.filter((r) => postReach(db, { id: r.id, email: "" })(authorId, audience));
}
export function membersFor(c: Ctx, rows: MemberRow[]): FeedMember[] {
  const area = areaNames(c.db);
  return rows.map((r) => asMember(c, r, area));
}
/** The listed member behind a number, when this reader's plan and constellation reach her page; else null. */
export function memberByNumber(c: Ctx, n: unknown): { id: string; member: FeedMember } | null {
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1) return null;
  const row = c.db.prepare(`select ${MEMBER} from profiles a where a.catalogue_number = ? and ${LISTED}`).get(n) as MemberRow | undefined;
  return row && reachOf(c.db, c.actor)(row.id) ? { id: row.id, member: asMember(c, row, areaNames(c.db)) } : null;
}

/** Whom she has muted, by name. Hers alone. */
export function mutedBy(c: Ctx, me: string): FeedMember[] {
  return membersFor(c, c.db.prepare(`select ${MEMBER} from feed_mutes m join profiles a on a.id = m.muted_id where m.member_id = ? and a.catalogue_number is not null order by a.full_name`).all(me) as MemberRow[]);
}
export const hasMuted = (db: DB, member: string, other: string): boolean => !!db.prepare("select 1 from feed_mutes where member_id = ? and muted_id = ?").get(member, other);
