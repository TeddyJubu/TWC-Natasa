// Server-only: the new notifications' senders (TWCN-19, PR 3; docs/agents/notifications.md), one per thing that
// happened, each called by the code where it happens, in its transaction. Each looks up who to tell and hands notify()
// the wording from texts.ts; notify() decides (and sends nothing while NOTIFY_NEW is off).
import type { DB } from "@/server/db";
import { appUrl } from "@/server/config";
import { firstName, notify, notifyAdmins, notifyBell, oneLine } from "@/server/notify";
import {
  adminFormAnswerMail, adminGuestAcceptedMail, adminGuestRsvpMail, adminHeadshotMail, adminReportMail, guestAcceptedMail, guestbookApprovedMail, guestbookWaitingMail,
  headshotDecidedMail, mentionMail, replyMail,
} from "./texts";
import { guestRsvpTopic } from "./guest-topic";

type Person = { id: string; email: string; name: string };
/** An account's address and the name on her profile (else her account's). */
function person(db: DB, id: string): Person | null {
  const row = db.prepare(`select u.id, lower(u.email) as email, coalesce(nullif(trim(p.full_name), ''), u.name, '') as name
    from "user" u left join profiles p on p.id = u.id where u.id = ?`).get(id) as Person | undefined;
  return row ?? null;
}

/** Where a post's notices lead: the feed, opened on that post. */
const postPath = (id: string) => `/feed?post=${encodeURIComponent(id)}` as const;
/** Whether mail of this topic was queued in the last day: writing, deleting and writing again tells her once. */
const toldToday = (db: DB, topic: string, now = Date.now()) =>
  !!db.prepare("select 1 from outbox where topic = ? and created_at > ? union all select 1 from notification_digest where topic = ? limit 1").get(topic, now - 86_400_000, topic);

/** A Guestbook note's mail, by whose book and whose note: retired with the note, and gone with either account (erase-person.ts). */
export const guestbookTopic = (ownerId: string, writerId: string) => `guestbook:${ownerId}:${writerId}`;
/** The mail that her note was approved. */
export const approvedTopic = (ownerId: string, writerId: string) => `${guestbookTopic(ownerId, writerId)}:approved`;

/** A reply's mail, by the post and who replied: retired with the reply or the post, and gone with the replier's account (erase-person.ts). */
export const replyTopic = (postId: string, replierId: string) => `feed-reply:${postId}:${replierId}`;

/** A reply on a feed post: its author is told (never for her own reply). */
export function tellReply(db: DB, postId: string, replierId: string, now?: number): void {
  const post = db.prepare("select author_id, looking_for from feed_posts where id = ?").get(postId) as { author_id: string; looking_for: number } | undefined;
  if (!post || post.author_id === replierId) return;
  const [author, replier] = [person(db, post.author_id), person(db, replierId)];
  if (!author || !replier) return;
  notify(db, { kind: "feed.reply", to: author.email, userId: author.id, person: firstName(replier.name), topic: replyTopic(postId, replierId), link: postPath(postId),
    ...replyMail(appUrl(), firstName(author.name), firstName(replier.name), post.looking_for === 1, postPath(postId)) }, now);
}

const muted = (db: DB, member: string, other: string) => !!db.prepare("select 1 from feed_mutes where member_id = ? and muted_id = ?").get(member, other);
/** A mention's mail, by the post and who named her: retired with the post, and gone with the writer's account (erase-person.ts). */
export const mentionTopic = (postId: string, writerId: string) => `feed-mention:${postId}:${writerId}`;

/** Members named with @ in a post or in a reply under it: each is told, unless she has muted the writer, or it is a reply on her own post, which has told her. */
export function tellMentions(db: DB, postId: string, writerId: string, memberIds: string[], now?: number): void {
  const writer = person(db, writerId);
  const owner = (db.prepare("select author_id from feed_posts where id = ?").get(postId) as { author_id: string } | undefined)?.author_id;
  if (!writer || !owner) return;
  const topic = mentionTopic(postId, writerId);
  for (const id of memberIds) {
    if (id === writerId || id === owner || muted(db, id, writerId)) continue;
    const to = person(db, id);
    if (to) notify(db, { kind: "feed.mention", to: to.email, userId: to.id, person: firstName(writer.name), topic, link: postPath(postId), ...mentionMail(appUrl(), firstName(to.name), firstName(writer.name), postPath(postId)) }, now);
  }
}

/** Her post passed on, or quoted (`quoteId`, the new post): on her bell only, never for her own doing or from a member she muted. */
export function tellRepost(db: DB, postId: string, memberId: string, now?: number): void {
  const post = db.prepare("select author_id from feed_posts where id = ?").get(postId) as { author_id: string } | undefined;
  if (post && post.author_id !== memberId && !muted(db, post.author_id, memberId)) notifyBell(db, { kind: "feed.repost", userId: post.author_id, ref: `feed-repost:${postId}`, link: postPath(postId) }, now);
}
export function tellQuote(db: DB, postId: string, quoteId: string, memberId: string, now?: number): void {
  const post = db.prepare("select author_id from feed_posts where id = ?").get(postId) as { author_id: string } | undefined;
  if (post && post.author_id !== memberId && !muted(db, post.author_id, memberId)) notifyBell(db, { kind: "feed.quote", userId: post.author_id, ref: `feed-quote:${quoteId}`, link: postPath(quoteId) }, now);
}

/** A like on her reply: on her bell only. */
export function tellReplyLove(db: DB, replyId: string, memberId: string, now?: number): void {
  const r = db.prepare("select author_id, post_id from feed_replies where id = ?").get(replyId) as { author_id: string; post_id: string } | undefined;
  if (r && r.author_id !== memberId) notifyBell(db, { kind: "feed.reply_love", userId: r.author_id, ref: `feed-reply-love:${replyId}`, link: postPath(r.post_id) }, now);
}

