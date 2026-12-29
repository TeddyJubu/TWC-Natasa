// Server-only: the members' newsfeed (/feed; migration 0013, DESIGN.md "Newsfeed"). Approved members and admins read,
// post, love and reply; a member deletes her own posts and replies, an admin anyone's. Someone no longer approved (and
// not an admin) drops out of the feed with her posts, loves and replies, and her photos stop being served
// (canSeeFeedFile). A post goes where its writer chose (`audience`, reach.ts): her constellation unless she says otherwise,
// every member, or anyone with its link: the feed, a shared link, loves, replies and photos all ask it. A visitor reads only
// `publicPost`. Bodies and photo descriptions are plain text, never HTML.
import { createHash, randomUUID } from "node:crypto";
import type { Ctx } from "@/server/context.server";
import { afterCommit, tx, type DB } from "@/server/db";
import { logAudit } from "@/server/audit-log";
import { AccessError, isAdmin, requireAdmin, requireMember, type SignedIn } from "@/server/guard";
import { readsDirectory, requireFeature } from "@/server/entitlements";
import { areaNames, feedWriters, postReach, postsTo, reachOf, type Reach } from "@/server/reach";
import type { ConId } from "@/features/directory/constellations";
import { canSeeAvatarFolder, canSeePublicPortrait, checkImage, MAX_FEED_IMAGE_EDGE, MAX_UPLOAD_BYTES, mediaUrl, removeMedia, writeMedia } from "@/server/media";
import { checkSize, HttpError, rateLimit, readForm, respond } from "@/server/request";
import { bad, blank, isObject, oneOf, str } from "@/server/validate";
import { matchesSearch } from "@/features/admin/format";
import { memberSlug } from "@/features/members/map";
import { excerptOf } from "@/features/articles/format";
import { lookingForReadable } from "@/features/lexicon/lexicon.server";
import { LOOKING_SHOWN } from "./looking-for.server";
import { AUDIENCES, type Audience } from "./audience";
import { EDIT_MINUTES, FEED_FILTERS, FEED_KINDS, FEED_SCOPES, MAX_ALT, MAX_CHOICE, MAX_CHOICES, MAX_MENTIONS, MAX_PHOTOS, MAX_POST, MAX_QUERY, MAX_REPLY, MIN_CHOICES, POLL_DAYS, type FeedKind } from "./kinds";
import { replays } from "@/server/replays";
import { retireEmails } from "@/server/outbox";
import { mentionTopic, replyTopic, tellLove, tellMentions, tellQuote, tellReply } from "@/features/notifications/tell.server";
import { mentionPattern, tagSearched, tagsIn, type Mention } from "./text";
import { memberByNumber, mentionsOf, mutedBy, pollsOf, readersOf, replyLovesOf, reportedCount, reportsOf, repostsOf, savedOf, type FeedMember, type Poll, type Reports, type Reposts } from "./social-read.server";

export type { FeedFilter, FeedKind, FeedScope } from "./kinds";
export type { FeedMember, Poll, Reports, Reposts } from "./social-read.server";
const PAGE = 20;
/** Reads of PAGE posts one page may take while passing over Looking for posts this reader can't see. */
const READ_ROUNDS = 5;

/** Who wrote it: only what the directory would show. `image` only when the reader may see her portrait; `slug` only when she has a member page. */
export type FeedAuthor = { name: string; line: string; /** Her constellation's name, "" without one. */ area: string; image?: string; slug?: string; /** Her catalogue number, with `slug`: what Follow, Mute and "her posts" find her by. */ number?: number };
export type FeedPhoto = { url: string; alt: string };
export type FeedReply = { id: string; author: FeedAuthor; body: string; createdAt: string; canDelete: boolean; loves: number; loved: boolean; mentions?: Mention[] };
/** `lovedBy`: up to two other members who loved it, most recent first. */
export type PostLoves = { loves: number; loved: boolean; lovedBy: string[] };
/** The post a quote stands on, as this reader would see it on its own, without its own quote; null when it is gone or not hers to read. */
export type QuotedPost = Pick<FeedPost, "id" | "kind" | "body" | "createdAt" | "author" | "photos" | "article" | "lookingFor" | "mentions"> & { /** It holds a poll, which the quote only names. */ poll?: true | Poll };
export type FeedPost = PostLoves & Reposts & {
  id: string; kind: FeedKind; body: string; createdAt: string; author: FeedAuthor; photos: FeedPhoto[]; replies: FeedReply[]; canDelete: boolean;
  /** A member's new article (SYE-61): the post points at it, shown only while it is published. */
  article?: { slug: string; title: string; excerpt: string };
  /** Her Lexicon "Looking for" answer (SYE-84): it changes with her answer and goes when she clears it. */
  lookingFor?: true;
  /** Whom its writer lets see it. */ audience: Audience;
  /** She wrote it. */ mine: boolean;
  /** Until when she may still change its words (EDIT_MINUTES); left out when she can't. */ editUntil?: string;
  /** Its words were changed after it went up. */ edited?: true;
  /** She saved it for later; only she knows. */ saved: boolean;
  mentions?: Mention[];
  quote?: QuotedPost | null;
  poll?: Poll;
  /** Why it stands here in the list: the member who passed it on last ("You" is hers). */ repostedBy?: { name: string; you?: true };
  /** For an admin: how many members reported it, and why. */ reports?: Reports;
};
/** `next` is the cursor for older posts (null at the end). `week`: posts in the last seven days; `mine`: her own tally. */
export type FeedPage = { posts: FeedPost[]; next: string | null; /** When the first post came into this list: what is newer has come since (feedNews). */ top: string | null; neighborhood: string | null; week: number; mine: { posts: number; loves: number };
  /** Whom her own posts go to: her constellation, "everyone" (an admin with none), or null until she picks a neighborhood. */
  to: ConId | "everyone" | null;
  /** The tags most of this week's posts she reads carry, the most used first. */
  tags: { tag: string; posts: number }[];
  /** Whom she has muted. */ muted: FeedMember[];
  /** Whose posts these are, when the list is one member's. */ member?: FeedMember & { you?: true };
  /** For an admin: how many posts members have reported. */ reported?: number;
};

