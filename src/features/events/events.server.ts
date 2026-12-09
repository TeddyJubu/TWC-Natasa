// Server-only: the headshot booking. Gatherings and their RSVPs live in Cal (src/features/cal/cal.server.ts); the old
// `events` and `event_rsvps` rows stay in the database, unread. Approval required (0001): pending members get nothing.
import type { Ctx } from "@/server/context.server";
import type { GatheringRow } from "@/features/cal/cal.server";
import { requireMember } from "@/server/guard";
import { paymentsEnabled } from "@/server/stripe.server";
import { HttpError } from "@/server/request";
import { bookIfCovered, headshotFields, headshotTerms, openHeadshotCheckout } from "@/features/headshot/headshot.server";
import { tellHeadshotRequest } from "@/features/notifications/tell.server";

export type { MemberPlan } from "@/features/cal/cal.server";
export type EventRow = GatheringRow;
/** What anyone may see of a gathering: no RSVPs, no member data. */
export type PublicEvent = GatheringRow;
export type BookingStatus = "requested" | "confirmed" | "declined";
export type Booking = {
  id: string; user_id: string; preferred_date: string; preferred_time: string; notes: string; status: BookingStatus; created_at: string;
  /** Her session's payment (SYE-86): null when it was free, included, or asked for before payments. */
  payment_id: string | null;
  /** The New York year of her last included Business session. */
  included_year: string | null;
};
export type HeadshotRequest = { preferred_date: string; preferred_time: string; notes: string };

/** Her single booking, or null. */
export function booking({ db, actor }: Ctx): Booking | null {
  const me = requireMember(db, actor);
  return (db.prepare("select * from headshot_bookings where user_id = ?").get(me.id) as Booking | undefined) ?? null;
}

/**
 * Creates or changes her booking. A member can't confirm her own session: every write goes back to "requested". With
 * payments on (SYE-86), only a change her booking covers, or her included Business session, is written here; any other
 * is paid first through `headshotCheckout` and written once the webhook says it is paid (src/features/headshot/).
 */
export function bookHeadshot({ db, actor }: Ctx, input: unknown): Booking {
  const me = requireMember(db, actor);
  const f = headshotFields(input);
  if (paymentsEnabled()) {
    if (!bookIfCovered(db, me.id, f)) throw new HttpError("This session is paid first. Please reload the page.", 402, "PAYMENT_REQUIRED");
  } else {
    db.prepare(
      `insert into headshot_bookings (user_id, preferred_date, preferred_time, notes, status) values (?, ?, ?, ?, 'requested')
       on conflict (user_id) do update set preferred_date = excluded.preferred_date, preferred_time = excluded.preferred_time,
         notes = excluded.notes, status = 'requested'`,
    ).run(me.id, f.preferred_date, f.preferred_time, f.notes);
    tellHeadshotRequest(db, me.id);
  }
  return db.prepare("select * from headshot_bookings where user_id = ?").get(me.id) as Booking;
}

/** Her paid request (SYE-86): Stripe's page for a session her booking doesn't cover. 404 with payments off. */
export async function headshotCheckout({ db, actor }: Ctx, input: unknown): Promise<{ url: string }> {
  const me = requireMember(db, actor);
  if (!paymentsEnabled()) throw new HttpError("Not found", 404);
  return openHeadshotCheckout(db, me.id, headshotFields(input));
}

/** What her next headshot request costs (null: nothing to pay), and whether a payment of hers is being confirmed. */
export const headshotPayment = (c: Ctx) => headshotTerms(c);
