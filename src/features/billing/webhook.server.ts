// Server-only: Stripe's webhook, `POST /api/stripe/webhook` (membership payments slice B2, SYE-57; the design's
// "Webhooks"). The signature is its authentication: checked on the raw body before anything parses it, within Stripe's
// time tolerance, under MEMBERSHIP_STRIPE_WEBHOOK_SECRET. It is in CSRF_EXEMPT (src/start.ts) and open past the PIN
// (pin-open.ts), decided by the Captain on 2026-12-07: Stripe sends no Origin and no cookie, so a cross-site request
// has no session to ride on. Each event is stored once by its id (`billing_events`), so a retry or a duplicate does
// nothing twice; a subscription or invoice event queues a `sync_subscription` job (jobs.server.ts) rather than trusting
// the event's own copy; a saved card (`setup_intent.succeeded`) is recorded from the signed event. It answers 200 once
// that has committed, and 500 on a failure inside, so Stripe retries. Off (PAYMENTS_ENABLED unset), the route answers
// 404 unless the webhook secret is set; then it stores each event and holds the ones it can't act on yet until payments
// are back on (`replayHeldEvents`, migration 0067).
import { tx, type DB } from "@/server/db";
import { HttpError, checkSize, refusal } from "@/server/request";
import { paymentsEnabled, retrieveEvent, stripeConfig, verifySignature } from "@/server/stripe.server";
import { logAudit } from "@/server/audit-log";
import { enqueueJob } from "./jobs.server";
import { applyOneOff, isOneOff, refundFacts } from "@/features/one-off/purposes.server";
import type { OneOffFacts } from "@/features/one-off/one-off.server";
import { POLICY } from "./plans";
import { recordSetup } from "./setup.server";
import { clubCharge, disputeAlert, refundFailedAlert } from "./alerts.server";
import { SYNCED_EVENTS } from "./stripe-account";
import { notify } from "@/server/notify";
import { retireEmails } from "@/server/outbox";
import { appUrl } from "@/server/config";

type Env = Record<string, string | undefined>;

/** A Stripe event is a few kilobytes; anything over this is refused before it is read. */
export const WEBHOOK_MAX_BYTES = 1024 * 1024;

/** The events whose subscription is synced from Stripe; every other type is stored and ignored. */
export const SYNCED = new Set<string>(SYNCED_EVENTS);

type Event = { id: string; type: string; created?: unknown; data: { object: Record<string, unknown> } };

function eventOf(raw: Uint8Array): Event | null {
  try {
    return asEvent(JSON.parse(Buffer.from(raw).toString("utf8")));
  } catch {
    return null;
  }
}

function asEvent(event: unknown): Event | null {
  const e = event as Partial<Event> | null;
  if (!e || typeof e.id !== "string" || !/^evt_[\w]{1,250}$/.test(e.id) || typeof e.type !== "string" || !/^[a-z0-9_.]{1,100}$/.test(e.type)) return null;
  const object = e.data?.object;
  if (!object || typeof object !== "object" || Array.isArray(object)) return null;
  return e as Event;
}

/**
 * The subscription an event is about: the object itself, or an invoice's subscription, where the endpoint's API version
 * puts it (`subscription` before 2025-03-31, `parent.subscription_details.subscription` from then on).
 */
function subscriptionOf({ type, data: { object } }: Event): string | null {
  if (!SYNCED.has(type)) return null;
  const details = (object.parent as { subscription_details?: { subscription?: unknown } } | null | undefined)?.subscription_details;
  const id = type.startsWith("invoice.") ? object.subscription ?? details?.subscription : object.id;
  return typeof id === "string" && /^sub_\w{1,250}$/.test(id) ? id : null;
}

/** Stripe's own page for paying an invoice: the only link a payment email carries. */
const HOSTED_INVOICE = /^https:\/\/invoice\.stripe\.com\/[\w/,.-]{1,300}(\?[\w=&.-]{1,300})?$/;

