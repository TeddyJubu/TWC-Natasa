// Server-only: erasing a person (audit A-22, task M-8a; owner's answer to question 36, 2026-12-05: erase everything
// keyed by her address). One transaction over the app's own tables, so she is either wholly gone or not touched.
// Her account row goes inside it; with the account go her profile, roles, sessions, sign-in methods, second factor,
// RSVPs, headshot bookings, calendar link, member links, reviews, Spotlight answers, newsfeed posts, loves and replies
// (`on delete cascade`). Notes and logged actions on her applications go with the applications. Her upload folders
// are files, removed after the commit (`eraseUploads`).
//
// Kept, each for its reason (`KEPT` in erase-person.test.ts scans the schema against this list):
// - `newsletter_subscribers` and one `outbox` row of kind 'unsubscribe': her claim stays until Beehiiv has deleted her
//   subscription (task M-8b), then both go (outbox.ts); an opt-in still queued, never sent, goes at once with its row.
// - `admin_actions`, `audit_log`: the admins' record of what they did, ids only, never an address (A-67).
// - `failed_attempts`: hashes, never the address, gone when their window ends (minutes).
// - `eve_*`: admins' own rows; an admin is never erased (it throws), by id or by address.
// Outside the app: Cal's own record of the events she signed up for, Eve's conversations (ended within 30 days) and
// the backups (30 days), which the account page names.
import { beehiivConfigured } from "./beehiiv.ts";
import type { DB } from "./db.ts";
import { tx } from "./db.ts";
import { enqueueUnsubscribe } from "./outbox.ts";
import { hasAdminRole } from "./guard.ts";
import { removeMediaFolder } from "./media.ts";

/** Who to erase: her account, when she has one, and the address everything else is keyed by. */
export type Person = { userId: string | null; email: string };

/**
 * Deletes every row the app keeps about her, in one transaction, the account row included. Without a `userId`, an
 * account with her address is hers, and goes too.
 */
export function erasePerson(db: DB, { userId, email }: Person): void {
  const address = email.trim().toLowerCase();
  tx(db, () => {
    const id = userId ?? (db.prepare(`select id from "user" where lower(trim(email)) = ?`).get(address) as { id: string } | undefined)?.id ?? "";
    // Admins are never erased: their account goes only after another admin takes the role away.
    if (id && hasAdminRole(db, id)) throw new Error("erasePerson: an admin's account can't be erased");
    // node:sqlite refuses a named parameter the statement doesn't use, so each gets only its own.
    const mine = (sql: string) => db.prepare(sql).run({ ...(sql.includes(":id") && { id }), ...(sql.includes(":address") && { address }) });
    // Imported Spotlight answers point at her imported record by its old id, so they go before it.
    mine(`delete from spotlight_answers where legacy_member_id in
      (select legacy_id from legacy_members where user_id = :id or lower(trim(email)) = :address)`);
    mine("delete from applications where user_id = :id or lower(trim(email)) = :address");
    mine("delete from legacy_members where user_id = :id or lower(trim(email)) = :address");
    mine("delete from event_waitlist where user_id = :id or lower(trim(email)) = :address");
    mine("delete from guest_rsvp_links where lower(trim(email)) = :address");
    mine("delete from inbox_messages where lower(trim(email)) = :address");
    // A form's lookup email is its first email question. A response with none is hers when an answer is her address; one
    // whose lookup email is someone else's is theirs, whatever it mentions.
    mine(`delete from custom_form_responses where lower(trim(email)) = :address
      or (coalesce(trim(email), '') = '' and exists (select 1 from json_tree(answers) where type = 'text' and lower(trim(value)) = :address))`);
    // An opt-in still waiting gives its claim back with its row, so the address can opt in again later (migration 0040).
    // One in flight (`posting`) keeps it: Beehiiv may already have taken it, and the claim is the record of that.
    mine(`delete from newsletter_subscribers where lower(trim(email)) = :address and legacy_id is null
      and exists (select 1 from outbox where kind = 'newsletter' and lower(trim(recipient)) = :address and status = 'queued')`);
    // Mail still waiting for her, and the record of what was sent (the outbox keeps addresses; audit section 4.4).
    mine("delete from outbox where lower(trim(recipient)) = :address");
    // Her subscription at Beehiiv (task M-8b): the outbox deletes it with retries, then her claim here. Queued whenever
    // Beehiiv is set up, since she may be on the list from before this app kept a record; and whenever a claim
    // here says she is on it.
    if (beehiivConfigured() || db.prepare("select 1 from newsletter_subscribers where lower(trim(email)) = ?").get(address)) {
      enqueueUnsubscribe(db, address);
    }
    // Better Auth's tokens for her (a password reset's value is her id).
    mine("delete from verification where value = :id or lower(trim(identifier)) = :address");
    if (id) mine(`delete from "user" where id = :id`);
  });
}

/** After the commit: her upload folders (portraits and logos, newsfeed photos). */
export function eraseUploads(userId: string): void {
  removeMediaFolder("avatars", userId);
  removeMediaFolder("feed", userId);
}
