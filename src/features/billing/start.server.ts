// Server-only: a member's subscription starts on approval (membership payments slice B4, SYE-57; the design's "Card
// saved at application, first payment on approval"). A decision never calls Stripe: `billingDecision` runs inside the
// deciding transaction and queues a `start_subscription` job, or voids her waiting starts and queues `cancel_now`.
// The worker's start (`startSubscription`) first claims, in one `tx()`, a `subscriptions` row in status `starting`
// (the partial unique index makes it the one start per member), and only then calls Stripe with the key
// `start:<row id>:<setup id>` and the row id in the subscription's metadata, so a retry resumes the same start and a
// crash between the call and its record is found again by listing her customer's subscriptions. The first charge is at the start
// itself (never before PAID_FROM), the founding cohorts' never before 1 January 2028.
import { logAudit } from "@/server/audit-log";
import { appUrl } from "@/server/config";
import { afterCommit, tx, type DB } from "@/server/db";
import { hasAdminRole } from "@/server/guard";
import { notifyAdmins } from "@/server/notify";
import {
  cancelSubscription, createSubscription, listSubscriptions, paymentsEnabled, pricesByLookupKey, retryable,
  type StripeErrorCode, type StripeSubscription,
} from "@/server/stripe.server";
import { isAppliedPlan } from "@/features/membership/plans";
import { closeMemberPages, expireTicketCheckouts } from "@/features/tickets/queue.server";
import { claimBilling } from "./claim-billing";
import { holdForTerms } from "./reconfirm.server";
import { MAX_TRIES, enqueueJob, type Job, type JobResult } from "./jobs.server";
import { FOUNDING_COHORTS, FOUNDING_TRIAL_END, PAID_FROM, PLANS, type Cohort, type PlanKey } from "./plans";
import { LIVE, applySubscription } from "./sync.server";

type Env = Record<string, string | undefined>;
const LIVE_SQL = `(${LIVE.map((s) => `'${s}'`).join(", ")})`;

/**
 * The plan of the application a decision on her is about: her newest approved one, else her newest open one; undefined
 * for none or a free plan.
 */
export function appliedPlan(db: DB, userId: string) {
  const app = db.prepare(`select answers from applications where user_id = ? and closed_as is null and status <> 'declined'
    order by status = 'approved' desc, created_at desc, id desc limit 1`).get(userId) as { answers: string } | undefined;
  const plan = app ? (JSON.parse(app.answers) as { plan?: unknown }).plan : undefined;
  return isAppliedPlan(plan) ? plan : undefined;
}

/**
 * Her card to charge: of the applications she may be charged for (the plan of the one she is approved on, not declined,
 * not closed as a duplicate), each one's newest saved card, the newest of those, across her account's customer and her
 * applications'. Never one saved before her last subscription was claimed (the history lives on her subscriptions,
 * which no removal deletes): a subscription that ended (cancelled, unpaid, its first payment expired) starts again only
 * from a card she saves again. Superseding (`recordSetup`,
 * `claimBilling`) decides what the admin's list shows; this reads the cards themselves, so closing or declining the
 * application that held her newest card leaves the card of the one she is approved on.
 */
type Setup = { id: number; created_at: number; plan: PlanKey; terms: string | null; application_id: string; payment_method_id: string; stripe_customer_id: string };
export function usableSetup(db: DB, userId: string): Setup | undefined {
  const plan = appliedPlan(db, userId);
  if (!plan) return undefined;
  return db.prepare(`select s.id, s.created_at, s.plan, s.terms, s.application_id, s.payment_method_id, c.stripe_customer_id from billing_setups s
    join billing_customers c on c.id = s.billing_customer_id join applications a on a.id = s.application_id
    where s.saved_at is not null and c.stripe_customer_id is not null
      and (c.user_id = ? or a.user_id = ?) and json_extract(a.answers, '$.plan') = ? and a.status <> 'declined' and a.closed_as is null
      and s.id = (select s2.id from billing_setups s2 where s2.application_id = s.application_id and s2.saved_at is not null order by s2.saved_at desc, s2.id desc limit 1)
      and s.saved_at > coalesce((select max(sub.created_at) from subscriptions sub where sub.user_id = ? and sub.stripe_subscription_id is not null), -1)
      and s.saved_at > coalesce((select max(j.created_at) from billing_jobs j where j.user_id = ? and (j.kind = 'refund' or (j.kind = 'cancel_now' and json_extract(j.payload, '$.conduct') is true))), -1)
    order by s.saved_at desc, s.id desc limit 1`).get(userId, userId, plan, userId, userId) as Setup | undefined;
}

