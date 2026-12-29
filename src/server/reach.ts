// Server-only: whose pages and posts a member may read, by constellation . Two rules:
// - Members (owner's request, 2026-12-24, over 2026-12-19's): "free members should be only allowed to see members on their
//   own constellation. paid member can see all". The guest tier reads the members of her own constellation; Member,
//   Business, Nonprofit and admins (`citywideDirectory`) read all five. Whether she reads members at all (approved, or an
//   admin) is `readsDirectory`, and who is listed is each read's own rule. The chat rooms have their own (`citywideRooms`).
// - A feed post goes where its writer chose (`Audience`, migration 0096; Natasa's request, 2026-12-23): her constellation
//   (`area`, what a post is unless she says otherwise, on every plan; owner's answer, 2026-12-19), every member, or
//   anyone with its link. Admins read all of them. An admin with no constellation of her own writes to every member,
//   since there is none to keep her words to.
import type { DB } from "./db";
import { may, readsDirectory } from "./entitlements";
import { hasAdminRole, isAdmin, type Actor } from "./guard";
import { conName, type ConId } from "@/features/directory/constellations";
import { conOf, conOfApplication } from "@/features/directory/people";
import type { Audience } from "@/features/feed/audience";

/** A member's constellation: her neighborhood's or, until she picks one, the area her approved application came through. */
export function constellationOf(db: DB, id: string): ConId | undefined {
  const row = db.prepare("select neighborhood from profiles where id = ?").get(id) as { neighborhood: string | null } | undefined;
  if (row?.neighborhood) return conOf(row.neighborhood);
  const applied = db.prepare("select neighborhood, answers ->> '$.area' as area from applications where user_id = ? and status = 'approved' order by created_at desc, id desc limit 1")
    .get(id) as { neighborhood: string; area: string | null } | undefined;
  return applied && conOfApplication(applied.area, applied.neighborhood);
}

/** A member's area by name ("North Brooklyn"), "" without one, asked once per member for one request: the only place
 *  shown beside a member's name, never her neighborhood (owner's request, 2026-12-24). */
export function areaNames(db: DB): (memberId: string) => string {
  const seen = new Map<string, string>();
  return (id) => {
    if (!seen.has(id)) {
      const con = constellationOf(db, id);
      seen.set(id, con ? conName(con) : "");
    }
    return seen.get(id)!;
  };
}

/** Whether a member is within the reader's constellations, asked once per member for one request. */
export type Reach = (memberId: string) => boolean;

/** Her reach by constellation alone: herself, then everyone on a paid plan (`citywideDirectory`), else the members of her own. */
export function reachOf(db: DB, actor: Actor): Reach {
  if (!actor) return () => false;
  if (may(db, actor, "citywideDirectory")) return () => true;
  const own = constellationOf(db, actor.id);
  const seen = new Map<string, boolean>([[actor.id, true]]);
  return (id) => {
    if (!seen.has(id)) seen.set(id, own !== undefined && constellationOf(db, id) === own);
    return seen.get(id)!;
  };
}

/** Whether she may open this member's page, as far as her plan and constellation go: her own always. */
export const readsMember = (db: DB, actor: Actor, ownerId: string): boolean =>
  !!actor && (actor.id === ownerId || (readsDirectory(db, actor) && reachOf(db, actor)(ownerId)));

/** Whom her feed posts go to: her constellation, "everyone" (an admin with none), or null (she picks a neighborhood first). */
export const postsTo = (db: DB, actor: NonNullable<Actor>): ConId | "everyone" | null =>
  constellationOf(db, actor.id) ?? (isAdmin(db, actor) ? "everyone" : null);

/** Whether a post by this writer, for this audience, reaches the reader. Left out, the audience is the narrowest. */
export type PostReach = (authorId: string, audience?: Audience) => boolean;

/**
 * Whom a post reaches, for one request, among members: that the reader is one, and that its writer is still in, are the
 * caller's to ask. What a visitor reads of a public post is `publicPost` (feed.server.ts), never this.
 */
export function postReach(db: DB, actor: Actor): PostReach {
  if (!actor) return () => false;
  if (isAdmin(db, actor)) return () => true;
  const own = constellationOf(db, actor.id);
  return (id, audience = "area") => {
    if (id === actor.id || audience !== "area") return true;
    const con = constellationOf(db, id);
    return con ? con === own : hasAdminRole(db, id);
  };
}

/** The ids of the writers whose `area` posts she reads, or null for every post (admins). A wider post asks for no writer. */
export function feedWriters(db: DB, actor: NonNullable<Actor>): string[] | null {
  if (isAdmin(db, actor)) return null;
  const reaches = postReach(db, actor);
  return (db.prepare("select distinct author_id as id from feed_posts").all() as { id: string }[]).map((r) => r.id).filter((id) => reaches(id));
}
