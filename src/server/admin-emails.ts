// Admins from a list of addresses (owner's decision, 2026-12-15): `ADMIN_EMAILS` in the server's environment (never in
// the repo), comma- or space-separated. An account whose address is on it and confirmed gets the admin role: at
// startup for the accounts already there, and at each sign-in for one made since. Only a confirmed address counts (a
// stranger could sign up with a listed address but never confirm it, auth.server.ts), the role is never taken away
// here (taking an address off the list leaves the role; remove it in the database), and the role is all an admin page
// asks for (guard.ts): an admin signs in with email and password like a member, no second step (owner's decision,
// 2026-12-21).
import { tx, type DB } from "./db.ts";
import { logAudit } from "./audit-log.ts";

/** The listed addresses, lower-cased; empty when `ADMIN_EMAILS` is unset. */
export function adminEmails(env: Record<string, string | undefined> = process.env): string[] {
  return [...new Set((env.ADMIN_EMAILS ?? "").split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")))];
}

const GRANT = `insert or ignore into user_roles (user_id, role)
  select id, 'admin' from "user" where emailVerified = 1 and lower(email) in (select value from json_each(?))`;

/** The club's own mailboxes, as a LIKE pattern: an account there is the club's, never a person's. */
const CLUB_MAILBOX = "%@thewomenscollective.club";

/**
 * An admin is a member too (owner's decision, 2026-12-21): her profile is approved, which the database answers with her
 * catalogue number, and listed in the directory. Only the accounts just made admins (`ids`) and only a profile that was
 * not approved are touched, so a later decline or pending decision stands across restarts and an admin who hides her
 * card keeps that choice. An account at the club's own address (its support mailbox) is no member (owner's answer,
 * 2026-12-24): it is an admin with no number and no listing. One audit row says how many, never who. No
 * `member.approved` run starts: she is no applicant and gets no welcome (migration 0092 did the same once).
 */
export function approveAdminProfiles(db: DB, ids: string[]): number {
  if (!ids.length) return 0;
  return tx(db, () => {
    const n = Number(db.prepare(`update profiles set status = 'approved', directory_visible = 1
      where status <> 'approved' and id in (select r.user_id from user_roles r join "user" u on u.id = r.user_id
        where r.role = 'admin' and lower(u.email) not like ? and r.user_id in (select value from json_each(?)))`)
      .run(CLUB_MAILBOX, JSON.stringify(ids)).changes);
    if (n) logAudit(db, { actor: null, kind: "member.admins_approved", detail: { profiles: n } });
    return n;
  });
}

/** Gives every confirmed account on the list the admin role; the number of accounts that just got it. */
export function grantListedAdmins(db: DB, env: Record<string, string | undefined> = process.env): number {
  const list = adminEmails(env);
  if (!list.length) return 0;
  const fresh = (db.prepare(`select id from "user" where emailVerified = 1 and lower(email) in (select value from json_each(?))
    and not exists (select 1 from user_roles r where r.user_id = "user".id and r.role = 'admin')`).all(JSON.stringify(list)) as { id: string }[]).map((r) => r.id);
  const granted = Number(db.prepare(GRANT).run(JSON.stringify(list)).changes);
  approveAdminProfiles(db, fresh);
  return granted;
}

/** The same for the one account signing in. True when it just became an admin. */
export function grantListedAdmin(db: DB, userId: string, env: Record<string, string | undefined> = process.env): boolean {
  const list = adminEmails(env);
  if (!list.length) return false;
  const granted = Number(db.prepare(`${GRANT} and id = ?`).run(JSON.stringify(list), userId).changes) > 0;
  if (granted) approveAdminProfiles(db, [userId]);
  return granted;
}
