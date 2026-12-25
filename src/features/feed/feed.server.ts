// Server-only: the members' newsfeed (/feed; migration 0013, DESIGN.md "Newsfeed"). Approved members and admins read,
// post, love and reply; a member deletes her own posts and replies, an admin anyone's. Someone no longer approved (and
// not an admin) drops out of the feed with her posts, loves and replies, and her photos stop being served
// (canSeeFeedFolder). A post stays in its writer's constellation, whoever reads (reach.ts; owner's answer, 2026-12-19):
// the feed, a shared link, loves, replies and photos all ask it. Bodies and photo descriptions are plain text, never HTML.
import { createHash, randomUUID } from "node:crypto";
import type { Ctx } from "@/server/context.server";
import { afterCommit, tx, type DB } from "@/server/db";
import { logAudit } from "@/server/audit-log";
import { AccessError, isAdmin, requireMember } from "@/server/guard";
import { readsDirectory, requireFeature } from "@/server/entitlements";
import { areaNames, feedWriters, postReach, postsTo, reachOf, type Reach } from "@/server/reach";
import type { ConId } from "@/features/directory/constellations";
import { canSeeAvatarFolder, checkImage, MAX_FEED_IMAGE_EDGE, MAX_UPLOAD_BYTES, mediaUrl, removeMedia, writeMedia } from "@/server/media";
import { checkSize, HttpError, rateLimit, readForm, respond } from "@/server/request";
import { bad, blank, isObject, oneOf, str } from "@/server/validate";
import { matchesSearch } from "@/features/admin/format";
import { memberSlug } from "@/features/members/map";
import { excerptOf } from "@/features/articles/format";
import { lookingForReadable } from "@/features/lexicon/lexicon.server";
import { LOOKING_SHOWN } from "./looking-for.server";
import { FEED_FILTERS, FEED_KINDS, FEED_SCOPES, MAX_ALT, MAX_PHOTOS, MAX_POST, MAX_REPLY, type FeedKind } from "./kinds";
import { replays } from "@/server/replays";
import { retireEmails } from "@/server/outbox";
import { replyTopic, tellLove, tellReply } from "@/features/notifications/tell.server";

export type { FeedFilter, FeedKind, FeedScope } from "./kinds";
const PAGE = 20;
/** Reads of PAGE posts one page may take while passing over Looking for posts this reader can't see. */
const READ_ROUNDS = 5;

/** Who wrote it: only what the directory would show. `image` only when the reader may see her portrait; `slug` only when she has a member page. */
export type FeedAuthor = { name: string; line: string; /** Her constellation's name, "" without one. */ area: string; image?: string; slug?: string };
export type FeedPhoto = { url: string; alt: string };
export type FeedReply = { id: string; author: FeedAuthor; body: string; createdAt: string; canDelete: boolean };
/** `lovedBy`: up to two other members who loved it, most recent first. */
export type PostLoves = { loves: number; loved: boolean; lovedBy: string[] };
export type FeedPost = PostLoves & {
  id: string; kind: FeedKind; body: string; createdAt: string; author: FeedAuthor; photos: FeedPhoto[]; replies: FeedReply[]; canDelete: boolean;
  /** A member's new article (SYE-61): the post points at it, shown only while it is published. */
  article?: { slug: string; title: string; excerpt: string };
  /** Her Lexicon "Looking for" answer (SYE-84): it changes with her answer and goes when she clears it. */
  lookingFor?: true;
};
/** `next` is the cursor for older posts (null at the end). `week`: posts in the last seven days; `mine`: her own tally. */
export type FeedPage = { posts: FeedPost[]; next: string | null; neighborhood: string | null; week: number; mine: { posts: number; loves: number };
  /** Whom her own posts go to: her constellation, "everyone" (an admin with none), or null until she picks a neighborhood. */
  to: ConId | "everyone" | null;
};

