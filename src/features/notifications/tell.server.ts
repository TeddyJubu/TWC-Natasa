// Server-only: the new notifications' senders (TWCN-19, PR 3; docs/agents/notifications.md), one per thing that
// happened, each called by the code where it happens, in its transaction. Each looks up who to tell and hands notify()
// the wording from texts.ts; notify() decides (and sends nothing while NOTIFY_NEW is off).
import type { DB } from "@/server/db";
import { appUrl } from "@/server/config";
import { firstName, notify, notifyAdmins, notifyBell, oneLine } from "@/server/notify";
import {
  adminFormAnswerMail, adminGuestAcceptedMail, adminHeadshotMail, guestAcceptedMail, guestbookApprovedMail, guestbookWaitingMail,
  headshotDecidedMail, replyMail,
} from "./texts";

type Person = { id: string; email: string; name: string };
/** An account's address and the name on her profile (else her account's). */
function person(db: DB, id: string): Person | null {
  const row = db.prepare(`select u.id, lower(u.email) as email, coalesce(nullif(trim(p.full_name), ''), u.name, '') as name
    from "user" u left join profiles p on p.id = u.id where u.id = ?`).get(id) as Person | undefined;
  return row ?? null;
}

/** A reply on a feed post: its author is told (never for her own reply). */
export function tellReply(db: DB, postId: string, replierId: string, now?: number): void {
  const post = db.prepare("select author_id, looking_for from feed_posts where id = ?").get(postId) as { author_id: string; looking_for: number } | undefined;
  if (!post || post.author_id === replierId) return;
  const [author, replier] = [person(db, post.author_id), person(db, replierId)];
  if (!author || !replier) return;
  notify(db, { kind: "feed.reply", to: author.email, userId: author.id, person: firstName(replier.name), ...replyMail(appUrl(), firstName(author.name), firstName(replier.name), post.looking_for === 1) }, now);
}

/** A love on a feed post: on its author's bell only (never for her own). */
export function tellLove(db: DB, postId: string, loverId: string, now?: number): void {
  const post = db.prepare("select author_id from feed_posts where id = ?").get(postId) as { author_id: string } | undefined;
  if (post && post.author_id !== loverId) notifyBell(db, { kind: "feed.love", userId: post.author_id, ref: `feed-love:${postId}` }, now);
}

/** A Guestbook note left: its owner is told it waits for her yes. */
export function tellGuestbookWaiting(db: DB, ownerId: string, writerId: string, now?: number): void {
  const [owner, writer] = [person(db, ownerId), person(db, writerId)];
  if (owner && writer) notify(db, { kind: "guestbook.waiting", to: owner.email, userId: owner.id, person: firstName(writer.name), ...guestbookWaitingMail(appUrl(), firstName(owner.name), firstName(writer.name)) }, now);
}

/** A Guestbook note approved: its writer is told. */
export function tellGuestbookApproved(db: DB, noteId: number, now?: number): void {
  const note = db.prepare("select owner_id, writer_id from guestbook_notes where id = ?").get(noteId) as { owner_id: string; writer_id: string } | undefined;
  if (!note) return;
  const [owner, writer] = [person(db, note.owner_id), person(db, note.writer_id)];
  if (owner && writer) notify(db, { kind: "guestbook.approved", to: writer.email, userId: writer.id, person: firstName(owner.name), ...guestbookApprovedMail(appUrl(), firstName(writer.name), firstName(owner.name)) }, now);
}

/** An admin confirmed or declined a headshot request: the member who asked is told. */
export function tellHeadshotDecided(db: DB, bookingId: string, status: "confirmed" | "declined", now?: number): void {
  const row = db.prepare("select user_id from headshot_bookings where id = ?").get(bookingId) as { user_id: string } | undefined;
  const member = row ? person(db, row.user_id) : null;
  if (member) notify(db, { kind: "headshot.decided", to: member.email, userId: member.id, ...headshotDecidedMail(appUrl(), firstName(member.name), status === "confirmed") }, now);
}

/** A headshot request came in: the admins are told. */
export function tellHeadshotRequest(db: DB, userId: string, now?: number): void {
  const member = person(db, userId);
  if (member) notifyAdmins(db, { kind: "admin.headshot", ...adminHeadshotMail(appUrl(), oneLine(member.name) || "A member") }, now);
}

/** A member's guest accepted (and signed the waiver): the member and the admins are told. */
export function tellGuestAccepted(db: DB, invited: { member_id: string; guest_name: string }, title: string, now?: number): void {
  const member = person(db, invited.member_id);
  if (!member) return;
  const event = oneLine(title);
  notify(db, { kind: "event.guest_accepted", to: member.email, userId: member.id, person: firstName(invited.guest_name), ...guestAcceptedMail(appUrl(), firstName(member.name), firstName(invited.guest_name), event) }, now);
  notifyAdmins(db, { kind: "admin.guest_accepted", ...adminGuestAcceptedMail(appUrl(), oneLine(member.name) || "a member", event) }, now);
}

/** Someone answered a custom form: the admins are told. */
export function tellFormAnswer(db: DB, formId: string, now?: number): void {
  const form = db.prepare("select name from custom_forms where id = ?").get(formId) as { name: string } | undefined;
  if (form) notifyAdmins(db, { kind: "admin.form_answer", ...adminFormAnswerMail(appUrl(), oneLine(form.name), formId) }, now);
}
