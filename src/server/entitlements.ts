// Server-only: what a signed-in account may do by tier (the Tiers spec §1–§3, the Lexicon spec §8), answered only from
// her stored `profiles.tier` and `profiles.status`, never from anything the browser sends. The table is FEATURES and
// LIMITS in src/features/membership/plans.ts, next to the prices. An approved member gets her stored tier's benefits
// (Nonprofit gets Business's; before payments every tier is the one an admin stored, ruling 6); a pending or declined
// account, or one with no profile, gets nothing gated; an admin is not limited. Every feature's server boundary asks here.
import type { DB } from "./db";
import { AccessError, isAdmin, requireSession, type Actor, type SignedIn } from "./guard";
import {
  FEATURE_IDS, FEATURES, LIMIT_IDS, LIMITS, benefitsOf, lockedWording, tierHas,
  type Benefits, type Entitlements, type Feature, type Limit,
} from "@/features/membership/plans";
import type { Tier } from "@/features/lexicon/prompts";

type Standing = { kind: "admin" } | { kind: "member"; tier: Tier; benefits: Benefits } | { kind: "none" };

/** Her standing: an admin (the role, guard.ts), an approved member with her stored tier, or none. */
export function standingOf(db: DB, actor: Actor): Standing {
  if (!actor) return { kind: "none" };
  if (isAdmin(db, actor)) return { kind: "admin" };
  return memberStanding(db, actor.id);
}

/** An account's standing by her stored profile alone: an approved member with her tier, or none. */
function memberStanding(db: DB, id: string): Standing {
  const row = db.prepare("select tier, status from profiles where id = ?").get(id) as { tier: Tier; status: string } | undefined;
  if (!row || row.status !== "approved") return { kind: "none" };
  return { kind: "member", tier: row.tier, benefits: benefitsOf(row.tier) };
}

const allows = (s: Standing, feature: Feature) => s.kind === "admin" || (s.kind === "member" && tierHas(s.tier, feature));

/** Whether she may use a feature. */
export const may = (db: DB, actor: Actor, feature: Feature): boolean => allows(standingOf(db, actor), feature);

/** Her allowance of a counted feature: Infinity for an admin, 0 for an account with no standing. */
export function allowance(db: DB, actor: Actor, limit: Limit): number {
  const s = standingOf(db, actor);
  return s.kind === "admin" ? Infinity : s.kind === "member" ? LIMITS[limit][s.benefits] : 0;
}

/** Refuses anyone who may not use a feature: 401 signed out, 403 "Members only." without standing, 403 TIER_LOCKED. */
export function requireFeature(db: DB, actor: Actor, feature: Feature): SignedIn {
  const me = requireSession(actor);
  const s = standingOf(db, me);
  if (s.kind === "none") throw new AccessError("Members only.");
  if (!allows(s, feature)) throw new AccessError(lockedWording("member", feature), 403, "TIER_LOCKED");
  return me;
}

/** Placed first in search (Tiers §2 Profile, Business; Lexicon §8 Card): from the listed member's own stored tier, so Nonprofit too. */
export const placedFirst = (tier: unknown): boolean => tierHas(tier, "firstInSearch");

/** Reading other members (cards, profiles and their tabs): every approved member, the guest tier too (owner, 2026-12-24). Which members is `reachOf` (reach.ts). */
export const readsDirectory = (db: DB, actor: Actor): boolean => may(db, actor, "directory");

/** The read model: every feature and allowance as she has it, with a locked feature worded as the UI shows it. */
export const entitlements = (db: DB, actor: Actor): Entitlements => described(standingOf(db, requireSession(actor)));

/**
 * Another account's entitlements as her profile gives them, for an admin looking at her (Eve, SYE-82): her stored tier
 * and status only, so an admin's own account reads as the member she is, not as an admin.
 */
export const entitlementsOf = (db: DB, id: string): Entitlements => described(memberStanding(db, id));

function described(s: Standing): Entitlements {
  const standing = s.kind;
  const features = Object.fromEntries(FEATURE_IDS.map((f) => {
    const { from: needs, label } = FEATURES[f];
    const allowed = allows(s, f);
    return [f, { allowed, needs, label, ...(!allowed && { locked: lockedWording(standing, f) }) }];
  })) as Entitlements["features"];
  const limits = Object.fromEntries(LIMIT_IDS.map((l) => [l, s.kind === "admin" ? null : s.kind === "member" ? LIMITS[l][s.benefits] : 0])) as Entitlements["limits"];
  return { standing, ...(s.kind === "member" && { tier: s.tier, benefits: s.benefits }), features, limits };
}
