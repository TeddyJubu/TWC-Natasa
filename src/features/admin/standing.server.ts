// Server-only: the admin side of a member's billing standing that needs no Stripe call (payments design, B7; SYE-63):
// her nonprofit verification, her founding cohort (and the registered-by-2026 list it is chosen from) and who sets her
// tier, the admin or her payment. Each change is requireAdmin's, checked against src/features/billing/plans.ts, and
// logged with logAudit in the same transaction; the browser never sends a date, a price or a tier here.
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import { tx } from "@/server/db";
import { AccessError, requireAdmin } from "@/server/guard";
import { bad, isObject, oneOf, str } from "@/server/validate";
import { COHORTS, COHORT_SEATS, REGISTERED_BY, type Cohort } from "@/features/billing/plans";
import { enqueueJob } from "@/features/billing/jobs.server";
import { LIVE } from "@/features/billing/sync.server";
import { subscriptionPrice } from "@/features/billing/price.server";
import type { SubscriptionPrice } from "@/features/billing/price";
import { noSuch } from "./admin.server";

export type TierSource = "admin" | "payment";
/** What is stored about her standing, read for her Details: nothing here is worked out or assumed. */
export type BillingStanding = {
  tierSource: TierSource; cohort: Cohort | null; nonprofitVerifiedAt: string | null;
  /** Her address is confirmed: nothing here can be set before (the 30-day purge may remove the account). */
  confirmed: boolean;
  /** A sync of her subscription from Stripe is queued or running, so her tier may still change. */
  syncPending: boolean;
  /** When her account was made, and her first application sent, when either was before REGISTERED_BY. */
  registeredBy2026: { account: string | null; application: string | null };
  /** Her live (else newest) subscription's plan, status and the price it was made at, as stored from Stripe (SYE-77). */
  subscription: SubscriptionPrice | null;
};
/** One row of the registered-by-2026 list: an approved member who registered before the cutoff. */
export type Registered2026 = { id: string; name: string; email: string | null; business: string; cohort: Cohort | null } & BillingStanding["registeredBy2026"];

const CUTOFF = new Date(REGISTERED_BY).toISOString();

type Row = {
  id: string; tier: string; tier_source: TierSource; founding_cohort: Cohort | null; nonprofit_verified_at: string | null;
  account_at: string | null; applied_at: string | null; verified: number | null; sync_pending: number;
};
/**
 * Her account's creation and her first application, each only when before the cutoff. An application is hers when it
 * is linked to her, or, unlinked, carries her confirmed address and no other account has that address in another case
 * (claimForAccount's rule): one linked to someone else, or one two accounts could claim, counts for neither.
 */
const ROWS = `select p.id, p.full_name, p.business, p.status, p.tier, p.tier_source, p.founding_cohort, p.nonprofit_verified_at,
    u.email, u.emailVerified as verified,
    exists (select 1 from billing_jobs j where j.kind = 'sync_subscription' and j.status in ('queued', 'running') and (j.user_id = p.id
      or json_extract(j.payload, '$.subscription') in (select s.stripe_subscription_id from subscriptions s where s.user_id = p.id))) as sync_pending,
    case when u.createdAt < :cutoff then u.createdAt end as account_at,
    (select min(a.created_at) from applications a where a.created_at < :cutoff and (a.user_id = p.id or (
      a.user_id is null and u.emailVerified = 1 and lower(a.email) = lower(u.email)
      and not exists (select 1 from "user" o where o.id <> u.id and lower(o.email) = lower(u.email))))) as applied_at
  from profiles p left join "user" u on u.id = p.id`;

const standing = (db: Ctx["db"], r: Row): BillingStanding => ({
  tierSource: r.tier_source, cohort: r.founding_cohort, nonprofitVerifiedAt: r.nonprofit_verified_at,
  confirmed: r.verified === 1, syncPending: r.sync_pending === 1,
  registeredBy2026: { account: r.account_at, application: r.applied_at },
  subscription: subscriptionPrice(db, r.id),
});

/** Every member's standing, by id, for the People card. */
export function adminStandings({ db, actor }: Ctx): Record<string, BillingStanding> {
  requireAdmin(db, actor);
  const rows = db.prepare(ROWS).all({ cutoff: CUTOFF }) as Row[];
  return Object.fromEntries(rows.map((r) => [r.id, standing(db, r)]));
}

/**
 * The registered-by-2026 list (design, "$100 first year"): approved members with a confirmed account and an account or
 * an application from before the cutoff (an unconfirmed one can't be given a cohort yet).
 */
export function adminRegistered2026({ db, actor }: Ctx): Registered2026[] {
  requireAdmin(db, actor);
  const rows = db.prepare(`select * from (${ROWS}) where status = 'approved' and verified = 1 and (account_at is not null or applied_at is not null) order by full_name`)
    .all({ cutoff: CUTOFF }) as (Row & { full_name: string; email: string | null; business: string })[];
  return rows.map((r) => ({ id: r.id, name: r.full_name, email: r.email, business: r.business, cohort: r.founding_cohort, account: r.account_at, application: r.applied_at }));
}

