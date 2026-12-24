// Server-only: one-off payments (SYE-86, docs/superpowers/specs/2026-12-07-headshot-payment-design.md), the parts every
// purpose shares, taken out of event tickets (SYE-79, slices T2 and T3). One fixed amount paid once on Stripe's Checkout
// (payment mode), confirmed only by the signed webhook, refundable by its payment intent. One table, `event_tickets`
// (0058, with 0062's `refunded_cents` and 0064's `purpose`, `subject` and `context`), whose status is also its work
// queue: a `paid` row is due for its purpose's `fulfil`, a `refunding` one for its refund, a `refunded` one with a
// `next_at` for its purpose's `release`, each under a lease with retries. A purpose (src/features/tickets/,
// src/features/headshot/, src/features/donate/) brings its own rules; the list of purposes is `purposes.server.ts`. Stripe is reached only
// through src/server/stripe.server.ts, and nothing here runs while PAYMENTS_ENABLED is off.
import { tx, type DB } from "@/server/db";
import { HttpError } from "@/server/request";
import { DEFAULT_DESCRIPTOR } from "@/features/billing/stripe-account";
import { CLUB_METADATA, createRefund, listRefunds, paymentsEnabled, retrieveRefund, retryable, stripeRequest } from "@/server/stripe.server";

type Env = Record<string, string | undefined>;

/** How long Stripe's page stays open (its minimum): a row still in checkout holds its place until then. */
export const CHECKOUT_MS = 30 * 60_000;
/** A worker that stopped mid-run gives its row back after this. */
export const LEASE_MS = 2 * 60_000;
/** The same backoff as billing_jobs: 1, 5 and 30 minutes, then hourly; the sixth failure is the last. */
export const RETRY_MS = [60_000, 5 * 60_000, 30 * 60_000, 60 * 60_000, 60 * 60_000];
export const MAX_TRIES = 6;
/**
 * A refund Stripe leaves pending is read again this often, for at most this long (as membership refunds are): past the
 * 45 days Stripe itself keeps one pending before failing it (TIX-4, TWCN-18), so the last word is always Stripe's.
 */
export const REFUND_CHECK_MS = 6 * 60 * 60_000;
export const REFUND_CHECK_FOR_MS = 46 * 24 * 60 * 60_000;
/** Stripe's page is asked to stay open this much longer than the hold, so a slow request never asks for under its 30-minute minimum. */
export const EXPIRY_MARGIN_MS = 60_000;

export type PurposeId = "ticket" | "headshot" | "donation";
export type OneOffStatus = "open" | "expired" | "paid" | "seated" | "refunding" | "refunded" | "refund_failed";
export type RefundReason = "event_cancelled" | "event_full" | "seat_failed" | "duplicate" | "admin" | "dashboard";
/** One row of `event_tickets`. `seated` is a fulfilled row whatever its purpose (the name T2 gave it). */
export type OneOffRow = {
  id: string; purpose: PurposeId; subject: string | null; context: string | null; event_uid: string; user_id: string | null;
  email: string | null; name: string | null; kind: "member" | "guest"; cents: number; refunded_cents: number;
  checkout_session_id: string | null; checkout_url: string | null; payment_intent_id: string | null; status: OneOffStatus; tries: number;
  refund_reason: string | null; expires_at: number; refund_id: string | null; refund_asked_at: number | null; last_error: string | null;
};

export { listRefunds };

/** What an event's handling needs read from Stripe first, outside the webhook's transaction. */
export type OneOffFacts = { succeeded?: number; counted?: number };

/**
 * For a `refund.failed` on a row here with a refund recorded: how much of the payment Stripe's refunds that succeeded add
 * up to, and with those still on their way (`counted`, as a charge's own total counts them). A read Stripe may answer
 * later is a 503, so Stripe sends the event again.
 */
