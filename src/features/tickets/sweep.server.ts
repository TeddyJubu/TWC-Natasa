// Server-only: a ticket keeps her name and address only as long as the event needs them (SYE-79, slice T4). Thirty
// days after the event, a ticket the worker is done with keeps its amount, status and Stripe ids for the accounts, and
// loses who bought it. Runs whether or not payments are on, so turning them off never keeps an address for good.
import { logAudit } from "@/server/audit-log";
import { tx, type DB } from "@/server/db";
import { endedBefore } from "@/features/cal/cal.server";

/** How long after its event a ticket keeps the buyer's name and address (the design's "Erasure"). */
export const TICKET_KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;
/** The statuses the worker is done with: a paid seat or a refund under way still needs her address. */
const SETTLED = "('expired', 'seated', 'refunded', 'refund_failed')";
/** Settled, or an open page whose time is up: one Stripe's expiry never reached (payments turned off) counts as expired. */
const SWEEPABLE = `(status in ${SETTLED} or (status = 'open' and expires_at <= ?))`;

/**
 * Nulls `name` and `email` on settled tickets of events that ended more than TICKET_KEEP_DAYS ago (or that no
 * calendar has any more). Tickets only: a headshot's payment (SYE-86) has no event, and keeps her address for its refund
 * until she is erased. Only tickets older than the limit can be candidates, since one is made before its event ends.
 * Returns how many tickets lost their details, recorded (counts only) in audit_log.
 */
export async function sweepTicketDetails(db: DB, now = Date.now(), ended: typeof endedBefore = endedBefore): Promise<number> {
  const cutoff = now - TICKET_KEEP_DAYS * DAY_MS;
  const uids = (db.prepare(`select distinct event_uid from event_tickets where purpose = 'ticket' and (email is not null or name is not null) and ${SWEEPABLE} and created_at < ?`)
    .all(now, cutoff) as { event_uid: string }[]).map((r) => r.event_uid);
  if (!uids.length) return 0;
  const done = await ended(uids, cutoff);
  if (!done.length) return 0;
  return tx(db, () => {
    let swept = 0;
    // An open page past its time is expired first, as Stripe's own expiry would have done; a payment that still arrives
    // for it is taken by the signed completion as any late one is (it keeps its Stripe ids).
    const expire = db.prepare("update event_tickets set status = 'expired' where event_uid = ? and status = 'open' and expires_at <= ?");
    const clear = db.prepare(`update event_tickets set email = null, name = null where event_uid = ? and (email is not null or name is not null) and status in ${SETTLED}`);
    for (const uid of done) {
      expire.run(uid, now);
      swept += Number(clear.run(uid).changes);
    }
    if (swept) logAudit(db, { actor: null, kind: "ticket.details_swept", detail: { tickets: swept, events: done.length } });
    return swept;
  });
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Runs the sweep a few minutes after start and then daily (src/server.ts); never keeps the process alive. */
export function startTicketSweep(db: DB): void {
  if (timer) return;
  const run = () => {
    sweepTicketDetails(db).catch((error: unknown) => console.error("[ticket-sweep] failed:", (error as Error | null)?.name ?? "error"));
  };
  timer = setInterval(run, DAY_MS);
  timer.unref();
  setTimeout(run, 2 * 60_000).unref();
}