/**
 * A charge that failed or needs her to confirm it (slice B4): one outbox email per invoice to her account's address
 * with Stripe's page to pay it, inside the webhook's transaction. A first invoice can arrive before the start has
 * recorded its subscription, so she is then found by the invoice's customer. Her tier follows from the sync, not from this.
 */
function paymentNeeded(db: DB, event: string, type: string, subscription: string, invoice: Record<string, unknown>, env: Env, now: number) {
  const her = (db.prepare(`select u.email, s.status from subscriptions s join "user" u on u.id = s.user_id where s.stripe_subscription_id = ?`).get(subscription)
    ?? (typeof invoice.customer === "string"
      ? db.prepare(`select u.email, 'starting' as status from billing_customers c join "user" u on u.id = c.user_id where c.stripe_customer_id = ?`).get(invoice.customer)
      : undefined)) as { email: string; status: string } | undefined;
  if (!her || typeof invoice.id !== "string") return;
  const topic = `payment:${invoice.id.slice(0, 100)}`;
  if (db.prepare("select 1 from outbox where topic = ?").get(topic)) return;
  // Smart Retries fail the same invoice again over the following weeks: one email for it, as long as its events are
  // kept (90 days), not only while the first email is in the outbox (30 days); none once it is paid, whatever order
  // the events arrive in.
  if (db.prepare(`select 1 from billing_events where object_id = ? and stripe_event_id <> ?
    and type in ('invoice.paid', 'invoice.payment_failed', 'invoice.payment_action_required', 'invoice.voided')`).get(invoice.id.slice(0, 255), event)) return;
  const stripePage = typeof invoice.hosted_invoice_url === "string" && HOSTED_INVOICE.test(invoice.hosted_invoice_url) ? invoice.hosted_invoice_url : null;
  const first = her.status === "incomplete" || her.status === "starting";
  const confirm = type === "invoice.payment_action_required";
  // The difference for a move to Business: her membership is paid and goes on, and Stripe doesn't try this one again.
  const upgrade = !first && invoice.billing_reason === "subscription_update";
  notify(db, {
    kind: "payment.failed",
    to: her.email,
    topic,
    ...(stripePage ? {} : { button: "Update your card" }),
    subject: first ? "Finish your first membership payment" : upgrade ? "Your move to Business didn’t go through" : "Your membership payment didn’t go through",
    text: [
      first
        ? (confirm ? "Your membership is approved, and your bank asked you to confirm your first payment." : "Your membership is approved, but your card couldn’t be charged for your first payment.")
        : upgrade ? (confirm ? "Your bank asked you to confirm the payment for your move to Business. Your membership goes on as it is until then."
          : "We couldn’t take the payment for your move to Business. Your membership goes on as it is.")
        : (confirm ? "Your bank asked you to confirm your membership payment. You keep your membership meanwhile."
          : "We couldn’t take your membership payment. Stripe will try again over the next days; you keep your membership meanwhile."),
      "", ...(stripePage ? ["Confirm or pay it, or update your card, on Stripe's secure page:", stripePage]
        : ["Sign in to see your membership and update your card:", `${appUrl(env)}/account`]), "",
      `Questions? Write to ${POLICY.cancelAddress}.`,
    ].join("\n"),
  }, now);
}

/** Whether a subscription is the club's: one recorded here, or one of a customer the site made or started (a start not yet recorded). */
const isClubs = (db: DB, subscription: string, customer: unknown) =>
  !!db.prepare("select 1 from subscriptions where stripe_subscription_id = ?").get(subscription)
  || (typeof customer === "string" && !!db.prepare(`select 1 from billing_customers where stripe_customer_id = ?1
    union all select 1 from subscriptions where stripe_customer_id = ?1`).get(customer));

const BAD_SIGNATURE = () => new HttpError("The signature didn't check.", 400, "BAD_SIGNATURE");
const applied = (db: DB, id: string, now: number) => db.prepare("update billing_events set applied_at = ? where stripe_event_id = ?").run(now, id);

type Facts = { clubsDispute: boolean; oneOff: OneOffFacts };
const NO_FACTS: Facts = { clubsDispute: false, oneOff: {} };

