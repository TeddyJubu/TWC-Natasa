// Who may do what: the access rules the Postgres RLS policies used to enforce. Every server function's domain
// code (the *.server.ts modules) starts with one of requireSession / requireMember / requireAdmin, or takes an
// optional actor where anonymous visitors are allowed. Tests call these with a fixed actor.
import type { DB } from "./db.ts";
import { codeFor } from "./errors.ts";

/**
 * The signed-in account behind a request, or null for an anonymous visitor. `unprovenAdmin`: an admin's session that
 * hasn't passed her second factor, or has outlived the admin limit (`sessionActor`); it is no admin's anywhere.
 */
export type Actor = { id: string; email: string; unprovenAdmin?: "second-factor" | "expired" } | null;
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

/** Holds the admin role, whatever the session: for an account that isn't the one asking. */
export const hasAdminRole = (db: DB, id: string | undefined) =>
  !!id && !!db.prepare("select 1 from user_roles where user_id = ? and role = 'admin'").get(id);

/**
 * Self-only helpers (the old is_admin() / is_member()): they answer only for the given id. `isAdmin` takes the actor
 * asking, so an admin whose session hasn't passed her second factor (or is too old) gets no admin power anywhere
 * (audit A-23); an id alone is someone else's role.
 */
export const isAdmin = (db: DB, who: Actor | string | undefined): boolean =>
  typeof who === "string" ? hasAdminRole(db, who) : !!who && !who.unprovenAdmin && hasAdminRole(db, who.id);

/** How long an admin's session stays an admin's after she signed in with her second factor (audit A-23). */
export const ADMIN_SESSION_MS = 12 * 60 * 60_000;

/**
 * The actor a Better Auth session stands for. An admin's counts as an admin only when it was made by passing her
 * second factor (`session.secondFactor`, set only by the two-factor verify endpoints, auth.server.ts) and within
 * ADMIN_SESSION_MS of that; otherwise she is signed in with no admin power until she signs in again with her code.
 */
export function sessionActor(db: DB, user: { id: string; email: string }, session: SessionProof, now = Date.now()): SignedIn {
  const actor = { id: user.id, email: user.email };
  if (!hasAdminRole(db, user.id)) return actor;
  const proof = sessionProof(session, now);
  return proof === "proven" ? actor : { ...actor, unprovenAdmin: proof };
}

type SessionProof = { secondFactor?: unknown; createdAt: Date | string | number };

/** Whether a session was made by passing a second factor, and is still within ADMIN_SESSION_MS of it. */
export function sessionProof(session: SessionProof, now = Date.now()): "proven" | "second-factor" | "expired" {
  if (session.secondFactor !== true && session.secondFactor !== 1) return "second-factor";
  return now - new Date(session.createdAt).getTime() > ADMIN_SESSION_MS ? "expired" : "proven";
}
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
  if (!isMember(db, me.id) && !isAdmin(db, me)) throw new AccessError("Members only.");
  return me;
}

export function requireAdmin(db: DB, actor: Actor): SignedIn {
  const me = requireSession(actor);
  if (me.unprovenAdmin && hasAdminRole(db, me.id)) {
    throw new AccessError("Sign in again with your password and the emailed code to use admin tools.", 403, "SECOND_FACTOR_REQUIRED");
  }
  if (!isAdmin(db, me)) throw new AccessError("Admins only.");
  return me;
}