export type AuthorRow = {
  author_id: string; full_name: string; role_title: string; business: string; neighborhood: string | null; avatar_path: string | null;
  directory_visible: number; status: string; catalogue_number: number | null;
};
type PostRow = AuthorRow & { id: string; kind: FeedKind; audience: Audience; body: string; photos: string; created_at: string; looking_for: number; article_slug: string | null; article_title: string | null; article_body: string | null;
  quote_id: string | null; quoted: number; poll: string | null; edited_at: string | null; /** When it came into this list, and who passed it on last. */ at: string; reposter: string | null };
type ReplyRow = AuthorRow & { id: string; body: string; created_at: string };

export const AUTHOR = "a.full_name, a.role_title, a.business, a.neighborhood, a.avatar_path, a.directory_visible, a.status, a.catalogue_number";
/** The author (alias `a`) is still in: approved, or an admin. */
export const ACTIVE = "(a.status = 'approved' or exists (select 1 from user_roles r where r.user_id = a.id and r.role = 'admin'))";
const GONE = () => new AccessError("That post has been removed.", 404);

/** Whether the reader may see an author's portrait, asked once per author for one request. */
type Avatars = (authorId: string) => boolean;
export function avatarRule(c: Ctx): Avatars {
  const seen = new Map<string, boolean>();
  return (id) => {
    if (!seen.has(id)) seen.set(id, canSeeAvatarFolder(c.db, c.actor, id));
    return seen.get(id)!;
  };
}

/** `reach`: the members whose pages this reader's plan and constellation open, so a name never links to a 404. */
export function author(row: AuthorRow, avatars: Avatars, reach: Reach, area: (id: string) => string): FeedAuthor {
  const listed = row.status === "approved" && row.directory_visible === 1 && row.catalogue_number !== null && reach(row.author_id);
  return {
    name: row.full_name || "A member",
    line: [row.role_title, row.business].filter(Boolean).join(", "),
    area: area(row.author_id),
    // The avatar rule itself, so the feed never links a portrait the reader would get a 404 for.
    image: row.avatar_path && avatars(row.author_id) ? mediaUrl("avatars", row.avatar_path) : undefined,
    ...(listed ? { slug: memberSlug({ name: row.full_name, catalogueNumber: row.catalogue_number! }), number: row.catalogue_number! } : {}),
  };
}

const marks = (ids: string[]) => ids.map(() => "?").join(", ");

/** Each post's loves as she sees them, two queries for any number of posts. */
function lovesOf(db: DB, me: string, postIds: string[]): Map<string, PostLoves> {
  const out = new Map(postIds.map((id): [string, PostLoves] => [id, { loves: 0, loved: false, lovedBy: [] }]));
  if (postIds.length === 0) return out;
  const counts = db.prepare(
    `select l.post_id, count(*) as n, coalesce(max(l.member_id = ?), 0) as mine from feed_loves l join profiles a on a.id = l.member_id
     where l.post_id in (${marks(postIds)}) and ${ACTIVE} group by l.post_id`,
  ).all(me, ...postIds) as { post_id: string; n: number; mine: number }[];
  for (const r of counts) Object.assign(out.get(r.post_id)!, { loves: r.n, loved: r.mine === 1 });
  // Up to two other lovers per post, most recent first.
  const names = db.prepare(
    `select post_id, name from (
       select l.post_id, a.full_name as name, row_number() over (partition by l.post_id order by l.created_at desc) as k
       from feed_loves l join profiles a on a.id = l.member_id
       where l.post_id in (${marks(postIds)}) and l.member_id <> ? and a.full_name <> '' and ${ACTIVE}
     ) where k <= 2 order by post_id, k`,
  ).all(...postIds, me) as { post_id: string; name: string }[];
  for (const r of names) out.get(r.post_id)!.lovedBy.push(r.name);
  return out;
}

/** Each post's replies in order, one query for any number of posts. */
function repliesOf(c: Ctx, me: string, admin: boolean, postIds: string[], avatars = avatarRule(c)): Map<string, FeedReply[]> {
  const out = new Map(postIds.map((id): [string, FeedReply[]] => [id, []]));
  if (postIds.length === 0) return out;
  const reach = reachOf(c.db, c.actor), area = areaNames(c.db), mentions = mentionsOf(c, postIds);
  const rows = c.db.prepare(
    `select r.post_id, r.id, r.body, r.created_at, r.author_id, ${AUTHOR} from feed_replies r join profiles a on a.id = r.author_id
     where r.post_id in (${marks(postIds)}) and ${ACTIVE} order by r.post_id, r.created_at, r.rowid`,
  ).all(...postIds) as (ReplyRow & { post_id: string })[];
  const loves = replyLovesOf(c.db, me, rows.map((r) => r.id));
  for (const r of rows) {
    out.get(r.post_id)!.push({
      id: r.id, author: author(r, avatars, reach, area), body: r.body, createdAt: r.created_at, canDelete: admin || r.author_id === me,
      ...(loves.get(r.id) ?? { loves: 0, loved: false }), ...(mentions.has(r.id) ? { mentions: mentions.get(r.id) } : {}),
    });
  }
  return out;
}

/** An article's post counts only while the article is published (SYE-61). */
const SHOWN = "(p.article_id is null or exists (select 1 from articles sa where sa.id = p.article_id and sa.status = 'published'))";

/**
 * The authors among these Looking for posts' whom this reader may see: her own, and others' only when she reads the
 * directory and their Looking for tab lets her in (the profile's own rule, so a tab she's left out of hides it, for a Guest as for anyone).
 */
function lookingVisible(c: Ctx, rows: { author_id: string; neighborhood: string | null }[]): Set<string> {
  if (!rows.length) return new Set();
  if (!readsDirectory(c.db, c.actor)) return new Set(rows.map((r) => r.author_id).filter((id) => id === c.actor?.id));
  return lookingForReadable(c, rows.map((r) => ({ id: r.author_id, neighborhood: r.neighborhood })));
}

