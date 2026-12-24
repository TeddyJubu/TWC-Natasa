// Server-only: the `refund` billing job (payments design B7, "Refunds within 14 days"; SYE-75), queued by an admin's
// Refund (src/features/admin/billing-actions.server.ts). Its payload snapshots the invoice it refunds: its id, when it
// was paid and how much. The job reads that invoice from Stripe and refuses one that no longer matches (another
// payment since, a different amount), then refunds what is left of it and ends the subscription now, each call under the job's
// own idempotency key, so a retry never refunds twice. One already made of that payment, by a job that gave up or in
// Stripe's own dashboard, is found first and gone on from, so her subscription still ends. The subscription ends only once Stripe says the refund
// succeeded; one that failed leaves her subscription as it was. A refund still pending (a bank that settles later) is
// looked at again every CHECK_MS for up to MAX_CHECKS times by a follow-up `refund` job carrying the refund's id, so
// the worker's own retries are never spent waiting on Stripe. The sync of the ended subscription sets her tier.
import type { DB } from "@/server/db";
import { cancelSubscription, createRefund, fromStripeTime, listRefunds, retrieveInvoice, retrieveRefund, retryable } from "@/server/stripe.server";
import { applySubscription } from "./sync.server";
import { enqueueJob, type Job, type JobResult } from "./jobs.server";

export const CHECK_MS = 6 * 60 * 60_000;
/** 46 days of checks: past the 45 days Stripe keeps a refund pending before failing it (TIX-4, TWCN-18). */
export const MAX_CHECKS = 184;

const fail = (code: string, retry: boolean): JobResult => ({ done: false, code, retry });

export async function refundJob(db: DB, job: Job): Promise<JobResult> {
  const { subscription, invoice, paid_at: paidAt, cents, refund, checks = 0, root = job.key } = job.payload as
    { subscription?: unknown; invoice?: unknown; paid_at?: unknown; cents?: unknown; refund?: unknown; checks?: unknown; root?: unknown };
  if (typeof subscription !== "string" || !subscription.startsWith("sub_") || typeof invoice !== "string" || !invoice.startsWith("in_")
    || typeof paidAt !== "number" || typeof cents !== "number" || !(cents > 0) || typeof checks !== "number" || typeof root !== "string"
    || (refund !== undefined && (typeof refund !== "string" || !refund.startsWith("re_")))) return fail("bad-payload", false);
  let made: { id: string; status: string };
  if (refund === undefined) {
    const found = await retrieveInvoice(invoice);
    if (!found.ok) return fail(found.code, retryable(found.code));
    const inv = found.data;
    if (inv.status !== "paid" || inv.subscription !== subscription || fromStripeTime(inv.status_transitions?.paid_at) !== paidAt
      || inv.amount_paid !== cents || !inv.payment_intent) return fail("invoice-changed", false);
    const listed = await listRefunds(inv.payment_intent);
    if (!listed.ok) return fail(listed.code, retryable(listed.code));
    // What is left of the payment: part of it may have been given back in Stripe's dashboard.
    const already = listed.data.data.filter((r) => r.status !== "failed" && r.status !== "canceled");
    const left = cents - already.reduce((sum, r) => sum + r.amount, 0);
    if (left <= 0) made = already.find((r) => r.status !== "succeeded") ?? already[0]!;
    else {
      const refunded = await createRefund({ paymentIntent: inv.payment_intent, amount: left }, left === cents ? `${root}:refund` : `${root}:refund:${left}`);
      if (!refunded.ok) return fail(refunded.code, retryable(refunded.code));
      made = refunded.data;
    }
  } else {
    const read = await retrieveRefund(refund);
    if (!read.ok) return fail(read.code, retryable(read.code));
    made = read.data;
  }
  if (made.status === "pending" || made.status === "requires_action") {
    if (checks >= MAX_CHECKS) return fail("refund-pending", false);
    const key = `${root}:check:${checks + 1}`;
    const at = Date.now();
    enqueueJob(db, { kind: "refund", userId: job.userId, key, payload: { ...job.payload, refund: made.id, checks: checks + 1, root } }, at);
    db.prepare("update billing_jobs set next_at = ? where idempotency_key = ? and status = 'queued'").run(at + CHECK_MS, key);
    return { done: true };
  }
  if (made.status !== "succeeded") return fail("refund-failed", false);
  const ended = await cancelSubscription(subscription, `${root}:cancel`);
  // Its own code: the money went back, and only her subscription is still to end (`refundMade` in standing.server.ts).
  if (!ended.ok) return fail(`cancel-${ended.code}`, retryable(ended.code));
  applySubscription(db, ended.data, Date.now());
  return { done: true };
}
