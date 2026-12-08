// Server-only: tickets sold online (SYE-79, docs/superpowers/specs/2026-12-07-event-tickets-design.md). A visitor or a
// member buys one ticket on Stripe's Checkout (payment mode) at the price the server chose; her Cal RSVP is written
// only once Stripe's signed event says she paid; a ticket that can't become a seat is refunded in full. The ticket row
// is its own work queue (migration 0058). Stripe is reached only through src/server/stripe.server.ts; nothing here
// runs while PAYMENTS_ENABLED is off.
import { randomUUID } from "node:crypto";
import { logAudit } from "@/server/audit-log";
import { appUrl } from "@/server/config";
import { tx, type DB } from "@/server/db";
import { isMember, requireAdmin, type Actor } from "@/server/guard";
import type { Ctx } from "@/server/context.server";
import { notifyAdmins, oneLine } from "@/server/notify";
import { enqueueEmail } from "@/server/outbox";
import { HttpError } from "@/server/request";
import { createRefund, paymentsEnabled, retrieveRefund, retryable, stripeConfig, stripeRequest, type StripeList, type StripeRefund } from "@/server/stripe.server";
import { POLICY } from "@/features/billing/plans";
import { CalError, releaseTicketSeat, rsvpAnswer, seatTicket, ticketEvent, type RawEvent } from "@/features/cal/cal.server";
import { eventAccess } from "@/features/cal/event-settings.server";
import { formatCents, isEmail } from "@/features/cal/types";
import { benefitsOf } from "@/features/membership/plans";

type Env = Record<string, string | undefined>;

/** How long Stripe's page stays open (its minimum): a ticket still in checkout holds its seat until then. */
export const CHECKOUT_MS = 30 * 60_000;
/** A worker that stopped mid-run gives its ticket back after this. */
export const TICKET_LEASE_MS = 2 * 60_000;
/** The same backoff as billing_jobs: 1, 5 and 30 minutes, then hourly; the sixth failure is the last. */
export const TICKET_RETRY_MS = [60_000, 5 * 60_000, 30 * 60_000, 60 * 60_000, 60 * 60_000];
export const TICKET_MAX_TRIES = 6;
/** A refund Stripe leaves pending is read again this often, for at most this long (as membership refunds are). */
export const REFUND_CHECK_MS = 6 * 60 * 60_000;
export const REFUND_CHECK_FOR_MS = 30 * 24 * 60 * 60_000;
/** Stripe's page is asked to stay open this much longer than the hold, so a slow request never asks for under its 30-minute minimum. */
export const EXPIRY_MARGIN_MS = 60_000;

export type TicketStatus = "open" | "expired" | "paid" | "seated" | "refunding" | "refunded" | "refund_failed";
export type TicketKind = "member" | "guest";
type Row = {
  id: string; event_uid: string; user_id: string | null; email: string | null; name: string | null; kind: TicketKind; cents: number;
  checkout_session_id: string | null; checkout_url: string | null; payment_intent_id: string | null; status: TicketStatus; tries: number;
  refund_reason: string | null; expires_at: number; refund_id: string | null; refund_asked_at: number | null; refunded_cents: number;
};

const refused = (message: string, status: number, code: string) => new HttpError(message, status, code);

/** Who buys, at which price: the server's choice, never the request's (the design's "Who buys at which price"). */
export function ticketPrice(db: DB, uid: string, actor: Actor): { kind: TicketKind; cents: number } | null {
  const access = eventAccess(db).get(uid);
  if (access?.kind !== "ticketed" || !access.online) return null;
  const tier = actor && isMember(db, actor.id)
    ? (db.prepare("select tier from profiles where id = ?").get(actor.id) as { tier: string } | undefined)?.tier
    : undefined;
  if (tier !== undefined && benefitsOf(tier) !== "guest" && access.memberCents !== undefined) return { kind: "member", cents: access.memberCents };
  if (access.guestCents !== undefined) return { kind: "guest", cents: access.guestCents };
  return null;
}

const cleanName = (value: unknown) => (typeof value === "string" ? oneLine(value).slice(0, 200) : "");

/**
 * Opens Stripe's Checkout for one ticket: the event read fresh, a seat not already hers or in her checkout, the tickets
 * still in someone's checkout counted against Cal's spots, then the ticket row, then Stripe (keyed by the ticket, so a
 * retried call makes one session). A visitor gives her name and address; a signed-in buyer buys as herself.
 */