/** A post was reported for the first time: the admins are told, with nothing of the post, who wrote it or who reported it. */
export function tellReport(db: DB, postId: string, now?: number): void {
  notifyAdmins(db, { kind: "admin.feed_report", topic: `feed-report:${postId}`, ...adminReportMail(appUrl(), postPath(postId)) }, now);
}

/** A love on a feed post: on its author's bell only (never for her own). */
export function tellLove(db: DB, postId: string, loverId: string, now?: number): void {
  const post = db.prepare("select author_id from feed_posts where id = ?").get(postId) as { author_id: string } | undefined;
  if (post && post.author_id !== loverId) notifyBell(db, { kind: "feed.love", userId: post.author_id, ref: `feed-love:${postId}`, link: postPath(postId) }, now);
}

/** A Guestbook note left: its owner is told it waits for her yes. */
export function tellGuestbookWaiting(db: DB, ownerId: string, writerId: string, now?: number): void {
  const [owner, writer] = [person(db, ownerId), person(db, writerId)];
  const topic = guestbookTopic(ownerId, writerId);
  if (owner && writer) notify(db, { kind: "guestbook.waiting", to: owner.email, userId: owner.id, person: firstName(writer.name), topic, ...(toldToday(db, topic, now) ? { noEmail: true as const } : {}), ...guestbookWaitingMail(appUrl(), firstName(owner.name), firstName(writer.name)) }, now);
}

/** A Guestbook note approved: its writer is told. */
export function tellGuestbookApproved(db: DB, noteId: number, now?: number): void {
  const note = db.prepare("select owner_id, writer_id from guestbook_notes where id = ?").get(noteId) as { owner_id: string; writer_id: string } | undefined;
  if (!note) return;
  const [owner, writer] = [person(db, note.owner_id), person(db, note.writer_id)];
  // Approved, taken down and approved again tells her once.
  const topic = approvedTopic(note.owner_id, note.writer_id);
  if (owner && writer) notify(db, { kind: "guestbook.approved", to: writer.email, userId: writer.id, person: firstName(owner.name), topic, ...(toldToday(db, topic, now) ? { noEmail: true as const } : {}), ...guestbookApprovedMail(appUrl(), firstName(writer.name), firstName(owner.name)) }, now);
}

/** An admin confirmed or declined a headshot request: the member who asked is told, and whether her payment stands (`paid`). */
export function tellHeadshotDecided(db: DB, bookingId: string, status: "confirmed" | "declined", paid = false, now?: number): void {
  const row = db.prepare("select user_id from headshot_bookings where id = ?").get(bookingId) as { user_id: string } | undefined;
  const member = row ? person(db, row.user_id) : null;
  if (member) notify(db, { kind: "headshot.decided", to: member.email, userId: member.id, ...headshotDecidedMail(appUrl(), firstName(member.name), status === "confirmed", paid) }, now);
}

/** A headshot request came in: the admins are told. */
export function tellHeadshotRequest(db: DB, userId: string, now?: number): void {
  const member = person(db, userId);
  if (member) notifyAdmins(db, { kind: "admin.headshot", topic: `headshot-alert:${userId}`, ...adminHeadshotMail(appUrl(), oneLine(member.name) || "A member") }, now);
}

/** A member's guest accepted (and signed the waiver): the member and the admins are told. */
export function tellGuestAccepted(db: DB, invited: { id: string; member_id: string; guest_name: string }, title: string, now?: number): void {
  const member = person(db, invited.member_id);
  if (!member) return;
  const event = oneLine(title);
  // Under the invitation, so both go when the member or her guest is erased.
  const topic = `guest-accepted:${invited.id}`;
  notify(db, { kind: "event.guest_accepted", to: member.email, userId: member.id, person: firstName(invited.guest_name), topic, ...guestAcceptedMail(appUrl(), firstName(member.name), firstName(invited.guest_name), event) }, now);
  notifyAdmins(db, { kind: "admin.guest_accepted", topic, ...adminGuestAcceptedMail(appUrl(), oneLine(member.name) || "a member", event) }, now);
}

/**
 * A visitor answered Going or Maybe on an event's page: the admins are told once per guest and event, however often she
 * changes her answer (while the outbox keeps the first notice, 30 days). Never throws: her seat is already taken in Cal.
 */
export function tellGuestRsvp(db: DB, eventUid: string, guest: { name: string; email: string; status: string; plusOnes?: number }, title: string | undefined, now?: number): void {
  if (guest.status !== "GOING" && guest.status !== "MAYBE") return;
  try {
    const topic = guestRsvpTopic(guest.email, eventUid);
    if (db.prepare("select 1 from outbox where topic = ? union all select 1 from notifications where ref = ? limit 1").get(topic, topic)) return;
    notifyAdmins(db, { kind: "admin.guest_rsvp", topic, ...adminGuestRsvpMail(appUrl(), oneLine(guest.name), oneLine(title ?? "") || "an event", guest.status, guest.plusOnes) }, now);
  } catch (error) {
    console.error("[cal] guest RSVP alert:", (error as Error | null)?.name ?? "error");
  }
}

/** Someone answered a custom form: the admins are told. */
export function tellFormAnswer(db: DB, formId: string, now?: number): void {
  const form = db.prepare("select name from custom_forms where id = ?").get(formId) as { name: string } | undefined;
  if (form) notifyAdmins(db, { kind: "admin.form_answer", ...adminFormAnswerMail(appUrl(), oneLine(form.name), formId) }, now);
}
