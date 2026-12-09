// Server-only: the billing part of the daily sweep (membership payments slice B6, SYE-72; the design's "Renewal
// reminders, cancellation and refunds" and "Data model"). A yearly subscription, or a founding trial ending on
// 1 January 2028, gets one outbox email RENEWAL_NOTICE_DAYS before it renews: `billing_reminders` is the dedupe, so two
// sweeps or two processes send one, and the topic `renewal:<subscription row>:<period end>` lets a cancel retire it
// (`retireRenewal`, from applySubscription). The email names the date, the amount, how to cancel and the refund rule,
// and nothing of her card. While PAYMENTS_ENABLED is off it sends nothing. `billing_events`, the webhook's idempotency
// record, keeps BILLING_EVENTS_DAYS. Stripe's own renewal reminder stays off (Stripe's settings, README).
import { appUrl } from "@/server/config";
import { tx, type DB } from "@/server/db";
import { notify } from "@/server/notify";
import { retireEmails } from "@/server/outbox";
import { paymentsEnabled } from "@/server/stripe.server";
import { formatAmount, formatPrice } from "./price";
import { FOUNDING_TRIAL_END, PLANS, POLICY, REFUND_DAYS, RENEWAL_NOTICE_DAYS, isPlanKey, type PlanKey } from "./plans";

type Env = Record<string, string | undefined>;
const DAY_MS = 24 * 60 * 60_000;
/** Stripe retries an event for three days; a stored event older than this has done its work. */
export const BILLING_EVENTS_DAYS = 90;

const TIER_NAME = { member: "Member", business: "Business", nonprofit: "Nonprofit" } as const;
const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "long", day: "numeric", year: "numeric" });
const topicOf = (subscription: number, periodEnd: number) => `renewal:${subscription}:${periodEnd}`;

/** The statuses a reminder goes to: any other (paused, incomplete, ended) retires one not yet sent. */
export const REMINDED = ["trialing", "active", "past_due"] as const;

type Due = { id: number; plan: PlanKey; status: string; email: string; period_end: number; price_cents: number | null; currency: string | null };

/**
 * The reminder's words: the date, the amount, how to cancel and the refund rule; never a card's details. The amount is
 * the one her subscription was made at (SYE-77), never PLANS: a price change leaves her on her old price. Without a
 * stored one it names none.
 */
export function renewalEmail(plan: PlanKey, periodEnd: number, founding: boolean, amount: { cents: number; currency: string } | null): { subject: string; text: string } {
  const { tier, period } = PLANS[plan];
  const when = day(periodEnd);
  const price = amount ? formatPrice({ ...amount, period }) : "the price you're on";
  return {
    subject: founding ? `Your free founding year ends on ${when}` : `Your membership renews on ${when}`,
    text: [
      founding
        ? `Your free founding year ends on ${when}. Your ${TIER_NAME[tier]} membership then continues at ${price}, charged on ${when} to the card you saved.`
        : `Your yearly ${TIER_NAME[tier]} membership renews on ${when}: ${amount ? formatAmount(amount.cents, amount.currency) : "your yearly price"} is charged then to the card you saved.`,
      "",
      founding ? `To change your plan before then, or to cancel, go to ${appUrl()}/account/billing.` : `To cancel, go to ${appUrl()}/account/billing.`,
      `You can also write to ${POLICY.cancelAddress} before ${when}. If you cancel, you keep your membership until ${when} and are not charged again.`,
      ...(period === "year" ? ["", `A yearly payment can be refunded within ${REFUND_DAYS} days of it, as long as you haven't attended an included event since.`] : []),
      "", "Nothing to do if you'd like to stay. Questions? Write to info@thewomenscollective.club.",
    ].join("\n"),
  };
}

/**
 * Queues the renewal reminders now due: a live yearly subscription with no `cancel_at` whose period ends within
 * RENEWAL_NOTICE_DAYS (and the day after, so a daily sweep never gives less), or a founding trial ending at
 * FOUNDING_TRIAL_END within it. One per subscription and period end,
 * however often it runs. Off, nothing. Returns how many it queued.
 */
