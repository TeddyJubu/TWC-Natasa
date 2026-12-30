// Server-only: the admins are told of an approved member who chose a paid plan and has saved no card (`admin.card_missing`;
// docs/agents/notifications.md). She waits on Guest until her plan starts, and nothing else says so. Read only: it decides
// nothing about her plan, her tier or a payment.
import { logAudit } from "@/server/audit-log";
import { appUrl } from "@/server/config";
import { tx, type DB } from "@/server/db";
import { notifyAdmins, oneLine } from "@/server/notify";
import { paymentsEnabled } from "@/server/stripe.server";
import { appliedPlan, decided, usableSetup } from "@/features/billing/start.server";
import { planName } from "@/features/membership/plans";
import { cardMissingMail } from "./texts";

type Env = Record<string, string | undefined>;
/** How long she has to save a card before the admins hear. */
export const CARD_WAIT_DAYS = 2;

/** The notice's topic: her account's id, so it goes with her account (erase-person.ts). */
export const cardMissingTopic = (userId: string) => `card-missing:${userId}`;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "long", day: "numeric" });

/**
 * Tells the admins once about each approved member held on Guest for want of a card, CARD_WAIT_DAYS after she could first
 * save one: the latest of her approval, her first sign-in method (a draft account has none until its owner accepts it) and
 * the last plan she chose, so choosing a plan again later counts afresh. The `billing.card_missing` audit row is the
 * record that they were told. One who has ever had a subscription at Stripe is left out: hers ended, which is other news.
 * Returns how many it told of.
 */
export function tellMissingCards(db: DB, now = new Date(), env: Env = process.env): number {
  if (!paymentsEnabled(env)) return 0;
  const rows = db.prepare(`with held as (
      select p.id, p.full_name as name,
        (select max(a.reviewed_at) from applications a where a.user_id = p.id and a.status = 'approved' and a.closed_as is null) as approved_at,
        (select min(s.createdAt) from account s where s.userId = p.id) as signed_up,
        (select max(l.at) from audit_log l where l.kind = 'billing.plan_chosen' and l.subject_type = 'member' and l.subject_id = p.id) as chose_at
      from profiles p
      where p.status = 'approved' and p.tier = 'guest' and p.tier_source = 'payment'
        and not exists (select 1 from subscriptions s where s.user_id = p.id and s.stripe_subscription_id is not null))
    select id, name, approved_at from held
    where approved_at is not null and signed_up is not null
      and max(julianday(approved_at), julianday(signed_up), coalesce(julianday(chose_at), 0)) <= julianday(:now) - :days
      and not exists (select 1 from audit_log l where l.kind = 'billing.card_missing' and l.subject_type = 'member' and l.subject_id = held.id
        and julianday(l.at) >= max(julianday(approved_at), julianday(signed_up), coalesce(julianday(chose_at), 0)))
    order by approved_at, id`).all({ now: now.toISOString(), days: CARD_WAIT_DAYS }) as { id: string; name: string | null; approved_at: string }[];
  let told = 0;
  for (const r of rows) {
    const plan = planName(appliedPlan(db, r.id));
    if (!plan || !decided(db, r.id) || usableSetup(db, r.id)) continue;
    tx(db, () => {
      notifyAdmins(db, { kind: "admin.card_missing", topic: cardMissingTopic(r.id), ...cardMissingMail(appUrl(), oneLine(r.name ?? "") || "A member", plan, day(r.approved_at)) }, now.getTime());
      logAudit(db, { actor: null, kind: "billing.card_missing", subject: { type: "member", id: r.id } });
    });
    told++;
  }
  return told;
}