export async function refundFacts(db: DB, event: StripeEvent, env: Env): Promise<OneOffFacts> {
  const intent = event.data.object.payment_intent;
  if (event.type !== "refund.failed" || typeof intent !== "string") return {};
  if (!db.prepare("select 1 from event_tickets where payment_intent_id = ? and status <> 'refunding' and refunded_cents > 0").get(intent)) return {};
  const read = await listRefunds(intent, { env });
  if (!read.ok) {
    if (retryable(read.code)) throw new HttpError("Stripe couldn't be read just now.", 503);
    return {};
  }
  const sum = (stands: (status: string) => boolean) => read.data.data.filter((r) => stands(r.status)).reduce((total, r) => total + r.amount, 0);
  return { succeeded: sum((s) => s === "succeeded"), counted: sum((s) => s !== "failed" && s !== "canceled") };
}

export type WorkDeps = { refund: typeof createRefund; retrieve: typeof retrieveRefund; listRefunds: typeof listRefunds; env: Env };

/** What a purpose does at each step. Each runs inside the caller's transaction except `fulfil` and `release`, which may call out. */
export type Purpose = {
  /** Its Checkout was paid and matched: move the row on (`markPaid`, to `paid` or `seated`, or `queueRefund`). */
  paid(db: DB, row: OneOffRow, intent: string, now: number): void;
  /** A `paid` row's work after payment (a ticket's Cal seat); none when `paid` finishes it. */
  fulfil?(db: DB, row: OneOffRow, deps: WorkDeps, now: number): Promise<void>;
  /** A `paid` row whose `fulfil` threw on its last try: by default, refunded in full. */
  fulfilFailed?(db: DB, row: OneOffRow, code: string, now: number): void;
  /** Undoes what fulfilment gave once the money is back (a ticket's seat); only for a row `releaseAfter` names. */
  release?(db: DB, row: OneOffRow, deps: WorkDeps, now: number): Promise<void>;
  /** Whether a refund of ours, now done, still has `release` to run (a ticket an admin refunded holds a seat). */
  releaseAfter?(row: OneOffRow): boolean;
  /** Our refund went through (the row is `refunded`): log it and tell her. */
  refunded(db: DB, row: OneOffRow, now: number): void;
  /** Our refund failed for good (the row is `refund_failed`): log it and tell the admins. */
  refundFailed(db: DB, row: OneOffRow, code: string): void;
  /**
   * Stripe tells of a refund in full from elsewhere (its dashboard) while paid, fulfilled or after a failed refund: the row
   * is `refunding` until the worker has read the refunds themselves, then `refunded` (or `refund_failed`) as any other. Log it.
   */
  refundQueuedElsewhere(db: DB, row: OneOffRow, reason: string | null): void;
  /** Stripe refunded part of it from elsewhere: it stands. */
  partlyRefunded?(db: DB, row: OneOffRow, refunded: number): void;
  /** A paid Checkout that names a row it doesn't match. */
  unmatched(db: DB, info: { id: string; session: string; cents: number | null; subject: string | null }): void;
};
export type Purposes = Partial<Record<PurposeId, Purpose>>;

const ID = /^[\w-]{16,64}$/;

/**
 * Opens Stripe's Checkout for a row already inserted as `open` (keyed by it, so a retried call makes one session). A page
 * that couldn't be opened leaves the row `expired` and refuses with a 503.
 */
export async function openCheckout(
  db: DB,
  row: { id: string; purpose: PurposeId; cents: number; email: string; product: string; success: string; cancel: string; metadata?: Record<string, string> },
  env: Env,
  now: number,
): Promise<string> {
  const meta = { ...row.metadata, ...CLUB_METADATA, ticket: row.id, ...(row.purpose === "ticket" ? {} : { purpose: row.purpose }) };
  // Measured now, after any slow read before it, and rounded up: Stripe counts its 30-minute minimum from when the request reaches it.
  const expires = Math.ceil((Math.max(now, Date.now()) + CHECKOUT_MS + EXPIRY_MARGIN_MS) / 1000);
  const session = await stripeRequest<{ id: string; url: string | null }>("POST", "/v1/checkout/sessions", {
    mode: "payment", payment_method_types: ["card"],
    line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: row.cents, product_data: { name: row.product.slice(0, 250) } } }],
    // The club's words after the account's prefix on her card statement, whatever business shares the account (TWCN-18).
    customer_email: row.email, metadata: meta, payment_intent_data: { metadata: meta, statement_descriptor_suffix: DEFAULT_DESCRIPTOR },
    expires_at: expires,
    success_url: row.success, cancel_url: row.cancel,
  }, `${row.purpose}:${row.id}`, { env });
  if (!session.ok || !session.data.url) {
    db.prepare("update event_tickets set status = 'expired', last_error = ? where id = ? and status = 'open'").run(session.ok ? "bad-answer" : session.code, row.id);
    throw new HttpError("We couldn't open the payment page just now. Please try again.", 503, "UNAVAILABLE");
  }
  db.prepare("update event_tickets set checkout_session_id = ?, checkout_url = ?, expires_at = ? where id = ?").run(session.data.id, session.data.url, expires * 1000, row.id);
  return session.data.url;
}