export type AuthorRow = {
  author_id: string; full_name: string; role_title: string; business: string; neighborhood: string | null; avatar_path: string | null;
  directory_visible: number; status: string; catalogue_number: number | null;
};
type PostRow = AuthorRow & { id: string; kind: FeedKind; body: string; photos: string; created_at: string; looking_for: number; article_slug: string | null; article_title: string | null; article_body: string | null };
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
    slug: listed ? memberSlug({ name: row.full_name, catalogueNumber: row.catalogue_number! }) : undefined,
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
  const reach = reachOf(c.db, c.actor), area = areaNames(c.db);
  const rows = c.db.prepare(
    `select r.post_id, r.id, r.body, r.created_at, r.author_id, ${AUTHOR} from feed_replies r join profiles a on a.id = r.author_id
     where r.post_id in (${marks(postIds)}) and ${ACTIVE} order by r.post_id, r.created_at, r.rowid`,
  ).all(...postIds) as (ReplyRow & { post_id: string })[];
  for (const r of rows) {
    out.get(r.post_id)!.push({ id: r.id, author: author(r, avatars, reach, area), body: r.body, createdAt: r.created_at, canDelete: admin || r.author_id === me });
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
    `select p.looking_for, p.author_id, a.neighborhood from feed_posts p join profiles a on a.id = p.author_id
     where p.id = ? and ${ACTIVE} and ${SHOWN} and ${LOOKING_SHOWN}`,
  ).get(postId) as { looking_for: number; author_id: string; neighborhood: string | null } | undefined;
  return !!row && postReach(c.db, c.actor)(row.author_id) && (row.looking_for !== 1 || lookingVisible(c, [row]).has(row.author_id));
}

/** That post's id, or a 404. */
function livePost(c: Ctx, id: unknown): string {
  const postId = str(id, "post", 64);
  if (!readsPost(c, postId)) throw GONE();
  return postId;
}

/** The columns a post is drawn from, and the tables they come from. */
const POST_ROWS = `select p.id, p.kind, p.body, p.photos, p.created_at, p.looking_for, p.author_id, ar.slug as article_slug, ar.title as article_title, ar.body as article_body, ${AUTHOR}
     from feed_posts p join profiles a on a.id = p.author_id left join articles ar on ar.id = p.article_id`;

/**
 * The posts as she sees them, for rows she may see (the caller has checked). A fixed number of queries, however many
 * posts: loves and replies by post id, each author's portrait rule once.
 */
function toPosts(c: Ctx, me: string, admin: boolean, rows: PostRow[]): FeedPost[] {
  const ids = rows.map((r) => r.id);
  const avatars = avatarRule(c), reach = reachOf(c.db, c.actor), area = areaNames(c.db);
  const loves = lovesOf(c.db, me, ids);
  const replies = repliesOf(c, me, admin, ids, avatars);
  return rows.map((r): FeedPost => ({
    id: r.id, kind: r.kind, body: r.body, createdAt: r.created_at, author: author(r, avatars, reach, area),
    photos: (JSON.parse(r.photos) as { name: string; alt: string }[]).map((p) => ({ url: mediaUrl("feed", p.name)!, alt: p.alt })),
    ...loves.get(r.id)!,
    replies: replies.get(r.id)!,
    // An article's post goes with its article: she unpublishes it, an admin removes it.
    canDelete: !r.article_slug && (admin || r.author_id === me),
    ...(r.looking_for === 1 ? { lookingFor: true as const } : {}),
    ...(r.article_slug ? { article: { slug: r.article_slug, title: r.article_title!, excerpt: excerptOf(r.article_body!) } } : {}),
  }));
}

/**
 * The one post a shared link names (/feed?post=<id>), as the feed would show it: members only, and by the feed's own
 * rules (livePost), so a link never shows a post its reader couldn't have found there. Anything else is a 404.
 */
