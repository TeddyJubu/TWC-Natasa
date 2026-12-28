// Server-only: tickets sold online (SYE-79, docs/superpowers/specs/2026-12-07-event-tickets-design.md). A visitor or a
// member buys one ticket on Stripe's Checkout (payment mode) at the price the server chose; her Cal RSVP is written
// only once Stripe's signed event says she paid; a ticket that can't become a seat is refunded in full. The ticket row
// is its own work queue (migration 0058); the Checkout, the webhook's matching, Stripe's refunds, the worker and the
// refund itself are the one-off payments' (src/features/one-off/, SYE-86), and the ticket's rules are here. Nothing runs
// while PAYMENTS_ENABLED is off.
import { randomUUID } from "node:crypto";
import { logAudit } from "@/server/audit-log";
import { appUrl } from "@/server/config";
import { tx, type DB } from "@/server/db";
import { isMember, requireAdmin, type Actor } from "@/server/guard";
import type { Ctx } from "@/server/context.server";
import { notify, notifyAdmins, oneLine } from "@/server/notify";
import { HttpError } from "@/server/request";
import { createRefund, paymentsEnabled, retrieveRefund, stripeConfig } from "@/server/stripe.server";
import { CHECKOUT_MS, LEASE_MS, MAX_TRIES, RETRY_MS, listRefunds, markPaid, openCheckout, queueRefund, retryOrGiveUp, runWork, type OneOffRow, type Purpose, type WorkDeps } from "@/features/one-off/one-off.server";
import { POLICY } from "@/features/billing/plans";
import { CalError, eventsByUid, releaseTicketSeat, rsvpAnswer, seatTicket, ticketEvent, type RawEvent } from "@/features/cal/cal.server";
import { TICKET_HOLDS, TICKET_STANDS, expireTicketCheckouts } from "./queue.server";
import { eventAccess } from "@/features/cal/event-settings.server";
import { formatCents, isEmail } from "@/features/cal/types";
import { benefitsOf } from "@/features/membership/plans";

type Env = Record<string, string | undefined>;

export { CHECKOUT_MS, EXPIRY_MARGIN_MS, REFUND_CHECK_FOR_MS, REFUND_CHECK_MS } from "@/features/one-off/one-off.server";
export const TICKET_LEASE_MS = LEASE_MS;
export const TICKET_RETRY_MS = RETRY_MS;
export const TICKET_MAX_TRIES = MAX_TRIES;

export type TicketStatus = "open" | "expired" | "paid" | "seated" | "refunding" | "refunded" | "refund_failed";
export type TicketKind = "member" | "guest";
type Row = OneOffRow;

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

