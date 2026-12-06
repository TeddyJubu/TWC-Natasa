// Server-only: what Better Auth's user.deleteUser (POST /api/auth/delete-user, src/server/auth.server.ts) does
// around removing the "user" row. Her profile, roles, sessions, accounts, RSVPs, bookings, member links, reviews,
// Spotlight answers, feed posts, loves and replies go with it through `on delete cascade`; applications only lose
// their user_id there, so they are deleted here, with every one sent from her email. Her imported record
// (legacy_members, 0004) would only lose its user_id and, unclaimed again, approve and refill the next account
// verified with that email (even after an admin's decline), so it goes here too.
import { APIError } from "better-auth/api";
import type { DB } from "./db.ts";
import { isAdmin } from "./guard.ts";
import { removeMediaFolder } from "./media.ts";

type DeletedUser = { id: string; email: string };

/** True when she signs in with a password (Google-only accounts have none and need a fresh session instead). */
export const hasPassword = (db: DB, userId: string) =>
  !!db.prepare("select 1 from account where userId = ? and providerId = 'credential' and password is not null").get(userId);

/** Before the row goes: admins can't delete themselves this way; then her applications and imported record (by account or email). */
export function beforeAccountDelete(db: DB, user: DeletedUser): void {
  if (isAdmin(db, user.id)) {
    throw new APIError("FORBIDDEN", { code: "ADMIN_CANNOT_DELETE", message: "An admin account can’t be deleted from here." });
  }
  db.prepare("delete from applications where user_id = ? or lower(email) = lower(?)").run(user.id, user.email);
  db.prepare("delete from legacy_members where user_id = ? or email = lower(?)").run(user.id, user.email);
  // Her own waitlist places cascade; one she joined as a guest with the same email goes too.
  db.prepare("delete from event_waitlist where email = lower(?)").run(user.email);
  // An opt-in still waiting gives its claim back with its row, so the address can opt in again later (migration 0040).
  // One in flight (`posting`) keeps it: Beehiiv may already have taken it, and the claim is the record of that.
  db.prepare(`delete from newsletter_subscribers where email = lower(trim(?)) and legacy_id is null
    and exists (select 1 from outbox where kind = 'newsletter' and recipient = lower(trim(?)) and status = 'queued')`).run(user.email, user.email);
  // Mail still waiting for her, and the record of what was sent (the outbox keeps addresses; audit section 4.4).
  db.prepare("delete from outbox where recipient = lower(trim(?))").run(user.email);
  // Her links to an RSVP she sent as a guest (0039): they name her address.
  db.prepare("delete from guest_rsvp_links where email = lower(trim(?))").run(user.email);
}

/** After the row is gone: her upload folders (portraits and logos, newsfeed photos). */
export function afterAccountDelete(user: DeletedUser): void {
  removeMediaFolder("avatars", user.id);
  removeMediaFolder("feed", user.id);
}
