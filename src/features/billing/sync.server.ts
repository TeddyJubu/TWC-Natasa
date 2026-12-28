// Server-only: tier follows payment (membership payments slice B2, SYE-57; the design's "Tier follows payment, never
// the member"). No event's own copy of a subscription is trusted for state: each subscription or invoice event queues a
// `sync_subscription` job, which retrieves the subscription as it is now and writes its whole state here, so events in
// any order, or twice, end in Stripe's current state. `applySubscription` is the one function that sets a member's tier
// from payment, and it does so only while her `tier_source` is 'payment': an admin's tier wins.
import { logAudit } from "@/server/audit-log";
import { appUrl } from "@/server/config";
import { notifyAdmins } from "@/server/notify";
import { tx, type DB } from "@/server/db";
import { fromStripeTime, listPaidInvoices, retrieveSubscription, retryable, type StripeInvoice, type StripeSubscription } from "@/server/stripe.server";
import { PLANS, POLICY, isPlanKey, type PlanKey, type Tier } from "./plans";
import { itemPrice } from "./price";
import type { Job, JobResult } from "./jobs.server";
import { REMINDED, retireRenewal } from "./sweep.server";

/** The statuses that make a subscription her live one (the `subscriptions_live` index's list). */
export const LIVE = ["starting", "trialing", "active", "past_due", "paused", "incomplete"] as const;
const LIVE_SQL = `(${LIVE.map((s) => `'${s}'`).join(", ")})`;

/**
 * The tier a subscription gives: its plan's while active or trialing, and while `past_due` during the grace period
 * (POLICY: until Stripe's retries end); every other status, `paused` and `incomplete` included, gives guest.
 */
export function tierFor(status: string, plan: PlanKey): Tier {
  if (status === "active" || status === "trialing") return PLANS[plan].tier;
  if (status === "past_due" && POLICY.graceUntilRetriesEnd) return PLANS[plan].tier;
  return "guest";
}

/**
 * A subscription she pays for sets her tier. A member let in before payments holds the default tier with source `admin`
 * that no admin chose, so it becomes payment's here; one an admin did choose stays, unless she has paid for more. A
 * Business trial month ends when it is Business she pays for. Called by
 * `applySubscription` as her subscription starts to count, just before it writes the tier: at the start, or later for a
 * first charge that failed or waited on her bank and was paid afterwards; and as a counted one moves to a higher tier
 * (the Business upgrade), so nobody is charged for a tier an earlier choice of an admin's keeps from her.
 */
function tierFromPayment(db: DB, userId: string, plan: PlanKey) {
  const rank = { guest: 0, member: 1, business: 2, nonprofit: 2 } as const;
  const p = db.prepare("select tier, tier_source, business_trial_return as back from profiles where id = ?").get(userId) as { tier: keyof typeof rank; tier_source: string; back: string | null } | undefined;
  if (!p || p.tier_source === "payment") return;
  // A trial month only lends her Business: what she pays for is weighed against the tier she goes back to. Paying for
  // less than Business leaves the month running, and what it gives back is then her payment's.
  const trial = p.back !== null && p.tier === "business";
  const lent = trial && rank[PLANS[plan].tier] < rank.business;
  if (lent && p.back === "payment") return;
  const chosen = db.prepare(`select 1 from audit_log where subject_type = 'member' and subject_id = ? and (kind = 'member.tier-source'
    or (kind = 'member.tier' and json_extract(detail, '$.from_tier') is not json_extract(detail, '$.tier')))`).get(userId);
  const [paid, held] = [rank[PLANS[plan].tier], trial ? rank[p.back as keyof typeof rank] ?? -1 : rank[p.tier]];
  if (paid < held || (chosen && paid === held)) return;
  if (lent) return void db.prepare("update profiles set business_trial_return = 'payment' where id = ?").run(userId);
  db.prepare("update profiles set tier_source = 'payment', business_trial_until = null, business_trial_return = null where id = ?").run(userId);
  logAudit(db, { actor: null, kind: "billing.tier_source", subject: { type: "member", id: userId }, detail: { from: "admin", to: "payment" } });
}

/** A live subscription whose first payment is settled, or not due yet: neither one being started nor one still unpaid. */
const counts = (status: string) => (LIVE as readonly string[]).includes(status) && status !== "starting" && status !== "incomplete";