export function sendRenewalReminders(db: DB, now = Date.now(), env: Env = process.env): number {
  if (!paymentsEnabled(env)) return 0;
  const end = "(case when s.status = 'trialing' then s.trial_end else s.current_period_end end)";
  const eligible = `s.status in (${REMINDED.map((x) => `'${x}'`).join(", ")}) and s.cancel_at is null`;
  // Through the end of a whole extra day: a sweep that runs once a day at any hour still gives at least the full notice.
  const due = db.prepare(`select s.id, s.plan, s.status, u.email, s.price_cents, s.currency, ${end} as period_end
    from subscriptions s join "user" u on u.id = s.user_id
    where ${eligible} and ${end} > ? and ${end} <= ?`)
    .all(now, now + (RENEWAL_NOTICE_DAYS + 1) * DAY_MS) as Due[];
  let sent = 0;
  for (const s of due) {
    if (!isPlanKey(s.plan)) continue;
    const founding = s.status === "trialing" && s.period_end === FOUNDING_TRIAL_END;
    if (s.status === "trialing" ? !founding : PLANS[s.plan].period !== "year") continue;
    tx(db, () => {
      // Still due when written: a sync that cancelled it since the list was read leaves nothing to send.
      const added = db.prepare(`insert into billing_reminders (subscription_id, period_end, sent_at)
        select ?, ?, ? where exists (select 1 from subscriptions s where s.id = ? and s.user_id is not null and ${eligible} and ${end} = ?)
        on conflict do nothing`).run(s.id, s.period_end, now, s.id, s.period_end).changes > 0;
      if (!added) return;
      notify(db, { kind: "payment.renewal", to: s.email, topic: topicOf(s.id, s.period_end), ...renewalEmail(s.plan, s.period_end, founding, s.price_cents !== null && s.currency !== null ? { cents: s.price_cents, currency: s.currency } : null) }, now);
      sent++;
    });
  }
  return sent;
}

/**
 * A cancel, a pause or an end takes back any of its reminders not yet sent, and forgets them, so a cancel undone
 * before the renewal is reminded again by the next sweep; one already sent stays remembered.
 */
export function retireRenewal(db: DB, subscription: number): number {
  return tx(db, () => {
    const rows = db.prepare("select period_end from billing_reminders where subscription_id = ?").all(subscription) as { period_end: number }[];
    let retired = 0;
    for (const r of rows) {
      if (retireEmails(db, topicOf(subscription, r.period_end)) === 0) continue;
      db.prepare("delete from billing_reminders where subscription_id = ? and period_end = ?").run(subscription, r.period_end);
      retired++;
    }
    return retired;
  });
}

/**
 * Removes the webhook's idempotency records older than BILLING_EVENTS_DAYS, and the refunds seen that long ago on a
 * payment the site never recorded (`stripe_refunds_seen`: every refund of a membership payment lands there too, since
 * no ticket or headshot is its payment; HOOK-9, TWCN-18).
 */
export function purgeBillingEvents(db: DB, now = Date.now()): number {
  const before = now - BILLING_EVENTS_DAYS * DAY_MS;
  return Number(db.prepare("delete from billing_events where received_at < ?").run(before).changes)
    + Number(db.prepare("delete from stripe_refunds_seen where seen_at < ?").run(before).changes);
}

/** One pass of the billing sweep; each part fails on its own. */
export function billingSweep(db: DB, now = Date.now(), env: Env = process.env): void {
  for (const [name, part] of [["reminders", () => sendRenewalReminders(db, now, env)], ["events", () => purgeBillingEvents(db, now)]] as const) {
    try {
      part();
    } catch (error) {
      console.error(`[billing-sweep] ${name} failed:`, (error as Error | null)?.name ?? "error");
    }
  }
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Runs the sweep now and once a day in this process (src/server.ts); never keeps the process alive. Twice does nothing. */
export function startBillingSweep(db: DB): void {
  if (timer) return;
  timer = setInterval(() => billingSweep(db), DAY_MS);
  timer.unref();
  billingSweep(db);
}

/** For tests. */
export function stopBillingSweep(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