const hasLive = (db: DB, userId: string) => !!db.prepare(`select 1 from subscriptions where user_id = ? and status in ${LIVE_SQL}`).get(userId);
/** Whether an admin decided on her: an account made an admin is approved by that alone (admin-emails.ts), which agrees to no plan. */
export const decided = (db: DB, userId: string) => !hasAdminRole(db, userId)
  || !!db.prepare("select 1 from applications where user_id = ? and status = 'approved' and closed_as is null").get(userId);
const approved = (db: DB, userId: string) => !!db.prepare("select 1 from profiles where id = ? and status = 'approved'").get(userId);

/**
 * An approved member who takes a plan through /join again (she joined before plans, or wants the other one) saves her
 * card on that new application, which no one can approve: she is a member already. Its plan becomes the one she is
 * approved on, as if chosen on her billing page (`choosePlan`). Only while nothing runs, for an application of hers sent
 * after her approval, and only her newest card: one saved while she waited keeps to the plan she was approved on, and one
 * from before her last subscription, or before a plan she has chosen since, is history.
 */
function adoptPlan(db: DB, userId: string): void {
  const mine = db.prepare(`select id, json_extract(answers, '$.plan') as plan, coalesce(reviewed_at, created_at) as at from applications
    where user_id = ? and status = 'approved' and closed_as is null order by created_at desc, id desc limit 1`).get(userId) as { id: string; plan: unknown; at: string } | undefined;
  if (!mine || hasLive(db, userId)) return;
  const newer = db.prepare(`select a.id, json_extract(a.answers, '$.plan') as plan from billing_setups s join applications a on a.id = s.application_id
    where a.user_id = ? and a.status = 'pending' and a.closed_as is null and julianday(a.created_at) > julianday(?)
      and s.saved_at is not null and s.superseded_at is null
      and s.saved_at > coalesce((select max(sub.created_at) from subscriptions sub where sub.user_id = ? and sub.stripe_subscription_id is not null), -1)
      and julianday(s.saved_at / 1000.0, 'unixepoch') > coalesce((select max(julianday(l.at)) from audit_log l where l.kind = 'billing.plan_chosen' and l.subject_type = 'member' and l.subject_id = ?), 0)
    order by s.saved_at desc, s.id desc limit 1`).get(userId, mine.at, userId, userId) as { id: string; plan: unknown } | undefined;
  if (!newer || !isAppliedPlan(newer.plan) || newer.plan === mine.plan) return;
  db.prepare("update applications set answers = json_set(answers, '$.plan', ?) where id = ?").run(newer.plan, mine.id);
  logAudit(db, { actor: null, kind: "billing.plan_chosen", subject: { type: "member", id: userId }, detail: { application: mine.id, plan: newer.plan } });
}

/**
 * Queues her start when one is owed, inside the caller's transaction: payments on, she is approved (an admin, on an
 * application someone approved: being made an admin starts no plan), she has a card
 * saved at the terms she qualifies for now (else she is asked to confirm them, `holdForTerms`), no live subscription
 * and no start already waiting. Each start is its own generation (its key names the audit
 * row that records it), so an approval, an undo and a second approval are three. Returns whether one was queued.
 */