export async function openTicketCheckout(db: DB, actor: Actor, eventId: unknown, input: unknown, env: Env = process.env, now = Date.now(), mayHold: () => boolean = () => true): Promise<{ url: string; ticket: string }> {
  if (!paymentsEnabled(env)) throw new HttpError("Not found", 404);
  if (!stripeConfig(env)) throw refused("Payments aren't set up.", 503, "UNAVAILABLE");
  const event = await ticketEvent(db, eventId, actor);
  const price = ticketPrice(db, event.uid, actor);
  if (!price) {
    throw refused(eventAccess(db).get(event.uid)?.online ? "Tickets to this event are for members." : "Tickets to this event aren't sold here.", 409, "NOT_ON_SALE");
  }
  const me = actor
    ? db.prepare(`select u.email, coalesce(nullif(p.full_name, ''), u.name) as name from "user" u left join profiles p on p.id = u.id where u.id = ?`).get(actor.id) as { email: string; name: string } | undefined
    : undefined;
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const email = (me?.email ?? (typeof body.email === "string" ? body.email : "")).trim().toLowerCase();
  const name = cleanName(me?.name ?? body.name);
  if (!name) throw refused("Please give your name.", 400, "BAD_REQUEST");
  if (!isEmail(email)) throw refused("Please give an email address we can send your ticket to.", 400, "BAD_REQUEST");
  // A visitor's address is only typed: an answer already on the event for it is never bought over.
  if (!actor && await rsvpAnswer(event.uid, email)) {
    throw refused("This address has already answered for this event. Use the link in your RSVP email to change it.", 409, "RSVP_EXISTS");
  }

  const ticket = tx(db, () => {
    db.prepare("update event_tickets set status = 'expired' where event_uid = ? and status = 'open' and expires_at <= ?").run(event.uid, now);
    const held = db.prepare("select id, status, checkout_url, user_id, kind from event_tickets where event_uid = ? and email = ? and status in ('open', 'paid', 'seated')")
      .get(event.uid, email) as Pick<Row, "id" | "status" | "checkout_url" | "user_id" | "kind"> | undefined;
    if (held && held.status !== "open") throw refused("You already have a ticket to this event.", 409, "TICKET_EXISTS");
    // A signed-in buyer's ticket whose address the 30-day sweep has cleared (an event moved after it) is still hers.
    if (actor && db.prepare("select 1 from event_tickets where event_uid = ? and user_id = ? and status in ('paid', 'seated')").get(event.uid, actor.id)) {
      throw refused("You already have a ticket to this event.", 409, "TICKET_EXISTS");
    }
    // Her open page is given back only to her: the same account (or none) at the same price, never to whoever types the address.
    if (held && (held.user_id !== (actor?.id ?? null) || held.kind !== price.kind)) {
      throw refused("A payment page for this address is already open. Please try again in half an hour.", 409, "IN_CHECKOUT");
    }
    if (held?.checkout_url) return { id: held.id, url: held.checkout_url };
    if (held) throw refused("Your payment page is opening in another tab. Please try again in a minute.", 409, "IN_CHECKOUT");
    // A paid ticket isn't in Cal's count until its seat is written, which can wait out a Cal outage: it holds a seat too.
    const open = (db.prepare("select count(*) as n from event_tickets where event_uid = ? and status in ('open', 'paid')").get(event.uid) as { n: number }).n;
    if (typeof event.spotsLeft === "number" && open >= event.spotsLeft) {
      throw event.spotsLeft <= 0 ? refused("This event is full.", 409, "EVENT_FULL")
        : refused("The last seats are in other people's checkout just now. Please try again in half an hour.", 409, "IN_CHECKOUT");
    }
    // A new ticket holds a seat: the caller's per-client cap counts only these, never a page given back (SYE-93).
    if (!mayHold()) throw new HttpError("Too many tries from here. Please try again later.", 429);
    const id = randomUUID();
    db.prepare("insert into event_tickets (id, event_uid, user_id, email, name, kind, cents, status, created_at, expires_at) values (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)")
      .run(id, event.uid, actor?.id ?? null, email, name, price.kind, price.cents, now, now + CHECKOUT_MS);
    return { id, url: null as string | null };
  });
  if (ticket.url) return { url: ticket.url, ticket: ticket.id };

  const back = (query: string) => `${appUrl(env)}/events/${encodeURIComponent(event.slug || event.uid)}${query}`;
  const meta = { ticket: ticket.id, event: event.uid };
  // Measured now, after Cal's read, and rounded up: Stripe counts its 30-minute minimum from when the request reaches it.
  const expires = Math.ceil((Math.max(now, Date.now()) + CHECKOUT_MS + EXPIRY_MARGIN_MS) / 1000);
  const session = await stripeRequest<{ id: string; url: string | null }>("POST", "/v1/checkout/sessions", {
    mode: "payment", payment_method_types: ["card"],
    line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: price.cents, product_data: { name: oneLine(`${event.title}: ${price.kind} ticket`).slice(0, 250) } } }],
    customer_email: email, metadata: meta, payment_intent_data: { metadata: meta },
    expires_at: expires,
    success_url: back(`?ticket=${ticket.id}`), cancel_url: back(""),
  }, `ticket:${ticket.id}`, { env });
  if (!session.ok || !session.data.url) {
    db.prepare("update event_tickets set status = 'expired', last_error = ? where id = ? and status = 'open'").run(session.ok ? "bad-answer" : session.code, ticket.id);
    throw refused("We couldn't open the payment page just now. Please try again.", 503, "UNAVAILABLE");
  }
  db.prepare("update event_tickets set checkout_session_id = ?, checkout_url = ?, expires_at = ? where id = ?").run(session.data.id, session.data.url, expires * 1000, ticket.id);
  return { url: session.data.url, ticket: ticket.id };
}