/** Whether a post exists, is shown, has an author still in, and is this reader's to see. */
function readsPost(c: Ctx, postId: string): boolean {
  const row = c.db.prepare(
    `select p.looking_for, p.audience, p.author_id, a.neighborhood from feed_posts p join profiles a on a.id = p.author_id
     where p.id = ? and ${ACTIVE} and ${SHOWN} and ${LOOKING_SHOWN}`,
  ).get(postId) as { looking_for: number; audience: Audience; author_id: string; neighborhood: string | null } | undefined;
  return !!row && postReach(c.db, c.actor)(row.author_id, row.audience) && (row.looking_for !== 1 || lookingVisible(c, [row]).has(row.author_id));
}

/** That post's id, or a 404. */
export function livePost(c: Ctx, id: unknown): string {
  const postId = str(id, "post", 64);
  if (!readsPost(c, postId)) throw GONE();
  return postId;
}

/** The columns a post is drawn from, and the tables they come from. */
const POST_COLUMNS = `p.id, p.kind, p.audience, p.body, p.photos, p.created_at, p.looking_for, p.quote_id, p.quoted, p.poll, p.edited_at, p.author_id, ar.slug as article_slug, ar.title as article_title, ar.body as article_body, ${AUTHOR}`;
const POST_TABLES = "feed_posts p join profiles a on a.id = p.author_id left join articles ar on ar.id = p.article_id";
const POST_ROWS = `select ${POST_COLUMNS}, p.created_at as at, null as reposter from ${POST_TABLES}`;

const articleOf = (r: PostRow) => (r.article_slug ? { article: { slug: r.article_slug, title: r.article_title!, excerpt: excerptOf(r.article_body!) } } : {});
const photosOf = (r: PostRow): FeedPhoto[] => (JSON.parse(r.photos) as { name: string; alt: string }[]).map((p) => ({ url: mediaUrl("feed", p.name)!, alt: p.alt }));

/** The quoted posts among these that this reader could open by their own link: the feed's rules (readsPost), one read. */
function quotesOf(c: Ctx, rows: PostRow[], avatars: Avatars, reach: Reach, area: (id: string) => string): Map<string, QuotedPost> {
  const ids = [...new Set(rows.flatMap((r) => (r.quote_id ? [r.quote_id] : [])))];
  if (!ids.length) return new Map();
  const reaches = postReach(c.db, c.actor);
  const found = (c.db.prepare(`${POST_ROWS} where p.id in (${marks(ids)}) and ${ACTIVE} and ${SHOWN} and ${LOOKING_SHOWN}`).all(...ids) as PostRow[]).filter((r) => reaches(r.author_id, r.audience));
  const looking = lookingVisible(c, found.filter((r) => r.looking_for === 1));
  const mentions = mentionsOf(c, found.map((r) => r.id));
  return new Map(found.filter((r) => r.looking_for === 0 || looking.has(r.author_id)).map((r): [string, QuotedPost] => [r.id, {
    id: r.id, kind: r.kind, body: r.body, createdAt: r.created_at, author: author(r, avatars, reach, area), photos: photosOf(r), ...articleOf(r),
    ...(r.looking_for === 1 ? { lookingFor: true as const } : {}), ...(mentions.has(r.id) ? { mentions: mentions.get(r.id) } : {}), ...(r.poll ? { poll: true as const } : {}),
  }]));
}

/** Her own post whose words are still hers to change: within the hour, and no article's, Looking for's or poll's. */
const editable = (r: PostRow, me: string) => r.author_id === me && !r.article_slug && r.looking_for === 0 && !r.poll && Date.now() - Date.parse(r.created_at) < EDIT_MINUTES * 60_000;

/**
 * The posts as she sees them, for rows she may see (the caller has checked). A fixed number of queries, however many
 * posts: loves and replies by post id, each author's portrait rule once.
 */
function toPosts(c: Ctx, me: string, admin: boolean, rows: PostRow[]): FeedPost[] {
  const ids = rows.map((r) => r.id);
  const avatars = avatarRule(c), reach = reachOf(c.db, c.actor), area = areaNames(c.db);
  const loves = lovesOf(c.db, me, ids);
  const replies = repliesOf(c, me, admin, ids, avatars);
  const reposts = repostsOf(c.db, me, ids), saved = savedOf(c.db, me, ids), mentions = mentionsOf(c, ids), polls = pollsOf(c.db, me, rows);
  const quotes = quotesOf(c, rows, avatars, reach, area), reports = admin ? reportsOf(c.db, ids) : undefined;
  const names = new Map((c.db.prepare("select id, full_name as name from profiles where id in (select value from json_each(?))").all(JSON.stringify(rows.flatMap((r) => r.reposter ?? []))) as { id: string; name: string }[]).map((r) => [r.id, r.name]));
  return rows.map((r): FeedPost => ({
    id: r.id, kind: r.kind, body: r.body, createdAt: r.created_at, author: author(r, avatars, reach, area),
    photos: photosOf(r), audience: r.audience,
    ...loves.get(r.id)!, ...reposts.get(r.id)!, saved: saved.has(r.id), mine: r.author_id === me,
    replies: replies.get(r.id)!,
    // An article's post goes with its article: she unpublishes it, an admin removes it.
    canDelete: !r.article_slug && (admin || r.author_id === me),
    ...(r.looking_for === 1 ? { lookingFor: true as const } : {}),
    ...articleOf(r),
    ...(editable(r, me) ? { editUntil: new Date(Date.parse(r.created_at) + EDIT_MINUTES * 60_000).toISOString() } : {}),
    ...(r.edited_at ? { edited: true as const } : {}),
    ...(mentions.has(r.id) ? { mentions: mentions.get(r.id) } : {}),
    ...(r.quoted ? { quote: (r.quote_id && quotes.get(r.quote_id)) || null } : {}),
    ...(polls.has(r.id) ? { poll: polls.get(r.id) } : {}),
    ...(r.reposter ? { repostedBy: r.reposter === me ? { name: "You", you: true as const } : { name: names.get(r.reposter) || "A member" } } : {}),
    ...(reports?.has(r.id) ? { reports: reports.get(r.id) } : {}),
  }));
}