// ---- Stripe's events (called inside the webhook's transaction, after the event is stored once) ----

export type StripeEvent = { id: string; type: string; data: { object: Record<string, unknown> } };
const metaOf = (object: Record<string, unknown>) => (object.metadata as Record<string, unknown> | undefined) ?? {};
const rowIdOf = (object: Record<string, unknown>) => {
  const t = metaOf(object).ticket;
  return typeof t === "string" && ID.test(t) ? t : null;
};
const purposeOf = (object: Record<string, unknown>): PurposeId => {
  const purpose = metaOf(object).purpose;
  return purpose === "headshot" || purpose === "donation" ? purpose : "ticket";
};
const rowById = (db: DB, id: string) => db.prepare("select * from event_tickets where id = ?").get(id) as OneOffRow | undefined;

/**
 * Whether the event is a one-off payment's: a payment-mode Checkout naming its row in the metadata, or any
 * `charge.refunded` or `refund.failed` with a payment intent (a row's, or one whose paid Checkout hasn't arrived yet; the
 * billing side only logs the rest, and alerts the admins of a refund that failed).
 */
export const isOneOffEvent = ({ type, data: { object } }: StripeEvent): boolean =>
  ((type === "checkout.session.completed" || type === "checkout.session.expired") && object.mode === "payment" && rowIdOf(object) !== null)
  || ((type === "charge.refunded" || type === "refund.failed") && typeof object.payment_intent === "string" && object.payment_intent.length <= 255);

/**
 * A one-off Checkout ended (paid, or expired), or its charge was refunded at Stripe. A replay, or an event for a row
 * already past that point, changes nothing; neither does one whose session or amount isn't the row's.
 */
export function applyOneOffEvent(db: DB, purposes: Purposes, event: StripeEvent, now = Date.now(), facts: OneOffFacts = {}): boolean {
  const object = event.data.object;
  if (event.type === "charge.refunded") return refundedInStripe(db, purposes, object, now);
  if (event.type === "refund.failed") return refundFailedLater(db, purposes, object, facts);
  const id = rowIdOf(object);
  const session = typeof object.id === "string" ? object.id : null;
  // A Checkout naming no row here and without the club's mark is another business's, in an account shared with it
  // (TWCN-18): not ours to alert on. A marked one with no row (a restore from before it was opened) is the admins'.
  if (!id || !session) return false;
  if (!rowById(db, id) && metaOf(object).twc !== CLUB_METADATA.twc) return false;
  if (event.type === "checkout.session.expired") {
    return db.prepare("update event_tickets set status = 'expired' where id = ? and checkout_session_id = ? and status = 'open'").run(id, session).changes > 0;
  }
  if (object.payment_status !== "paid") return false;
  const intent = typeof object.payment_intent === "string" ? object.payment_intent : null;
  const row = db.prepare("select * from event_tickets where id = ? and checkout_session_id = ? and status in ('open', 'expired')").get(id, session) as OneOffRow | undefined;
  const purpose = purposes[row?.purpose ?? purposeOf(object)];
  if (!row || !intent || object.amount_total !== row.cents) {
    const applied = intent && db.prepare("select 1 from event_tickets where id = ? and checkout_session_id = ? and payment_intent_id = ?").get(id, session, intent);
    if (!applied) purpose?.unmatched(db, { id, session, cents: typeof object.amount_total === "number" ? object.amount_total : null, subject: row?.subject ?? row?.event_uid ?? null });
    return false;
  }
  if (!purpose) return false;
  purpose.paid(db, row, intent, now);
  // A refund Stripe told of before this payment (its events can arrive in any order) is applied now.
  const early = db.prepare("delete from stripe_refunds_seen where payment_intent_id = ? returning amount_refunded").get(intent) as { amount_refunded: number } | undefined;
  if (early) refundSeen(db, purpose, rowById(db, id)!, early.amount_refunded, now, true);
  return true;
}