function one(db: Ctx["db"], id: string): Row {
  const row = db.prepare(`${ROWS} where p.id = :id`).get({ cutoff: CUTOFF, id }) as Row | undefined;
  if (!row) throw noSuch("member");
  return row;
}
/** The row a change is made on: never an unconfirmed account, which the 30-day purge may remove with what was set. */
function toChange(db: Ctx["db"], id: string): Row {
  const row = one(db, id);
  if (row.verified !== 1) throw new AccessError("Her account isn’t confirmed yet, so nothing about her billing can be set.", 409, "UNVERIFIED_ACCOUNT");
  return row;
}
const memberId = (input: unknown) => {
  if (!isObject(input)) throw bad("member");
  return str(input.id, "member", 64);
};

/** Sets or clears her nonprofit verification: the date is the server's, the moment the admin accepts her proof. */
export function setNonprofitVerified({ db, actor }: Ctx, input: unknown, now = Date.now()): BillingStanding {
  const me = requireAdmin(db, actor);
  const id = memberId(input);
  const verified = (input as Record<string, unknown>).verified;
  if (typeof verified !== "boolean") throw bad("verification");
  return tx(db, () => {
    const old = toChange(db, id);
    if (!!old.nonprofit_verified_at === verified) return standing(db, old);
    db.prepare("update profiles set nonprofit_verified_at = ? where id = ?").run(verified ? new Date(now).toISOString() : null, id);
    logAudit(db, { actor: me.id, kind: verified ? "member.nonprofit-verified" : "member.nonprofit-unverified", subject: { type: "member", id } });
    return standing(db, one(db, id));
  });
}

/**
 * Puts her in a founding cohort, or takes her out (null). A founding cohort has its seats (COHORT_SEATS) and refuses a
 * full one; `registered_2026` only for someone who registered before the cutoff.
 */
export function setFoundingCohort({ db, actor }: Ctx, input: unknown): BillingStanding {
  const me = requireAdmin(db, actor);
  const id = memberId(input);
  const raw = (input as Record<string, unknown>).cohort;
  const cohort = raw === null ? null : oneOf(raw, COHORTS, "cohort");
  return tx(db, () => {
    const old = toChange(db, id);
    if (old.founding_cohort === cohort) return standing(db, old);
    if (cohort === "registered_2026" && !old.account_at && !old.applied_at) {
      throw new AccessError("She has no account or application from before 1 January 2027.", 409, "NOT_REGISTERED_2026");
    }
    if (cohort === "nb50" || cohort === "wq12") {
      const taken = (db.prepare("select count(*) as n from profiles where founding_cohort = ? and id <> ?").get(cohort, id) as { n: number }).n;
      if (taken >= COHORT_SEATS[cohort]) throw new AccessError(`All ${COHORT_SEATS[cohort]} seats in that cohort are taken.`, 409, "COHORT_FULL");
    }
    db.prepare("update profiles set founding_cohort = ? where id = ?").run(cohort, id);
    logAudit(db, { actor: me.id, kind: "member.cohort", subject: { type: "member", id }, detail: { from: old.founding_cohort, to: cohort } });
    return standing(db, one(db, id));
  });
}

/**
 * Who sets her tier: the admin (her tier stays as set) or her payment. Handing it back sets it from her payment in the
 * same transaction: her live subscription is synced from Stripe (a `sync_subscription` job, whose worker sets the tier),
 * a start still under way sets it when it lands, and with no live subscription she is a guest.
 */
export function setTierSource({ db, actor }: Ctx, input: unknown): BillingStanding {
  const me = requireAdmin(db, actor);
  const id = memberId(input);
  const source = oneOf((input as Record<string, unknown>).source, ["admin", "payment"] as const, "tier source");
  return tx(db, () => {
    const old = toChange(db, id);
    if (old.tier_source === source) return standing(db, old);
    db.prepare("update profiles set tier_source = ? where id = ?").run(source, id);
    const live = source === "payment"
      ? db.prepare(`select stripe_subscription_id as sub from subscriptions where user_id = ? and status in (${LIVE.map(() => "?").join(", ")}) order by id desc limit 1`)
        .get(id, ...LIVE) as { sub: string | null } | undefined
      : undefined;
    const toGuest = source === "payment" && !live && old.tier !== "guest";
    if (toGuest) db.prepare("update profiles set tier = 'guest' where id = ?").run(id);
    const audit = logAudit(db, {
      actor: me.id, kind: "member.tier-source", subject: { type: "member", id },
      detail: { from: old.tier_source, to: source, ...(toGuest && { from_tier: old.tier, tier: "guest" }), ...(live?.sub && { sync: true }) },
    });
    if (live?.sub) enqueueJob(db, { kind: "sync_subscription", userId: id, payload: { subscription: live.sub }, key: `sync:handback:${audit}` });
    return standing(db, one(db, id));
  });
}