/** One post as she sees it, for one she may see (the caller has checked). */
export const drawPost = (c: Ctx, id: string): FeedPost => {
  const me = requireMember(c.db, c.actor);
  return toPosts(c, me.id, isAdmin(c.db, me), [c.db.prepare(`${POST_ROWS} where p.id = ?`).get(id) as PostRow])[0];
};

/**
 * The one post a shared link names (/feed?post=<id>), as the feed would show it: members only, and by the feed's own
 * rules (livePost), so a link never shows a post its reader couldn't have found there. Anything else is a 404.
 */
export function feedPost(c: Ctx, input: unknown): FeedPost {
  requireMember(c.db, c.actor);
  return drawPost(c, livePost(c, isObject(input) ? input.id : undefined));
}

/** A public post as anyone may read it: her words, name and photos, and nothing any other member did with it. */
export type PublicPost = Pick<FeedPost, "id" | "kind" | "body" | "createdAt" | "edited" | "photos"> & {
  /** `image` only with her yes to visitors (`directory_public`), as on the directory's own visitor page. */ author: { name: string; image?: string };
  /** Its poll's choices; voting, and how it stands, are members'. */ choices?: string[];
  /** It stands on another post, which only members are shown. */ quotes?: true;
};

/**
 * The page of a post its writer opened to anyone with the link (/posts/<id>). No session is asked: a visitor and a member
 * get the same answer, and null, one answer for a post that is gone and one that isn't public. An article's post is
 * read at the article's own address, and a Looking for is never public. A member she named with @ who hasn't said yes
 * to visitors is "a member" in the words here: the choice to be public was the writer's, for herself.
 */
export function publicPost(c: Ctx, input: unknown): PublicPost | null {
  const id = str(isObject(input) ? input.id : undefined, "post", 64);
  const r = c.db.prepare(`${POST_ROWS} where p.id = ? and p.audience = 'public' and p.article_id is null and p.looking_for = 0 and ${ACTIVE}`).get(id) as PostRow | undefined;
  if (!r) return null;
  const named = c.db.prepare(`select distinct m.name from feed_mentions m join profiles a on a.id = m.member_id
    where m.post_id = ? and m.reply_id is null and not (a.status = 'approved' and a.directory_visible = 1 and a.directory_public = 1)`).all(id) as { name: string }[];
  const hidden = mentionPattern(named.map((m) => m.name));
  return {
    id: r.id, kind: r.kind, body: hidden ? r.body.replace(hidden, "a member") : r.body, createdAt: r.created_at, photos: photosOf(r),
    author: { name: r.full_name || "A member", ...(r.avatar_path && canSeePublicPortrait(c.db, r.avatar_path) ? { image: mediaUrl("avatars", r.avatar_path) } : {}) },
    ...(r.edited_at ? { edited: true as const } : {}),
    ...(r.poll ? { choices: (JSON.parse(r.poll) as { choices: string[] }).choices } : {}),
    ...(r.quoted ? { quotes: true as const } : {}),
  };
}

/** "<created_at>|<id>": newest first, ties broken by id, so a page boundary never skips or repeats a post. */
function parseCursor(v: unknown): [string, string] {
  const [at, id, extra] = str(v, "cursor", 100).split("|");
  if (extra !== undefined || !at || !id) throw bad("cursor");
  return [at, id];
}

/** What an admin's moderation read searches the feed by (Eve's read_feed; the page never sends one). Days are New York's, both included. */
export type FeedSearch = { author?: unknown; words?: unknown; from?: unknown; until?: unknown };

const clubDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
/** A real calendar day, YYYY-MM-DD; "" when none was sent. */
function searchDay(v: unknown): string {
  if (v === undefined || v === null || v === "") return "";
  const ms = typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : NaN;
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== v) throw bad("date");
  return v as string;
}
const searchText = (v: unknown, what: string) => (v === undefined || v === null ? "" : str(v, what, 120).trim());

/**
 * The ids of the posts a search matches, or null when it names nothing: every word of `author` in the writer's name,
 * every word of `words` in the post or its shown replies, as the admin pages' own search reads them. Only a first cut:
 * the feed's own rules still decide which of them the reader sees.
 */
function searched(db: DB, search: FeedSearch): string[] | null {
  const author = searchText(search.author, "author"), words = searchText(search.words, "words");
  const from = searchDay(search.from), until = searchDay(search.until);
  if (!author && !words && !from && !until) return null;
  const rows = db.prepare(
    `select p.id, p.body, p.created_at, w.full_name,
       (select group_concat(f.body, char(10)) from feed_replies f join profiles a on a.id = f.author_id where f.post_id = p.id and ${ACTIVE}) as replies
     from feed_posts p join profiles w on w.id = p.author_id`,
  ).all() as { id: string; body: string; created_at: string; full_name: string; replies: string | null }[];
  return rows.filter((r) => {
    const day = clubDay.format(new Date(r.created_at));
    return (!from || day >= from) && (!until || day <= until) && matchesSearch(author, [r.full_name]) && matchesSearch(words, [r.body, r.replies]);
  }).map((r) => r.id);
}

/**
 * What a member's own search finds (`q`): the posts with one #tag, or those where every word is somewhere in the post,
 * its poll, its article's title, its writer's name or its shown replies. Only a first cut, as `searched` is.
 */
