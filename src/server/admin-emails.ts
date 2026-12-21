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

/** Gives every confirmed account on the list the admin role; the number of accounts that just got it. */
export function grantListedAdmins(db: DB, env: Record<string, string | undefined> = process.env): number {
  const list = adminEmails(env);
  if (!list.length) return 0;
  return Number(db.prepare(GRANT).run(JSON.stringify(list)).changes);
}

/** The same for the one account signing in. True when it just became an admin. */
export function grantListedAdmin(db: DB, userId: string, env: Record<string, string | undefined> = process.env): boolean {
  const list = adminEmails(env);
  if (!list.length) return false;
  return Number(db.prepare(`${GRANT} and id = ?`).run(JSON.stringify(list), userId).changes) > 0;
}