/**
 * Stripe refunded some or all of a payment (`charge.refunded`, its running total). A row's is applied by `refundSeen`;
 * one whose paid Checkout hasn't been recorded yet is kept until it is (`stripe_refunds_seen`).
 */
function refundedInStripe(db: DB, purposes: Purposes, charge: Record<string, unknown>, now: number): boolean {
  const intent = String(charge.payment_intent);
  const refunded = typeof charge.amount_refunded === "number" && Number.isSafeInteger(charge.amount_refunded) && charge.amount_refunded > 0 ? charge.amount_refunded : 0;
  if (!refunded) return false;
  const row = db.prepare("select * from event_tickets where payment_intent_id = ?").get(intent) as OneOffRow | undefined;
  const purpose = row && purposes[row.purpose];
  if (row && purpose) return refundSeen(db, purpose, row, refunded, now);
  if (row) return false;
  db.prepare("insert into stripe_refunds_seen (payment_intent_id, amount_refunded, seen_at) values (?, ?, ?) on conflict (payment_intent_id) do update set amount_refunded = max(amount_refunded, excluded.amount_refunded), seen_at = excluded.seen_at")
    .run(intent, refunded, now);
  return false;
}

/**
 * A refund Stripe had called done failed afterwards (a closed card, say; TIX-3, TWCN-18): the money is back in the
 * club's balance. A `refunded` row on its payment is `refund_failed` again, its refunded total less the failed amount,
 * and the admins are told as for any failed refund. A row still being refunded is the worker's, which reads the
 * refund's own status. A part refunded in Stripe's dashboard that failed comes off the row's total, so the next refund
 * asks for all that is left, and the row stands. False when the caller has the admins to tell: that part, or a payment
 * no row has (a membership's).
 */
function refundFailedLater(db: DB, purposes: Purposes, refund: Record<string, unknown>, { succeeded, counted }: OneOffFacts): boolean {
  const amount = typeof refund.amount === "number" && Number.isSafeInteger(refund.amount) && refund.amount > 0 ? refund.amount : 0;
  const row = db.prepare("select * from event_tickets where payment_intent_id = ?").get(String(refund.payment_intent)) as OneOffRow | undefined;
  const purpose = row && purposes[row.purpose];
  if (!row || !purpose) return false;
  if (row.status === "refunding") return true;
  if (row.status !== "refunded") {
    // Without Stripe's word a row whose own refund failed can't tell that one from the part before it: left as it is.
    const left = counted ?? (row.status === "refund_failed" ? row.refunded_cents : Math.max(0, row.refunded_cents - amount));
    if (left >= row.refunded_cents) return row.refunded_cents > 0 || row.status === "refund_failed";
    db.prepare("update event_tickets set refunded_cents = ? where id = ?").run(left, row.id);
    return false;
  }
  // Stripe's refunds on the payment, read before the transaction (`refundFacts`), are the word: a replacement that
  // already went through still covers it, and several parts that failed each count. Without them (an event replayed
  // with no read), the failed amount is taken off what was recorded.
  if (succeeded !== undefined && succeeded >= row.cents) return true;
  db.prepare("update event_tickets set status = 'refund_failed', refunded_cents = ?, lease_until = null, next_at = null, last_error = 'refund-failed-later' where id = ? and status = 'refunded'")
    .run(succeeded ?? Math.max(0, row.refunded_cents - amount), row.id);
  purpose.refundFailed(db, row, "refund-failed-later");
  return true;
}