function matching(db: DB, q: string): string[] {
  const tag = tagSearched(q);
  const rows = db.prepare(
    `select p.id, p.body, p.poll, w.full_name, ar.title,
       ${tag ? "null" : `(select group_concat(f.body, char(10)) from feed_replies f join profiles a on a.id = f.author_id where f.post_id = p.id and ${ACTIVE})`} as replies
     from feed_posts p join profiles w on w.id = p.author_id left join articles ar on ar.id = p.article_id`,
  ).all() as { id: string; body: string; poll: string | null; full_name: string; title: string | null; replies: string | null }[];
  const choices = (poll: string | null) => (poll ? (JSON.parse(poll) as { choices: string[] }).choices.join(" ") : "");
  return rows.filter((r) => (tag ? tagsIn(r.body).includes(tag) : matchesSearch(q, [r.body, choices(r.poll), r.full_name, r.title, r.replies]))).map((r) => r.id);
}

/** A search reads every post, so each member may ask for so many a minute; more than anyone types or scrolls. */
const searches = rateLimit(60, 60_000);

/** How many of the week's tags the side names. */
const TAGS_SHOWN = 5;

/**
 * Which posts a list holds and in what order. A post comes in when it is posted and again each time it is passed on (a
 * repost), always once, at its latest; a saved list goes by when she saved it. Every list keeps the feed's own rules.
 */
type List = { me: SignedIn; admin: boolean; filter: string; scope: string; q: string; by: string | null; hood: string | null; ids: string[] | null };
function listOf(c: Ctx, input: unknown): List & { member?: FeedMember & { you?: true } } {
  const me = requireMember(c.db, c.actor);
  const options = isObject(input) ? input : {};
  const admin = isAdmin(c.db, me);
  const filter = oneOf(options.filter ?? "all", FEED_FILTERS, "filter");
  if (filter === "reported") requireAdmin(c.db, c.actor);
  const scope = oneOf(options.scope ?? "all", FEED_SCOPES, "scope");
  const q = options.q == null ? "" : str(options.q, "search", MAX_QUERY).trim();
  if (q && !searches(me.id)) throw new HttpError("That’s a lot of searches at once. Please try again in a minute.", 429);
  const by = options.by == null ? null : memberByNumber(c, options.by);
  if (options.by != null && !by) throw new AccessError("We couldn’t find that member in the directory.", 404);
  const hood = (c.db.prepare("select neighborhood from profiles where id = ?").get(me.id) as { neighborhood: string | null } | undefined)?.neighborhood ?? null;
  return { me, admin, filter, scope, q, by: by?.id ?? null, hood, ids: null, ...(by ? { member: { ...by.member, ...(by.id === me.id ? { you: true as const } : {}) } } : {}) };
}

/** Reads a list's rows after a cursor, newest first; `since` counts from the other end (what is newer than that). */
function reader(db: DB, l: List) {
  // The writers whose constellation posts she reads, as JSON; none named for an admin, who reads every post.
  const writers = feedWriters(db, l.me);
  const where = [ACTIVE, SHOWN, LOOKING_SHOWN, writers ? "(p.audience <> 'area' or p.author_id in (select value from json_each(:writers)))" : "1"];
  const args: Record<string, string> = { me: l.me.id, ...(writers ? { writers: JSON.stringify(writers) } : {}) };
  const timeline = l.scope !== "saved" && !l.q && l.filter !== "reported";
  // Whom a list is of: everyone she reads, the members she follows (migration 0087; her own posts are not there), or one member.
  const whose = (id: string) => (l.by ? `${id} = :by` : l.scope === "following" ? `${id} in (select followed_id from follows where follower_id = :me)` : "1");
  if (l.by) args.by = l.by;
  if (l.filter === "hood") { where.push(l.hood ? "a.neighborhood = :hood" : "0"); if (l.hood) args.hood = l.hood; }
  if (l.filter === "asks") where.push("p.kind in ('ask', 'offer')");
  if (l.filter === "gatherings") where.push("p.kind = 'gathering'");
  if (l.filter === "reported") where.push("exists (select 1 from feed_reports rp where rp.post_id = p.id)");
  if (l.scope === "saved") where.push("sv.member_id is not null");
  const ids = l.q ? (l.ids ?? []).concat(matching(db, l.q)) : l.ids;
  if (ids) { where.push("p.id in (select value from json_each(:ids))"); args.ids = JSON.stringify(ids); }
  // Muted: her posts, and what she passes on, stay out of the feed; a search, a saved list and the member's own page still have them.
  const unmuted = (id: string) => (timeline && !l.by ? `${id} not in (select muted_id from feed_mutes where member_id = :me)` : "1");
  where.push(unmuted("p.author_id"));
  // max() picks the row the reposter is read from, so it is the latest one's (SQLite's own rule for a bare column).
  const passed = timeline ? `left join (select s.post_id, s.member_id, max(s.created_at) as at from feed_reposts s join profiles a on a.id = s.member_id
      where ${ACTIVE} and ${whose("s.member_id")} and ${unmuted("s.member_id")} group by s.post_id) x on x.post_id = p.id` : "";
  const own = l.scope === "saved" || l.q ? "1" : whose("p.author_id");
  if (l.q && l.by) where.push("p.author_id = :by");
  const at = l.scope === "saved" ? "sv.created_at" : timeline ? `case when ${own} then max(p.created_at, coalesce(x.at, '')) else x.at end` : "p.created_at";
  if (timeline) where.push(`(${own} or x.at is not null)`);
  const rows = (edge: string, size: number) => db.prepare(
    `select * from (select ${POST_COLUMNS}, ${at} as at, ${timeline ? "x.member_id" : "null"} as reposter from ${POST_TABLES}
       ${l.scope === "saved" ? "left join feed_saves sv on sv.post_id = p.id and sv.member_id = :me" : ""} ${passed}
       where ${where.join(" and ")}) ${edge} order by at desc, id desc limit ${size}`,
  );
  const run = (sql: ReturnType<typeof rows>, more: Record<string, string>) => {
    sql.setAllowUnknownNamedParameters(true); // `me` is only read by the lists that ask about her
    return sql.all({ ...args, ...more }) as PostRow[];
  };
  return {
    after: (cursor: [string, string] | null) => run(rows(cursor ? "where (at, id) < (:at, :id)" : "", PAGE + 1), cursor ? { at: cursor[0], id: cursor[1] } : {}),
    since: (top: string) => run(rows("where at > :top and author_id <> :me and coalesce(reposter, '') <> :me", PAGE + 1), { top }),
  };
}