/** What the return page may know about a ticket: its state, by its unguessable id, and nothing else. */
export function ticketStatus(db: DB, id: unknown): "confirming" | "confirmed" | "refunding" | "refunded" | "unknown" {
  if (typeof id !== "string" || !/^[\w-]{16,64}$/.test(id)) return "unknown";
  const row = db.prepare("select status from event_tickets where id = ?").get(id) as { status: TicketStatus } | undefined;
  if (!row || row.status === "expired") return "unknown";
  if (row.status === "seated") return "confirmed";
  // A refund still owed (asked for, pending at Stripe, or left to the admins) is never told as done.
  if (row.status === "refunding" || row.status === "refund_failed") return "refunding";
  if (row.status === "refunded") return "refunded";
  return "confirming";
}

// ---- Stripe's events (called inside the webhook's transaction, after the event is stored once) ----

type StripeEvent = { id: string; type: string; data: { object: Record<string, unknown> } };
const ticketOf = (object: Record<string, unknown>) => {
  const t = (object.metadata as Record<string, unknown> | undefined)?.ticket;
  return typeof t === "string" && /^[\w-]{16,64}$/.test(t) ? t : null;
};

/**
 * Whether the event is a ticket's: a payment-mode Checkout with a ticket in its metadata, or any `charge.refunded` with
 * a payment intent (a ticket's, or one whose paid Checkout hasn't arrived yet; the billing side only logs the rest).
 */
export const isTicketEvent = ({ type, data: { object } }: StripeEvent, db?: DB) =>
  ((type === "checkout.session.completed" || type === "checkout.session.expired") && object.mode === "payment" && ticketOf(object) !== null)
  || (type === "charge.refunded" && !!db && typeof object.payment_intent === "string" && object.payment_intent.length <= 255);

/**
 * A ticket's Checkout ended: paid (her seat is due now) or expired (the seat it held is free again). A replay, or an
 * event for a ticket already past that point, changes nothing; neither does one whose session or amount isn't the ticket's.
 */
export function applyTicketEvent(db: DB, event: StripeEvent, now = Date.now()): boolean {
  const object = event.data.object;
  if (event.type === "charge.refunded") return refundedInStripe(db, object, now);
  const id = ticketOf(object);
  const session = typeof object.id === "string" ? object.id : null;
  if (!id || !session) return false;
  if (event.type === "checkout.session.expired") {
    return db.prepare("update event_tickets set status = 'expired' where id = ? and checkout_session_id = ? and status = 'open'").run(id, session).changes > 0;
  }
  if (object.payment_status !== "paid") return false;
  const intent = typeof object.payment_intent === "string" ? object.payment_intent : null;
  const row = db.prepare("select cents, event_uid, email, last_error from event_tickets where id = ? and checkout_session_id = ? and status in ('open', 'expired')").get(id, session) as { cents: number; event_uid: string; email: string | null; last_error: string | null } | undefined;
  if (!row || !intent || object.amount_total !== row.cents) {
    const applied = intent && db.prepare("select 1 from event_tickets where id = ? and checkout_session_id = ? and payment_intent_id = ?").get(id, session, intent);
    if (!applied) unmatched(db, id, session, object.amount_total, row?.event_uid ?? null);
    return false;
  }
  logAudit(db, { actor: null, kind: "ticket.paid", subject: { type: "event", id: row.event_uid }, detail: { ticket: id, cents: row.cents } });
  recordPayment(db, id, intent, row, now);
  // A refund Stripe told of before this payment (its events can arrive in any order) is applied now.
  const early = db.prepare("delete from stripe_refunds_seen where payment_intent_id = ? returning amount_refunded").get(intent) as { amount_refunded: number } | undefined;
  if (early) refundSeen(db, db.prepare("select * from event_tickets where id = ?").get(id) as Row, early.amount_refunded, now, true);
  return true;
}