/**
 * A row Stripe has refunded `refunded` cents of so far. Its total is kept, so a later refund asks only for what is left.
 * In full, a paid, fulfilled or `refund_failed` row is queued (`refunding`, `dashboard`): Stripe's charge total counts
 * a pending refund too, so the worker reads the refunds themselves (`confirmRefunded`) before it is `refunded`, she is
 * told and its purpose's `release` runs. In part, it stands. A row already being refunded is the worker's to finish.
 */
function refundSeen(db: DB, purpose: Purpose, row: OneOffRow, refunded: number, now: number, early = false): boolean {
  // A new event (each is applied once) with the same full total on a row whose refund wasn't confirmed is the admins'
  // replacement refund, as the alert asks: it is checked against Stripe again rather than dropped.
  const retry = row.status === "refund_failed" && refunded >= row.cents;
  if (refunded <= row.refunded_cents && !retry) return false;
  // A row being refunded has its own refund in flight, which this total may be (Stripe tells of a pending one too): it is
  // the worker's to confirm by the refund's own status, never taken as done from the charge. Only a total seen before the
  // payment was recorded (`early`) can't be the worker's.
  if (row.status === "refunding" && !early) return false;
  db.prepare("update event_tickets set refunded_cents = ? where id = ?").run(refunded, row.id);
  if (!(row.status === "paid" || row.status === "seated" || row.status === "refund_failed")) return true;
  if (refunded < row.cents) {
    purpose.partlyRefunded?.(db, row, refunded);
    return true;
  }
  const reason = row.status === "refund_failed" ? row.refund_reason : "dashboard";
  // Its lease is kept: work being done right now finishes first, and the release that follows undoes it.
  db.prepare("update event_tickets set status = 'refunding', refund_reason = ?, refund_id = null, refund_asked_at = null, tries = 0, next_at = ?, last_error = null where id = ?")
    .run(reason, now, row.id);
  purpose.refundQueuedElsewhere(db, { ...row, status: "refunding", refund_reason: reason, refunded_cents: refunded }, reason);
  return true;
}

/** Marks a row paid and due for its purpose's `fulfil` now, or (`seated`) fulfilled already. */
export function markPaid(db: DB, row: Pick<OneOffRow, "id">, intent: string, now: number, status: "paid" | "seated" = "paid"): void {
  db.prepare(`update event_tickets set status = ?, payment_intent_id = ?, paid_at = ?, ${status === "seated" ? "seated_at = ?, next_at = null" : "next_at = ?"}, tries = 0, lease_until = null where id = ?`)
    .run(status, intent, now, now, row.id);
}

/** Queues a full refund, due now (its intent recorded when it was only just paid). */
export function queueRefund(db: DB, row: Pick<OneOffRow, "id">, reason: RefundReason, now: number, { intent, code, from = ["paid"] }: { intent?: string; code?: string; from?: OneOffStatus[] } = {}): boolean {
  const states = from.map(() => "?").join(", ");
  return db.prepare(`update event_tickets set status = 'refunding', refund_reason = ?, last_error = ?, payment_intent_id = coalesce(?, payment_intent_id), paid_at = coalesce(paid_at, ?),
    refund_id = null, refund_asked_at = null, tries = 0, next_at = ?, lease_until = null where id = ? and status in (${states})`).run(reason, code ?? null, intent ?? null, now, now, row.id, ...from).changes > 0;
}

// ---- The work: a paid row's fulfilment, a refunding row's refund, a refunded row's release ----

function claim(db: DB, purposes: Purposes, now: number): OneOffRow[] {
  const ids = Object.keys(purposes);
  if (!ids.length) return [];
  return tx(db, () => {
    const due = db.prepare(`select * from event_tickets where status in ('paid', 'refunding', 'refunded') and purpose in (${ids.map(() => "?").join(", ")}) and next_at <= ? and (lease_until is null or lease_until <= ?) order by next_at limit 10`)
      .all(...ids, now, now) as OneOffRow[];
    for (const r of due) db.prepare("update event_tickets set lease_until = ?, tries = tries + 1 where id = ?").run(now + LEASE_MS, r.id);
    return due.map((r) => ({ ...r, tries: r.tries + 1 }));
  });
}