/** What has come into her list since it was read: how many posts by others (21 stands for more), and up to three faces. */
export function feedNews(c: Ctx, input: unknown): { count: number; faces: { name: string; image?: string }[] } {
  const l = listOf(c, input);
  const top = str(isObject(input) ? input.top : undefined, "time", 40);
  const rows = reader(c.db, l).since(top);
  const visible = lookingVisible(c, rows.filter((r) => r.looking_for === 1));
  const seen = rows.filter((r) => r.looking_for === 0 || visible.has(r.author_id));
  const avatars = avatarRule(c), reach = reachOf(c.db, c.actor);
  const faces = [...new Map(seen.map((r) => [r.author_id, r])).values()].slice(0, 3).map((r) => author(r, avatars, reach, () => "")).map(({ name, image }) => ({ name, image }));
  return { count: seen.length, faces };
}

/** One page of the feed, newest first, with each post's loves and replies. `search` narrows it before it is paged. */
export function feed(c: Ctx, input: unknown, search: FeedSearch = {}): FeedPage {
  const { db } = c;
  const { member, ...list } = listOf(c, input);
  const { me, admin, hood } = list;
  const cursor = !isObject(input) || input.cursor == null ? null : parseCursor(input.cursor);
  const read = reader(db, { ...list, ids: searched(db, search) }).after;
  const writers = feedWriters(db, me);
  const within = writers ? "(p.audience <> 'area' or p.author_id in (select value from json_each(?)))" : "1";
  const named = writers ? [JSON.stringify(writers)] : [];
  // A Looking for post is her Looking for tab: only a reader that tab lets in sees it. Posts she can't see are passed
  // over and the next ones read, so a page is full whenever older posts she may see exist (up to READ_ROUNDS reads).
  const page: PostRow[] = [];
  let after = cursor;
  let next: string | null = null;
  for (let round = 0; round < READ_ROUNDS; round++) {
    const rows = read(after);
    const visible = lookingVisible(c, rows.filter((r) => r.looking_for === 1));
    let consumed: PostRow | undefined;
    for (const r of rows) {
      if (page.length === PAGE) break;
      consumed = r;
      if (r.looking_for === 0 || visible.has(r.author_id)) page.push(r);
    }
    const more = consumed !== rows.at(-1) || rows.length > PAGE;
    if (!consumed || !more) break;
    after = [consumed.at, consumed.id];
    if (page.length === PAGE || round === READ_ROUNDS - 1) { next = `${consumed.at}|${consumed.id}`; break; }
  }

  const weekAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const count = (sql: string, ...a: string[]) => (db.prepare(sql).get(...a) as { n: number }).n;
  const lately = db.prepare(`select p.body from feed_posts p join profiles a on a.id = p.author_id where ${ACTIVE} and ${SHOWN} and p.looking_for = 0 and ${within} and p.created_at >= ? and instr(p.body, '#') > 0`)
    .all(...named, weekAgo) as { body: string }[];
  const tags = new Map<string, number>();
  for (const { body } of lately) for (const tag of tagsIn(body)) tags.set(tag, (tags.get(tag) ?? 0) + 1);
  return {
    posts: toPosts(c, me.id, admin, page),
    next,
    top: page[0]?.at ?? null,
    tags: [...tags].map(([tag, posts]) => ({ tag, posts })).sort((x, y) => y.posts - x.posts || x.tag.localeCompare(y.tag)).slice(0, TAGS_SHOWN),
    muted: mutedBy(c, me.id),
    ...(member ? { member } : {}),
    ...(admin ? { reported: reportedCount(db) } : {}),
    neighborhood: hood,
    to: postsTo(db, me),
    week: count(`select count(*) as n from feed_posts p join profiles a on a.id = p.author_id where ${ACTIVE} and ${SHOWN} and ${LOOKING_SHOWN} and ${within} and p.created_at >= ?`, ...named, weekAgo),
    mine: {
      posts: count(`select count(*) as n from feed_posts p where p.author_id = ? and ${SHOWN}`, me.id),
      // Only lovers still in, like each post's own count (lovesOf).
      loves: count(
        `select count(*) as n from feed_loves l join feed_posts p on p.id = l.post_id join profiles a on a.id = l.member_id
         where p.author_id = ? and l.member_id <> ? and ${ACTIVE} and ${SHOWN}`, me.id, me.id),
    },
  };
}

/** `to`: whom her composer said the post goes to (`FeedPage.to`), when it said. */
export type NewPost = { kind: unknown; body: unknown; photos: { bytes: Uint8Array; alt: unknown }[]; to?: unknown;
  /** Who can see it (audience.ts); left out, her constellation. */ audience?: unknown;
  /** The numbers of the members she picked with @. */ mentions?: unknown;
  /** The post it quotes. */ quote?: unknown;
  /** `{ choices, days }` (kinds.ts). */ poll?: unknown };

/**
 * Posts as her. Every photo is checked before any is written; if a write or the insert fails, the files already
 * written are removed, so a failed post leaves nothing behind.
 */
/**
 * What she wrote, trimmed. A form post sends each line break as two characters, so they are one again before the length
 * the box counted is checked. Only invisible characters is nothing written.
 */
export function written(v: unknown, what: string, max: number): string {
  if (typeof v !== "string") throw bad(what);
  const body = v.replace(/\r\n?/g, "\n").trim();
  if (body.length > max) throw new AccessError(`Please keep your ${what} to ${max.toLocaleString("en-US")} characters.`, 400);
  return blank(body) ? "" : body;
}