type Row = { id: number; user_id: string | null; plan: PlanKey; status: string };
/** The invoices that pay for a period of her plan, which `latest_paid_*` and the admin's Refund are about. */
const PAYMENTS = new Set(["subscription_create", "subscription_cycle"]);

/**
 * Writes Stripe's current state of a subscription onto its row (found by its id, or for a start that never recorded
 * it, by the claim's row id in its metadata), then her tier: from her live subscription, or guest when this one has
 * ended and she has no other live one. A subscription that isn't ours is "unknown" and changes nothing.
 */
export function applySubscription(db: DB, sub: StripeSubscription, at = Date.now(), paid?: StripeInvoice[]): "applied" | "unknown" {
  return tx(db, () => {
    const claimId = Number(sub.metadata?.claim);
    const row = (db.prepare("select id, user_id, plan, status from subscriptions where stripe_subscription_id = ?").get(sub.id)
      ?? (Number.isInteger(claimId) && claimId > 0
        ? db.prepare("select id, user_id, plan, status from subscriptions where id = ? and stripe_subscription_id is null and stripe_customer_id = ?").get(claimId, sub.customer)
        : undefined)) as Row | undefined;
    if (!row) return "unknown";
    // A price is ours by its lookup key, or, once the key has moved to a replacement price, by the `plan` in its
    // metadata, which every price of ours carries too. One that is neither gives no tier: the row keeps its last plan,
    // and she is guest while it is live.
    const price = sub.items?.data?.[0]?.price;
    // The amount and currency she is on, as Stripe has them; a sync that names neither keeps what was stored.
    const amount = itemPrice(sub.items?.data?.[0]);
    const lookup = isPlanKey(price?.lookup_key) ? price.lookup_key : price?.metadata?.plan;
    const known = isPlanKey(lookup);
    const plan = known ? lookup : row.plan;
    // The payment a refund gives back: her first or a renewal (a trial's end included), never a trial's $0 invoice or an
    // upgrade's proration, which would otherwise become the latest and be refunded instead of the year she paid for. A
    // sync is given her paid invoices (`paid`), so a payment is found even when an upgrade's has come after it; without
    // them, the latest invoice is the one looked at.
    const latest = sub.latest_invoice && typeof sub.latest_invoice === "object" ? [sub.latest_invoice as StripeInvoice] : [];
    const invoice = (paid ?? latest)
      .filter((i) => i.status === "paid" && i.amount_paid > 0 && PAYMENTS.has(i.billing_reason ?? "") && typeof i.status_transitions?.paid_at === "number")
      .sort((a, b) => b.status_transitions.paid_at! - a.status_transitions.paid_at!)[0] ?? null;
    const paidAt = invoice ? fromStripeTime(invoice.status_transitions.paid_at) : null;
    db.prepare(`update subscriptions set stripe_subscription_id = ?, plan = ?, status = ?, claimed_at = null,
      current_period_start = ?, current_period_end = ?, trial_end = ?, cancel_at = ?, canceled_at = ?,
      price_cents = coalesce(?, price_cents), currency = coalesce(?, currency),
      latest_invoice_id = case when ? is null then latest_invoice_id else ? end,
      latest_paid_at = case when ? is null then latest_paid_at else ? end,
      latest_paid_cents = case when ? is null then latest_paid_cents else ? end,
      synced_at = ?, updated_at = ? where id = ?`).run(
      sub.id, plan, sub.status, fromStripeTime(sub.current_period_start), fromStripeTime(sub.current_period_end),
      fromStripeTime(sub.trial_end), fromStripeTime(sub.cancel_at), fromStripeTime(sub.canceled_at), amount?.cents ?? null, amount?.currency ?? null,
      paidAt, invoice?.id ?? null, paidAt, paidAt, paidAt, invoice?.amount_paid ?? null, at, at, row.id,
    );
    // A cancel, a pause or an end takes back a renewal reminder still waiting in the outbox (slice B6).
    if (sub.cancel_at != null || !(REMINDED as readonly string[]).includes(sub.status)) retireRenewal(db, row.id);
    // A first payment Stripe gave up on (about a day after it failed): the admins are told, without her address.
    if (sub.status === "incomplete_expired" && row.status !== "incomplete_expired") {
      logAudit(db, { actor: null, kind: "billing.first_payment_expired", subject: { type: "subscription", id: String(row.id) } });
      if (!notifyAdmins(db, { kind: "admin.money", subject: "A first membership payment expired", text: [
        "Stripe ended a subscription after its first payment was never completed. Check the member's current account and billing status before taking action; a new start needs a card saved again.",
        "", `Subscription record: ${row.id}.`,
        "", `All members: ${appUrl()}/admin/members`,
      ].join("\n") })) console.warn("[billing] first payment expired, but no admin alert was queued");
    }
    if (row.user_id === null) return "applied";
    const live = (LIVE as readonly string[]).includes(sub.status);
    const otherLive = db.prepare(`select 1 from subscriptions where user_id = ? and id <> ? and status in ${LIVE_SQL}`).get(row.user_id, row.id);
    // An ended subscription sets her tier only when she has no live one: an old or expired attempt never does.
    if (!live && otherLive) return "applied";
    const higher = tierOf(plan) === "business" && tierOf(row.plan) === "member";
    if (known && counts(sub.status) && (!counts(row.status) || higher)) tierFromPayment(db, row.user_id, plan);
    const tier = live && known ? tierFor(sub.status, plan) : "guest";
    const before = db.prepare("select tier from profiles where id = ? and tier_source = 'payment'").get(row.user_id) as { tier: Tier } | undefined;
    if (before && before.tier !== tier) {
      db.prepare("update profiles set tier = ? where id = ? and tier_source = 'payment'").run(tier, row.user_id);
      logAudit(db, { actor: null, kind: "billing.tier", subject: { type: "member", id: row.user_id }, detail: { from: before.tier, to: tier, subscription: row.id, status: sub.status } });
    }
    return "applied";
  });
}

