// Server-only: what a member does with a post besides writing one (migration 0093; owner's request, 2026-12-27): repost
// it, save it, vote in its poll, change her own words for an hour or who can see them at any time, like a reply, mute a
// member, report a post. Every one
// goes through the feed's own door (`livePost`): a post she can't read is the missing post's 404.
import type { Ctx } from "@/server/context.server";
import { tx } from "@/server/db";
import { logAudit } from "@/server/audit-log";
import { AccessError, requireAdmin, requireMember } from "@/server/guard";
import { requireFeature } from "@/server/entitlements";
import { postsTo } from "@/server/reach";
import { bad, isObject, oneOf, str } from "@/server/validate";
import { tellReplyLove, tellReport, tellRepost } from "@/features/notifications/tell.server";
import { AUDIENCES, widens, type Audience } from "./audience";
import { EDIT_MINUTES, MAX_POST, REPORT_REASONS } from "./kinds";
import { drawPost, livePost, saveMentions, written, type FeedPost } from "./feed.server";
import { memberByNumber, membersFor, pollsOf, readersOf, replyLovesOf, repostsOf, type FeedMember, type Poll, type Reposts } from "./social-read.server";

const onOf = (input: unknown, what: string): { on: boolean } & Record<string, unknown> => {
  if (!isObject(input) || typeof input.on !== "boolean") throw bad(what);
  return input as { on: boolean };
};
const authorOf = (c: Ctx, postId: string) => (c.db.prepare("select author_id from feed_posts where id = ?").get(postId) as { author_id: string }).author_id;

/** Passes a post on to the top of the feed (`on`), or takes that back. Comes with posting, and is never of her own post. */
export function repost(c: Ctx, input: unknown): Reposts {
  const { on, postId: sent } = onOf(input, "repost");
  const me = requireFeature(c.db, c.actor, "feedPosts");
  const postId = livePost(c, sent);
  if (on && authorOf(c, postId) === me.id) throw new AccessError("That’s your own post.", 400);
  if (on) tx(c.db, () => {
    if (c.db.prepare("insert into feed_reposts (post_id, member_id) values (?, ?) on conflict do nothing").run(postId, me.id).changes) tellRepost(c.db, postId, me.id);
  });
  else c.db.prepare("delete from feed_reposts where post_id = ? and member_id = ?").run(postId, me.id);
  return repostsOf(c.db, me.id, [postId]).get(postId)!;
}

/** Saves a post for later, or lets it go. Nobody else is told, and nothing counts it. */
export function savePost(c: Ctx, input: unknown): { saved: boolean } {
  const { on, postId: sent } = onOf(input, "save");
  const me = requireMember(c.db, c.actor);
  const postId = livePost(c, sent);
  if (on) c.db.prepare("insert into feed_saves (post_id, member_id) values (?, ?) on conflict do nothing").run(postId, me.id);
  else c.db.prepare("delete from feed_saves where post_id = ? and member_id = ?").run(postId, me.id);
  return { saved: on };
}

/** Her one vote in a poll: never changed, and never after it closes. */
export function vote(c: Ctx, input: unknown, now = Date.now()): Poll {
  const me = requireMember(c.db, c.actor);
  if (!isObject(input)) throw bad("vote");
  const postId = livePost(c, input.postId);
  const row = c.db.prepare("select id, author_id, poll from feed_posts where id = ?").get(postId) as { id: string; author_id: string; poll: string | null };
  const poll = pollsOf(c.db, me.id, [row], now).get(postId);
  if (!poll || typeof input.choice !== "number" || !Number.isInteger(input.choice) || !poll.choices[input.choice]) throw bad("vote");
  if (poll.closed) throw new AccessError("This poll has closed.", 409);
  if (poll.voted !== null) throw new AccessError("You’ve already voted in this poll.", 409);
  c.db.prepare("insert into feed_votes (post_id, member_id, choice) values (?, ?, ?)").run(postId, me.id, input.choice);
  return pollsOf(c.db, me.id, [row], now).get(postId)!;
}

