// Who may do what: the access rules the Postgres RLS policies used to enforce. Every server function's domain
// code (the *.server.ts modules) starts with one of requireSession / requireMember / requireAdmin, or takes an
// optional actor where anonymous visitors are allowed. Tests call these with a fixed actor.
import type { DB } from "./db.ts";
import { codeFor } from "./errors.ts";

/** The signed-in account behind a request, or null for an anonymous visitor. An admin is an account with the admin role: no second step. */
export type Actor = { id: string; email: string } | null;
export type SignedIn = NonNullable<Actor>;

/** A refusal the browser may see: a fixed message and an HTTP-ish status, never internals. */
export class AccessError extends Error {
  // A plain field, not a parameter property, so scripts load this under Node's strip-only TypeScript.
  readonly status: 401 | 403 | 400 | 404 | 409;
  /** A fixed code for the client (errors.ts); the status's own unless given. */
  readonly code: string;
  constructor(message: string, status: 401 | 403 | 400 | 404 | 409 = 403, code: string = codeFor(status)) {
    super(message);
    this.status = status;
    this.code = code;
    this.name = "AccessError";
  }
}

/**
 * Holds the admin role (`user_roles`, from ADMIN_EMAILS at a confirmed sign-in, README "Admins"). An admin is a member
 * who also runs the club, signed in as any member is: her confirmed address and her password (owner's decision,
 * 2026-12-21, over 2026-12-15's emailed code). Admin power rests on that one password, so what guards it is the
 * confirmed address, the sign-in ceilings (ceilings.ts) and Eve's writes needing her own Confirm (docs/agents/accounts.md).
 */
export const hasAdminRole = (db: DB, id: string | undefined) =>
  !!id && !!db.prepare("select 1 from user_roles where user_id = ? and role = 'admin'").get(id);

/** Self-only helpers (the old is_admin() / is_member()): `isAdmin` takes the actor asking, or an id, and says whether that account holds the role. */
export const isAdmin = (db: DB, who: Actor | string | undefined): boolean => hasAdminRole(db, typeof who === "string" ? who : who?.id);
export const isMember = (db: DB, id: string | undefined) =>
  !!id && !!db.prepare("select 1 from profiles where id = ? and status = 'approved'").get(id);
/** When her newest application still waiting was sent, for a declined account only if after she was last declined. */
export function applicationWaiting(db: DB, id: string): string | undefined {
  const row = db.prepare(`select max(a.created_at) as at from applications a where a.user_id = :id and a.status = 'pending' and a.closed_as is null
    and (not exists (select 1 from profiles where id = :id and status = 'declined') or (
      a.created_at > coalesce((select max(d.created_at) from applications d where d.user_id = :id and d.status = 'declined'), '')
      and a.created_at > coalesce((select max(x.created_at) from admin_actions x where x.action = 'declined'
        and (x.member_id = :id or x.application_id in (select id from applications where user_id = :id))), '')))`).get({ id }) as { at: string | null };
  return row.at ?? undefined;
}
/** Only picks the words a declined account reads (not one whose new application waits); it grants and refuses nothing. */
export const isDeclined = (db: DB, id: string | undefined) =>
  !!id && !!db.prepare("select 1 from profiles where id = ? and status = 'declined'").get(id) && !applicationWaiting(db, id);

export function requireSession(actor: Actor): SignedIn {
  if (!actor) throw new AccessError("Please sign in.", 401);
  return actor;
}

/** An approved member; admins pass too (they read and manage everything members can). */
export function requireMember(db: DB, actor: Actor): SignedIn {
  const me = requireSession(actor);
  if (!isMember(db, me.id) && !isAdmin(db, me)) throw new AccessError("Members only.");
  return me;
}

export function requireAdmin(db: DB, actor: Actor): SignedIn {
  const me = requireSession(actor);
  if (!isAdmin(db, me)) throw new AccessError("Admins only.");
  return me;
}