export function startIfOwed(db: DB, userId: string, reason: string, env: Env = process.env, now = Date.now()): boolean {
  if (!paymentsEnabled(env)) return false;
  return tx(db, () => {
    if (!approved(db, userId) || !decided(db, userId)) return false;
    claimBilling(db, userId, now);
    adoptPlan(db, userId);
    const setup = usableSetup(db, userId);
    if (hasLive(db, userId) || !setup) return false;
    // Her card was confirmed at other terms than she qualifies for now: she is asked to confirm, and nothing starts.
    if (holdForTerms(db, userId, setup, now)) return false;
    // A start waiting, or one running that still holds its claim (one that released it finishes without starting).
    if (db.prepare(`select 1 from billing_jobs j where user_id = ? and kind = 'start_subscription' and (status = 'queued'
      or (status = 'running' and not exists (select 1 from subscriptions s where s.job_id = j.id and s.status = 'start_failed')))`).get(userId)) return false;
    const audit = logAudit(db, { actor: null, kind: "billing.start_queued", subject: { type: "member", id: userId }, detail: { reason } });
    return enqueueJob(db, { kind: "start_subscription", userId, payload: {}, key: `start:${userId}:${audit}` }, now);
  });
}

/**
 * After a decision on her (an application's review or her own status), inside its transaction. Approved: a member who
 * chose a paid plan holds tier guest from payment until her subscription is active (an admin's tier stays hers), and
 * her start is queued when she has a card. Anything else: her waiting starts are voided and a live subscription is
 * cancelled now (`cancel_now`), which the sync turns into guest, and her open ticket pages for members-only events
 * close. Nothing while payments are off.
 */
export function billingDecision(db: DB, userId: string, env: Env = process.env, now = Date.now()): void {
  if (!paymentsEnabled(env)) return;
  tx(db, () => {
    if (approved(db, userId)) {
      // A cancellation queued by an undone approval no longer applies: her live subscription stays, and a start the undo
      // voided while it waited for a retry resumes its own claim.
      db.prepare("update billing_jobs set status = 'void', claimed_at = null, updated_at = ? where user_id = ? and kind = 'cancel_now' and status = 'queued' and json_extract(payload, '$.conduct') is not true").run(now, userId);
      db.prepare(`update billing_jobs set status = 'queued', next_at = ?, claimed_at = null, updated_at = ? where kind = 'start_subscription' and status = 'void'
        and id in (select job_id from subscriptions where user_id = ? and status = 'starting')`).run(now, now, userId);
      // The default tier (member from 0042's default, source admin from 0044's) becomes payment's. A tier an admin chose
      // stays hers: one she set (`member.tier` with a changed tier) or a source she set (`member.tier-source`, slice B7a).
      if (appliedPlan(db, userId) && !hasLive(db, userId)) {
        db.prepare(`update profiles set tier_source = 'payment', tier = 'guest' where id = ? and (tier_source = 'payment' or tier = 'member')
          and not exists (select 1 from audit_log where subject_type = 'member' and subject_id = profiles.id and (kind = 'member.tier-source'
            or (kind = 'member.tier' and json_extract(detail, '$.from_tier') is not json_extract(detail, '$.tier'))))`).run(userId);
      }
      startIfOwed(db, userId, "approved", env, now);
      return;
    }
    db.prepare("update billing_jobs set status = 'void', claimed_at = null, updated_at = ? where user_id = ? and kind = 'start_subscription' and status = 'queued'").run(now, userId);
    const pages = closeMemberPages(db, userId, now);
    if (pages.length) afterCommit(db, () => void expireTicketCheckouts(pages, env));
    for (const sub of db.prepare(`select id, stripe_subscription_id, stripe_customer_id from subscriptions where user_id = ? and status in ${LIVE_SQL}`).all(userId) as { id: number; stripe_subscription_id: string | null; stripe_customer_id: string }[]) {
      enqueueJob(db, { kind: "cancel_now", userId, payload: { subscription: sub.stripe_subscription_id, customer: sub.stripe_customer_id, claim: sub.id }, key: `cancel:${sub.id}:${now}` }, now);
    }
  });
}

