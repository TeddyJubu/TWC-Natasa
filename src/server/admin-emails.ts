// Admins from a list of addresses (owner's decision, 2026-12-15): `ADMIN_EMAILS` in the server's environment (never in
// the repo), comma- or space-separated. An account whose address is on it and confirmed gets the admin role: at
// startup for the accounts already there, and at each sign-in for one made since. Only a confirmed address counts (a
// stranger could sign up with a listed address but never confirm it, auth.server.ts), the role is never taken away
// here (taking an address off the list leaves the role; remove it in the database), and the role is all an admin page
// asks for (guard.ts): an admin signs in with email and password like a member, no second step (owner's decision,
// 2026-12-21).
import type { DB } from "./db.ts";

/** The listed addresses, lower-cased; empty when `ADMIN_EMAILS` is unset. */
export function adminEmails(env: Record<string, string | undefined> = process.env): string[] {
  return [...new Set((env.ADMIN_EMAILS ?? "").split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")))];
}

const GRANT = `insert or ignore into user_roles (user_id, role)
  select id, 'admin' from "user" where emailVerified = 1 and lower(email) in (select value from json_each(?))`;

/**
 * An admin is a member too (owner's decision, 2026-12-21): her profile is approved, which the database answers with her
 * catalogue number, and listed in the directory. Only a profile that was not approved is touched, so an admin who later
 * hides her card keeps that choice. Runs after each grant and for admins already there (migration 0090 did the same once).
 */
export function approveAdminProfiles(db: DB): number {
  return Number(db.prepare(`update profiles set status = 'approved', directory_visible = 1
    where status <> 'approved' and id in (select user_id from user_roles where role = 'admin')`).run().changes);
}

/** Gives every confirmed account on the list the admin role; the number of accounts that just got it. */
export function grantListedAdmins(db: DB, env: Record<string, string | undefined> = process.env): number {
  const list = adminEmails(env);
  if (!list.length) return 0;
  const granted = Number(db.prepare(GRANT).run(JSON.stringify(list)).changes);
  approveAdminProfiles(db);
  return granted;
}

/** The same for the one account signing in. True when it just became an admin. */
export function grantListedAdmin(db: DB, userId: string, env: Record<string, string | undefined> = process.env): boolean {
  const list = adminEmails(env);
  if (!list.length) return false;
  const granted = Number(db.prepare(`${GRANT} and id = ?`).run(JSON.stringify(list), userId).changes) > 0;
  if (granted) approveAdminProfiles(db);
  return granted;
}
