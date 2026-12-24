// Eve's payment operations (TWCN-20). Each domain function refuses while PAYMENTS_ENABLED is off, so these exist on a
// site without payments and refuse there, as the admin page's buttons do. The Stripe calls (a refund, a cancellation, a
// sync) are billing jobs the domain function queues and the worker runs after the commit; none is rehearsed.
import type { DB } from "@/server/db";
import { AccessError } from "@/server/guard";
import { paymentsEnabled } from "@/server/stripe.server";
import { endBusinessTrial, giveBusinessTrial, monthAfter, nextKey, refundPayment, cancelForConduct } from "@/features/admin/billing-actions.server";
import { refundableUntil } from "@/features/admin/standing.server";
import { REFUND_DAYS } from "@/features/billing/plans";
import { LIVE } from "@/features/billing/sync.server";
import { card, day, memberLabel, memberRow, type CardRow } from "../cards.server";
import { write, type EveOperation, type Outcome } from "../define.server";
import { planName, tierAfterEnd, tierName } from "../decision-facts.server";
import { confirmed, handBackFacts, standingOf } from "./people.server";

/** billing-actions.server.ts's paymentsOn, read the same way. */
function paymentsOn() {
  if (!paymentsEnabled()) throw new AccessError("Payments aren’t open yet.", 404, "PAYMENTS_OFF");
}
type Live = { id: number; sub: string | null; plan: string; status: string; invoice: string | null; paid_at: number | null; cents: number | null };
/** Her live subscription, as billing-actions.server.ts's liveSubscription picks it. */
function liveSubscription(db: DB, id: string): Live & { sub: string } {
  const sub = db.prepare(`select id, stripe_subscription_id as sub, plan, status, latest_invoice_id as invoice, latest_paid_at as paid_at, latest_paid_cents as cents
    from subscriptions where user_id = ? and status in (${LIVE.map(() => "?").join(", ")}) order by id desc limit 1`).get(id, ...LIVE) as Live | undefined;
  if (!sub?.sub) throw new AccessError("She has no live subscription in Stripe.", 409, "NO_SUBSCRIPTION");
  return sub as Live & { sub: string };
}
const dollars = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
const STRIPE_RECEIPT = "This site emails her nothing about it; Stripe may email her a receipt, as the club’s Stripe settings say.";
const standingOutcome = (text: string): Outcome => ({ text, ok: true });