/** The first charge's date: the founding cohorts' trial to 2028 while that is still ahead (Stripe refuses a trial that has ended), else at once (PAID_FROM only while that is still ahead). */
export function firstChargeAt(cohort: Cohort | null, now: number): number | undefined {
  if (cohort && FOUNDING_COHORTS.includes(cohort) && now < FOUNDING_TRIAL_END) return FOUNDING_TRIAL_END;
  return now < PAID_FROM ? PAID_FROM : undefined;
}

const addMonths = (ms: number, months: number) => {
  const d = new Date(ms);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d.getTime();
};

type Claimed = { row: number; resumed: false | { customer: string }; userId: string; setup: Setup | undefined; cohort: Cohort | null };

/** The claim before Stripe is called: one `starting` row per member, or this job's own from an earlier try. */
function claimStart(db: DB, job: Job, now: number): Claimed | "nothing" {
  return tx(db, () => {
    const userId = job.userId;
    if (!userId || !approved(db, userId)) return "nothing";
    claimBilling(db, userId, now);
    const setup = usableSetup(db, userId);
    const mine = db.prepare("select id, stripe_customer_id from subscriptions where job_id = ? and status = 'starting'").get(job.id) as { id: number; stripe_customer_id: string } | undefined;
    // No card to charge now: nothing to start, but a claim of its own is still checked at Stripe, then released.
    if (!setup && !mine) return "nothing";
    const profile = db.prepare("select founding_cohort from profiles where id = ?").get(userId) as { founding_cohort: Cohort | null };
    if (mine) {
      db.prepare("update subscriptions set claimed_at = ?, updated_at = ? where id = ?").run(now, now, mine.id);
      return { row: mine.id, resumed: { customer: mine.stripe_customer_id }, userId, setup, cohort: profile.founding_cohort };
    }
    if (!setup || hasLive(db, userId) || holdForTerms(db, userId, setup, now)) return "nothing";
    const row = Number(db.prepare(`insert into subscriptions (user_id, job_id, stripe_customer_id, plan, status, claimed_at, created_at, updated_at)
      values (?, ?, ?, ?, 'starting', ?, ?, ?)`).run(userId, job.id, setup.stripe_customer_id, setup.plan, now, now, now).lastInsertRowid);
    return { row, resumed: false, userId, setup, cohort: profile.founding_cohort };
  });
}

/** Records Stripe's answer on the claimed row and any minimum term, in one transaction. */
function recordStart(db: DB, claimed: Claimed, sub: StripeSubscription, now: number) {
  tx(db, () => {
    applySubscription(db, sub, now);
    const startAt = (sub.trial_end ?? sub.current_period_start) * 1000;
    const { plan } = db.prepare("select plan from subscriptions where id = ?").get(claimed.row) as { plan: PlanKey };
    const months = PLANS[plan].minimumMonths;
    if (months) db.prepare("update subscriptions set minimum_until = ? where id = ? and minimum_until is null").run(addMonths(startAt, months), claimed.row);
    const gone = db.prepare("select 1 from subscriptions where id = ? and user_id is null").get(claimed.row);
    // Her account was deleted, or she is no longer approved (a cancellation queued by the undo may have run, found
    // nothing yet and released the claim), while Stripe was answering: what was just made is cancelled at once.
    if (gone) enqueueJob(db, { kind: "cancel_now", payload: { subscription: sub.id, customer: sub.customer, claim: claimed.row }, key: `cancel:gone:${claimed.row}` }, now);
    else if (!approved(db, claimed.userId)) {
      enqueueJob(db, { kind: "cancel_now", userId: claimed.userId, payload: { subscription: sub.id, customer: sub.customer, claim: claimed.row }, key: `cancel:late:${sub.id}` }, now);
    }
  });
}

