// Server-only: the admin's payment actions on a member's Details (payments design B7, "Renewal reminders, cancellation
// and refunds"; SYE-75): a refund of a yearly payment within REFUND_DAYS, cancelling her subscription now for breaking
// the Code of Conduct (no refund), and the Business trial month (Tiers §4). Each is requireAdmin's, refused while
// PAYMENTS_ENABLED is off, and decided in one transaction with its logAudit row; the Stripe calls are billing jobs
// (`refund`, `cancel_now`) run by the worker after the commit, never a call made here. The trial makes no Stripe call:
// it is her tier, set by an admin for a month, and the hourly sweep hands it back.
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import { tx, type DB } from "@/server/db";
import { AccessError, requireAdmin } from "@/server/guard";
import { paymentsEnabled } from "@/server/stripe.server";
import { isoToWall, wallToIso } from "@/features/cal/time";
import { REFUND_DAYS } from "@/features/billing/plans";
import { enqueueJob } from "@/features/billing/jobs.server";
import { LIVE } from "@/features/billing/sync.server";
import { handBack, memberId, one, refundableUntil, standing, toChange, type BillingStanding } from "./standing.server";

const TRIAL_TIERS = ["guest", "member", "business", "nonprofit"] as const;

function paymentsOn() {
  if (!paymentsEnabled()) throw new AccessError("Payments aren’t open yet.", 404, "PAYMENTS_OFF");
}
function confirmed(input: unknown) {
  if ((input as Record<string, unknown>).confirm !== true) throw new AccessError("Confirm this first.", 400, "CONFIRM_REQUIRED");
}

type Live = { id: number; stripe_subscription_id: string | null; stripe_customer_id: string; latest_invoice_id: string | null; latest_paid_at: number | null; latest_paid_cents: number | null };
function liveSubscription(db: DB, id: string): Live {
  const sub = db.prepare(`select id, stripe_subscription_id, stripe_customer_id, latest_invoice_id, latest_paid_at, latest_paid_cents
    from subscriptions where user_id = ? and status in (${LIVE.map(() => "?").join(", ")}) order by id desc limit 1`).get(id, ...LIVE) as Live | undefined;
  if (!sub?.stripe_subscription_id) throw new AccessError("She has no live subscription in Stripe.", 409, "NO_SUBSCRIPTION");
  return sub;
}

/**
 * The key for this decision's job: its own the first time, and a new one once its newest job has given up, so the admin
 * can ask again. Null while one is waiting, running or done. `where` narrows the jobs of `kind` to this decision's.
 */
export function nextKey(db: DB, kind: "refund" | "cancel_now", where: string, about: string | number, key: string): string | null {
  const jobs = db.prepare(`select status from billing_jobs where kind = ? and ${where} order by id desc`).all(kind, about) as { status: string }[];
  if (!jobs.length) return key;
  return jobs[0]!.status === "failed" ? `${key}:again:${jobs.length}` : null;
}

/**
 * Refunds her yearly payment in full and ends her subscription now, while the payment is inside REFUND_DAYS. Whether
 * she has attended an included event since is the admin's to say (the app keeps no attendance): `attended: true` is the
 * admin's exception, refunded anyway and logged as an override. The `refund` job checks the invoice against Stripe's
 * before refunding, and is one job per invoice, until it gives up. A refund already made of that payment is gone on from, not made twice.
 */