/** A poll as it is stored: two to four different choices, open for one of the lengths offered. */
function pollFrom(v: unknown, now = Date.now()): string | null {
  if (v === undefined || v === null) return null;
  if (!isObject(v) || !Array.isArray(v.choices)) throw bad("poll");
  const choices = v.choices.map((x) => str(x, "choice", MAX_CHOICE).replace(/\s+/g, " ").trim()).filter((x) => !blank(x));
  if (choices.length < MIN_CHOICES || choices.length > MAX_CHOICES) throw new AccessError(`A poll needs ${MIN_CHOICES} to ${MAX_CHOICES} choices.`, 400);
  if (new Set(choices.map((x) => x.toLowerCase())).size < choices.length) throw new AccessError("Two of the poll’s choices are the same.", 400);
  if (!POLL_DAYS.some((d) => d === v.days)) throw bad("poll length");
  return JSON.stringify({ choices, closes: new Date(now + (v.days as number) * 86_400_000).toISOString() });
}

/**
 * Keeps whom a post or a reply names: of the members she picked (`sent`, their numbers), those whose "@Name" stands in
 * the words and who read this post themselves; anyone else stays plain words, and is told nothing. An edit keeps the
 * ones still named and tells only the new ones.
 */
export function saveMentions(c: Ctx, { postId, replyId = null, author, body, sent }: { postId: string; replyId?: string | null; author: string; body: string; sent: unknown }): void {
  if (sent !== undefined && sent !== null && !(Array.isArray(sent) && sent.every((n) => Number.isSafeInteger(n)))) throw bad("mention");
  const { owner, audience } = c.db.prepare("select author_id as owner, audience from feed_posts where id = ?").get(postId) as { owner: string; audience: Audience };
  const before = c.db.prepare("select id, member_id, name from feed_mentions where post_id = ? and reply_id is ?").all(postId, replyId) as { id: number; member_id: string; name: string }[];
  const picked = new Set((sent as number[] | null | undefined ?? []));
  const stands = (name: string) => mentionPattern([name])!.test(body);
  for (const m of before) if (!stands(m.name)) c.db.prepare("delete from feed_mentions where id = ?").run(m.id);
  if (!picked.size) return;
  const own = c.db.prepare("select id, catalogue_number as n, full_name from profiles where id = ? and status = 'approved' and directory_visible = 1 and catalogue_number is not null").get(owner) as { id: string; n: number; full_name: string } | undefined;
  const named = [...(own ? [own] : []), ...readersOf(c.db, owner, audience)]
    .filter((r) => r.id !== author && picked.has(r.n) && !before.some((m) => m.member_id === r.id) && stands(r.full_name)).slice(0, MAX_MENTIONS);
  for (const r of named) c.db.prepare("insert into feed_mentions (post_id, reply_id, member_id, name) values (?, ?, ?, ?) on conflict do nothing").run(postId, replyId, r.id, r.full_name);
  tellMentions(c.db, postId, author, named.map((r) => r.id));
}

