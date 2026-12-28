// Server-only: the ticket moves an event's cancel starts (SYE-79, slice T3). `refundEventTickets` is plain SQL, so
// cal.server.ts queues it inside its own transaction; tickets.server.ts's worker does the rest.
import { logAudit } from "@/server/audit-log";
import type { DB } from "@/server/db";
import { paymentsEnabled, stripeRequest } from "@/server/stripe.server";

/** A ticket still paid for, its money with the club: a refund made in Stripe's dashboard that failed gave nothing back. */
export const TICKET_STANDS = "(status in ('paid', 'seated') or (status = 'refund_failed' and refund_reason = 'dashboard'))";

/** A ticket that also holds her place: not one refunded and released before that refund failed, whose money alone is owed (`refunded_at` stays set). */
export const TICKET_HOLDS = `(${TICKET_STANDS} and refunded_at is null)`;

/** How many tickets paid online a cancel refunds, and what is left to refund on them all. */
/** What one address's cancel mail says of her tickets: the cents going back, and what she had paid (more, where part of it was refunded before). */
export type TicketTold = { name: string; cents: number; price: number; tickets: number };
export type TicketRefunds = { tickets: number; cents: number };

/** What refundEventTickets would queue for an event, read only: for the confirm card of a cancel. */
export function ticketsToRefund(db: DB, eventUid: string): TicketRefunds {
  return db.prepare(`select count(*) as tickets, coalesce(sum(max(0, cents - refunded_cents)), 0) as cents from event_tickets where event_uid = ? and ${TICKET_STANDS}`).get(eventUid) as TicketRefunds;
}

/**
 * An event is cancelled: each ticket that stands (a failed dashboard refund included, asked for afresh) is queued for a full refund (`event_cancelled`, of what Stripe
 * hasn't refunded already), and each open payment page stops holding a seat, marked so that a payment still made on it
 * is refunded at once. Returns each refunded address with her name and amount, for the cancel mail to say so (the cancel
 * mails every one of them, so the worker's own refund mail isn't sent for these), the open pages to close at Stripe, and
 * what was queued: how many tickets, and the cents asked back for them all.
 */
export function refundEventTickets(db: DB, eventUid: string, actor: string | null, now: number): { told: Map<string, TicketTold>; sessions: string[]; queued: TicketRefunds } {
  const open = db.prepare("update event_tickets set status = 'expired', last_error = 'event_cancelled' where event_uid = ? and status in ('open', 'expired') and payment_intent_id is null returning status, checkout_session_id, expires_at")
    .all(eventUid) as { checkout_session_id: string | null; expires_at: number }[];
  const due = db.prepare(`select id, name, email, cents, refunded_cents from event_tickets where event_uid = ? and ${TICKET_STANDS}`).all(eventUid) as
    { id: string; name: string | null; email: string | null; cents: number; refunded_cents: number }[];
  const queue = db.prepare(`update event_tickets set status = 'refunding', refund_reason = 'event_cancelled', refund_id = null, refund_asked_at = null, tries = 0, next_at = ?, lease_until = null, last_error = null where id = ? and ${TICKET_STANDS}`);
  const told = new Map<string, TicketTold>();
  const queued: TicketRefunds = { tickets: 0, cents: 0 };
  for (const t of due) {
    if (!queue.run(now, t.id).changes) continue;
    const cents = t.cents - t.refunded_cents;
    queued.tickets += 1;
    queued.cents += Math.max(0, cents);
    logAudit(db, { actor, kind: "ticket.refund_queued", subject: { type: "event", id: eventUid }, detail: { ticket: t.id, cents, reason: "event_cancelled" } });
    if (!t.email || cents <= 0) continue;
    const email = t.email.trim().toLowerCase(), had = told.get(email);
    told.set(email, { name: t.name ?? "", cents: cents + (had?.cents ?? 0), price: t.cents + (had?.price ?? 0), tickets: 1 + (had?.tickets ?? 0) });
  }
  return { told, queued, sessions: open.filter((o) => o.checkout_session_id && o.expires_at > now).map((o) => o.checkout_session_id!) };
}

/**
 * An event its buyers can no longer open (made a draft, or members-only for a visitor's page): its open payment pages
 * stop holding a seat, marked so that a payment still made on one is refunded (`recordPayment`). Returns the pages to
 * close at Stripe. Tickets already paid for stand.
 */
export function closeTicketPages(db: DB, eventUid: string, kind?: "guest", now = Date.now()): string[] {
  const open = db.prepare(`update event_tickets set status = 'expired', last_error = 'event_closed' where event_uid = ? and (? is null or kind = ?)
    and status = 'open' and payment_intent_id is null returning checkout_session_id, expires_at`).all(eventUid, kind ?? null, kind ?? null) as { checkout_session_id: string | null; expires_at: number }[];
  return open.filter((o) => o.checkout_session_id && o.expires_at > now).map((o) => o.checkout_session_id!);
}

/**
 * Her own payment pages for events only members can open, closed the same way when the club's decision ends her
 * membership (`billingDecision`): paid afterwards, one is refunded instead of seating her there.
 */
export function closeMemberPages(db: DB, userId: string, now = Date.now()): string[] {
  const open = db.prepare(`update event_tickets set status = 'expired', last_error = 'event_closed' where user_id = ? and status = 'open' and payment_intent_id is null
    and event_uid in (select event_uid from event_settings where members_only = 1) returning checkout_session_id, expires_at`).all(userId) as { checkout_session_id: string | null; expires_at: number }[];
  return open.filter((o) => o.checkout_session_id && o.expires_at > now).map((o) => o.checkout_session_id!);
}

/** Who holds a ticket paid for here, by address, and as what: a member changes her answer on her account, a guest by the link in her email. */
export function ticketHolders(db: DB, eventUid: string): Map<string, "member" | "guest"> {
  const rows = db.prepare(`select lower(trim(email)) as email, kind from event_tickets where event_uid = ? and email is not null and ${TICKET_HOLDS}`).all(eventUid) as { email: string; kind: "member" | "guest" }[];
  return new Map(rows.map((r) => [r.email, r.kind]));
}

/** Closes open payment pages at Stripe (a cancelled event's, one its buyer can no longer open, or one at a price since changed), so no one pays on one; a page Stripe won't close is left to its own expiry. */
export async function expireTicketCheckouts(sessions: string[], env: Record<string, string | undefined> = process.env): Promise<void> {
  if (!paymentsEnabled(env)) return;
  for (const id of sessions) {
    const answer = await stripeRequest("POST", `/v1/checkout/sessions/${encodeURIComponent(id)}/expire`, {}, `ticket-expire:${id}`, { env }).catch(() => null);
    if (!answer?.ok) console.warn("[tickets] couldn't close a payment page:", answer?.code ?? "error");
  }
}