function recordPayment(db: DB, id: string, intent: string, row: { cents: number; event_uid: string; email: string | null; last_error: string | null }, now: number) {
  // Paid on a page still open when its event was cancelled (refundEventTickets marks those): refunded in full, and told.
  if (row.last_error === "event_cancelled") {
    db.prepare("update event_tickets set status = 'refunding', refund_reason = 'event_cancelled', payment_intent_id = ?, paid_at = ?, next_at = ?, tries = 0, lease_until = null, last_error = null where id = ?").run(intent, now, now, id);
    logAudit(db, { actor: null, kind: "ticket.refund_queued", subject: { type: "event", id: row.event_uid }, detail: { ticket: id, cents: row.cents, reason: "event_cancelled" } });
    if (row.email) {
      enqueueEmail(db, {
        to: row.email, topic: `ticket:${id}`,
        subject: "The event was cancelled: your ticket is refunded",
        text: [
          `The event you paid for was cancelled while your payment page was open, so we're refunding your ${formatCents(row.cents)} ticket in full.`,
          "It reaches your card within 5–10 days.",
          "",
          `Questions? Write to ${POLICY.cancelAddress}.`,
        ].join("\n"),
      }, now);
    }
    return;
  }
  // Paid late, after its page had expired and she opened another that holds her place: the money is recorded and
  // refunded in full, never a second seat (and never a second live ticket, which the database refuses).
  // A page whose 30 minutes are up holds nothing, whether or not Stripe's own expiry has arrived yet.
  db.prepare("update event_tickets set status = 'expired' where event_uid = ? and status = 'open' and expires_at <= ? and id <> ?").run(row.event_uid, now, id);
  const other = row.email && db.prepare("select 1 from event_tickets where event_uid = ? and email = ? and id <> ? and status in ('open', 'paid', 'seated')").get(row.event_uid, row.email, id);
  if (other) {
    db.prepare("update event_tickets set status = 'refunding', refund_reason = 'duplicate', payment_intent_id = ?, paid_at = ?, next_at = ?, tries = 0, lease_until = null where id = ?").run(intent, now, now, id);
    logAudit(db, { actor: null, kind: "ticket.duplicate", subject: { type: "event", id: row.event_uid }, detail: { ticket: id, cents: row.cents } });
    return;
  }
  db.prepare("update event_tickets set status = 'paid', payment_intent_id = ?, paid_at = ?, next_at = ?, tries = 0, lease_until = null where id = ?").run(intent, now, now, id);
}

/**
 * Stripe refunded some or all of a payment (`charge.refunded`, its running total). A ticket's is applied by
 * `refundSeen`; one whose paid Checkout hasn't been recorded yet is kept until it is (`stripe_refunds_seen`).
 */
function refundedInStripe(db: DB, charge: Record<string, unknown>, now: number): boolean {
  const intent = String(charge.payment_intent);
  const refunded = typeof charge.amount_refunded === "number" && Number.isSafeInteger(charge.amount_refunded) && charge.amount_refunded > 0 ? charge.amount_refunded : 0;
  if (!refunded) return false;
  const row = db.prepare("select * from event_tickets where payment_intent_id = ?").get(intent) as Row | undefined;
  if (row) return refundSeen(db, row, refunded, now);
  db.prepare("insert into stripe_refunds_seen (payment_intent_id, amount_refunded, seen_at) values (?, ?, ?) on conflict (payment_intent_id) do update set amount_refunded = max(amount_refunded, excluded.amount_refunded), seen_at = excluded.seen_at")
    .run(intent, refunded, now);
  return false;
}

/**
 * A ticket Stripe has refunded `refunded` cents of so far. Its total is kept, so a later refund asks only for what is
 * left. In full, a paid, seated or `refund_failed` ticket is `refunded` (`dashboard`), she is told, and the worker
 * gives her seat back; in part, the ticket stands, logged. A ticket already being refunded is the worker's to finish.
 */
function refundSeen(db: DB, row: Row, refunded: number, now: number, early = false): boolean {
  // A new event (each is applied once) with the same full total on a ticket whose refund wasn't confirmed is the admins'
  // replacement refund, as the alert asks: it is checked against Stripe again rather than dropped.
  const retry = row.status === "refund_failed" && refunded >= row.cents;
  if (refunded <= row.refunded_cents && !retry) return false;
  // A ticket being refunded has its own refund in flight, which this total may be (Stripe tells of a pending one too):
  // it is the worker's to confirm by the refund's own status, never taken as done from the charge. Only a total seen
  // before the payment was recorded (`early`) can't be the worker's.
  if (row.status === "refunding" && !early) return false;
  db.prepare("update event_tickets set refunded_cents = ? where id = ?").run(refunded, row.id);
  if (!(row.status === "paid" || row.status === "seated" || row.status === "refund_failed")) return true;
  if (refunded < row.cents) {
    logAudit(db, { actor: null, kind: "ticket.partly_refunded", subject: { type: "event", id: row.event_uid }, detail: { ticket: row.id, cents: row.cents, refunded } });
    return true;
  }
  const reason = row.status === "refund_failed" ? row.refund_reason : "dashboard";
  // Stripe counts a pending refund in this total too: the worker reads the refunds themselves (`confirmRefunded`)
  // before the ticket is refunded, she is told and her seat is given back. Its lease is kept: a seat being written right
  // now is written first, and the release that follows undoes it.
  db.prepare("update event_tickets set status = 'refunding', refund_reason = ?, refund_id = null, refund_asked_at = null, tries = 0, next_at = ?, last_error = null where id = ?")
    .run(reason, now, row.id);
  logAudit(db, { actor: null, kind: "ticket.refund_queued", subject: { type: "event", id: row.event_uid }, detail: { ticket: row.id, cents: row.cents, reason } });
  return true;
}

