// Server-only: the admin side of a member's billing standing that needs no Stripe call (payments design, B7; SYE-63):
// her nonprofit verification, her founding cohort (and the registered-by-2026 list it is chosen from) and who sets her
// tier, the admin or her payment. Each change is requireAdmin's, checked against src/features/billing/plans.ts, and
// logged with logAudit in the same transaction; the browser never sends a date, a price or a tier here.
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import { tx } from "@/server/db";
import { AccessError, requireAdmin } from "@/server/guard";
import { bad, isObject, oneOf, str } from "@/server/validate";
import { COHORTS, COHORT_SEATS, PLANS, REFUND_DAYS, REGISTERED_BY, isPlanKey, type Cohort, type PlanKey } from "@/features/billing/plans";
import { paymentsEnabled } from "@/server/stripe.server";
import { enqueueJob } from "@/features/billing/jobs.server";
import { LIVE, tierFor } from "@/features/billing/sync.server";
import { subscriptionPrice } from "@/features/billing/price.server";
import type { SubscriptionPrice } from "@/features/billing/price";
import { TICKET_STANDS } from "@/features/tickets/queue.server";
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
  /** Her tier now (the trial month is offered only below Business). */
  tier: string;
  /** PAYMENTS_ENABLED: the refund, cancel-now and trial controls (B7b, SYE-75) are shown only then. */
  payments: boolean;
  /** Her live subscription as last synced from Stripe, or null. */
  subscription: SubscriptionView | null;
  /**
   * With no live subscription, a yearly payment still inside REFUND_DAYS that no refund here gave back (she was declined,
   * or cancelled for the Code of Conduct): Refund needs a live subscription, so giving it back is done in Stripe.
   */
  ended?: { paidAt: number; cents: number; until: number };
  /**
   * Event tickets she has paid for here and that stand (past events' too: only the calendar knows an event's date) and
   * a paid headshot still ahead: removing her refunds none of them.
   */
  bought?: { tickets: number; ticketCents: number; headshotCents: number };
  /** Her Business trial month: when it ends and what she goes back to ('payment' or the tier an admin had set). */
  trial: { until: string; returnTo: string } | null;
  /** Her live (else newest) subscription's plan, status and the price it was made at, as stored from Stripe (SYE-77). */
  price: SubscriptionPrice | null;
};
/**
 * Her live subscription: `refundableUntil` is set while a yearly payment is inside REFUND_DAYS of being paid and no refund
 * or cancellation of it is waiting; `refundPending`/`cancelPending` while such a job is queued or running.
 */
export type SubscriptionView = {
  plan: PlanKey; status: string; periodEnd: number | null; cancelAt: number | null;
  paidAt: number | null; paidCents: number | null; refundableUntil: number | null; refundPending: boolean; cancelPending: boolean;
  /** She moved to Business after that payment: the difference she paid then isn't in `paidCents`, nor in its refund. */
  upgradedSince?: true;
  /** The last refund asked for of that payment gave up: nothing says so to the admin who pressed it but this. */
  refundFailed?: true;
  /** It gave up after the money had gone back: only her subscription is still to end. */
  refundMade?: true;
};
/** One row of the registered-by-2026 list: an approved member who registered before the cutoff. */
export type Registered2026 = { id: string; name: string; email: string | null; business: string; cohort: Cohort | null } & BillingStanding["registeredBy2026"];

const CUTOFF = new Date(REGISTERED_BY).toISOString();

type Row = {
  id: string; tier: string; tier_source: TierSource; founding_cohort: Cohort | null; nonprofit_verified_at: string | null;
  account_at: string | null; applied_at: string | null; verified: number | null; sync_pending: number;
  business_trial_until: string | null; business_trial_return: string | null;
  sub_plan: string | null; sub_status: string | null; sub_period_end: number | null; sub_cancel_at: number | null;
  sub_paid_at: number | null; sub_paid_cents: number | null; sub_invoice: string | null; refund_pending: number; cancel_pending: number; upgraded: number; refund_failed: string | null;
};
const JOB_FOR_SUB = (kind: string) => `exists (select 1 from billing_jobs j where j.kind = '${kind}' and j.status in ('queued', 'running')
      and json_extract(j.payload, '$.subscription') = s.stripe_subscription_id)`;
/**
 * Her account's creation and her first application, each only when before the cutoff. An application is hers when it
 * is linked to her, or, unlinked, carries her confirmed address and no other account has that address in another case
 * (claimForAccount's rule): one linked to someone else, or one two accounts could claim, counts for neither.
 */