const tierOf = (plan: string) => (isPlanKey(plan) ? PLANS[plan].tier : null);
/** Whether this subscription's move to Business is in the log: it is written once. */
const upgradeLogged = (db: DB, subscription: number): boolean =>
  !!db.prepare("select 1 from audit_log where kind = 'billing.upgraded' and json_extract(detail, '$.subscription') = ?").get(subscription);

/**
 * Her move to Business, logged once, however it is heard of (her press, or Stripe's sync). The application her start
 * follows (`appliedPlan`) then says Business too, so a membership that ends later starts again as what she had.
 */
export function logUpgrade(db: DB, actor: string | null, userId: string, detail: Record<string, string | number | null>): void {
  if (upgradeLogged(db, Number(detail.subscription))) return;
  logAudit(db, { actor, kind: "billing.upgraded", subject: { type: "member", id: userId }, detail });
  db.prepare(`update applications set answers = json_set(answers, '$.plan', 'business') where json_extract(answers, '$.plan') = 'member' and id = (select id from applications
    where user_id = ? and closed_as is null and status <> 'declined' order by status = 'approved' desc, created_at desc, id desc limit 1)`).run(userId);
}

/** The `sync_subscription` job: retrieve the subscription as it is now, then apply it. */
export async function syncSubscription(db: DB, job: Job): Promise<JobResult> {
  const id = job.payload.subscription;
  if (typeof id !== "string" || !id.startsWith("sub_")) return { done: false, code: "bad-payload", retry: false };
  const read = await retrieveSubscription(id);
  if (!read.ok) return { done: false, code: read.code, retry: retryable(read.code) };
  const invoices = await listPaidInvoices(id);
  if (!invoices.ok) return { done: false, code: invoices.code, retry: retryable(invoices.code) };
  tx(db, () => {
    const stored = () => db.prepare("select id, user_id, plan from subscriptions where stripe_subscription_id = ?").get(id) as Pick<Row, "id" | "user_id" | "plan"> | undefined;
    const before = stored();
    applySubscription(db, read.data, Date.now(), invoices.data.data);
    const now = stored();
    // A move to Business paid later, on Stripe's page: no press of hers is left to record it.
    if (before?.user_id && now && tierOf(before.plan) === "member" && tierOf(now.plan) === "business") {
      logUpgrade(db, null, before.user_id, { subscription: now.id, from: before.plan, to: now.plan });
    }
  });
  return { done: true };
}