/** A paid Checkout that names a ticket it doesn't match: kept, logged and told to the admins, never silently dropped. */
function unmatched(db: DB, ticket: string, session: string, amount: unknown, eventUid: string | null) {
  const cents = typeof amount === "number" ? amount : null;
  logAudit(db, { actor: null, kind: "ticket.unmatched", subject: eventUid ? { type: "event", id: eventUid } : undefined, detail: { ticket, session, cents } });
  notifyAdmins(db, {
    subject: "A ticket payment didn't match its ticket",
    text: `Stripe says Checkout ${session} was paid${cents === null ? "" : ` (${formatCents(cents)})`}, but it doesn't match ticket ${ticket}. Check it in Stripe's dashboard and refund it there if it shouldn't stand.`,
  });
}

// ---- The work: a paid ticket's seat, a refunding ticket's refund ----

/** A payment's refunds as Stripe has them (read access to Refunds, which writing them already needs). */
const listRefunds = (paymentIntent: string, o?: { env?: Env }) =>
  stripeRequest<StripeList<StripeRefund>>("GET", "/v1/refunds", { payment_intent: paymentIntent, limit: 100 }, undefined, o);

export type TicketDeps = { seat?: typeof seatTicket; refund?: typeof createRefund; retrieve?: typeof retrieveRefund; listRefunds?: typeof listRefunds; release?: typeof releaseTicketSeat; env?: Env };
type Deps = Required<TicketDeps>;

/** What a ticket can't outlast: a full, cancelled, ended or missing event (or details Cal refuses). Anything else is tried again. */
const PERMANENT = new Set(["EVENT_FULL", "BAD_REQUEST", "NOT_FOUND", "RSVP_TAKEN"]);
const permanent = (error: CalError) => PERMANENT.has(error.code ?? "");

function dateOf(event: RawEvent) {
  try {
    return new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeStyle: "short", timeZone: event.timeZone || "America/New_York" }).format(new Date(event.startTime));
  } catch {
    return event.startTime;
  }
}

function claim(db: DB, now: number): Row[] {
  return tx(db, () => {
    const due = db.prepare("select * from event_tickets where status in ('paid', 'refunding', 'refunded') and next_at <= ? and (lease_until is null or lease_until <= ?) order by next_at limit 10").all(now, now) as Row[];
    for (const r of due) db.prepare("update event_tickets set lease_until = ?, tries = tries + 1 where id = ?").run(now + TICKET_LEASE_MS, r.id);
    return due.map((r) => ({ ...r, tries: r.tries + 1 }));
  });
}

/** A try that didn't take: again after the backoff, or on the last one, `last` (a refund, or the admins). */
function retryOrGiveUp(db: DB, row: Row, code: string, now: number, last: () => void) {
  tx(db, () => {
    if (row.tries >= TICKET_MAX_TRIES) return last();
    db.prepare("update event_tickets set lease_until = null, last_error = ?, next_at = ? where id = ?")
      .run(code, now + TICKET_RETRY_MS[Math.min(row.tries - 1, TICKET_RETRY_MS.length - 1)], row.id);
  });
}

/** A paid ticket that can't become a seat is refunded in full. */
function toRefund(db: DB, row: Row, reason: "event_full" | "seat_failed", code: string, now: number) {
  db.prepare("update event_tickets set status = 'refunding', refund_reason = ?, last_error = ?, tries = 0, next_at = ?, lease_until = null where id = ? and status = 'paid'").run(reason, code, now, row.id);
  logAudit(db, { actor: null, kind: "ticket.seat_failed", subject: { type: "event", id: row.event_uid }, detail: { ticket: row.id, code } });
}