const ROWS = `select p.id, p.full_name, p.business, p.status, p.tier, p.tier_source, p.founding_cohort, p.nonprofit_verified_at,
    u.email, u.emailVerified as verified, p.business_trial_until, p.business_trial_return,
    s.plan as sub_plan, s.status as sub_status, s.current_period_end as sub_period_end, s.cancel_at as sub_cancel_at,
    s.latest_paid_at as sub_paid_at, s.latest_paid_cents as sub_paid_cents, s.latest_invoice_id as sub_invoice,
    ${JOB_FOR_SUB("refund")} as refund_pending, ${JOB_FOR_SUB("cancel_now")} as cancel_pending,
    (select case when j.status = 'failed' then coalesce(j.last_error, 'failed') end from billing_jobs j where j.kind = 'refund' and json_extract(j.payload, '$.invoice') = s.latest_invoice_id order by j.id desc limit 1) as refund_failed,
    exists (select 1 from audit_log l where l.kind = 'billing.upgraded' and json_extract(l.detail, '$.subscription') = s.id
      and l.at > strftime('%Y-%m-%dT%H:%M:%fZ', s.latest_paid_at / 1000.0, 'unixepoch')) as upgraded,
    exists (select 1 from billing_jobs j where j.kind = 'sync_subscription' and j.status in ('queued', 'running') and (j.user_id = p.id
      or json_extract(j.payload, '$.subscription') in (select s.stripe_subscription_id from subscriptions s where s.user_id = p.id))) as sync_pending,
    case when u.createdAt < :cutoff then u.createdAt end as account_at,
    (select min(a.created_at) from applications a where a.created_at < :cutoff and (a.user_id = p.id or (
      a.user_id is null and u.emailVerified = 1 and lower(a.email) = lower(u.email)
      and not exists (select 1 from "user" o where o.id <> u.id and lower(o.email) = lower(u.email))))) as applied_at
  from profiles p left join "user" u on u.id = p.id
  left join subscriptions s on s.id = (select max(l.id) from subscriptions l where l.user_id = p.id and l.status in (${LIVE.map((x) => `'${x}'`).join(", ")}))`;

const DAY_MS = 24 * 60 * 60_000;
/** The end of a yearly payment's refund window, while it is still open and nothing is already ending the subscription. */
export function refundableUntil(r: Pick<Row, "sub_plan" | "sub_paid_at" | "sub_paid_cents" | "sub_invoice" | "refund_pending" | "cancel_pending">, now: number): number | null {
  if (!isPlanKey(r.sub_plan) || PLANS[r.sub_plan].period !== "year" || r.sub_paid_at === null || !r.sub_invoice || (r.sub_paid_cents ?? 0) <= 0) return null;
  if (r.refund_pending || r.cancel_pending) return null;
  const until = r.sub_paid_at + REFUND_DAYS * DAY_MS;
  return until > now ? until : null;
}

/** The payment she was not given back when her membership ended. Its newest refund job is the word: one still pending at Stripe queues another, which may fail; a `cancel-` failure did give the money back. */
function endedPayment(db: Ctx["db"], r: Row, now: number): BillingStanding["ended"] {
  if (r.sub_plan) return undefined;
  const last = db.prepare(`select plan, latest_paid_at as paidAt, latest_paid_cents as cents from subscriptions s
    where user_id = ? and latest_paid_at > ? and latest_paid_cents > 0
      and coalesce((select j.status = 'failed' and coalesce(j.last_error, '') not like 'cancel-%' from billing_jobs j
        where j.kind = 'refund' and json_extract(j.payload, '$.invoice') = s.latest_invoice_id order by j.id desc limit 1), 1)
    order by latest_paid_at desc limit 1`).get(r.id, now - REFUND_DAYS * DAY_MS) as { plan: string; paidAt: number; cents: number } | undefined;
  if (!last || !isPlanKey(last.plan) || PLANS[last.plan].period !== "year") return undefined;
  return { paidAt: last.paidAt, cents: last.cents, until: last.paidAt + REFUND_DAYS * DAY_MS };
}

/** What she has paid for on the site besides her membership and that still stands; undefined for nothing. */
export function boughtBy(db: Ctx["db"], id: string, now = Date.now()): BillingStanding["bought"] {
  const t = db.prepare(`select count(*) as tickets, coalesce(sum(cents - refunded_cents), 0) as cents from event_tickets where purpose = 'ticket' and ${TICKET_STANDS}
    and (user_id = ? or (user_id is null and email = (select lower(trim(email)) from "user" where id = ? and emailVerified = 1)))`).get(id, id) as { tickets: number; cents: number };
  const h = db.prepare(`select coalesce(sum(t.cents - t.refunded_cents), 0) as cents from headshot_bookings b join event_tickets t on t.id = b.payment_id
    where b.user_id = ? and b.preferred_date >= ? and (t.status = 'seated' or (t.status = 'refund_failed' and t.refund_reason = 'dashboard'))`)
    .get(id, new Date(now).toLocaleDateString("en-CA", { timeZone: "America/New_York" })) as { cents: number };
  return t.tickets || h.cents ? { tickets: t.tickets, ticketCents: t.cents, headshotCents: h.cents } : undefined;
}

