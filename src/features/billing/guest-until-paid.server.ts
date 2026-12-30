// Server-only: someone approved before she had an account starts as a Guest until she pays (owner's decision,
// 2026-12-30). The sign-up triggers (0004) and claimForAccount approve her without an admin's decision, so
// `billingDecision` never ran for her and she kept 0042's default tier, member. Run at each sign-in (auth.server.ts).
import { logAudit } from "@/server/audit-log";
import { tx, type DB } from "@/server/db";
import { hasAdminRole } from "@/server/guard";
import { paymentsEnabled } from "@/server/stripe.server";

/** Accounts made from this day start as Guests; the members from before it keep the tier they have. A draft account counts whenever it was made. */
export const GUESTS_FROM = "2026-12-30";

/**
 * Gives her tier to payment, at guest: approved, on the default tier, with no subscription, whatever plan her application
 * names or none (most drafts' name none). Only with an application of her own, which a plan is chosen on (`choosePlan`):
 * without one she couldn't pay her way out. A tier an admin chose stays, as in `billingDecision`, and so does an admin's
 * own. Nothing while payments are off: she could not pay. Calling it again changes nothing. Returns whether it moved her.
 */
export function guestUntilPaid(db: DB, userId: string, env: Record<string, string | undefined> = process.env): boolean {
  if (!paymentsEnabled(env) || hasAdminRole(db, userId)) return false;
  return tx(db, () => {
    const moved = db.prepare(`update profiles set tier = 'guest', tier_source = 'payment'
    where id = ? and status = 'approved' and tier = 'member' and tier_source = 'admin'
      and (exists (select 1 from draft_accounts d where d.user_id = profiles.id)
        or exists (select 1 from "user" u where u.id = profiles.id and u.createdAt >= ?))
      and exists (select 1 from applications a where a.user_id = profiles.id and a.closed_as is null and a.status <> 'declined')
      and not exists (select 1 from subscriptions s where s.user_id = profiles.id and s.status <> 'start_failed')
      and not exists (select 1 from audit_log l where l.subject_type = 'member' and l.subject_id = profiles.id and (l.kind = 'member.tier-source'
        or (l.kind = 'member.tier' and json_extract(l.detail, '$.from_tier') is not json_extract(l.detail, '$.tier'))))`).run(userId, GUESTS_FROM).changes > 0;
    if (moved) logAudit(db, { actor: null, kind: "billing.guest_until_paid", subject: { type: "member", id: userId } });
    return moved;
  });
}
