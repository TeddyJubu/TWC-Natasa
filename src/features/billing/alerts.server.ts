// Server-only: Stripe events the site doesn't act on, only tells the admins of (TWCN-18). A disputed charge
// (`charge.dispute.created`, the Captain's ruling 4: an alert, nothing else) and a refund that failed after Stripe had
// called it done (`refund.failed`, TIX-3) on a payment that isn't a one-off row's (a membership's: one-off rows are
// one-off.server.ts's). Each is one audit row and one admin mail in the webhook's transaction, naming the amount and
// Stripe's ids, never a person or an address. The account may be shared with another business, so each fires only for
// the club's own: a refund the site made (`CLUB_METADATA`), a charge of a one-off payment here or of a customer the site
// made (`clubCharge`, read before the transaction).
import { logAudit } from "@/server/audit-log";
import type { DB } from "@/server/db";
import { HttpError } from "@/server/request";
import { notifyAdmins } from "@/server/notify";
import { CLUB_METADATA, retrieveCharge, retryable } from "@/server/stripe.server";
import { formatAmount } from "./price";
import { LIVE } from "./sync.server";

type StripeObject = Record<string, unknown>;

const STRIPE_ID = /^[a-z]{2,4}_\w{1,250}$/;
const idOf = (value: unknown) => (typeof value === "string" && STRIPE_ID.test(value) ? value.slice(0, 128) : null);
const centsOf = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null);
const currencyOf = (value: unknown) => (typeof value === "string" && /^[a-z]{3}$/.test(value) ? value : "usd");
const money = (o: StripeObject) => {
  const cents = centsOf(o.amount);
  return cents === null ? "A payment" : `A ${formatAmount(cents, currencyOf(o.currency))} payment`;
};

/** What the payment was for, when the site knows: a one-off row's purpose. */
function paidFor(db: DB, intent: string | null): string {
  if (!intent) return "";
  const row = db.prepare("select purpose from event_tickets where payment_intent_id = ?").get(intent) as { purpose: string } | undefined;
  return row ? ` (${row.purpose === "headshot" ? "a headshot session" : row.purpose === "donation" ? "a donation" : "an event ticket"})` : "";
}

type Env = Record<string, string | undefined>;

/**
 * Whether a disputed charge is the club's: a one-off payment recorded here, or a charge whose customer the site made
 * (a membership's), read from Stripe. A read Stripe may answer later is a 503, so Stripe sends the event again.
 */
export async function clubCharge(db: DB, dispute: StripeObject, env: Env = process.env): Promise<boolean> {
  const intent = idOf(dispute.payment_intent);
  if (intent && db.prepare("select 1 from event_tickets where payment_intent_id = ?").get(intent)) return true;
  const charge = idOf(dispute.charge);
  if (!charge) return false;
  const read = await retrieveCharge(charge, { env });
  if (!read.ok) {
    if (retryable(read.code)) throw new HttpError("Stripe couldn't be read just now.", 503);
    return false;
  }
  const customer = read.data.customer;
  return typeof customer === "string" && !!db.prepare("select 1 from billing_customers where stripe_customer_id = ?").get(customer);
}

/** A charge was disputed: the admins answer it in Stripe's dashboard before its due date. Nothing on the site changes. */
export function disputeAlert(db: DB, dispute: StripeObject): boolean {
  const id = idOf(dispute.id);
  if (!id) return false;
  const reason = typeof dispute.reason === "string" && /^[a-z_]{1,60}$/.test(dispute.reason) ? dispute.reason : "unknown";
  const due = (dispute.evidence_details as { due_by?: unknown } | null | undefined)?.due_by;
  const dueBy = typeof due === "number" && Number.isFinite(due) ? new Date(due * 1000).toISOString().slice(0, 10) : null;
  logAudit(db, { actor: null, kind: "billing.disputed", subject: { type: "stripe_dispute", id }, detail: { cents: centsOf(dispute.amount), reason, due_by: dueBy } });
  notifyAdmins(db, {
    kind: "admin.money",
    subject: "A payment was disputed",
    text: [
      `${money(dispute)}${paidFor(db, idOf(dispute.payment_intent))} was disputed with the card's bank (reason: ${reason.replace(/_/g, " ")}).`,
      `Answer it in Stripe's dashboard under Payments → Disputes${dueBy ? ` by ${dueBy}` : ""}; the dispute is ${id}.`,
      "The site changed nothing: her membership, ticket or session stands until you decide.",
    ].join("\n"),
  });
  return true;
}

/**
 * A refund failed at Stripe: one it had called done, on a payment with no one-off row, or a part refunded in its
 * dashboard on a one-off payment here. The money is back in the balance. A membership refund still on its way when it
 * failed ended nothing, so the mail says her membership goes on, unless a decline or a removal ended it meanwhile.
 */
export function refundFailedAlert(db: DB, refund: StripeObject): boolean {
  const id = idOf(refund.id);
  const intent = idOf(refund.payment_intent);
  const row = !!intent && !!db.prepare("select 1 from event_tickets where payment_intent_id = ?").get(intent);
  if (!id || (!row && (refund.metadata as Record<string, unknown> | null | undefined)?.twc !== CLUB_METADATA.twc)) return false;
  const waiting = db.prepare("select json_extract(payload, '$.subscription') as subscription from billing_jobs where kind = 'refund' and status in ('queued', 'running') and json_extract(payload, '$.refund') = ?").get(id) as { subscription: string | null } | undefined;
  // Declined or removed while the refund was on its way: her membership ended all the same, and only the money is owed.
  const goesOn = !!waiting && !!db.prepare(`select 1 from subscriptions where stripe_subscription_id = ? and status in (${LIVE.map((s) => `'${s}'`).join(", ")})
    and not exists (select 1 from billing_jobs where kind = 'cancel_now' and status in ('queued', 'running') and json_extract(payload, '$.subscription') = subscriptions.stripe_subscription_id)`).get(waiting.subscription);
  const what = `${money(refund).replace("payment", "refund")}${paidFor(db, intent)}`;
  logAudit(db, { actor: null, kind: "billing.refund_failed_later", subject: { type: "stripe_refund", id }, detail: { cents: centsOf(refund.amount) } });
  notifyAdmins(db, {
    kind: "admin.money",
    subject: "A refund didn't go through after all",
    text: waiting ? [
      `${what} that Stripe was still sending has failed (a closed card, say), so the money is back in the club's balance.`,
      goesOn ? `Her membership wasn't ended: it goes on, and renews, as before. Find the refund in Stripe's dashboard (it is ${id}) and refund her there, or cancel her membership too if you pay her another way.`
        : `Her membership has ended, and she hasn't had this money back. Find the refund in Stripe's dashboard (it is ${id}) and refund her there, or pay her another way.`,
    ].join("\n") : [
      `${what} ${row ? "made in Stripe's dashboard" : "that Stripe had reported done"} has failed (a closed card, say), so the money is back in the club's balance.`,
      `Find it in Stripe's dashboard (the refund is ${id}) and pay her another way, or refund again once her card is updated.`,
    ].join("\n"),
  });
  return true;
}
