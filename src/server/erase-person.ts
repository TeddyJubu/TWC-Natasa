// Server-only: erasing a person (audit A-22, task M-8a; owner's answer to question 36, 2026-12-05: erase everything
// keyed by her address). One transaction over the app's own tables, so she is either wholly gone or not touched.
// Her account row goes inside it; with the account go her profile, roles, sessions, sign-in methods, the rows of the retired second factor (0038),
// RSVPs, headshot bookings, requests to host a Zoom, calendar link, member links, reviews, Spotlight answers, newsfeed posts, loves and replies, the follows she made and those made of her,
// chat messages, the private rooms she joined, her online status, and her email automation runs with their steps (`on delete cascade`). Notes and logged actions on her applications go with the applications, and so do the cards
// saved on them (`billing_setups`). Her Stripe customer, subscriptions, billing jobs and tickets stay as rows that name no one
// (`on delete set null`): only Stripe's ids, so a cancellation still finds her subscription. Her upload folders
// are files, removed after the commit (`eraseUploads`), and so is a portrait still waiting on her imported record or application (0074, 0080):
// `erasePerson` returns those, for the caller to delete once its transaction is in (`dropWaitingPhotos`).
//
// Kept, each for its reason (`KEPT` in erase-person.test.ts scans the schema against this list):
// - One `outbox` row of kind 'unsubscribe', until Beehiiv has deleted her subscription (task M-8b, outbox.ts); one that
//   fails for good stays, with its audit row, until the outbox drops finished rows (30 days).
// - `admin_actions`, `audit_log`: the admins' record of what they did, ids only, never an address (A-67).
// - `failed_attempts`: hashes, never the address, gone when their window ends (minutes).
// - `eve_*`: admins' own rows; an admin is never erased (it throws), by id or by address.
// Outside the app: Cal's own record of the events she signed up for, Eve's conversations (ended within 30 days), the
// backups (30 days), which the account page names, and once payments are on her Customer at Stripe, which holds her
// address: whether it is deleted or kept for the accounts is the owner's decision 15 in the payments design. And the
// club's mail itself, in Nataša's Gmail: admin Mail keeps only headers here, which go, and the mail is hers to delete there.
import { rmSync } from "node:fs";
import { addressesIn } from "../features/mail/club.ts";
import { guestRsvpPrefix } from "../features/notifications/guest-topic.ts";
import { beehiivConfigured } from "./beehiiv.ts";
import type { DB } from "./db.ts";
import { tx } from "./db.ts";
import { enqueueUnsubscribe } from "./outbox.ts";
import { hasAdminRole } from "./guard.ts";
import { foldersSetAside, removeMediaFolder, setMediaFolderAside, type FolderAside } from "./media.ts";

/**
 * Who to erase: her account, when she has one, and the address everything else is keyed by. An address that was never
 * proved hers (an unconfirmed account removed by an admin) is `null`: then only what her account holds goes.
 */
export type Person = { userId: string; email: string | null } | { userId: null; email: string };

/**
 * Deletes every row the app keeps about her, in one transaction, the account row included. Without a `userId`, an
 * account with her address is hers, and goes too. Returns the `photo_path`s of the portraits that waited on her imported
 * records and applications: files, for `dropWaitingPhotos` after the caller's commit.
 */