async function seat(db: DB, row: Row, deps: Deps, now: number) {
  if (!row.email || !row.name) return tx(db, () => toRefund(db, row, "seat_failed", "erased", now));
  let event: RawEvent;
  try {
    // Only a visitor's address was typed; a signed-in buyer's is her account's own, whatever price she paid.
    event = await deps.seat(db, row.event_uid, { name: row.name, email: row.email }, row.kind === "guest", !row.user_id);
  } catch (error) {
    const failure = error instanceof CalError ? error : new CalError("The calendar is unavailable.", 503, "UNAVAILABLE");
    const code = failure.code ?? "refused";
    if (permanent(failure)) return tx(db, () => toRefund(db, row, failure.code === "EVENT_FULL" ? "event_full" : "seat_failed", code, now));
    // Cal refusing our key is ours to fix: the tries buy time, and the admins hear of it once, not once per ticket.
    if (failure.code === "FORBIDDEN" && !db.prepare("select 1 from event_tickets where status = 'paid' and last_error = 'FORBIDDEN'").get()) {
      notifyAdmins(db, { subject: "Cal refused a paid ticket's RSVP", text: "Cal refused the club's key while writing a paid ticket's RSVP. Check the Cal key; the ticket is tried again for a few hours, then refunded." });
    }
    return retryOrGiveUp(db, row, code, now, () => toRefund(db, row, "seat_failed", code, now));
  }
  tx(db, () => {
    const moved = db.prepare("update event_tickets set status = 'seated', seated_at = ?, lease_until = null, next_at = null, last_error = null where id = ? and status = 'paid'").run(now, row.id).changes;
    // Refunded in Stripe's dashboard while Cal was writing her seat: the seat is written, so its release may go now.
    if (!moved) return void db.prepare("update event_tickets set lease_until = null where id = ? and status in ('refunding', 'refunded')").run(row.id);
    logAudit(db, { actor: null, kind: "ticket.seated", subject: { type: "event", id: row.event_uid }, detail: { ticket: row.id } });
    // Read again: an erasure while Cal was answering took her address, and nothing is sent to it after.
    const to = (db.prepare("select email from event_tickets where id = ?").get(row.id) as { email: string | null } | undefined)?.email;
    if (!to) return;
    enqueueEmail(db, {
      to, topic: `ticket:${row.id}`,
      subject: oneLine(`Your ticket: ${event.title}`).slice(0, 200),
      text: [
        `You're going to ${oneLine(event.title)}, ${dateOf(event)}.`,
        `Paid: ${formatCents(row.cents)}, a ${row.kind} ticket. Stripe sends your receipt.`,
        "",
        row.kind === "member" ? `Your RSVP is on your account: ${appUrl(deps.env)}/account` : "A second email from us has your link to change your RSVP.",
        "",
        "Tickets aren't refunded when you can't go. If the event is cancelled, your ticket is refunded in full.",
        `Questions? Write to ${POLICY.cancelAddress}.`,
      ].join("\n"),
    }, now);
  });
}

const REASON_WORDS: Record<string, string> = {
  event_full: "the event filled up while you were paying",
  seat_failed: "we couldn't save your seat",
  duplicate: "you had already paid for this event on another payment page",
  event_cancelled: "the event was cancelled",
  admin: "the club refunded it",
  dashboard: "the club refunded it",
};

async function refund(db: DB, row: Row, deps: Deps, now: number) {
  if (!row.payment_intent_id) return tx(db, () => giveUpRefund(db, row, "no-payment"));
  // Refunded in Stripe's dashboard already, in full: nothing left to ask for, only Stripe's word that it went through.
  if (!row.refund_id && row.refunded_cents >= row.cents) return confirmRefunded(db, row, row.payment_intent_id, deps, now);
  // Asked once (keyed by the ticket); a refund Stripe left pending is read again by its id, never asked for twice.
  const answer = row.refund_id
    ? await deps.retrieve(row.refund_id, { env: deps.env })
    : await deps.refund({ paymentIntent: row.payment_intent_id, amount: row.cents - row.refunded_cents }, `ticket-refund:${row.id}`, { env: deps.env });
  if (!answer.ok) {
    if (!retryable(answer.code)) return tx(db, () => giveUpRefund(db, row, answer.code));
    return retryOrGiveUp(db, row, answer.code, now, () => giveUpRefund(db, row, answer.code));
  }
  const made = answer.data;
  if (made.status === "pending" || made.status === "requires_action") {
    const asked = row.refund_asked_at ?? now;
    return tx(db, () => {
      if (now - asked >= REFUND_CHECK_FOR_MS) return giveUpRefund(db, row, "refund-pending");
      db.prepare("update event_tickets set refund_id = ?, refund_asked_at = ?, tries = 0, lease_until = null, next_at = ?, last_error = 'refund-pending' where id = ? and status = 'refunding'")
        .run(made.id, asked, now + REFUND_CHECK_MS, row.id);
    });
  }
  if (made.status !== "succeeded") return tx(db, () => giveUpRefund(db, row, "refund-failed"));
  tx(db, () => refundDone(db, row, made.id, now));
}

/**
 * A refund made outside the worker (Stripe's dashboard): done only once Stripe's refunds on the payment that succeeded
 * cover the ticket. One still pending is read again every `REFUND_CHECK_MS` for `REFUND_CHECK_FOR_MS`; one that
 * failed leaves the ticket to the admins, with what did go through recorded.
 */