/**
 * Her own post's words, changed within the hour. A poll's question stays, so nobody's vote ends up under other words;
 * an article's and a Looking for's words are changed where they are written.
 */
export function editPost(c: Ctx, input: unknown, now = Date.now()): FeedPost {
  const me = requireFeature(c.db, c.actor, "feedPosts");
  if (!isObject(input)) throw bad("post");
  const postId = livePost(c, input.id);
  const row = c.db.prepare("select author_id, body, photos, created_at, article_id, looking_for, poll from feed_posts where id = ?").get(postId) as
    { author_id: string; body: string; photos: string; created_at: string; article_id: string | null; looking_for: number; poll: string | null };
  if (row.author_id !== me.id) throw new AccessError("You can only edit your own posts.");
  if (row.article_id || row.looking_for === 1 || row.poll) throw new AccessError("This post can’t be edited.", 409);
  if (now - Date.parse(row.created_at) > EDIT_MINUTES * 60_000) throw new AccessError("A post can be edited for an hour after it goes up. You can still delete it and post again.", 409);
  const body = written(input.body, "post", MAX_POST);
  if (!body && row.photos === "[]") throw new AccessError("Write something, or delete the post.", 400);
  if (body !== row.body) tx(c.db, () => {
    c.db.prepare("update feed_posts set body = ?, edited_at = ? where id = ?").run(body, new Date(now).toISOString(), postId);
    saveMentions(c, { postId, author: me.id, body, sent: input.mentions });
  });
  return drawPost(c, postId);
}

/**
 * Who can see her own post, changed whenever she likes; everything that reads it asks afresh, so a narrower choice shuts
 * its public page and its photos at once. Letting more people in comes with posting; keeping it closer is never refused.
 */
export function setAudience(c: Ctx, input: unknown): FeedPost {
  const me = requireMember(c.db, c.actor);
  if (!isObject(input)) throw bad("post");
  const audience = oneOf(input.audience, AUDIENCES, "audience");
  const postId = livePost(c, input.id);
  const row = c.db.prepare("select author_id, audience, article_id, looking_for from feed_posts where id = ?").get(postId) as { author_id: string; audience: Audience; article_id: string | null; looking_for: number };
  if (row.author_id !== me.id) throw new AccessError("You can only change who sees your own posts.");
  if (row.article_id) throw new AccessError("Who can see this is chosen in the article itself.", 409);
  if (row.looking_for === 1) throw new AccessError("Who can see this follows your Looking for tab.", 409);
  if (widens(row.audience, audience)) requireFeature(c.db, c.actor, "feedPosts");
  if (audience === "area" && !postsTo(c.db, me)) throw new AccessError("Choose your neighborhood on your profile first: it decides your constellation.", 409, "NO_CONSTELLATION");
  c.db.prepare("update feed_posts set audience = ? where id = ?").run(audience, postId);
  return drawPost(c, postId);
}

/** Likes a reply, or takes the like back. */
export function loveReply(c: Ctx, input: unknown): { loves: number; loved: boolean } {
  const { on, replyId: sent } = onOf(input, "like");
  const me = requireMember(c.db, c.actor);
  const replyId = str(sent, "reply", 64);
  const row = c.db.prepare(`select r.post_id from feed_replies r join profiles a on a.id = r.author_id
    where r.id = ? and (a.status = 'approved' or exists (select 1 from user_roles u where u.user_id = a.id and u.role = 'admin'))`).get(replyId) as { post_id: string } | undefined;
  if (!row) throw new AccessError("That reply has been removed.", 404);
  livePost(c, row.post_id);
  if (on) tx(c.db, () => {
    if (c.db.prepare("insert into feed_reply_loves (reply_id, member_id) values (?, ?) on conflict do nothing").run(replyId, me.id).changes) tellReplyLove(c.db, replyId, me.id);
  });
  else c.db.prepare("delete from feed_reply_loves where reply_id = ? and member_id = ?").run(replyId, me.id);
  return replyLovesOf(c.db, me.id, [replyId]).get(replyId) ?? { loves: 0, loved: false };
}