/** Whether this address held a ticket to the event that was refunded: its seat was given back, so she may buy again. */
const refundedHere = (db: DB, eventUid: string, email: string) =>
  db.prepare("select 1 from event_tickets where event_uid = ? and email = ? and status = 'refunded'").get(eventUid, email) !== undefined;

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
  // A visitor's address is only typed: an answer already on the event for it is never bought over, but for the Can't go
  // her own refund wrote there.
  const answered = actor ? null : await rsvpAnswer(event.uid, email);
  if (answered && !(answered === "NOT_GOING" && refundedHere(db, event.uid, email))) {
    throw refused("This address has already answered for this event. Use the link in your RSVP email to change it.", 409, "RSVP_EXISTS");
  }

  const outdated: string[] = [];
  const ticket = tx(db, () => {
    db.prepare("update event_tickets set status = 'expired' where event_uid = ? and status = 'open' and expires_at <= ?").run(event.uid, now);
    let held = db.prepare(`select id, status, checkout_url, checkout_session_id, user_id, kind, cents from event_tickets where event_uid = ? and email = ? and (status = 'open' or ${TICKET_HOLDS})`)
      .get(event.uid, email) as Pick<Row, "id" | "status" | "checkout_url" | "checkout_session_id" | "user_id" | "kind" | "cents"> | undefined;
    if (held && held.status !== "open") throw refused("You already have a ticket to this event.", 409, "TICKET_EXISTS");
    // A signed-in buyer's ticket whose address the 30-day sweep has cleared (an event moved after it) is still hers.
    if (actor && db.prepare(`select 1 from event_tickets where event_uid = ? and user_id = ? and ${TICKET_HOLDS}`).get(event.uid, actor.id)) {
      throw refused("You already have a ticket to this event.", 409, "TICKET_EXISTS");
    }
    // Her open page is given back only to her: the same account, or none at the same price, never to whoever types the
    // address. An account's own page of the other kind (a members' price added or taken off since) is an old price's.
    if (held && (held.user_id !== (actor?.id ?? null) || (!actor && held.kind !== price.kind))) {
      throw refused("A payment page for this address is already open. Please try again in half an hour.", 409, "IN_CHECKOUT");
    }
    // The admins changed the price since: her old page stops holding a seat and is closed at Stripe, and a new one opens.
    if (held?.checkout_url && held.checkout_session_id && (held.cents !== price.cents || held.kind !== price.kind)) {
      db.prepare("update event_tickets set status = 'expired' where id = ? and status = 'open'").run(held.id);
      outdated.push(held.checkout_session_id);
      held = undefined;
    }
    if (held?.checkout_url) {
      // The name she sent now is the one her seat is written under, whatever she typed the first time.
      db.prepare("update event_tickets set name = ? where id = ?").run(name, held.id);
      return { id: held.id, url: held.checkout_url };
    }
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
    db.prepare("insert into event_tickets (id, purpose, subject, event_uid, user_id, email, name, kind, cents, status, created_at, expires_at) values (?, 'ticket', ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)")
      .run(id, event.uid, event.uid, actor?.id ?? null, email, name, price.kind, price.cents, now, now + CHECKOUT_MS);
    return { id, url: null as string | null };
  });
  if (ticket.url) return { url: ticket.url, ticket: ticket.id };
  await expireTicketCheckouts(outdated, env);

  const back = (query: string) => `${appUrl(env)}/events/${encodeURIComponent(event.slug || event.uid)}${query}`;
  const url = await openCheckout(db, {
    id: ticket.id, purpose: "ticket", cents: price.cents, email, metadata: { event: event.uid },
    product: oneLine(`${event.title}: ${price.kind} ticket`), success: back(`?ticket=${ticket.id}`), cancel: back(""),
  }, env, now);
  return { url, ticket: ticket.id };
}

/** What the return page may know about a ticket: its state, by its unguessable id, and nothing else. */
export function ticketStatus(db: DB, id: unknown): "confirming" | "confirmed" | "refunding" | "refunded" | "unknown" {
  if (typeof id !== "string" || !/^[\w-]{16,64}$/.test(id)) return "unknown";
  const row = db.prepare("select status, refund_reason, seated_at, refunded_at from event_tickets where id = ?").get(id) as { status: TicketStatus; refund_reason: string | null; seated_at: number | null; refunded_at: number | null } | undefined;
  if (!row || row.status === "expired") return "unknown";
  // A refund from Stripe's dashboard that failed gave nothing back: her seat stands (TICKET_HOLDS), unless it was called done and the seat given back first.
  if (row.status === "seated" || (row.status === "refund_failed" && row.refund_reason === "dashboard" && row.seated_at !== null && row.refunded_at === null)) return "confirmed";
  // A refund still owed (asked for, pending at Stripe, or left to the admins) is never told as done.
  if (row.status === "refunding" || row.status === "refund_failed") return "refunding";
  if (row.status === "refunded") return "refunded";
  return "confirming";
}

// ---- The ticket as a one-off payment (src/features/one-off/): paid, seated, refunded, released ----