/** The start that gave up: the claim is released (`start_failed`, not live), and the admins are told, without her address. */
function giveUp(db: DB, claimed: Claimed, code: string, now: number) {
  tx(db, () => {
    db.prepare("update subscriptions set status = 'start_failed', claimed_at = null, updated_at = ? where id = ? and status = 'starting'").run(now, claimed.row);
    logAudit(db, { actor: null, kind: "billing.start_failed", subject: { type: "member", id: claimed.userId }, detail: { subscription: claimed.row, code } });
    notifyAdmins(db, {
      kind: "admin.money",
      subject: "A membership payment couldn’t be started",
      text: [`Stripe refused or couldn't be reached when starting a member's subscription (${code}). She is approved; her tier stays guest until it starts.`, "",
        `See her in All members: ${appUrl()}/admin/members`].join("\n"),
    });
  });
}

const fail = (code: StripeErrorCode | string, retry: boolean): JobResult => ({ done: false, code, retry });

/** The `start_subscription` job. */
export async function startSubscription(db: DB, job: Job, now = Date.now()): Promise<JobResult> {
  const first = claimStart(db, job, now);
  if (first === "nothing") return { done: true };
  let claimed = first;
  const last = (code: string, retry: boolean) => {
    if (!retry || job.tries >= MAX_TRIES) giveUp(db, claimed, code, Date.now());
    return fail(code, retry);
  };
  // A resumed start may have reached Stripe before its worker stopped: find what it made before making anything. Its card
  // is the one the job recorded just before that call; nothing made means the newest card goes now, under its own key.
  if (claimed.resumed) {
    const listed = await listSubscriptions(claimed.resumed.customer);
    if (!listed.ok) return last(listed.code, retryable(listed.code));
    const made = listed.data.data.find((s) => s.metadata?.claim === String(claimed.row));
    if (made) {
      recordStart(db, claimed, made, Date.now());
      return { done: true };
    }
  }
  // No card when claimed: one saved while Stripe was asked goes now; with none, the claim is released.
  const setup = claimed.setup ?? tx(db, () => {
    const usable = approved(db, claimed.userId) ? usableSetup(db, claimed.userId) : undefined;
    const found = usable && !holdForTerms(db, claimed.userId, usable, Date.now()) ? usable : undefined;
    if (!found) db.prepare("update subscriptions set status = 'start_failed', claimed_at = null, updated_at = ? where id = ? and status = 'starting' and stripe_subscription_id is null").run(Date.now(), claimed.row);
    return found;
  });
  if (!setup) return { done: true };
  if (!claimed.setup) claimed = { ...claimed, setup };
  const prices = await pricesByLookupKey([setup.plan]);
  if (!prices.ok) return last(prices.code, retryable(prices.code));
  const price = prices.data.data.find((p) => p.lookup_key === setup.plan);
  if (!price) return last("no-price", false);
  // Stripe's price for the key must be the amount she was quoted (PLANS, which the terms check holds her to): never another.
  if (price.unit_amount !== PLANS[setup.plan].cents) return last("price-mismatch", false);
  const go = tx(db, () => {
    // Her card and terms checked again just before Stripe is called (a retry may come after her standing changed): held,
    // the claim is released, so the card she saves to confirm starts afresh. Her trial is read here too.
    // A card saved while Stripe was asked (one that confirms new terms, say) replaces this one: the claim is released and
    // her start queued again for the card she has now.
    const current = approved(db, claimed.userId) ? usableSetup(db, claimed.userId) : undefined;
    if (!current || current.id !== setup.id || holdForTerms(db, claimed.userId, setup, Date.now())) {
      db.prepare("update subscriptions set status = 'start_failed', claimed_at = null, updated_at = ? where id = ? and status = 'starting' and stripe_subscription_id is null").run(Date.now(), claimed.row);
      if (current && current.id !== setup.id) startIfOwed(db, claimed.userId, "card-saved", process.env, Date.now());
      return false;
    }
    const { founding_cohort: cohort } = db.prepare("select founding_cohort from profiles where id = ?").get(claimed.userId) as { founding_cohort: Cohort | null };
    claimed = { ...claimed, cohort };
    // The card this start uses, written only as Stripe is called, so it never starts a second subscription on its own.
    db.prepare("update billing_jobs set payload = json_set(payload, '$.setup', ?, '$.setup_at', ?) where id = ?").run(setup.id, setup.created_at, job.id);
    db.prepare("update subscriptions set stripe_customer_id = ?, plan = ?, updated_at = ? where id = ? and status = 'starting' and stripe_subscription_id is null")
      .run(setup.stripe_customer_id, setup.plan, Date.now(), claimed.row);
    return true;
  });
  if (!go) return { done: true };
  // After Stripe's kept 5xx (`indeterminate`), the same key only gets that answer back for a day; the claim's lookup
  // above found nothing made, and Stripe had finished answering, so this try gets its own key. The key in use is kept
  // on the job before Stripe is called, so a later retry (a rate limit, a timeout) sends that one again, never the old.
  const base = `start:${claimed.row}:${setup.id}`;
  const stored = db.prepare("select last_error, json_extract(payload, '$.key') as key from billing_jobs where id = ?").get(job.id) as { last_error: string | null; key: string | null } | undefined;
  const key = stored?.last_error === "indeterminate" ? `${base}:${job.tries}`
    : stored?.key === base || stored?.key?.startsWith(`${base}:`) ? stored.key : base;
  if (key !== stored?.key) db.prepare("update billing_jobs set payload = json_set(payload, '$.key', ?) where id = ?").run(key, job.id);
  const made = await createSubscription({
    customer: setup.stripe_customer_id, paymentMethod: setup.payment_method_id, priceId: price.id,
    trialEnd: firstChargeAt(claimed.cohort, now),
    metadata: { claim: String(claimed.row) },
  }, key);
  // Stripe's 5xx kept under the key (`indeterminate`) may have made the subscription: the claim stays, and the retry
  // looks for it by the claim before anything else (`resumed`), so it is never made twice nor released unseen.
  if (!made.ok) return last(made.code, retryable(made.code) || made.code === "indeterminate");
  recordStart(db, claimed, made.data, Date.now());
  return { done: true };
}