/** Keeps a member's posts and reposts out of her feed, or lets them back in. The member is told nothing. Letting back in is never refused. */
export function mute(c: Ctx, input: unknown): { muted: boolean } {
  const { on, member } = onOf(input, "mute");
  const me = requireMember(c.db, c.actor);
  if (!on) {
    if (typeof member !== "number") throw bad("member");
    c.db.prepare("delete from feed_mutes where member_id = ? and muted_id = (select id from profiles where catalogue_number = ?)").run(me.id, member);
    return { muted: false };
  }
  const found = memberByNumber(c, member);
  if (!found) throw new AccessError("We couldn’t find that member in the directory.", 404);
  if (found.id === me.id) throw new AccessError("That’s you.", 400);
  c.db.prepare("insert into feed_mutes (member_id, muted_id) values (?, ?) on conflict do nothing").run(me.id, found.id);
  return { muted: true };
}

/** Asks the admins to look at a post. They are told once per post, and see why but never who. */
export function reportPost(c: Ctx, input: unknown): { reported: true } {
  const me = requireMember(c.db, c.actor);
  if (!isObject(input)) throw bad("report");
  const postId = livePost(c, input.postId);
  const reason = oneOf(input.reason, REPORT_REASONS, "reason");
  if (authorOf(c, postId) === me.id) throw new AccessError("That’s your own post. You can delete it.", 400);
  tx(c.db, () => {
    const first = !c.db.prepare("select 1 from feed_reports where post_id = ?").get(postId);
    c.db.prepare("insert into feed_reports (post_id, member_id, reason) values (?, ?, ?) on conflict (post_id, member_id) do update set reason = excluded.reason").run(postId, me.id, reason);
    if (first) tellReport(c.db, postId);
  });
  return { reported: true };
}

/** An admin has looked at a reported post and it stays up: its reports go. */
export function clearReports(c: Ctx, input: unknown): { cleared: number } {
  const me = requireAdmin(c.db, c.actor);
  const id = str(isObject(input) ? input.postId : undefined, "post", 64);
  return tx(c.db, () => {
    const cleared = Number(c.db.prepare("delete from feed_reports where post_id = ?").run(id).changes);
    if (cleared) logAudit(c.db, { actor: me.id, kind: "feed.reports_cleared", subject: { type: "feed_post", id }, detail: { reports: cleared } });
    return { cleared };
  });
}

/** Whom she may name with @: the members who will read it, those of her own post for its `audience` or, with `postId`, of the post she replies under. */
export function mentionable(c: Ctx, input: unknown): FeedMember[] {
  const me = requireFeature(c.db, c.actor, "feedPosts");
  const sent = isObject(input) ? input : {};
  const post = sent.postId == null ? { author_id: me.id, audience: oneOf(sent.audience ?? "area", AUDIENCES, "audience") }
    : c.db.prepare("select author_id, audience from feed_posts where id = ?").get(livePost(c, sent.postId)) as { author_id: string; audience: Audience };
  const author = post.author_id;
  // readersOf leaves the post's own author out: under someone else's post, she is the one most replies name.
  const rows = readersOf(c.db, author, post.audience).filter((r) => r.id !== me.id);
  const own = author === me.id ? null : authorRow(c, author);
  return membersFor(c, own ? [own, ...rows] : rows);
}
const authorRow = (c: Ctx, id: string) => c.db.prepare(
  "select a.id, a.catalogue_number as n, a.full_name, a.role_title, a.business, a.avatar_path from profiles a where a.id = ? and a.status = 'approved' and a.directory_visible = 1 and a.catalogue_number is not null",
).get(id) as Parameters<typeof membersFor>[1][number] | undefined ?? null;