export function refundPayment({ db, actor }: Ctx, input: unknown, now = Date.now()): BillingStanding {
  const me = requireAdmin(db, actor);
  paymentsOn();
  const id = memberId(input);
  confirmed(input);
  const attended = (input as Record<string, unknown>).attended;
  if (typeof attended !== "boolean") throw new AccessError("Say whether she has attended an included event since paying.", 400, "ATTENDED_REQUIRED");
  return tx(db, () => {
    const row = toChange(db, id);
    const sub = liveSubscription(db, id);
    if (refundableUntil(row, now) === null) {
      throw new AccessError(`Only a yearly payment can be refunded, within ${REFUND_DAYS} days of being paid, and only once.`, 409, "NOT_REFUNDABLE");
    }
    const first = `refund:${sub.latest_invoice_id}`;
    const key = nextKey(db, "refund", "json_extract(payload, '$.invoice') = ?", sub.latest_invoice_id ?? "", first);
    const payload = {
      subscription: sub.stripe_subscription_id, customer: sub.stripe_customer_id, invoice: sub.latest_invoice_id, paid_at: sub.latest_paid_at, cents: sub.latest_paid_cents,
    };
    if (!key || !enqueueJob(db, { kind: "refund", userId: id, payload, key }, now)) {
      throw new AccessError("That payment has already been refunded.", 409, "ALREADY_REFUNDED");
    }
    logAudit(db, { actor: me.id, kind: "billing.refund", subject: { type: "member", id }, detail: { subscription: sub.id, cents: sub.latest_paid_cents, override: attended } });
    return standing(db, one(db, id), now);
  });
}

/** Ends her subscription now, with no refund, for breaking the Code of Conduct; her membership itself is a separate decision. */
export function cancelForConduct({ db, actor }: Ctx, input: unknown, now = Date.now()): BillingStanding {
  const me = requireAdmin(db, actor);
  paymentsOn();
  const id = memberId(input);
  confirmed(input);
  return tx(db, () => {
    toChange(db, id);
    const sub = liveSubscription(db, id);
    const key = nextKey(db, "cancel_now", "json_extract(payload, '$.conduct') is true and json_extract(payload, '$.claim') = ?", sub.id, `cancel:conduct:${sub.id}`);
    const queued = key !== null && enqueueJob(db, {
      kind: "cancel_now", userId: id, key,
      payload: { subscription: sub.stripe_subscription_id, customer: sub.stripe_customer_id, claim: sub.id, conduct: true },
    }, now);
    if (!queued) throw new AccessError("Her subscription is already being cancelled.", 409, "ALREADY_CANCELLING");
    logAudit(db, { actor: me.id, kind: "billing.cancel-now", subject: { type: "member", id }, detail: { subscription: sub.id, reason: "conduct" } });
    return standing(db, one(db, id), now);
  });
}

const NEW_YORK = "America/New_York";
/** One calendar month on by New York's dates, at the same time of day, the day held to the month's last (31 January gives 28 or 29 February). */
export function monthAfter(at: number): number {
  const [date, time] = isoToWall(new Date(at).toISOString(), NEW_YORK).split("T") as [string, string];
  const [y, m, day] = date.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const next = new Date(Date.UTC(y, m, Math.min(day, last))).toISOString().slice(0, 10);
  return Date.parse(wallToIso(`${next}T${time}`, NEW_YORK)!) + (at % 60_000);
}

/**
 * Gives an approved member a free month of Business from now (Tiers §4's trial month): her tier is Business, set by an
 * admin, until then, when the sweep puts back what she had: her tier following her payment, or the tier an admin had set.
 */
export function giveBusinessTrial({ db, actor }: Ctx, input: unknown, now = Date.now()): BillingStanding {
  const me = requireAdmin(db, actor);
  paymentsOn();
  const id = memberId(input);
  confirmed(input);
  return tx(db, () => {
    const row = toChange(db, id);
    const status = (db.prepare("select status from profiles where id = ?").get(id) as { status: string }).status;
    if (status !== "approved") throw new AccessError("Only an approved member can be given a trial month.", 409, "NOT_APPROVED");
    if (row.business_trial_until) throw new AccessError("She already has a Business trial month.", 409, "TRIAL_RUNNING");
    if (row.tier === "business") throw new AccessError("She already has Business.", 409, "ALREADY_BUSINESS");
    const until = new Date(monthAfter(now)).toISOString();
    const back = row.tier_source === "payment" ? "payment" : row.tier;
    db.prepare("update profiles set tier = 'business', tier_source = 'admin', business_trial_until = ?, business_trial_return = ? where id = ?").run(until, back, id);
    logAudit(db, { actor: me.id, kind: "billing.trial", subject: { type: "member", id }, detail: { from_tier: row.tier, back, until } });
    return standing(db, one(db, id), now);
  });
}