export function erasePerson(db: DB, { userId, email }: Person, now = Date.now()): string[] {
  const address = email === null ? null : email.trim().toLowerCase();
  return tx(db, () => {
    const id = userId ?? (db.prepare(`select id from "user" where lower(trim(email)) = ?`).get(address) as { id: string } | undefined)?.id ?? "";
    // Admins are never erased: their account goes only after another admin takes the role away.
    if (id && hasAdminRole(db, id)) throw new Error("erasePerson: an admin's account can't be erased");
    // node:sqlite refuses a named parameter the statement doesn't use, so each gets only its own.
    const mine = (sql: string) => db.prepare(sql).run({ ...(sql.includes(":id") && { id }), ...(sql.includes(":address") && { address }), ...(sql.includes(":now") && { now }) });
    // Membership payments: her waiting starts are voided, and each live subscription (a start in flight too) gets a
    // `cancel_now` job carrying only Stripe's ids and its row, so nothing bills her once she is gone.
    mine("update billing_jobs set status = 'void', claimed_at = null where user_id = :id and kind = 'start_subscription' and status = 'queued'");
    mine(`insert into billing_jobs (kind, payload, idempotency_key, next_at, created_at, updated_at)
      select 'cancel_now', json_object('subscription', stripe_subscription_id, 'customer', stripe_customer_id, 'claim', id),
        'cancel:erase:' || id, :now, :now, :now
      from subscriptions where user_id = :id and status in ('starting', 'trialing', 'active', 'past_due', 'paused', 'incomplete')
      on conflict (idempotency_key) do nothing`);
    // Imported Spotlight answers point at her imported record by its old id, so they go before it.
    // The admins' alerts about what she sent (a contact message, a partnership inquiry, an event request, a review, a
    // Spotlight answer) carry her name, and a message its words: each goes by its topic, before the row it names.
    mine(`delete from outbox where topic in (select 'inbox-alert:' || id from inbox_messages where lower(trim(email)) = :address
      union all select 'review-alert:' || id from member_reviews where member_id = :id
      union all select 'spotlight-alert:' || id from spotlight_answers where member_id = :id)`);
    mine(`delete from spotlight_answers where legacy_member_id in
      (select legacy_id from legacy_members where user_id = :id or lower(trim(email)) = :address)`);
    // Decision emails (written to the application's address, which may not be her sign-in one) and the admins'
    // new-application alerts go by their topic (welcome:<application>, decline:application:<application>,
    // application-alert:<application>, decline:member:<her id>; task M-7b), before the applications.
    mine(`delete from outbox where topic = 'decline:member:' || :id or topic in (select t || a.id from applications a,
      (select 'welcome:' as t union all select 'decline:application:' union all select 'application-alert:') where a.user_id = :id or lower(trim(a.email)) = :address)`);
    const photos = ["legacy_members", "applications"].flatMap((table) =>
      (db.prepare(`select photo_path as path from ${table} where photo_path is not null and (user_id = ? or lower(trim(email)) = ?)`)
        .all(id, address) as { path: string }[]).map((r) => r.path));
    mine("delete from applications where user_id = :id or lower(trim(email)) = :address");
    mine("delete from legacy_members where user_id = :id or lower(trim(email)) = :address");
    mine("delete from event_waitlist where user_id = :id or lower(trim(email)) = :address");
    // Tickets sold online (SYE-79), headshot payments (SYE-86) and donations stay for the accounts as amounts and Stripe's ids,
    // naming no one. No request details are left: `context` keeps only a refund's try count, so a retry is never a
    // replay. Paying for one isn't refunded by this (the tickets design's decision 8); her Cal seat goes with the rest
    // (eraseFromCal).
    mine("update event_tickets set email = null, name = null, context = case when json_extract(context, '$.refund_try') is null then null else json_object('refund_try', json_extract(context, '$.refund_try')) end, subject = case when purpose in ('headshot', 'donation') then null else subject end, user_id = null where user_id = :id or lower(trim(email)) = :address");
    mine("delete from guest_rsvp_links where lower(trim(email)) = :address");
    mine("delete from inbox_messages where lower(trim(email)) = :address");
    // Admin Mail's header cache of the club's Gmail (design TWCN-17 §4): the headers of mail she sent or was sent. The
    // mail itself is in Gmail, which is Nataša's to delete there.
    if (address !== null) {
      const rows = db.prepare("select id, from_addr || ' ' || to_addr || ' ' || cc_addr || ' ' || reply_to as who from gmail_messages where instr(lower(from_addr || ' ' || to_addr || ' ' || cc_addr || ' ' || reply_to), ?) > 0")
        .all(address) as { id: string; who: string }[];
      for (const row of rows) if (addressesIn(row.who).includes(address)) db.prepare("delete from gmail_messages where id = ?").run(row.id);
    }
    // An email automation's runs for mail she wrote to the club (0083) name her by address, not by account.
    mine("delete from automation_runs where email = :address");
    // A form's lookup email is its first email question. A response with none is hers when an answer is her address; one
    // whose lookup email is someone else's is theirs, whatever it mentions.
    mine(`delete from custom_form_responses where lower(trim(email)) = :address
      or (coalesce(trim(email), '') = '' and exists (select 1 from json_tree(answers) where type = 'text' and lower(trim(value)) = :address))`);
    // Her claim on the newsletter (imported or not) goes now, so an opt-in she makes again is a new one; her
    // subscription at Beehiiv is deleted by the outbox (task M-8b), queued below.
    const claimed = mine("delete from newsletter_subscribers where lower(trim(email)) = :address").changes > 0;
    // Mail still waiting for her, an opt-in still to be sent, and the record of what was sent (audit section 4.4).
    mine("delete from outbox where lower(trim(recipient)) = :address");
    // Queued whenever Beehiiv is set up, since she may be on the list from before this app kept a record, and whenever
    // a claim said she is on it. An opt-in already in flight lands first; this deletes it after.
    if (address !== null && (claimed || beehiivConfigured())) enqueueUnsubscribe(db, address);
    // Better Auth's tokens for her (a password reset's value is her id).
    mine("delete from verification where value = :id or lower(trim(identifier)) = :address");
    // Each of these goes from the outbox, from the other person's waiting summary (notification_digest, TWCN-19) and from
    // her bell, whose `ref` is the same topic.
    for (const [mail, topic] of [["outbox", "topic"], ["notification_digest", "topic"], ["notifications", "ref"]]) {
      // An introduction's mail carries the introducer's note and names all three, so it goes with any of them (SYE-59),
      // before her referrals cascade with her account.
      mine(`delete from ${mail} where ${topic} in (select 'introduction:' || id from referrals
        where :id in (introducer_id, member_a_id, member_b_id))`);
      // A lead's mail carries the sender's name and words (SYE-78), so it goes with either account, before the lead cascades.
      mine(`delete from ${mail} where ${topic} in (select 'lead:' || id from profile_leads where :id in (owner_id, sender_id))`);
      // A coffee request's mail names the asker and carries her address and note, so it goes with either account (SYE-84).
      mine(`delete from ${mail} where ${topic} in (select 'coffee:' || id from coffee_requests where :id in (requester_id, member_id))`);
      // A guest invitation's mail names the member and the guest, so it goes with either (SYE-70), and so does the
      // invitation by the guest's address; her inviter's go with her account (`on delete cascade`).
      mine(`delete from ${mail} where ${topic} in (select t || id from guest_invitations, (select 'guest-invite:' as t union all select 'guest-accepted:')
        where member_id = :id or guest_email = :address)`);
      // A reply's, a mention's and a Guestbook note's mail name the other member, and their topics carry her id (with no account, none is hers).
      mine(`delete from ${mail} where :id <> '' and (${topic} like 'feed-reply:%' or ${topic} like 'feed-mention:%' or ${topic} like 'guestbook:%') and instr(${topic}, ':' || :id) > 0`);
      // A private message's notice (messages) names the writer by her first name, and its topic ends in her id.
      mine(`delete from ${mail} where :id <> '' and ${topic} like 'message:%' and instr(${topic}, ':' || :id) > 0`);
      // "Fay joined your constellation" names her to its other members.
      mine(`delete from ${mail} where ${topic} = 'new-member:' || :id`);
      // A request to host a Zoom tells the admins her name (the Zoom calendar), so its mail goes with her account.
      mine(`delete from ${mail} where ${topic} = 'headshot-alert:' || :id`);
      // The admins' notices that she RSVP'd as a visitor (by a hash of her address) and that she has saved no card name her.
      if (address !== null) db.prepare(`delete from ${mail} where substr(${topic}, 1, length(?1)) = ?1`).run(guestRsvpPrefix(address));
      mine(`delete from ${mail} where ${topic} = 'card-missing:' || :id`);
      mine(`delete from ${mail} where ${topic} in (select 'zoom-host:' || id from zoom_hosts where user_id = :id)`);
    }
    mine("delete from guest_invitations where guest_email = :address");
    if (id) mine(`delete from "user" where id = :id`);
    return photos;
  });
}