/** Paid: her seat is due now, unless its event was cancelled or she already holds one on it (then a refund). */
function recordPayment(db: DB, row: Row, intent: string, now: number) {
  const id = row.id;
  logAudit(db, { actor: null, kind: "ticket.paid", subject: { type: "event", id: row.event_uid }, detail: { ticket: id, cents: row.cents } });
  // Paid on a page still open when its event was cancelled (refundEventTickets marks those): refunded in full, and told.
  if (row.last_error === "event_cancelled") {
    db.prepare("update event_tickets set status = 'refunding', refund_reason = 'event_cancelled', payment_intent_id = ?, paid_at = ?, next_at = ?, tries = 0, lease_until = null, last_error = null where id = ?").run(intent, now, now, id);
    logAudit(db, { actor: null, kind: "ticket.refund_queued", subject: { type: "event", id: row.event_uid }, detail: { ticket: id, cents: row.cents, reason: "event_cancelled" } });
    if (row.email) {
      notify(db, {
        kind: "ticket.refunded", to: row.email, topic: `ticket:${id}`,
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
  // Paid on a page still open when the event was hidden from her (closeTicketPages marks those): refunded in full, and
  // told once the refund is made. Never a seat at an event whose page is a 404 to her.
  if (row.last_error === "event_closed") {
    db.prepare("update event_tickets set status = 'refunding', refund_reason = 'seat_failed', payment_intent_id = ?, paid_at = ?, next_at = ?, tries = 0, lease_until = null, last_error = null where id = ?").run(intent, now, now, id);
    logAudit(db, { actor: null, kind: "ticket.refund_queued", subject: { type: "event", id: row.event_uid }, detail: { ticket: id, cents: row.cents, reason: "seat_failed" } });
    return;
  }
  // Paid late, after its page had expired and she opened another that holds her place: the money is recorded and
  // refunded in full, never a second seat (and never a second live ticket, which the database refuses).
  // A page whose 30 minutes are up holds nothing, whether or not Stripe's own expiry has arrived yet.
  db.prepare("update event_tickets set status = 'expired' where event_uid = ? and status = 'open' and expires_at <= ? and id <> ?").run(row.event_uid, now, id);
  const other = row.email && db.prepare(`select 1 from event_tickets where event_uid = ? and email = ? and id <> ? and (status = 'open' or ${TICKET_HOLDS})`).get(row.event_uid, row.email, id);
  if (other) {
    db.prepare("update event_tickets set status = 'refunding', refund_reason = 'duplicate', payment_intent_id = ?, paid_at = ?, next_at = ?, tries = 0, lease_until = null where id = ?").run(intent, now, now, id);
    logAudit(db, { actor: null, kind: "ticket.duplicate", subject: { type: "event", id: row.event_uid }, detail: { ticket: id, cents: row.cents } });
    return;
  }
  markPaid(db, row, intent, now);
}

/** A paid Checkout that names a ticket it doesn't match: kept, logged and told to the admins, never silently dropped. */
function unmatched(db: DB, { id: ticket, session, cents, subject: eventUid }: { id: string; session: string; cents: number | null; subject: string | null }) {
  logAudit(db, { actor: null, kind: "ticket.unmatched", subject: eventUid ? { type: "event", id: eventUid } : undefined, detail: { ticket, session, cents } });
  notifyAdmins(db, {
    kind: "admin.money",
    subject: "A ticket payment didn't match its ticket",
    text: `Stripe says Checkout ${session} was paid${cents === null ? "" : ` (${formatCents(cents)})`}, but it doesn't match ticket ${ticket}. Check it in Stripe's dashboard and refund it there if it shouldn't stand.`,
  });
}

// ---- The work: a paid ticket's seat, a refunded ticket's release ----

export type TicketDeps = { seat?: typeof seatTicket; refund?: typeof createRefund; retrieve?: typeof retrieveRefund; listRefunds?: typeof listRefunds; release?: typeof releaseTicketSeat; env?: Env };
type Deps = WorkDeps & { seat: typeof seatTicket; release: typeof releaseTicketSeat };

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

/** A paid ticket that can't become a seat is refunded in full. */
function toRefund(db: DB, row: Row, reason: "event_full" | "seat_failed", code: string, now: number) {
  queueRefund(db, row, reason, now, { code });
  logAudit(db, { actor: null, kind: "ticket.seat_failed", subject: { type: "event", id: row.event_uid }, detail: { ticket: row.id, code } });
}

async function seat(db: DB, row: Row, deps: Deps, now: number) {
  if (!row.email || !row.name) return tx(db, () => toRefund(db, row, "seat_failed", "erased", now));
  let event: RawEvent;
  try {
    // Only a visitor's address was typed; a signed-in buyer's is her account's own, whatever price she paid. One refunded
    // here before may be bought for again (openTicketCheckout let it through).
    event = await deps.seat(db, row.event_uid, { name: row.name, email: row.email }, row.kind === "guest", !row.user_id && !refundedHere(db, row.event_uid, row.email));
  } catch (error) {
    const failure = error instanceof CalError ? error : new CalError("The calendar is unavailable.", 503, "UNAVAILABLE");
    const code = failure.code ?? "refused";
    if (permanent(failure)) return tx(db, () => toRefund(db, row, failure.code === "EVENT_FULL" ? "event_full" : "seat_failed", code, now));
    // Cal refusing our key is ours to fix: the tries buy time, and the admins hear of it once, not once per ticket.
    if (failure.code === "FORBIDDEN" && !db.prepare("select 1 from event_tickets where status = 'paid' and last_error = 'FORBIDDEN'").get()) {
      notifyAdmins(db, { kind: "admin.money", subject: "Cal refused a paid ticket's RSVP", text: "Cal refused the club's key while writing a paid ticket's RSVP. Check the Cal key; the ticket is tried again for a few hours, then refunded." });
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
    notify(db, {
      kind: "ticket.confirmed", to, topic: `ticket:${row.id}`,
      subject: oneLine(`Your ticket: ${event.title}`).slice(0, 200),
      text: [
        `You're going to ${oneLine(event.title)}, ${dateOf(event)}.`,
        `Paid: ${formatCents(row.cents)}, a ${row.kind} ticket. Stripe sends your receipt.`,
        "",
        row.kind === "member" ? `Your RSVP is on your account: ${appUrl(deps.env)}/account\nWhere it is, and how to join if it is online, are on the event's page: ${appUrl(deps.env)}/events/${encodeURIComponent(event.slug || row.event_uid)}` : "A second email from us has your link to change your RSVP.",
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

/** She is told her ticket was refunded, and why; a cancelled event's own mail already told her, so no second one. */
function refundedMail(db: DB, row: Row, now: number) {
  if (row.refund_reason === "event_cancelled") return;
  // Read again: an erasure while Stripe was answering took her address, and nothing is sent to it after.
  const to = (db.prepare("select email from event_tickets where id = ?").get(row.id) as { email: string | null } | undefined)?.email;
  if (!to) return;
  notify(db, {
    kind: "ticket.refunded", to, topic: `ticket:${row.id}`,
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
  const held = db.prepare(`select 1 from event_tickets where event_uid = ? and email = ? and id <> ? and ${TICKET_HOLDS}`).get(row.event_uid, row.email, row.id);
  if (held) return tx(db, done);
  try {
    await deps.release(db, row.event_uid, row.email);
  } catch (error) {
    const code = error instanceof CalError ? error.code ?? "refused" : "UNAVAILABLE";
    return retryOrGiveUp(db, row, code, now, () => {
      done();
      logAudit(db, { actor: null, kind: "ticket.release_failed", subject: { type: "event", id: row.event_uid }, detail: { ticket: row.id, code } });
      notifyAdmins(db, { kind: "admin.money", subject: "A refunded ticket still holds a seat", text: `Cal wouldn't turn a refunded ticket's RSVP to Can't go (${code}). Change it in the event's RSVP list; the ticket's id is ${row.id}.` });
    });
  }
  tx(db, done);
}

function refundFailed(db: DB, row: Row, code: string) {
  logAudit(db, { actor: null, kind: "ticket.refund_failed", subject: { type: "event", id: row.event_uid }, detail: { ticket: row.id, cents: row.cents, code } });
  notifyAdmins(db, {
    kind: "admin.money",
    subject: "A ticket refund didn't go through",
    text: `A ${formatCents(row.cents)} ticket couldn't be refunded (${code}). Refund it in Stripe's dashboard; the ticket's id is ${row.id}.`,
  });
}

/** Our refund went through, or Stripe's dashboard made it: logged, and she is told. */
function refunded(db: DB, row: Row, now: number) {
  logAudit(db, { actor: null, kind: "ticket.refunded", subject: { type: "event", id: row.event_uid }, detail: { ticket: row.id, cents: row.cents, reason: row.refund_reason } });
  refundedMail(db, row, now);
}

/** The ticket's steps; \`seat\` and \`release\` are Cal's, or a test's stand-ins. */
export const ticketPurpose = ({ seat: seatFn = seatTicket, release: releaseFn = releaseTicketSeat }: Pick<TicketDeps, "seat" | "release"> = {}): Purpose => ({
  paid: recordPayment,
  unmatched,
  fulfil: (db, row, deps, now) => seat(db, row, { ...deps, seat: seatFn, release: releaseFn }, now),
  fulfilFailed: (db, row, code, now) => toRefund(db, row, "seat_failed", code, now),
  release: async (db, row, deps, now) => {
    await release(db, row, { ...deps, seat: seatFn, release: releaseFn }, now);
  },
  // An admin's or Stripe dashboard's refund gives her seat back next; every other reason held no seat, or its event is gone.
  releaseAfter: (row) => row.refund_reason === "admin" || row.refund_reason === "dashboard",
  refunded,
  refundFailed,
  refundQueuedElsewhere: (db, row, reason) =>
    logAudit(db, { actor: null, kind: "ticket.refund_queued", subject: { type: "event", id: row.event_uid }, detail: { ticket: row.id, cents: row.cents, reason } }),
  partlyRefunded: (db, row, amount) =>
    logAudit(db, { actor: null, kind: "ticket.partly_refunded", subject: { type: "event", id: row.event_uid }, detail: { ticket: row.id, cents: row.cents, refunded: amount } }),
});

/** One pass over the tickets alone: each due ticket is seated, refunded or released, under its lease. */
export function runTicketWork(db: DB, { seat: seatFn, release: releaseFn, ...deps }: TicketDeps = {}, now = () => Date.now()): Promise<void> {
  return runWork(db, { ticket: ticketPurpose({ seat: seatFn, release: releaseFn }) }, deps, now);
}

// ---- The admin's view and Refund ticket (slice T3) ----

export type AdminTicket = { id: string; name: string | null; email: string | null; kind: TicketKind; cents: number; /** Already given back, in Stripe's dashboard. */ refundedCents: number; status: TicketStatus; refundReason: string | null; paidAt: number | null };
/** Why an admin refunds a ticket: a short code for the log, never her words. */
export const ADMIN_REFUND_WHY = ["cant_come", "host", "error", "other"] as const;
export type AdminRefundWhy = (typeof ADMIN_REFUND_WHY)[number];

/** An event's tickets that were paid, newest first: who, what she paid and where each stands. Admins only. */
export function adminTickets({ db, actor }: Ctx, input: unknown): AdminTicket[] {
  requireAdmin(db, actor);
  const uid = typeof (input as { uid?: unknown } | null)?.uid === "string" ? (input as { uid: string }).uid : "";
  if (!uid) throw refused("Which event?", 400, "BAD_REQUEST");
  return (db.prepare("select id, name, email, kind, cents, refunded_cents, status, refund_reason, paid_at from event_tickets where event_uid = ? and paid_at is not null order by paid_at desc").all(uid) as
    { id: string; name: string | null; email: string | null; kind: TicketKind; cents: number; refunded_cents: number; status: TicketStatus; refund_reason: string | null; paid_at: number | null }[])
    .map((r) => ({ id: r.id, name: r.name, email: r.email, kind: r.kind, cents: r.cents, refundedCents: r.refunded_cents, status: r.status, refundReason: r.refund_reason, paidAt: r.paid_at }));
}

export type FoundTicket = AdminTicket & { eventUid: string; eventTitle: string | null; eventStart: string | null };

/**
 * Every ticket paid online by a buyer, across all events and newest first: each word of `buyer` is in the name or the
 * address she bought it with. Both are cleared a month after the event (sweepTicketDetails), so an older ticket isn't
 * found by them. The event's title and start are null when the calendar can't be read.
 */
export async function adminBuyerTickets({ db, actor }: Ctx, input: unknown): Promise<FoundTicket[]> {
  requireAdmin(db, actor);
  const buyer = (input as { buyer?: unknown } | null)?.buyer;
  const words = typeof buyer === "string" ? buyer.toLowerCase().split(/\s+/).filter(Boolean) : [];
  if (!words.length) throw refused("Whose tickets? Send the buyer’s name or email.", 400, "BAD_REQUEST");
  const uids = (db.prepare("select distinct event_uid from event_tickets where purpose = 'ticket' and paid_at is not null").all() as { event_uid: string }[]).map((r) => r.event_uid);
  const found = uids.flatMap((uid) => adminTickets({ db, actor }, { uid }).map((t) => ({ ...t, eventUid: uid })))
    .filter((t) => { const who = `${t.name ?? ""} ${t.email ?? ""}`.toLowerCase(); return words.every((w) => who.includes(w)); })
    .sort((a, b) => (b.paidAt ?? 0) - (a.paidAt ?? 0));
  const events = found.length ? await eventsByUid(found.map((t) => t.eventUid)) : new Map<string, RawEvent>();
  return found.map((t) => ({ ...t, eventTitle: events.get(t.eventUid)?.title ?? null, eventStart: events.get(t.eventUid)?.startTime ?? null }));
}

/**
 * Refund ticket: a ticket that stands (paid, seated, or one whose refund in Stripe's dashboard failed) is queued for a full refund (`admin`), logged with the admin and her reason's
 * code; once Stripe says it succeeded, her seat is given back (Can't go) and she is told.
 */
export function adminRefundTicket({ db, actor }: Ctx, input: unknown, now = Date.now()): void {
  const me = requireAdmin(db, actor);
  const body = (input && typeof input === "object" ? input : {}) as { ticket?: unknown; why?: unknown };
  const why = ADMIN_REFUND_WHY.find((w) => w === body.why);
  const ticket = body.ticket;
  if (typeof ticket !== "string" || !why) throw refused("Choose the ticket and why it is refunded.", 400, "BAD_REQUEST");
  tx(db, () => {
    const row = db.prepare(`select id, event_uid, cents, ${TICKET_STANDS} as stands from event_tickets where id = ?`).get(ticket) as (Pick<Row, "id" | "event_uid" | "cents"> & { stands: number }) | undefined;
    if (!row) throw refused("That ticket wasn’t found.", 404, "NOT_FOUND");
    if (!row.stands) throw refused("Only a paid ticket can be refunded here.", 409, "CONFLICT");
    db.prepare("update event_tickets set status = 'refunding', refund_reason = 'admin', refund_id = null, refund_asked_at = null, tries = 0, next_at = ?, lease_until = null, last_error = null where id = ?").run(now, row.id);
    logAudit(db, { actor: me.id, kind: "ticket.refund_queued", subject: { type: "event", id: row.event_uid }, detail: { ticket: row.id, cents: row.cents, reason: "admin", why } });
  });
}