async function confirmRefunded(db: DB, row: Row, intent: string, deps: Deps, now: number) {
  const answer = await deps.listRefunds(intent, { env: deps.env });
  if (!answer.ok) {
    if (!retryable(answer.code)) return tx(db, () => giveUpRefund(db, row, answer.code));
    return retryOrGiveUp(db, row, answer.code, now, () => giveUpRefund(db, row, answer.code));
  }
  const refunds = answer.data.data;
  const succeeded = refunds.filter((r) => r.status === "succeeded").reduce((sum, r) => sum + r.amount, 0);
  if (succeeded >= row.cents) return tx(db, () => refundDone(db, row, null, now));
  const asked = row.refund_asked_at ?? now;
  const pending = refunds.some((r) => r.status === "pending" || r.status === "requires_action");
  return tx(db, () => {
    if (pending && now - asked < REFUND_CHECK_FOR_MS) {
      db.prepare("update event_tickets set refund_asked_at = ?, tries = 0, lease_until = null, next_at = ?, last_error = 'refund-pending' where id = ? and status = 'refunding'")
        .run(asked, now + REFUND_CHECK_MS, row.id);
      return;
    }
    db.prepare("update event_tickets set refunded_cents = ? where id = ?").run(succeeded, row.id);
    giveUpRefund(db, row, pending ? "refund-pending" : "refund-failed");
  });
}

function refundDone(db: DB, row: Row, refundId: string | null, now: number) {
  // An admin's or Stripe dashboard's refund gives her seat back next (`release`); every other reason held no seat, or its event is gone.
  const moved = db.prepare("update event_tickets set status = 'refunded', refund_id = ?, refunded_at = ?, refunded_cents = cents, lease_until = null, tries = 0, next_at = ?, last_error = null where id = ? and status = 'refunding'")
    .run(refundId, now, row.refund_reason === "admin" || row.refund_reason === "dashboard" ? now : null, row.id).changes;
  if (!moved) return;
  logAudit(db, { actor: null, kind: "ticket.refunded", subject: { type: "event", id: row.event_uid }, detail: { ticket: row.id, cents: row.cents, reason: row.refund_reason } });
  refundedMail(db, row, now);
}

/** She is told her ticket was refunded, and why; a cancelled event's own mail already told her, so no second one. */
function refundedMail(db: DB, row: Row, now: number) {
  if (row.refund_reason === "event_cancelled") return;
  // Read again: an erasure while Stripe was answering took her address, and nothing is sent to it after.
  const to = (db.prepare("select email from event_tickets where id = ?").get(row.id) as { email: string | null } | undefined)?.email;
  if (!to) return;
  enqueueEmail(db, {
    to, topic: `ticket:${row.id}`,
    subject: "Your ticket was refunded",
    text: [
      `We refunded your ${formatCents(row.cents)} ticket in full: ${REASON_WORDS[row.refund_reason ?? ""] ?? "the club refunded it"}.`,
      "It reaches your card within 5–10 days.",
      "",
      `Questions? Write to ${POLICY.cancelAddress}.`,
    ].join("\n"),
  }, now);
}

/** A refunded ticket's seat goes back in Cal (Can't go); one Cal won't give back after the tries is the admins' to fix. */
async function release(db: DB, row: Row, deps: Deps, now: number) {
  const done = () => db.prepare("update event_tickets set next_at = null, lease_until = null, last_error = null where id = ? and status = 'refunded'").run(row.id);
  if (!row.email) return tx(db, done);
  // Her answer now belongs to another ticket she paid for on the event (bought after this one was refunded): it stays.
  const held = db.prepare("select 1 from event_tickets where event_uid = ? and email = ? and id <> ? and status in ('paid', 'seated')").get(row.event_uid, row.email, row.id);
  if (held) return tx(db, done);
  try {
    await deps.release(db, row.event_uid, row.email);
  } catch (error) {
    const code = error instanceof CalError ? error.code ?? "refused" : "UNAVAILABLE";
    return retryOrGiveUp(db, row, code, now, () => {
      done();
      logAudit(db, { actor: null, kind: "ticket.release_failed", subject: { type: "event", id: row.event_uid }, detail: { ticket: row.id, code } });
      notifyAdmins(db, { subject: "A refunded ticket still holds a seat", text: `Cal wouldn't turn a refunded ticket's RSVP to Can't go (${code}). Change it in the event's RSVP list; the ticket's id is ${row.id}.` });
    });
  }
  tx(db, done);
}

function giveUpRefund(db: DB, row: Row, code: string) {
  db.prepare("update event_tickets set status = 'refund_failed', lease_until = null, next_at = null, last_error = ? where id = ?").run(code, row.id);
  logAudit(db, { actor: null, kind: "ticket.refund_failed", subject: { type: "event", id: row.event_uid }, detail: { ticket: row.id, cents: row.cents, code } });
  notifyAdmins(db, {
    subject: "A ticket refund didn't go through",
    text: `A ${formatCents(row.cents)} ticket couldn't be refunded (${code}). Refund it in Stripe's dashboard; the ticket's id is ${row.id}.`,
  });
}