export const PAYMENT_OPS: Record<string, EveOperation> = {
  refund_membership_payment: write("payments", "Refund a member's yearly payment and end her subscription",
    `{ id, attended: boolean } (attended: whether she has attended an included event since paying, as the admin has said; true refunds her anyway, as a logged exception. Only a yearly payment, within ${REFUND_DAYS} days of being paid)`,
    (c, i) => refundPayment(c, confirmed(i)), {
      destructive: true,
      notifies: true,
      outcome: (_c, _i, result) => standingOutcome(
        (result as { subscription?: { refundPending?: boolean } | null })?.subscription?.refundPending
          ? "The refund is queued: Stripe refunds the payment in full, then her subscription ends. If the refund doesn’t go through, her subscription stays as it was."
          : "The refund was accepted. Check her payments on her Details before trying again."),
      card: {
        keys: ["id", "attended"],
        describe: ({ db }, i) => {
          paymentsOn();
          if (typeof i.attended !== "boolean") throw new AccessError("Say whether she has attended an included event since paying.", 400, "ATTENDED_REQUIRED");
          const s = standingOf(db, i);
          const sub = liveSubscription(db, s.id);
          const until = refundableUntil(s, Date.now());
          if (until === null) throw new AccessError(`Only a yearly payment can be refunded, within ${REFUND_DAYS} days of being paid, and only once.`, 409, "NOT_REFUNDABLE");
          if (!nextKey(db, "refund", "json_extract(payload, '$.invoice') = ?", sub.invoice ?? "", "first")) throw new AccessError("That payment has already been refunded.", 409, "ALREADY_REFUNDED");
          const cents = sub.cents ?? 0;
          return card(memberLabel(memberRow(db, s.id)), [
            { label: "Payment", before: `${dollars(cents)}, paid ${day(new Date(sub.paid_at ?? 0).toISOString())}`, after: `Refunded in full (${dollars(cents)})` },
            { label: "Subscription", before: `${planName(sub.plan)}, ${sub.status}`, after: "Ended once the refund has gone through" },
            tierAfterEnd(s, "once the refund has gone through"),
            { label: "Attended an included event since paying", after: i.attended ? "Yes: refunded anyway, as an exception" : "No" },
          ], { emails: null, notes: [
            `Refundable until ${day(new Date(until).toISOString())}.`,
            "Her yearly payment is refunded in full and she becomes a Guest unless an admin sets her tier.",
            !!s.upgraded && "What she paid since to move to Business isn’t part of it: refund that in Stripe’s dashboard if she should have it back.",
            !!s.refund_failed && (s.refund_failed.startsWith("cancel-")
              ? "The money has already gone back to her: this ends her subscription, and nothing is refunded twice."
              : "The last refund didn’t go through. Look at the payment in Stripe’s dashboard first."),
            i.attended && "The exception is logged as an override.",
            STRIPE_RECEIPT,
          ] });
        },
      },
    }),

  cancel_membership_now: write("payments", "Cancel a member's subscription now for breaking the Code of Conduct (no refund)", "{ id }",
    (c, i) => cancelForConduct(c, confirmed(i)), {
      destructive: true,
      notifies: true,
      outcome: () => standingOutcome("Her subscription is being cancelled now at Stripe, with no refund. Her membership stays as it is until you decide on it."),
      card: {
        keys: ["id"],
        describe: ({ db }, i) => {
          paymentsOn();
          const s = standingOf(db, i);
          const sub = liveSubscription(db, s.id);
          if (!nextKey(db, "cancel_now", "json_extract(payload, '$.conduct') is true and json_extract(payload, '$.claim') = ?", sub.id, "first")) throw new AccessError("Her subscription is already being cancelled.", 409, "ALREADY_CANCELLING");
          // As her Details offer it: not while a refund or another cancellation of it is under way (a refund ends it once it has gone through).
          if (s.refund_pending) throw new AccessError("A refund is under way; her subscription ends once it has gone through.", 409, "REFUND_PENDING");
          if (s.cancel_pending) throw new AccessError("Her subscription is already being cancelled.", 409, "ALREADY_CANCELLING");
          const m = memberRow(db, s.id);
          return card(memberLabel(m), [
            { label: "Subscription", before: `${planName(sub.plan)}, ${sub.status}`, after: "Cancelled today, with no refund" },
            tierAfterEnd(s, "once Stripe has cancelled it"),
            { label: "Membership", after: `${m.status} (unchanged)` },
          ], { emails: null, notes: [
            "It ends today with no refund. Her membership stays as it is until you decide on it.",
            STRIPE_RECEIPT,
          ] });
        },
      },
    }),

  give_business_trial: write("payments", "Give a member a free month of Business", "{ id } (an approved member below Business, with no trial running)",
    (c, i) => giveBusinessTrial(c, confirmed(i)), {
      outcome: (_c, _i, result) => {
        const until = (result as { trial?: { until?: string } | null })?.trial?.until;
        return standingOutcome(until ? `She has Business until ${day(until)}, with no charge.` : "The trial month was given. Check her Details.");
      },
      card: {
        rehearse: true,
        keys: ["id"],
        describe: ({ db }, i) => {
          paymentsOn();
          const s = standingOf(db, i);
          const m = memberRow(db, s.id);
          const until = day(new Date(monthAfter(Date.now())).toISOString());
          const then = s.tier_source === "payment" ? "her tier follows her payment again" : `she goes back to ${tierName(s.tier)}`;
          return card(memberLabel(m), [
            { label: "Tier", before: tierName(s.tier), after: `Business until ${until}` },
            { label: "Tier set by", before: s.tier_source === "admin" ? "An admin" : "Her payment", after: "An admin, for the month" },
          ], { emails: "", notes: [`She has Business from today for one month, with no charge; then ${then}.`, "Nothing is charged and nobody is emailed."] });
        },
      },
      undo: (_c, i) => ({ operation: "end_business_trial", input: { id: i.id } }),
    }),

  end_business_trial: write("payments", "End a member's Business trial month now", "{ id }", (c, i) => endBusinessTrial(c, i), {
    // Back to her payment queues a sync from Stripe.
    notifies: true,
    outcome: (_c, _i, result) => {
      const tier = (result as { tier?: string })?.tier;
      return standingOutcome(`Her trial month has ended${tier ? `: she is ${tierName(tier)} now` : ""}.`);
    },
    card: {
      keys: ["id"],
      describe: ({ db }, i) => {
        paymentsOn();
        const s = standingOf(db, i);
        if (!s.business_trial_until) throw new AccessError("She has no trial month running.", 409, "NO_TRIAL");
        const target = memberLabel(memberRow(db, s.id));
        const trial: CardRow = { label: "Business trial month", before: `Until ${day(s.business_trial_until)}`, after: "Ended now" };
        // As endTrial: a tier an admin changed during the month stays; otherwise she goes back to what she had.
        if (s.tier !== "business" || s.tier_source !== "admin") {
          return card(target, [trial, { label: "Tier", after: `${tierName(s.tier)} (changed during the month, so it stays)` }], { emails: "" });
        }
        if (s.business_trial_return === "payment") {
          const back = handBackFacts(db, s.id, s.tier);
          return card(target, [trial, { label: "Tier set by", before: "An admin", after: "Her payment" }, ...back.rows], { emails: "", notes: ["Then her tier follows her payment again.", ...back.notes] });
        }
        const to = ["guest", "member", "business", "nonprofit"].includes(s.business_trial_return ?? "") ? s.business_trial_return! : "guest";
        return card(target, [trial, { label: "Tier", before: tierName(s.tier), after: tierName(to) }], { emails: "" });
      },
    },
  }),
};

/** Admin actions this area has no operation for yet, by `<file>#<function>` (the coverage test reads it). */
export const PAYMENTS_PENDING: Record<string, string> = {};
