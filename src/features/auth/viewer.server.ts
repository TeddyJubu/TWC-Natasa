// Server-only: who is looking. Self-only, like the old is_member() / is_admin(): nobody can ask about another account.
import type { Ctx } from "@/server/context.server";
import { hasAdminRole, isAdmin, isDeclined, isMember } from "@/server/guard";
import { entitlementsOf, may } from "@/server/entitlements";
import { constellationOf } from "@/server/reach";
import type { ConId } from "@/features/directory/constellations";
import { lockedWording } from "@/features/membership/plans";

export type SessionUser = { id: string; email: string; name: string };
/**
 * `declined` only chooses honest copy; access still comes from `member` and `admin`. `secondFactor`, for an account
 * with the admin role only: "on" when this session is an admin's, "set-up" when she has no second factor yet, and
 * "sign-in-again" when this session didn't pass it or is past the admin limit (guard.ts `sessionActor`, audit A-23).
 */
export type Viewer = {
  signedIn: boolean; member: boolean; admin: boolean; declined: boolean; secondFactor?: "on" | "set-up" | "sign-in-again";
  /** Only for a member whose stored tier has Business benefits (Nonprofit too), an admin who is one included: what her flag and the member nav say. Never access. */
  business?: true;
  /** A member's or admin's own constellation, when she has one: whose members and posts her pages name. Never access (reach.ts). */
  constellation?: ConId;
  /** What her tier doesn't have, worded as the page shows it (Tiers §2; src/server/entitlements.ts): only when something is. */
  locked?: Partial<Record<"directory" | "feedPosts", string>>;
};

export function sessionUser({ db, actor }: Ctx): SessionUser | null {
  if (!actor) return null;
  const user = db.prepare(`select id, email, name from "user" where id = ?`).get(actor.id) as SessionUser | undefined;
  return user ?? null;
}

export function viewer({ db, actor }: Ctx): Viewer {
  if (!actor) return { signedIn: false, member: false, admin: false, declined: false };
  const member = isMember(db, actor.id);
  const admin = isAdmin(db, actor);
  const locks = member && !admin ? (["directory", "feedPosts"] as const).filter((f) => !may(db, actor, f)) : [];
  const constellation = member || admin ? constellationOf(db, actor.id) : undefined;
  const seen: Viewer = {
    signedIn: true, member, admin, declined: !member && !hasAdminRole(db, actor.id) && isDeclined(db, actor.id),
    ...(member && entitlementsOf(db, actor.id).benefits === "business" && { business: true as const }),
    ...(constellation && { constellation }),
    ...(locks.length && { locked: Object.fromEntries(locks.map((f) => [f, lockedWording("member", f)])) }),
  };
  if (!hasAdminRole(db, actor.id)) return seen;
  if (!actor.unprovenAdmin) return { ...seen, secondFactor: "on" };
  const enrolled = !!db.prepare(`select 1 from "user" where id = ? and twoFactorEnabled = 1`).get(actor.id);
  return { ...seen, secondFactor: enrolled ? "sign-in-again" : "set-up" };
}