/** One pass: each due ticket is seated or refunded, under its lease. */
export async function runTicketWork(db: DB, { seat: seatFn = seatTicket, refund: refundFn = createRefund, retrieve = retrieveRefund, listRefunds: list = listRefunds, release: releaseFn = releaseTicketSeat, env = process.env }: TicketDeps = {}, now = () => Date.now()): Promise<void> {
  if (!paymentsEnabled(env)) return;
  const deps: Deps = { seat: seatFn, refund: refundFn, retrieve, listRefunds: list, release: releaseFn, env };
  for (const row of claim(db, now())) {
    try {
      if (row.status === "paid") await seat(db, row, deps, now());
      else if (row.status === "refunded") await release(db, row, deps, now());
      else await refund(db, row, deps, now());
    } catch (error) {
      console.error("[tickets] work failed:", row.status, (error as Error | null)?.name ?? "Error");
      retryOrGiveUp(db, row, "error", now(), () => {
        if (row.status === "paid") toRefund(db, row, "seat_failed", "error", now());
        else if (row.status === "refunded") db.prepare("update event_tickets set next_at = null, lease_until = null where id = ?").run(row.id);
        else giveUpRefund(db, row, "error");
      });
    }
  }
}

let timer: ReturnType<typeof setInterval> | undefined;
let running: Promise<void> | undefined;
/** Runs the ticket work every 15 s while payments are on (server.ts, beside the billing jobs). */
export function startTicketWork(db: DB, env: Env = process.env): void {
  if (!paymentsEnabled(env) || timer) return;
  timer = setInterval(() => {
    if (running) return;
    running = runTicketWork(db, { env }).catch(() => {}).finally(() => (running = undefined));
  }, 15_000);
  timer.unref?.();
}
export async function stopTicketWork(): Promise<void> {
  if (timer) clearInterval(timer);
  timer = undefined;
  await running;
}

// ---- The admin's view and Refund ticket (slice T3) ----

export type AdminTicket = { id: string; name: string | null; email: string | null; kind: TicketKind; cents: number; status: TicketStatus; refundReason: string | null; paidAt: number | null };
/** Why an admin refunds a ticket: a short code for the log, never her words. */
export const ADMIN_REFUND_WHY = ["cant_come", "host", "error", "other"] as const;
export type AdminRefundWhy = (typeof ADMIN_REFUND_WHY)[number];

/** An event's tickets that were paid, newest first: who, what she paid and where each stands. Admins only. */
export function adminTickets({ db, actor }: Ctx, input: unknown): AdminTicket[] {
  requireAdmin(db, actor);
  const uid = typeof (input as { uid?: unknown } | null)?.uid === "string" ? (input as { uid: string }).uid : "";
  if (!uid) throw refused("Which event?", 400, "BAD_REQUEST");
  return (db.prepare("select id, name, email, kind, cents, status, refund_reason, paid_at from event_tickets where event_uid = ? and paid_at is not null order by paid_at desc").all(uid) as
    { id: string; name: string | null; email: string | null; kind: TicketKind; cents: number; status: TicketStatus; refund_reason: string | null; paid_at: number | null }[])
    .map((r) => ({ id: r.id, name: r.name, email: r.email, kind: r.kind, cents: r.cents, status: r.status, refundReason: r.refund_reason, paidAt: r.paid_at }));
}

/**
 * Refund ticket: a paid or seated ticket is queued for a full refund (`admin`), logged with the admin and her reason's
 * code; once Stripe says it succeeded, her seat is given back (Can't go) and she is told.
 */
export function adminRefundTicket({ db, actor }: Ctx, input: unknown, now = Date.now()): void {
  const me = requireAdmin(db, actor);
  const body = (input && typeof input === "object" ? input : {}) as { ticket?: unknown; why?: unknown };
  const why = ADMIN_REFUND_WHY.find((w) => w === body.why);
  const ticket = body.ticket;
  if (typeof ticket !== "string" || !why) throw refused("Choose the ticket and why it is refunded.", 400, "BAD_REQUEST");
  tx(db, () => {
    const row = db.prepare("select id, event_uid, cents, status from event_tickets where id = ?").get(ticket) as Pick<Row, "id" | "event_uid" | "cents" | "status"> | undefined;
    if (!row) throw refused("That ticket wasn’t found.", 404, "NOT_FOUND");
    if (row.status !== "paid" && row.status !== "seated") throw refused("Only a paid ticket can be refunded here.", 409, "CONFLICT");
    db.prepare("update event_tickets set status = 'refunding', refund_reason = 'admin', tries = 0, next_at = ?, lease_until = null, last_error = null where id = ?").run(now, row.id);
    logAudit(db, { actor: me.id, kind: "ticket.refund_queued", subject: { type: "event", id: row.event_uid }, detail: { ticket: row.id, cents: row.cents, reason: "admin", why } });
  });
}