/**
 * What an event's handling reads from Stripe before its transaction: whether a dispute is on the club's charge
 * (`clubCharge`) and a failed refund's payment's refunds (`refundFacts`). A read Stripe may answer later throws a 503.
 */
async function eventFacts(db: DB, event: Event, env: Env): Promise<Facts> {
  return {
    clubsDispute: event.type === "charge.dispute.created" && await clubCharge(db, event.data.object, env),
    oneOff: await refundFacts(db, event, env),
  };
}

/**
 * What an event does, inside the transaction that stored it (or, for one held while payments were off, cleared its
 * hold). `made` is when Stripe made it, for what is dated by the event (a payment, a refund, a card's save); anything
 * the site starts from it (a link, a mail, a job) is dated `now`.
 */
function applyEvent(db: DB, event: Event, env: Env, now: number, made = now, facts: Facts = NO_FACTS) {
  const subscription = subscriptionOf(event);
  const objectId = typeof event.data.object.id === "string" ? event.data.object.id.slice(0, 255) : null;
  // A one-off payment's Checkout (a ticket, SYE-79, or a headshot, SYE-86): paid or expired, or its charge refunded.
  if (isOneOff(event)) {
    if (applyOneOff(db, event, made, facts.oneOff)) applied(db, event.id, now);
    // A refund that failed later on a payment with no one-off row (a membership's): the admins are told.
    else if (event.type === "refund.failed" && refundFailedAlert(db, event.data.object)) applied(db, event.id, now);
    return;
  }
  // A disputed charge (ruling 4, TWCN-18): the admins are told of the club's own, and nothing else changes.
  if (event.type === "charge.dispute.created") {
    if (facts.clubsDispute && disputeAlert(db, event.data.object)) applied(db, event.id, now);
    return;
  }
  // A saved card (step 5): the signed intent names the card and the setup, so it is recorded here, with no call.
  if (event.type === "setup_intent.succeeded") {
    if (recordSetup(db, event.data.object, typeof event.created === "number" ? event.created * 1000 : made, now, env)) applied(db, event.id, now);
    return;
  }
  // Another business's subscription or invoice, in an account shared with it (TWCN-18): stored, and nothing more.
  if (!subscription || !isClubs(db, subscription, event.data.object.customer)) return;
  if (event.type === "invoice.payment_failed" || event.type === "invoice.payment_action_required") paymentNeeded(db, event.id, event.type, subscription, event.data.object, env, now);
  // Paid after all, or voided (a failed upgrade tried again): an email asking her to pay it that hasn't gone yet never
  // does (slice B6), and a failure that arrives later sends none (`paymentNeeded`).
  if ((event.type === "invoice.paid" || event.type === "invoice.voided") && objectId) retireEmails(db, `payment:${objectId.slice(0, 100)}`);
  // One sync due now per subscription is enough: it reads Stripe's state when it runs, not the event's. One waiting
  // out a retry's pause doesn't count, so the new event is synced without that wait.
  const waiting = db.prepare("select 1 from billing_jobs where kind = 'sync_subscription' and status = 'queued' and next_at <= ? and json_extract(payload, '$.subscription') = ?").get(now, subscription);
  if (!waiting) enqueueJob(db, { kind: "sync_subscription", payload: { subscription }, key: `sync:${event.id}` }, now);
  applied(db, event.id, now);
}

/**
 * Off (PAYMENTS_ENABLED unset) with MEMBERSHIP_STRIPE_WEBHOOK_SECRET set, events are still checked and stored (the
 * Captain's ruling 5, TWCN-18): a subscription's queues its sync as on, which waits for the worker; any other is held
 * (`held_at`) for `replayHeldEvents`. Off with no secret, the route answers 404.
 */
