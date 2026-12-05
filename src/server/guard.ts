// Who may do what: the access rules the Postgres RLS policies used to enforce. Every server function's domain
// code (the *.server.ts modules) starts with one of requireSession / requireMember / requireAdmin, or takes an
// optional actor where anonymous visitors are allowed. Tests call these with a fixed actor.
import type { DB } from "./db.ts";
import { codeFor } from "./errors.ts";

/** The signed-in account behind a request, or null for an anonymous visitor. */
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

/** Self-only helpers (the old is_admin() / is_member()): they answer only for the given id. */
export const isAdmin = (db: DB, id: string | undefined) =>
  !!id && !!db.prepare("select 1 from user_roles where user_id = ? and role = 'admin'").get(id);
export const isMember = (db: DB, id: string | undefined) =>
  !!id && !!db.prepare("select 1 from profiles where id = ? and status = 'approved'").get(id);
/** Only picks the words a declined account reads; it grants and refuses nothing. */
export const isDeclined = (db: DB, id: string | undefined) =>
  !!id && !!db.prepare("select 1 from profiles where id = ? and status = 'declined'").get(id);

export function requireSession(actor: Actor): SignedIn {
  if (!actor) throw new AccessError("Please sign in.", 401);
  return actor;
}

/** An approved member; admins pass too (they read and manage everything members can). */
export function requireMember(db: DB, actor: Actor): SignedIn {
  const me = requireSession(actor);
  if (!isMember(db, me.id) && !isAdmin(db, me.id)) throw new AccessError("Members only.");
  return me;
}

export function requireAdmin(db: DB, actor: Actor): SignedIn {
  const me = requireSession(actor);
  if (!isAdmin(db, me.id)) throw new AccessError("Admins only.");
  return me;
}