/**
 * Ends her trial month inside the caller's transaction (the admin early, or the sweep when it is over). Her tier goes
 * back only while it is still the trial's (Business, set by an admin); one an admin changed meanwhile stays.
 */
function endTrial(db: DB, id: string, actor: string | null): void {
  const row = one(db, id);
  if (!row.business_trial_until || !row.business_trial_return) return;
  db.prepare("update profiles set business_trial_until = null, business_trial_return = null where id = ?").run(id);
  const detail = { early: actor !== null, back: row.business_trial_return };
  if (row.tier !== "business" || row.tier_source !== "admin") {
    logAudit(db, { actor, kind: "billing.trial-ended", subject: { type: "member", id }, detail: { ...detail, kept: row.tier } });
  } else if (row.business_trial_return === "payment") {
    db.prepare("update profiles set tier_source = 'payment' where id = ?").run(id);
    handBack(db, row, actor, { kind: "billing.trial-ended", detail });
  } else {
    const back = (TRIAL_TIERS as readonly string[]).includes(row.business_trial_return) ? row.business_trial_return : "guest";
    db.prepare("update profiles set tier = ? where id = ?").run(back, id);
    logAudit(db, { actor, kind: "billing.trial-ended", subject: { type: "member", id }, detail });
  }
}

/** Ends her trial month now. */
export function endBusinessTrial({ db, actor }: Ctx, input: unknown, now = Date.now()): BillingStanding {
  const me = requireAdmin(db, actor);
  paymentsOn();
  const id = memberId(input);
  return tx(db, () => {
    const row = toChange(db, id);
    if (!row.business_trial_until) throw new AccessError("She has no trial month running.", 409, "NO_TRIAL");
    endTrial(db, id, me.id);
    return standing(db, one(db, id), now);
  });
}

/** Ends every trial month that is over, each in its own transaction, so one that fails leaves the rest. Returns how many ended. */
export function endBusinessTrials(db: DB, now = Date.now()): number {
  const due = db.prepare("select id from profiles where business_trial_until is not null and business_trial_until <= ?").all(new Date(now).toISOString()) as { id: string }[];
  let ended = 0;
  for (const { id } of due) {
    try {
      tx(db, () => endTrial(db, id, null));
      ended++;
    } catch (error) {
      console.error("[billing] trial end failed:", (error as Error)?.name ?? "Error");
    }
  }
  return ended;
}

const HOUR_MS = 60 * 60_000;
let timer: ReturnType<typeof setInterval> | null = null;
/** The hourly sweep that ends trial months (src/server.ts); it never keeps the process alive. */
export function startTrialSweep(db: DB): void {
  if (timer) return;
  const run = () => {
    try {
      endBusinessTrials(db);
    } catch (error) {
      console.error("[billing] trial sweep failed:", (error as Error)?.name ?? "Error");
    }
  };
  timer = setInterval(run, HOUR_MS);
  timer.unref();
  run();
}

/** The one entry the browser calls: `action` picks which, each checking its own input. */
export function paymentAction(ctx: Ctx, input: unknown): BillingStanding {
  const action = (input as Record<string, unknown> | null)?.action;
  if (action === "refund") return refundPayment(ctx, input);
  if (action === "cancel-now") return cancelForConduct(ctx, input);
  if (action === "trial") return giveBusinessTrial(ctx, input);
  if (action === "end-trial") return endBusinessTrial(ctx, input);
  requireAdmin(ctx.db, ctx.actor);
  throw new AccessError("Invalid action.", 400);
}
