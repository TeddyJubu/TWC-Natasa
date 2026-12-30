// Server-only: who is looking. Self-only, like the old is_member() / is_admin(): nobody can ask about another account.
import type { Ctx } from "@/server/context.server";
import { isAdmin, isDeclined, isMember } from "@/server/guard";
import { messagesOn } from "@/server/config";
import { entitlementsOf, may } from "@/server/entitlements";
import { constellationOf } from "@/server/reach";
import type { ConId } from "@/features/directory/constellations";
import { lockedWording } from "@/features/membership/plans";

export type SessionUser = { id: string; email: string; name: string };
/**
 * `declined` only chooses honest copy; access still comes from `member` and `admin`. `admin` is the role itself: an
 * admin signs in as any member does, with no second step (guard.ts).
 */
export type Viewer = {
  signedIn: boolean; member: boolean; admin: boolean; declined: boolean;
  /** Only for a member whose stored tier has Business benefits (Nonprofit too), an admin who is one included: what her flag and the member nav say. Never access. */
  business?: true;
  /** A member's or admin's own constellation, when she has one: whose posts, and on the guest tier whose members, her pages name. Never access (reach.ts). */
  constellation?: ConId;
  /** Private messages are on and she may use them (an approved member or an admin whose plan has them): the nav's Messages link and a profile's Send a message. Never access, and never a call to the service. */
  messages?: true;
  /** What her tier doesn't have, worded as the page shows it (Tiers §2; src/server/entitlements.ts): only when something is. */
  locked?: Partial<Record<Lock, string>>;
};

/** What the pages ask of her plan before they draw. `citywideDirectory` is missing on the guest tier alone, so it is also what her flag reads. */
const LOCKS = ["citywideDirectory", "chatRooms", "follow", "bookCoffee", "introductions", "share", "feedPosts", "directMessages"] as const;
type Lock = (typeof LOCKS)[number];

export function sessionUser({ db, actor }: Ctx): SessionUser | null {
  if (!actor) return null;
  const user = db.prepare(`select id, email, name from "user" where id = ?`).get(actor.id) as SessionUser | undefined;
  return user ?? null;
}

export function viewer({ db, actor }: Ctx): Viewer {
  if (!actor) return { signedIn: false, member: false, admin: false, declined: false };
  const member = isMember(db, actor.id);
  const admin = isAdmin(db, actor);
  // Messages' lock is worded only while they are on: off, the page is the not-found page and nothing says there was one.
  const locks = member && !admin ? LOCKS.filter((f) => !may(db, actor, f) && (f !== "directMessages" || messagesOn())) : [];
  const constellation = member || admin ? constellationOf(db, actor.id) : undefined;
  return {
    signedIn: true, member, admin, declined: !member && !admin && isDeclined(db, actor.id),
    ...(member && entitlementsOf(db, actor.id).benefits === "business" && { business: true as const }),
    ...(constellation && { constellation }),
    ...((member || admin) && messagesOn() && may(db, actor, "directMessages") && { messages: true as const }),
    ...(locks.length && { locked: Object.fromEntries(locks.map((f) => [f, lockedWording("member", f)])) }),
  };
}