/** A try that didn't take: again after the backoff, or on the last one, `last` (a refund, or the admins). */
export function retryOrGiveUp(db: DB, row: OneOffRow, code: string, now: number, last: () => void): void {
  tx(db, () => {
    if (row.tries >= MAX_TRIES) return last();
    db.prepare("update event_tickets set lease_until = null, last_error = ?, next_at = ? where id = ?")
      .run(code, now + RETRY_MS[Math.min(row.tries - 1, RETRY_MS.length - 1)], row.id);
  });
}

function giveUpRefund(db: DB, purpose: Purpose, row: OneOffRow, code: string) {
  db.prepare("update event_tickets set status = 'refund_failed', lease_until = null, next_at = null, last_error = ? where id = ?").run(code, row.id);
  purpose.refundFailed(db, row, code);
}

/** One refund at Stripe per key: a row's later refund (`context.refund_try`, after one Stripe failed) gets its own. */
function refundKey(row: OneOffRow): string {
  let n = 0;
  try {
    const t = (JSON.parse(row.context ?? "null") as { refund_try?: unknown } | null)?.refund_try;
    if (typeof t === "number" && Number.isInteger(t) && t > 0) n = t;
  } catch {
    n = 0;
  }
  return `${row.purpose}-refund:${row.id}${n ? `:${n}` : ""}`;
}

async function refund(db: DB, purpose: Purpose, row: OneOffRow, deps: WorkDeps, now: number) {
  if (!row.payment_intent_id) return tx(db, () => giveUpRefund(db, purpose, row, "no-payment"));
  // Refunded in Stripe's dashboard already, in full: nothing left to ask for, only Stripe's word that it went through.
  // Or waiting on a dashboard refund Stripe has pending (`refund_asked_at` with no refund of ours): its status is read
  // again, never a refund asked for beside it.
  if (!row.refund_id && (row.refunded_cents >= row.cents || row.refund_asked_at !== null)) return confirmRefunded(db, purpose, row, row.payment_intent_id, deps, now);
  // Asked once (by its key); a refund Stripe left pending is read again by its id, never asked for twice.
  const answer = row.refund_id
    ? await deps.retrieve(row.refund_id, { env: deps.env })
    : await deps.refund({ paymentIntent: row.payment_intent_id, amount: row.cents - row.refunded_cents }, refundKey(row), { env: deps.env });
  if (!answer.ok) {
    // Refused (already refunded in Stripe's dashboard while this one waited, say; TIX-2, TWCN-18): Stripe's refunds on
    // the payment say whether it is done, pending, or the admins' after all.
    if (!retryable(answer.code) && !row.refund_id) return confirmRefunded(db, purpose, row, row.payment_intent_id, deps, now, answer.code);
    if (!retryable(answer.code)) return tx(db, () => giveUpRefund(db, purpose, row, answer.code));
    return retryOrGiveUp(db, row, answer.code, now, () => giveUpRefund(db, purpose, row, answer.code));
  }
  const made = answer.data;
  if (made.status === "pending" || made.status === "requires_action") {
    const asked = row.refund_asked_at ?? now;
    return tx(db, () => {
      if (now - asked >= REFUND_CHECK_FOR_MS) return giveUpRefund(db, purpose, row, "refund-pending");
      db.prepare("update event_tickets set refund_id = ?, refund_asked_at = ?, tries = 0, lease_until = null, next_at = ?, last_error = 'refund-pending' where id = ? and status = 'refunding'")
        .run(made.id, asked, now + REFUND_CHECK_MS, row.id);
    });
  }
  if (made.status !== "succeeded") return tx(db, () => giveUpRefund(db, purpose, row, "refund-failed"));
  tx(db, () => refundDone(db, purpose, row, made.id, now));
}

/**
 * A refund made outside the worker (Stripe's dashboard): done only once Stripe's refunds on the payment that succeeded
 * cover the row. One still pending is read again every `REFUND_CHECK_MS` for `REFUND_CHECK_FOR_MS`; one that failed
 * leaves the row to the admins (`refund_failed`), with what did go through recorded.
 */
