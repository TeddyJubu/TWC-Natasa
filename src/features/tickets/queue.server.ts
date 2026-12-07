// Server-only: the ticket moves another feature starts (SYE-79, slice T3). Plain SQL with no Stripe or Cal call, so
// cal.server.ts (an event's cancel) can queue them inside its own transaction; tickets.server.ts's worker does the rest.
import { logAudit } from "@/server/audit-log";
import type { DB } from "@/server/db";

/**
 * An event is cancelled: each paid or seated ticket is queued for a full refund (`event_cancelled`), and each open
 * payment page stops holding a seat. Returns each refunded address with her name and amount, for the cancel mail to
 * say so: the cancel mails every one of them, so the worker's own refund mail isn't sent for these.
 */
export function refundEventTickets(db: DB, eventUid: string, actor: string | null, now: number): Map<string, { name: string; cents: number }> {
  db.prepare("update event_tickets set status = 'expired' where event_uid = ? and status = 'open'").run(eventUid);
  const due = db.prepare("select id, name, email, cents from event_tickets where event_uid = ? and status in ('paid', 'seated')").all(eventUid) as { id: string; name: string | null; email: string | null; cents: number }[];
  const queue = db.prepare("update event_tickets set status = 'refunding', refund_reason = 'event_cancelled', tries = 0, next_at = ?, lease_until = null, last_error = null where id = ? and status in ('paid', 'seated')");
  const told = new Map<string, { name: string; cents: number }>();
  for (const t of due) {
    if (!queue.run(now, t.id).changes) continue;
    logAudit(db, { actor, kind: "ticket.refund_queued", subject: { type: "event", id: eventUid }, detail: { ticket: t.id, cents: t.cents, reason: "event_cancelled" } });
    if (t.email) told.set(t.email.trim().toLowerCase(), { name: t.name ?? "", cents: t.cents });
  }
  return told;
}