export const standing = (db: Ctx["db"], r: Row, now = Date.now()): BillingStanding => {
  const ended = endedPayment(db, r, now);
  const bought = boughtBy(db, r.id, now);
  return {
    tierSource: r.tier_source, cohort: r.founding_cohort, nonprofitVerifiedAt: r.nonprofit_verified_at,
    confirmed: r.verified === 1, syncPending: r.sync_pending === 1,
    registeredBy2026: { account: r.account_at, application: r.applied_at },
    tier: r.tier,
    payments: paymentsEnabled(),
    subscription: isPlanKey(r.sub_plan) && r.sub_status ? {
      plan: r.sub_plan, status: r.sub_status, periodEnd: r.sub_period_end, cancelAt: r.sub_cancel_at,
      paidAt: r.sub_paid_at, paidCents: r.sub_paid_cents, refundableUntil: refundableUntil(r, now),
      refundPending: r.refund_pending === 1, cancelPending: r.cancel_pending === 1, ...(r.upgraded ? { upgradedSince: true as const } : {}), ...(r.refund_failed ? r.refund_failed.startsWith("cancel-") ? { refundMade: true as const } : { refundFailed: true as const } : {}),
    } : null,
    ...(ended && { ended }),
    ...(bought && { bought }),
    price: subscriptionPrice(db, r.id),
    trial: r.business_trial_until && r.business_trial_return ? { until: r.business_trial_until, returnTo: r.business_trial_return } : null,
  };
};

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

export function one(db: Ctx["db"], id: string): Row {
  const row = db.prepare(`${ROWS} where p.id = :id`).get({ cutoff: CUTOFF, id }) as Row | undefined;
  if (!row) throw noSuch("member");
  return row;
}
/** The row a change is made on: never an unconfirmed account, which the 30-day purge may remove with what was set. */
export function toChange(db: Ctx["db"], id: string): Row {
  const row = one(db, id);
  if (row.verified !== 1) throw new AccessError("Her account isn’t confirmed yet, so nothing about her billing can be set.", 409, "UNVERIFIED_ACCOUNT");
  return row;
}
export const memberId = (input: unknown) => {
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

export const COHORT_CHANGED = "Another admin has changed her founding cohort since this page was read, so nothing was saved. The page now shows the one she is in.";

/**
 * Puts her in a founding cohort, or takes her out (null). A founding cohort has its seats (COHORT_SEATS) and refuses a
 * full one; `registered_2026` only for someone who registered before the cutoff. `was` is the cohort the admin's page
 * showed (null for none): when another admin has changed it since, nothing is written (409), so a seat is never undone
 * from an old page.
 */
export function setFoundingCohort({ db, actor }: Ctx, input: unknown): BillingStanding {
  const me = requireAdmin(db, actor);
  const id = memberId(input);
  const raw = (input as Record<string, unknown>).cohort;
  const cohort = raw === null ? null : oneOf(raw, COHORTS, "cohort");
  return tx(db, () => {
    const old = toChange(db, id);
    if (old.founding_cohort === cohort) return standing(db, old);
    const was = (input as Record<string, unknown>).was;
    if (was !== undefined && was !== old.founding_cohort) throw new AccessError(COHORT_CHANGED, 409, "COHORT_CHANGED");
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
    // A Business trial month ends with the admin's own choice of who sets her tier.
    db.prepare("update profiles set tier_source = ?, business_trial_until = null, business_trial_return = null where id = ?").run(source, id);
    if (source === "payment") handBack(db, old, me.id, { kind: "member.tier-source", detail: { from: old.tier_source, to: source } });
    else logAudit(db, { actor: me.id, kind: "member.tier-source", subject: { type: "member", id }, detail: { from: old.tier_source, to: source } });
    return standing(db, one(db, id));
  });
}

/**
 * Inside the caller's transaction, once her tier_source is 'payment' again: her tier is her live subscription's as last
 * synced, and that subscription is synced from Stripe again (a `sync_subscription` job, whose worker corrects the tier
 * if Stripe's has moved, and which waits while payments are off); a start still under way sets it when it lands, and
 * with no live subscription she is a guest. Logs `audit` with what happened added to its detail.
 */
export function handBack(db: Ctx["db"], old: Pick<Row, "id" | "tier">, actor: string | null, audit: { kind: string; detail: Record<string, unknown> }): void {
  const id = old.id;
  const live = db.prepare(`select stripe_subscription_id as sub, status, plan from subscriptions where user_id = ? and status in (${LIVE.map(() => "?").join(", ")}) order by id desc limit 1`)
    .get(id, ...LIVE) as { sub: string | null; status: string; plan: string } | undefined;
  const to = !live ? "guest" : live.sub && isPlanKey(live.plan) ? tierFor(live.status, live.plan) : null;
  const moved = to !== null && to !== old.tier;
  if (moved) db.prepare("update profiles set tier = ? where id = ?").run(to, id);
  const row = logAudit(db, {
    actor, kind: audit.kind, subject: { type: "member", id },
    detail: { ...audit.detail, ...(moved && { from_tier: old.tier, tier: to }), ...(live?.sub && { sync: true }) },
  });
  if (live?.sub) enqueueJob(db, { kind: "sync_subscription", userId: id, payload: { subscription: live.sub }, key: `sync:handback:${row}` });
}
