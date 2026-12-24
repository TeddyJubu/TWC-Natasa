// Server-only: whose pages and posts a member may read, by constellation (owner's answers, 2026-12-19). Two rules:
// - Members: "they can see the constellations but not the members". The Member tier reads the members of her own
//   constellation; Business, Nonprofit and admins (`citywideDirectory`) read all five, as the chat rooms have it. Whether
//   she reads members at all (never on the guest tier) is `readsDirectory`, and who is listed is each read's own rule.
// - Feed posts stay in the writer's constellation, on every plan; admins read all of them. An admin with no
//   constellation of her own writes to every member, since there is none to keep her words to.
import type { DB } from "./db";
import { may, readsDirectory } from "./entitlements";
import { hasAdminRole, isAdmin, type Actor } from "./guard";
import { conName, type ConId } from "@/features/directory/constellations";
import { conOf, conOfApplication } from "@/features/directory/people";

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

/** Her reach by constellation alone: herself, then everyone on a citywide plan, else the members of her own. */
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

/** Whether a writer's posts reach this reader, for one request. Who is still in the feed at all is the feed's own rule. */
export function postReach(db: DB, actor: Actor): Reach {
  if (!actor) return () => false;
  if (isAdmin(db, actor)) return () => true;
  const own = constellationOf(db, actor.id);
  return (id) => {
    if (id === actor.id) return true;
    const con = constellationOf(db, id);
    return con ? con === own : hasAdminRole(db, id);
  };
}

/** The ids of the writers whose posts she reads, or null for all of them (admins). */
export function feedWriters(db: DB, actor: NonNullable<Actor>): string[] | null {
  if (isAdmin(db, actor)) return null;
  return (db.prepare("select distinct author_id as id from feed_posts").all() as { id: string }[]).map((r) => r.id).filter(postReach(db, actor));
}