async function confirmRefunded(db: DB, purpose: Purpose, row: OneOffRow, intent: string, deps: WorkDeps, now: number, refused = "refund-failed") {
  const answer = await deps.listRefunds(intent, { env: deps.env });
  if (!answer.ok) {
    if (!retryable(answer.code)) return tx(db, () => giveUpRefund(db, purpose, row, answer.code));
    return retryOrGiveUp(db, row, answer.code, now, () => giveUpRefund(db, purpose, row, answer.code));
  }
  const refunds = answer.data.data;
  const succeeded = refunds.filter((r) => r.status === "succeeded").reduce((sum, r) => sum + r.amount, 0);
  if (succeeded >= row.cents) return tx(db, () => refundDone(db, purpose, row, null, now));
  const asked = row.refund_asked_at ?? now;
  const pending = refunds.some((r) => r.status === "pending" || r.status === "requires_action");
  return tx(db, () => {
    if (pending && now - asked < REFUND_CHECK_FOR_MS) {
      db.prepare("update event_tickets set refund_asked_at = ?, tries = 0, lease_until = null, next_at = ?, last_error = 'refund-pending' where id = ? and status = 'refunding'")
        .run(asked, now + REFUND_CHECK_MS, row.id);
      return;
    }
    db.prepare("update event_tickets set refunded_cents = ? where id = ?").run(succeeded, row.id);
    giveUpRefund(db, purpose, row, pending ? "refund-pending" : refused);
  });
}

function refundDone(db: DB, purpose: Purpose, row: OneOffRow, refundId: string | null, now: number) {
  const moved = db.prepare("update event_tickets set status = 'refunded', refund_id = ?, refunded_at = ?, refunded_cents = cents, lease_until = null, tries = 0, next_at = ?, last_error = null where id = ? and status = 'refunding'")
    .run(refundId, now, purpose.release && purpose.releaseAfter?.(row) ? now : null, row.id).changes;
  // Read again: an erasure while Stripe was answering took her address, and nothing is sent to it after.
  if (moved) purpose.refunded(db, rowById(db, row.id) ?? row, now);
}

function failFulfil(db: DB, purpose: Purpose, row: OneOffRow, code: string, now: number) {
  if (purpose.fulfilFailed) purpose.fulfilFailed(db, row, code, now);
  else queueRefund(db, row, "seat_failed", now, { code });
}

/** One pass: each due row of the given purposes is fulfilled, refunded or released, under its lease. */
export async function runWork(db: DB, purposes: Purposes, deps: Partial<WorkDeps> = {}, now = () => Date.now()): Promise<void> {
  const env = deps.env ?? process.env;
  if (!paymentsEnabled(env)) return;
  const full: WorkDeps = { refund: deps.refund ?? createRefund, retrieve: deps.retrieve ?? retrieveRefund, listRefunds: deps.listRefunds ?? listRefunds, env };
  const released = (row: OneOffRow) => db.prepare("update event_tickets set next_at = null, lease_until = null where id = ?").run(row.id);
  for (const row of claim(db, purposes, now())) {
    const purpose = purposes[row.purpose]!;
    try {
      if (row.status === "paid") {
        if (purpose.fulfil) await purpose.fulfil(db, row, full, now());
        else retryOrGiveUp(db, row, "no-fulfil", now(), () => failFulfil(db, purpose, row, "no-fulfil", now()));
      } else if (row.status === "refunded") {
        if (purpose.release) await purpose.release(db, row, full, now());
        else tx(db, () => released(row));
      } else await refund(db, purpose, row, full, now());
    } catch (error) {
      console.error("[one-off] work failed:", row.purpose, row.status, (error as Error | null)?.name ?? "Error");
      retryOrGiveUp(db, row, "error", now(), () => {
        if (row.status === "paid") failFulfil(db, purpose, row, "error", now());
        else if (row.status === "refunded") released(row);
        else giveUpRefund(db, purpose, row, "error");
      });
    }
  }
}