/**
 * Her upload folders moved aside, both or neither: a removal that rolls back restores them, one that commits drops
 * them (an admin's removal, M-9a, so a failure never leaves a restored profile pointing at deleted photos).
 */
export function setUploadsAside(userId: string): FolderAside {
  const done: FolderAside[] = [];
  const restore = () => { for (const f of [...done].reverse()) f.restore(); };
  try {
    for (const bucket of ["avatars", "feed"] as const) done.push(setMediaFolderAside(bucket, userId));
  } catch (error) {
    restore();
    throw error;
  }
  return { restore, drop: () => { for (const f of done) f.drop(); } };
}

/**
 * Deletes the folders set aside whose account is gone: a removal whose own delete failed after its commit leaves
 * them, and the next removal finishes it. One whose account is still there belongs to a removal still running (or
 * rolled back and restoring), so it stays.
 */
export function dropUploadsSetAside(db: DB): void {
  const gone = (id: string) => !db.prepare(`select 1 from "user" where id = ?`).get(id);
  for (const bucket of ["avatars", "feed"] as const) {
    for (const { path, folder } of foldersSetAside(bucket)) if (gone(folder)) rmSync(path, { recursive: true, force: true });
  }
}

/** After the commit: her upload folders (portraits and logos, newsfeed photos). */
export function eraseUploads(userId: string): void {
  removeMediaFolder("avatars", userId);
  removeMediaFolder("feed", userId);
}