export function createPost(c: Ctx, input: NewPost): { id: string } {
  const me = requireFeature(c.db, c.actor, "feedPosts");
  const to = postsTo(c.db, me);
  if (!to) throw new AccessError("Choose your neighborhood on your profile first: your posts go to your constellation.", 409, "NO_CONSTELLATION");
  const audience = oneOf(input.audience ?? "area", AUDIENCES, "audience");
  // Her neighborhood changed after the composer named whom she writes to: she reads the new name before anything is posted.
  if (audience === "area" && input.to !== undefined && input.to !== to) throw new AccessError("Your constellation has changed, so nothing was posted. Check who your post goes to, then post again.", 409, "AUDIENCE_CHANGED");
  const kind = oneOf(input.kind, FEED_KINDS, "post type");
  const body = written(input.body ?? "", "post", MAX_POST);
  if (input.photos.length > MAX_PHOTOS) throw new AccessError(`Up to ${MAX_PHOTOS} photos a post.`, 400);
  const poll = pollFrom(input.poll);
  if (poll && !body) throw new AccessError("Ask your poll’s question first.", 400);
  if (poll && input.photos.length) throw new AccessError("A post has photos or a poll, not both.", 400);
  if (!body && input.photos.length === 0) throw new AccessError("Write something or add a photo.", 400);
  const quote = input.quote === undefined || input.quote === null ? null : livePost(c, input.quote);
  const id = randomUUID();
  const photos = input.photos.map((p, i) => ({
    name: `${me.id}/${id}-${i + 1}.${checkImage(p.bytes, MAX_FEED_IMAGE_EDGE)}`,
    alt: str(p.alt ?? "", "photo description", MAX_ALT).trim(),
  }));
  try {
    photos.forEach((p, i) => writeMedia("feed", p.name, input.photos[i].bytes));
    tx(c.db, () => {
      c.db.prepare("insert into feed_posts (id, author_id, kind, body, photos, poll, quote_id, quoted, audience) values (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, me.id, kind, body, JSON.stringify(photos), poll, quote, quote ? 1 : 0, audience);
      saveMentions(c, { postId: id, author: me.id, body, sent: input.mentions });
      if (quote) tellQuote(c.db, quote, id, me.id);
    });
  } catch (error) {
    for (const p of photos) removeMedia("feed", p.name);
    throw error;
  }
  return { id };
}

/** Loves (`on`) or un-loves a post; returns its loves as she now sees them. */
export function love(c: Ctx, input: unknown): PostLoves {
  const me = requireMember(c.db, c.actor);
  if (!isObject(input) || typeof input.on !== "boolean") throw bad("love");
  const postId = livePost(c, input.postId);
  // A new love is on the post's author's bell (TWCN-19, notifications/tell.server.ts).
  if (input.on) tx(c.db, () => {
    if (c.db.prepare("insert into feed_loves (post_id, member_id) values (?, ?) on conflict do nothing").run(postId, me.id).changes) tellLove(c.db, postId, me.id);
  });
  else c.db.prepare("delete from feed_loves where post_id = ? and member_id = ?").run(postId, me.id);
  return lovesOf(c.db, me.id, [postId]).get(postId)!;
}

/** A reply sent again because its answer was lost is the one already there. */
const repliedOnce = replays<void>();

/** Replies as her; returns the post's replies. */
export function reply(c: Ctx, input: unknown): FeedReply[] {
  const me = requireFeature(c.db, c.actor, "feedPosts");
  if (!isObject(input)) throw bad("reply");
  const postId = livePost(c, input.postId);
  const body = written(input.body, "reply", MAX_REPLY);
  if (!body) throw new AccessError("Write a reply first.", 400);
  repliedOnce(input.attempt, [me.id, postId], { body, mentions: input.mentions }, () => tx(c.db, () => {
    const id = randomUUID();
    c.db.prepare("insert into feed_replies (id, post_id, author_id, body) values (?, ?, ?, ?)").run(id, postId, me.id, body);
    tellReply(c.db, postId, me.id);
    saveMentions(c, { postId, replyId: id, author: me.id, body, sent: input.mentions });
  }));
  return repliesOf(c, me.id, isAdmin(c.db, me), [postId]).get(postId)!;
}

/** Her own post, or any post for an admin (one audit_log row of ids when it is another's); its loves, replies and photos go with it. */
export function deletePost(c: Ctx, input: unknown): void {
  const me = requireMember(c.db, c.actor);
  const id = str(isObject(input) ? input.id : undefined, "post", 64);
  const row = c.db.prepare("select author_id, photos, article_id from feed_posts where id = ?").get(id) as { author_id: string; photos: string; article_id: string | null } | undefined;
  if (!row) throw GONE();
  if (row.article_id) throw new AccessError("This post is an article’s: unpublish the article, or an admin removes it.", 409);
  if (row.author_id !== me.id && !isAdmin(c.db, me)) throw new AccessError("You can only delete your own posts.");
  tx(c.db, () => {
    // Notices of its replies still waiting (a daily summary) go with it.
    for (const r of c.db.prepare("select distinct author_id from feed_replies where post_id = ?").all(id) as { author_id: string }[]) retireEmails(c.db, replyTopic(id, r.author_id));
    retireEmails(c.db, mentionTopic(id, row.author_id));
    for (const r of c.db.prepare("select distinct author_id from feed_replies where post_id = ?").all(id) as { author_id: string }[]) retireEmails(c.db, mentionTopic(id, r.author_id));
    c.db.prepare("delete from feed_posts where id = ?").run(id);
    if (row.author_id !== me.id) logAudit(c.db, { actor: me.id, kind: "feed.post_removed", subject: { type: "feed_post", id }, detail: { author: row.author_id } });
    // After the commit: a failed delete never loses a photo the post still shows.
    afterCommit(c.db, () => { for (const p of JSON.parse(row.photos) as { name: string }[]) removeMedia("feed", p.name); });
  });
}

/** Her own reply, or any reply for an admin (one audit_log row of ids when it is another's); returns the post's remaining replies, none of them once she may no longer read the post. */
export function deleteReply(c: Ctx, input: unknown): FeedReply[] {
  const me = requireMember(c.db, c.actor);
  const id = str(isObject(input) ? input.id : undefined, "reply", 64);
  const row = c.db.prepare("select author_id, post_id from feed_replies where id = ?").get(id) as { author_id: string; post_id: string } | undefined;
  if (!row) throw new AccessError("That reply has been removed.", 404);
  const admin = isAdmin(c.db, me);
  if (row.author_id !== me.id && !admin) throw new AccessError("You can only delete your own replies.");
  tx(c.db, () => {
    c.db.prepare("delete from feed_replies where id = ?").run(id);
    // The author isn't told later of a reply that is gone; another of the same woman's still is.
    if (!c.db.prepare("select 1 from feed_replies where post_id = ? and author_id = ?").get(row.post_id, row.author_id)) retireEmails(c.db, replyTopic(row.post_id, row.author_id));
    if (row.author_id !== me.id) logAudit(c.db, { actor: me.id, kind: "feed.reply_removed", subject: { type: "feed_reply", id }, detail: { author: row.author_id, post: row.post_id } });
  });
  // She may have moved since she wrote it (or the writer has): her reply goes, and the others aren't hers to read.
  return readsPost(c, row.post_id) ? repliesOf(c, me.id, admin, [row.post_id]).get(row.post_id)! : [];
}

/** Four full-size photos plus the words and the multipart overhead. */
export const MAX_FEED_REQUEST = MAX_PHOTOS * MAX_UPLOAD_BYTES + 64 * 1024;
// ponytail: 10 posts per member per 10 minutes, in memory (see rateLimit); members are vetted, this only stops a runaway.
const postLimit = rateLimit(10, 10 * 60 * 1000);
/** A post sent again because its answer was lost is the one already up. */
const postedOnce = replays<{ id: string }>();

/**
 * POST /api/feed (FormData `kind`, `body`, `to`, `audience`, then `photo` + `alt` pairs): size, membership and the per-member limit are
 * checked before the body is read.
 */
export function feedRequest(c: Ctx, request: Request): Promise<Response> {
  return respond(async () => {
    checkSize(request, MAX_FEED_REQUEST);
    const me = requireFeature(c.db, c.actor, "feedPosts");
    if (!postLimit(me.id)) throw new HttpError("That’s a lot of posts at once. Please wait a few minutes.", 429);
    const form = await readForm(request);
    const files = form.getAll("photo");
    const alts = form.getAll("alt");
    const photos = await Promise.all(files.map(async (f, i) => {
      if (typeof f === "string") throw bad("upload");
      return { bytes: new Uint8Array(await f.arrayBuffer()), alt: alts[i] ?? "" };
    }));
    const json = (name: string) => {
      const v = form.get(name);
      if (v === null) return undefined;
      try { return JSON.parse(str(v, name, 2000)) as unknown; } catch { throw bad(name); }
    };
    const post = { kind: form.get("kind"), body: form.get("body") ?? "", to: form.get("to") ?? undefined, audience: form.get("audience") ?? undefined, mentions: json("mentions"), quote: form.get("quote") ?? undefined, poll: json("poll") };
    const asked = { ...post, photos: photos.map((p) => [createHash("sha256").update(p.bytes).digest("hex"), p.alt]) };
    return postedOnce(request.headers.get("idempotency-key"), [me.id], asked, () => createPost(c, { ...post, photos }));
  });
}