export async function stripeWebhook(db: DB, request: Request, env: Env = process.env, now = Date.now()): Promise<Response> {
  const off = !paymentsEnabled(env);
  const secret = off ? env.MEMBERSHIP_STRIPE_WEBHOOK_SECRET?.trim() : stripeConfig(env)?.webhookSecret;
  if (off && !secret) return new Response("Not found", { status: 404 });
  if (!secret) return refusal(new HttpError("Payments aren't set up.", 503));
  try {
    checkSize(request, WEBHOOK_MAX_BYTES);
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.byteLength > WEBHOOK_MAX_BYTES) throw new HttpError("That’s too large to send.", 413);
    if (!verifySignature(raw, request.headers.get("stripe-signature"), secret, now)) {
      console.warn("[stripe] webhook refused: bad-signature");
      throw BAD_SIGNATURE();
    }
    const event = eventOf(raw);
    if (!event) throw new HttpError("That isn't a Stripe event.", 400, "INVALID");
    const objectId = typeof event.data.object.id === "string" ? event.data.object.id.slice(0, 255) : null;
    const held = off && !subscriptionOf(event) ? now : null;
    // What handling the event needs read from Stripe first, outside the transaction; a held event's is read on replay.
    const facts = held === null && !db.prepare("select 1 from billing_events where stripe_event_id = ?").get(event.id) ? await eventFacts(db, event, env) : NO_FACTS;
    tx(db, () => {
      const stored = db.prepare("insert into billing_events (stripe_event_id, type, object_id, received_at, held_at) values (?, ?, ?, ?, ?) on conflict do nothing")
        .run(event.id, event.type, objectId, now, held).changes > 0;
      if (stored && held === null) applyEvent(db, event, env, now, now, facts);
    });
    return Response.json({ received: true });
  } catch (error) {
    return refusal(error);
  }
}

/** Held events read again per query: Stripe answers each in well under the worker's tick. */
export const HELD_BATCH = 20;

/**
 * Once payments are back on, every held event (oldest first) is read again from Stripe, which keeps it 30 days, and
 * applied as if it had arrived when Stripe made it (its `created`, so a December payment counts in December). A read
 * Stripe may answer next time (a timeout, an outage, a key without Events: Read) stops the pass and leaves the rest held
 * for the next; one Stripe no longer has (404) is dropped with an audit row, and the start's resync (`resyncLive`,
 * jobs.server.ts) covers a subscription's. True once none is held, so the worker starts no subscription before every
 * card saved while payments were off is in (a newer card replayed later would otherwise be passed over). Everything
 * keeps Stripe's order, which the one-off handling already takes in any order (a refund before its Checkout waits in
 * `stripe_refunds_seen`), except disputes, which go last: `clubCharge` reads the payment a held Checkout records.
 */
export async function replayHeldEvents(db: DB, { env = process.env, now = Date.now, read = retrieveEvent }: { env?: Env; now?: () => number; read?: typeof retrieveEvent } = {}): Promise<boolean> {
  if (!paymentsEnabled(env)) return true;
  for (;;) {
    const held = db.prepare(`select stripe_event_id as id, type from billing_events where held_at is not null
      order by type = 'charge.dispute.created', received_at, stripe_event_id limit ?`)
      .all(HELD_BATCH) as { id: string; type: string }[];
    if (!held.length) return true;
    for (const { id, type } of held) {
      const answer = await read(id, { env });
      if (!answer.ok && answer.status !== 404) return false;
      const event = answer.ok ? asEvent(answer.data) : null;
      let facts = NO_FACTS;
      try {
        if (event?.id === id) facts = await eventFacts(db, event, env);
      } catch {
        return false;
      }
      const at = now();
      const made = typeof event?.created === "number" && Number.isFinite(event.created) ? Math.min(event.created * 1000, at) : at;
      tx(db, () => {
        if (!db.prepare("update billing_events set held_at = null where stripe_event_id = ? and held_at is not null").run(id).changes) return;
        if (event?.id === id) return applyEvent(db, event, env, at, made, facts);
        logAudit(db, { actor: null, kind: "billing.event_lost", subject: { type: "stripe_event", id: id.slice(0, 128) }, detail: { type, code: answer.ok ? "bad-answer" : answer.code } });
      });
    }
  }
}