export function feedPost(c: Ctx, input: unknown): FeedPost {
  const me = requireMember(c.db, c.actor);
  const id = livePost(c, isObject(input) ? input.id : undefined);
  return toPosts(c, me.id, isAdmin(c.db, me), [c.db.prepare(`${POST_ROWS} where p.id = ?`).get(id) as PostRow])[0];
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

/** One page of the feed, newest first, with each post's loves and replies. `search` narrows it before it is paged. */
export function feed(c: Ctx, input: unknown, search: FeedSearch = {}): FeedPage {
  const me = requireMember(c.db, c.actor);
  const { db } = c;
  const options = isObject(input) ? input : {};
  const filter = oneOf(options.filter ?? "all", FEED_FILTERS, "filter");
  const scope = oneOf(options.scope ?? "all", FEED_SCOPES, "scope");
  const cursor = options.cursor == null ? null : parseCursor(options.cursor);
  const admin = isAdmin(db, me);
  const hood = (db.prepare("select neighborhood from profiles where id = ?").get(me.id) as { neighborhood: string | null } | undefined)?.neighborhood ?? null;

  // The writers she reads, as JSON; none named for an admin, who reads every post.
  const writers = feedWriters(db, me);
  const within = writers ? "p.author_id in (select value from json_each(?))" : "1";
  const named = writers ? [JSON.stringify(writers)] : [];
  const where = [ACTIVE, SHOWN, LOOKING_SHOWN, within];
  const args: string[] = [...named];
  // Following (migration 0087): only the writers she follows, and still only the ones whose posts reach her (`within`
  // above), so a follow of a member who is no longer in her constellation shows nothing. Her own posts are not here.
  if (scope === "following") { where.push("p.author_id in (select followed_id from follows where follower_id = ?)"); args.push(me.id); }
  if (filter === "hood") { where.push(hood ? "a.neighborhood = ?" : "0"); if (hood) args.push(hood); }
  if (filter === "asks") where.push("p.kind in ('ask', 'offer')");
  if (filter === "gatherings") where.push("p.kind = 'gathering'");
  const found = searched(db, search);
  if (found) { where.push("p.id in (select value from json_each(?))"); args.push(JSON.stringify(found)); }
  const read = (after: [string, string] | null) => db.prepare(
    `${POST_ROWS}
     where ${[...where, ...(after ? ["(p.created_at, p.id) < (?, ?)"] : [])].join(" and ")} order by p.created_at desc, p.id desc limit ${PAGE + 1}`,
  ).all(...args, ...(after ?? [])) as PostRow[];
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
    after = [consumed.created_at, consumed.id];
    if (page.length === PAGE || round === READ_ROUNDS - 1) { next = `${consumed.created_at}|${consumed.id}`; break; }
  }

  const weekAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const count = (sql: string, ...a: string[]) => (db.prepare(sql).get(...a) as { n: number }).n;
  return {
    posts: toPosts(c, me.id, admin, page),
    next,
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
export type NewPost = { kind: unknown; body: unknown; photos: { bytes: Uint8Array; alt: unknown }[]; to?: unknown };

/**
 * Posts as her. Every photo is checked before any is written; if a write or the insert fails, the files already
 * written are removed, so a failed post leaves nothing behind.
 */
/**
 * What she wrote, trimmed. A form post sends each line break as two characters, so they are one again before the length
 * the box counted is checked. Only invisible characters is nothing written.
 */
function written(v: unknown, what: string, max: number): string {
  if (typeof v !== "string") throw bad(what);
  const body = v.replace(/\r\n?/g, "\n").trim();
  if (body.length > max) throw new AccessError(`Please keep your ${what} to ${max.toLocaleString("en-US")} characters.`, 400);
  return blank(body) ? "" : body;
}

export function createPost(c: Ctx, input: NewPost): { id: string } {
  const me = requireFeature(c.db, c.actor, "feedPosts");
  const to = postsTo(c.db, me);
  if (!to) throw new AccessError("Choose your neighborhood on your profile first: your posts go to your constellation.", 409, "NO_CONSTELLATION");
  // Her neighborhood changed after the composer named whom she writes to: she reads the new name before anything is posted.
  if (input.to !== undefined && input.to !== to) throw new AccessError("Your constellation has changed, so nothing was posted. Check who your post goes to, then post again.", 409, "AUDIENCE_CHANGED");
  const kind = oneOf(input.kind, FEED_KINDS, "post type");
  const body = written(input.body ?? "", "post", MAX_POST);
  if (input.photos.length > MAX_PHOTOS) throw new AccessError(`Up to ${MAX_PHOTOS} photos a post.`, 400);
  if (!body && input.photos.length === 0) throw new AccessError("Write something or add a photo.", 400);
  const id = randomUUID();
  const photos = input.photos.map((p, i) => ({
    name: `${me.id}/${id}-${i + 1}.${checkImage(p.bytes, MAX_FEED_IMAGE_EDGE)}`,
    alt: str(p.alt ?? "", "photo description", MAX_ALT).trim(),
  }));
  try {
    photos.forEach((p, i) => writeMedia("feed", p.name, input.photos[i].bytes));
    c.db.prepare("insert into feed_posts (id, author_id, kind, body, photos) values (?, ?, ?, ?, ?)").run(id, me.id, kind, body, JSON.stringify(photos));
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
  repliedOnce(input.attempt, [me.id, postId], body, () => tx(c.db, () => {
    c.db.prepare("insert into feed_replies (id, post_id, author_id, body) values (?, ?, ?, ?)").run(randomUUID(), postId, me.id, body);
    tellReply(c.db, postId, me.id);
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
 * POST /api/feed (FormData `kind`, `body`, `to`, then `photo` + `alt` pairs): size, membership and the per-member limit are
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
    const post = { kind: form.get("kind"), body: form.get("body") ?? "", to: form.get("to") ?? undefined };
    const asked = { ...post, photos: photos.map((p) => [createHash("sha256").update(p.bytes).digest("hex"), p.alt]) };
    return postedOnce(request.headers.get("idempotency-key"), [me.id], asked, () => createPost(c, { ...post, photos }));
  });
}