/**
 * The `cancel_now` job: ends a subscription at once, with no refund (refunds are an admin's, B7). Its payload names the
 * Stripe subscription, or for a start still in flight the customer and the claim row, whose subscription it finds.
 */
export async function cancelNow(db: DB, job: Job, now = Date.now()): Promise<JobResult> {
  const { subscription, customer, claim, conduct } = job.payload as { subscription?: string | null; customer?: string; claim?: number; conduct?: boolean };
  // Approved again since this was queued: her subscription stays (an erasure's or a lost account's has no member). An
  // admin's cancellation for the Code of Conduct (B7b) ends it whatever her membership.
  if (job.userId && conduct !== true && approved(db, job.userId)) return { done: true };
  let ids: string[] = [];
  if (typeof subscription === "string" && subscription.startsWith("sub_")) ids = [subscription];
  else if (typeof customer === "string" && customer.startsWith("cus_")) {
    // A start in flight: wait for its lease, then cancel whatever it made.
    const starting = db.prepare("select claimed_at from subscriptions where id = ? and status = 'starting'").get(claim ?? 0) as { claimed_at: number } | undefined;
    if (starting && now - starting.claimed_at < 2 * 60_000) return fail("start-in-flight", true);
    const listed = await listSubscriptions(customer);
    if (!listed.ok) return fail(listed.code, retryable(listed.code));
    ids = listed.data.data.filter((s) => s.metadata?.claim === String(claim) && s.status !== "canceled").map((s) => s.id);
    db.prepare("update subscriptions set status = 'start_failed', claimed_at = null, updated_at = ? where id = ? and status = 'starting' and stripe_subscription_id is null").run(now, claim ?? 0);
  } else return fail("bad-payload", false);
  for (const id of ids) {
    const done = await cancelSubscription(id, `${job.key}:${id}`);
    if (!done.ok) return fail(done.code, retryable(done.code));
    applySubscription(db, done.data, Date.now());
  }
  return { done: true };
}
