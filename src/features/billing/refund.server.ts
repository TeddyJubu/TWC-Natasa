// Server-only: the `refund` billing job (payments design B7, "Refunds within 14 days"; SYE-75), queued by an admin's
// Refund (src/features/admin/billing-actions.server.ts). Its payload snapshots the invoice it refunds: its id, when it
// was paid and how much. The job reads that invoice from Stripe and refuses one that no longer matches (another
// payment since, a different amount), then refunds it in full and ends the subscription now, each call under the job's
// own idempotency key, so a retry never refunds twice. The subscription ends only once Stripe says the refund
// succeeded: a pending one is read again on each retry, and one that failed leaves her subscription as it was. The sync
// of the ended subscription sets her tier.
import type { DB } from "@/server/db";
import { cancelSubscription, createRefund, fromStripeTime, retrieveInvoice, retrieveRefund, retryable } from "@/server/stripe.server";
import { applySubscription } from "./sync.server";
import type { Job, JobResult } from "./jobs.server";

const fail = (code: string, retry: boolean): JobResult => ({ done: false, code, retry });

export async function refundJob(db: DB, job: Job): Promise<JobResult> {
  const { subscription, invoice, paid_at: paidAt, cents } = job.payload as { subscription?: unknown; invoice?: unknown; paid_at?: unknown; cents?: unknown };
  if (typeof subscription !== "string" || !subscription.startsWith("sub_") || typeof invoice !== "string" || !invoice.startsWith("in_")
    || typeof paidAt !== "number" || typeof cents !== "number" || !(cents > 0)) return fail("bad-payload", false);
  const found = await retrieveInvoice(invoice);
  if (!found.ok) return fail(found.code, retryable(found.code));
  const inv = found.data;
  if (inv.status !== "paid" || inv.subscription !== subscription || fromStripeTime(inv.status_transitions?.paid_at) !== paidAt
    || inv.amount_paid !== cents || !inv.payment_intent) return fail("invoice-changed", false);
  const refunded = await createRefund({ paymentIntent: inv.payment_intent, amount: cents }, `${job.key}:refund`);
  if (!refunded.ok) return fail(refunded.code, retryable(refunded.code));
  let status = refunded.data.status;
  if (status !== "succeeded") {
    const now = await retrieveRefund(refunded.data.id);
    if (!now.ok) return fail(now.code, retryable(now.code));
    status = now.data.status;
  }
  if (status === "pending" || status === "requires_action") return fail("refund-pending", true);
  if (status !== "succeeded") return fail("refund-failed", false);
  const ended = await cancelSubscription(subscription, `${job.key}:cancel`);
  if (!ended.ok) return fail(ended.code, retryable(ended.code));
  applySubscription(db, ended.data, Date.now());
  return { done: true };
}
