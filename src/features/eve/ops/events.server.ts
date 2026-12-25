// Eve's event, ticket and guest operations beyond the catalogue's first ones (TWCN-20). Each calls the admin page's own
// domain function; refunds refuse while PAYMENTS_ENABLED is off, as the page's buttons do (a ticket's refund only
// queues, so its card refuses itself). Both refunds only queue the work for the refund worker, in the database, so
// they are rehearsed; Stripe and the email come after, from the worker.
import { adminEvent, adminWaitlist, eventsByUid, isPast, knownCategory, saveAdminEvent } from "@/features/cal/cal.server";
import { eventCopy } from "@/features/cal/event-copy";
import { dayKey } from "@/features/cal/time";
import { checkEvent, formatCents, type AdminCalEvent, type EventInput } from "@/features/cal/types";
import { WAIVER_MAX } from "@/features/guest-invites/guest-invites";
import { adminGuestWaiver, setGuestWaiver } from "@/features/guest-invites/guest-invites.server";
import { refundHeadshot } from "@/features/headshot/headshot.server";
import { TICKET_STANDS } from "@/features/tickets/queue.server";
import { ADMIN_REFUND_WHY, adminBuyerTickets, adminRefundTicket, adminTickets, type AdminRefundWhy } from "@/features/tickets/tickets.server";
import { dayName, monthName } from "@/features/zoom/zoom";
import { adminZoomHosts, decideZoomHost, zoomPlan } from "@/features/zoom/zoom.server";
import type { Ctx } from "@/server/context.server";
import type { DB } from "@/server/db";
import { AccessError } from "@/server/guard";
import { oneLine } from "@/server/notify";
import { HttpError } from "@/server/request";
import { paymentsEnabled } from "@/server/stripe.server";
import { bad, isObject, str } from "@/server/validate";
import { business, card, eventLabel, newEventRows, NO_EMAIL, ok, who, type CardSpec, type EveCard } from "../cards.server";
import { read, write, type EveOperation, type Outcome } from "../define.server";

const refused = (message: string, status: number, code: string) => new HttpError(message, status, code);

/** The waiver as setGuestWaiver stores it. */
function waiverOf(input: Record<string, unknown>): string {
  if (typeof input.body !== "string") throw bad("waiver");
  const body = input.body.replace(/\r\n?/g, "\n").trim();
  if ([...body].length > WAIVER_MAX) throw new AccessError(`Please keep the waiver under ${WAIVER_MAX.toLocaleString("en-US")} characters.`, 400);
  return body;
}
const storedWaiver = (db: DB) => (db.prepare("select body from guest_waiver where id = 1").get() as { body: string } | undefined)?.body ?? "";
const OFF = "None: Bring a guest is off";

const waiverCard: CardSpec = {
  rehearse: true,
  keys: ["body"],
  describe: ({ db }, i) => {
    const body = waiverOf(i);
    const now = storedWaiver(db);
    return card("The guest waiver (Bring a guest)", [{ label: "Waiver", before: now || OFF, after: body || OFF }], {
      emails: "",
      notes: [
        body === now && "It already says this: nothing changes.",
        !body && now && "Emptying it turns Bring a guest off everywhere until it is written again.",
        body && !now && "Writing it turns Bring a guest on.",
        NO_EMAIL,
      ],
    });
  },
};

/** What a ticket's holder sees on the event's Tickets card, and the admin's reasons as she picks them there. */
const TICKET_STATUS: Record<string, string> = { paid: "Paid (her seat is being saved)", seated: "Paid" };
const WHY_LABEL: Record<AdminRefundWhy, string> = {
  cant_come: "She can’t come", host: "The club changed the event", error: "Paid by mistake", other: "Something else",
};
type Ticket = { id: string; event_uid: string; name: string | null; email: string | null; cents: number; refunded_cents: number; status: string };
const PAYMENTS_OFF = "Payments are off on this site, so a refund can’t be made from here.";

/**
 * As adminRefundTicket reads its input and its ticket, and stricter in two ways: it doesn't check PAYMENTS_ENABLED
 * (it only queues, and the worker sleeps while payments are off), and it would take a headshot payment's id.
 */
function ticketOf(db: DB, input: Record<string, unknown>): { ticket: Ticket; why: AdminRefundWhy } {
  if (!paymentsEnabled()) throw new AccessError(PAYMENTS_OFF, 409);
  const why = ADMIN_REFUND_WHY.find((w) => w === input.why);
  if (typeof input.ticket !== "string" || !why) throw refused("Choose the ticket and why it is refunded.", 400, "BAD_REQUEST");
  // The table holds headshot payments too, which the event's Tickets card never lists: refunding one as a ticket
  // would leave her headshot request standing, so only a ticket is found here (refund_headshot refunds a session).
  const ticket = db.prepare(`select id, event_uid, name, email, cents, refunded_cents, status, ${TICKET_STANDS} as stands from event_tickets where id = ? and purpose = 'ticket'`).get(input.ticket) as (Ticket & { stands: number }) | undefined;
  if (!ticket) throw refused("That ticket wasn’t found.", 404, "NOT_FOUND");
  if (!ticket.stands) throw refused("Only a paid ticket can be refunded here.", 409, "CONFLICT");
  return { ticket, why };
}
/**
 * What the refund worker asks Stripe for (one-off.server.ts's refund): the payment less what Stripe has already
 * refunded, so a card after a partial refund in Stripe's dashboard says that balance, never the whole payment.
 */
const balanceOf = (cents: number, refunded: number) => Math.max(0, cents - refunded);
function refundWords(cents: number, refunded: number): { after: string; note: string } {
  const balance = balanceOf(cents, refunded);
  if (refunded <= 0) return { after: `Refunded in full (${formatCents(cents)})`, note: "Stripe refunds the whole amount. A refund can’t be taken back." };
  if (balance === 0) return { after: `Refunded in full (${formatCents(cents)}, all of it already recorded as refunded by Stripe)`, note: `Stripe has already recorded refunds of all ${formatCents(cents)} (some may still be pending there): nothing more is asked for, and the refund is recorded once Stripe confirms it went through. A refund can’t be taken back.` };
  return {
    after: `Refunded in full: the ${formatCents(balance)} left of ${formatCents(cents)}`,
    note: `Stripe has already recorded ${formatCents(refunded)} of refunds on the ${formatCents(cents)} (made in its dashboard, and possibly still pending there), so only the ${formatCents(balance)} left is asked for. A refund can’t be taken back.`,
  };
}
const holder = (t: { name: string | null; email: string | null }) => (t.name || t.email ? who(t.name, t.email) : "A removed account");

const ticketCard: CardSpec = {
  rehearse: true,
  keys: ["ticket", "why"],
  describe: async ({ db }, i) => {
    const { ticket, why } = ticketOf(db, i);
    const event = (await eventsByUid([ticket.event_uid])).get(ticket.event_uid);
    const amount = formatCents(ticket.cents);
    const refund = refundWords(ticket.cents, ticket.refunded_cents);
    return card(`${holder(ticket)}’s ${amount} ticket for ${event ? eventLabel({ ...event, location: null }) : `the event ${ticket.event_uid}`}`, [
      { label: "Ticket", before: TICKET_STATUS[ticket.status] ?? ticket.status, after: refund.after },
      { label: "Why", after: WHY_LABEL[why] },
    ], {
      emails: ticket.email ? `${ticket.email} once Stripe has refunded it: “We refunded your ${amount} ticket in full: the club refunded it.”` : "",
      notes: [
        refund.note,
        "Once it has gone through, her seat is given back and her RSVP turns to Can’t go.",
        !ticket.email && "Her address has been cleared, so she isn’t emailed.",
        !event && "The calendar couldn’t say which event this is, so it is named by its id.",
      ],
    });
  },
};

type HeadshotPayment = { user_id: string; booking: string; name: string | null; email: string | null; cents: number; refunded: number; status: string; to: string | null };

/** As refundHeadshot reads its input, its request and the payment it refunds; a payment already being refunded gets no card. */
function headshotOf(db: DB, input: Record<string, unknown>): { pay: HeadshotPayment; reason: string } {
  if (!paymentsEnabled()) throw refused("Not found", 404, "NOT_FOUND");
  const id = str(input.id, "booking", 64);
  const payment = str(input.payment, "payment", 64);
  const reason = oneLine(str(input.reason, "reason", 300));
  if (!reason) throw refused("Please give the reason she'll read.", 400, "BAD_REQUEST");
  const b = db.prepare("select status, user_id, payment_id from headshot_bookings where id = ?").get(id) as { status: string; user_id: string; payment_id: string | null } | undefined;
  if (!b) throw refused("We couldn’t find that headshot request. It may have been removed; reload the page.", 404, "NOT_FOUND");
  if (b.payment_id !== payment) throw refused("This request has changed since you opened it. Reload the page.", 409, "STALE");
  const row = b.payment_id ? db.prepare("select cents, refunded_cents, status, email from event_tickets where id = ?").get(b.payment_id) as { cents: number; refunded_cents: number; status: string; email: string | null } | undefined : undefined;
  if (!row || !["seated", "refunding", "refund_failed"].includes(row.status)) throw refused("This request has no payment to refund.", 409, "NOT_PAID");
  // refundHeadshot passes over a payment already being refunded, changing nothing: there is no change to confirm.
  if (row.status === "refunding") throw refused("A refund of this session is already under way.", 409, "CONFLICT");
  const member = db.prepare(`select p.full_name as name, u.email from "user" u left join profiles p on p.id = u.id where u.id = ?`).get(b.user_id) as { name: string | null; email: string } | undefined;
  return { pay: { user_id: b.user_id, booking: b.status, name: member?.name ?? null, email: member?.email ?? null, cents: row.cents, refunded: row.refunded_cents, status: row.status, to: row.email }, reason };
}

const headshotCard: CardSpec = {
  rehearse: true,
  keys: ["id", "payment", "reason"],
  describe: ({ db }, i) => {
    const { pay, reason } = headshotOf(db, i);
    const amount = formatCents(pay.cents);
    const refund = refundWords(pay.cents, pay.refunded);
    const target = `Headshot request from ${who(pay.name, pay.email)}`;
    return card(target, [
      { label: "Payment", before: pay.status === "refund_failed" ? `${amount}, an earlier refund failed` : `Paid ${amount}`, after: refund.after },
      { label: "Request", before: pay.booking, after: "declined" },
      { label: "Reason she reads", after: reason },
    ], {
      emails: pay.to ? `${pay.to} once Stripe has refunded it: “We refunded your ${amount} headshot payment in full: ${reason}.”` : "",
      notes: [refund.note, !pay.to && "Her address has been cleared, so she isn’t emailed."],
    });
  },
};

/** A queued refund, as the payment row says after it: Stripe and her email come from the worker, shortly. */
function queued(c: Ctx, id: string | null, what: string): Outcome {
  const row = id ? c.db.prepare("select status, cents, refunded_cents from event_tickets where id = ?").get(id) as { status: string; cents: number; refunded_cents: number } | undefined : undefined;
  if (row?.status !== "refunding") return { text: `The ${what} wasn’t queued for a refund. Check the page before trying again.`, ok: false };
  const balance = balanceOf(row.cents, row.refunded_cents);
  const after = "she is emailed once it has gone through.";
  if (row.refunded_cents <= 0) return { text: `A full refund of ${formatCents(row.cents)} for the ${what} is queued. Stripe refunds it within minutes, and ${after}`, ok: true };
  if (balance === 0) return { text: `Stripe had already recorded refunds of all ${formatCents(row.cents)} of the ${what}: nothing more is asked for, the refund is recorded once Stripe confirms it went through, and ${after}`, ok: true };
  return { text: `A refund of the ${formatCents(balance)} left of the ${formatCents(row.cents)} ${what} is queued (Stripe had already recorded ${formatCents(row.refunded_cents)} of refunds on it, possibly still pending there). Stripe refunds it within minutes, and ${after}`, ok: true };
}
const paymentOf = (c: Ctx, i: Record<string, unknown>) =>
  (c.db.prepare("select payment_id from headshot_bookings where id = ?").get(String(i.id)) as { payment_id: string | null } | undefined)?.payment_id ?? null;

/** As decideZoomHost would do it (zoomPlan is its own reading of the input). */
const zoomCard: CardSpec = {
  rehearse: true,
  keys: ["id", "was", "status", "date", "time", "wasDate", "wasTime"],
  describe: ({ db }, i) => {
    const { row, status, date, time, kind } = zoomPlan(db, i);
    const wish = dayName(row.preferred_date, row.preferred_time);
    const rows = [
      { label: "Request", before: row.status, after: status },
      ...(status === "confirmed" ? [{ label: "Day", before: dayName(row.zoom_date, row.zoom_time) ?? "Not set", after: dayName(date, time) ?? "Not set" }] : []),
    ];
    return card(`${who(row.name, row.email)}’s request to host a Zoom in ${monthName(row.month)}: “${row.topic}”`, rows, {
      emails: kind && row.active === 1 ? `${row.email}: ${{ "zoom.confirmed": "she is confirmed to host, with the day", "zoom.rescheduled": "the day of her Zoom", "zoom.declined": "her request is declined", "zoom.taken_back": "her Zoom won’t go ahead" }[kind]}` : "",
      nothing: !kind,
      notes: [
        !kind && "It already says this: nothing changes.",
        wish && `She asked for ${wish}.`,
        kind === "zoom.confirmed" && "Members see her name and her topic on the Zoom calendar.",
        kind === "zoom.taken_back" && "She leaves the members’ Zoom calendar.",
        status === "confirmed" && "Nothing is added to the events calendar: create the event yourself when you want one there.",
      ],
    });
  },
};

/** The copy duplicate_event makes, read from the event as it is now: the page's Duplicate, saved as it opens. */
async function copyOf(c: Ctx, input: unknown): Promise<{ source: AdminCalEvent; event: EventInput }> {
  const i = isObject(input) ? input : {};
  const given = i.business === undefined ? {} : { business: i.business };
  const date = i.date === undefined || i.date === "" ? undefined : i.date;
  if (date !== undefined && (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || dayKey(`${date}T12:00:00Z`, "UTC") !== date)) throw bad("date");
  const source = await adminEvent(c, { uid: i.uid, ...given });
  const { event } = await knownCategory({ event: eventCopy(source, { date }), ...given });
  return { source, event: ok(checkEvent(event, true)) };
}
function copyCard(i: Record<string, unknown>, { source, event }: { source: AdminCalEvent; event: EventInput }): EveCard {
  return card(`A copy of ${eventLabel(source)}`, [...newEventRows(event), ...business(i)], {
    about: `Event: ${event.title}`,
    emails: "",
    notes: [
      "A new draft: only admins see it until it is published, and nobody is emailed.",
      isPast(event) && "This day is in the past.",
      `Its RSVPs, waitlist and tickets stay with the original${source.rsvp ? ", and so does its RSVP link elsewhere" : ""}.`,
    ],
  });
}
const duplicateCard: CardSpec = { keys: ["uid", "date", "business"], describe: async (c, i) => copyCard(i, await copyOf(c, i)) };

export const EVENT_OPS: Record<string, EveOperation> = {
  list_event_waitlist: read("events", "List an event's waitlist", "{ uid }", (c, i) => adminWaitlist(c, i)),
  list_event_tickets: read("events", "List an event's paid tickets", "{ uid }", (c, i) => adminTickets(c, i)),
  find_tickets: read("events", "Find a buyer's tickets across all events", "{ buyer } (her name or email, or part of it; each ticket comes with its event's title and start; a ticket's name and address are cleared a month after its event, so older ones aren't found)", (c, i) => adminBuyerTickets(c, i)),
  duplicate_event: write("events", "Duplicate an event", `{ uid, date?: "YYYY-MM-DD", business?: string } (a new draft with everything of the original but its web address, RSVPs and outside RSVP link, at the same time of day: a week on, or the next week still ahead, unless date gives its day; change the copy afterwards with update_event)`,
    async (c, i, agreed) => {
      const copy = await copyOf(c, i);
      const input = isObject(i) ? i : {};
      // The original is read again here: what is created is what the card showed, or nothing is.
      agreed?.(() => copyCard(input, copy));
      return saveAdminEvent(c, { event: copy.event, ...(input.business === undefined ? {} : { business: input.business }) });
    }, {
      card: duplicateCard,
      outcome: (_c, _i, result) => {
        const e = result as AdminCalEvent;
        return { text: `Created the copy as a draft: ${eventLabel(e)}. Check and publish it at /admin/events/${e.uid}.`, ok: true };
      },
    }),
  list_zoom_hosts: read("events", "List members' requests to host a Zoom, with the confirmed ones", "{}", (c) => adminZoomHosts(c)),
  set_zoom_host: write("events", "Answer a request to host a Zoom, or set its day", `{ id, was: "requested" | "confirmed" | "declined", status: "confirmed" | "declined", date?, time?, wasDate?, wasTime? } (wasDate, wasTime: with a confirmed one's new day, its day and time as you read them, "" for none; id and was, its status as you read it: from list_zoom_hosts; date: YYYY-MM-DD in the request's month, time: HH:MM in New York, "" for none; left out, the day she asked for, or a confirmed one's own; declined also takes back a confirmed one; it never adds an event)`,
    (c, i) => decideZoomHost(c, i), { card: zoomCard, notifies: true }),
  get_guest_waiver: read("events", "Read the guest waiver and how many guests were invited and accepted", "{}", (c) => adminGuestWaiver(c)),
  set_guest_waiver: write("events", "Change the guest waiver", `{ body: string } (plain text, the whole waiver as it should read; "" turns Bring a guest off everywhere)`,
    (c, i) => setGuestWaiver(c, i), {
      card: waiverCard,
      undo: (c, i) => {
        const was = storedWaiver(c.db);
        return typeof i.body === "string" && i.body.replace(/\r\n?/g, "\n").trim() !== was ? { operation: "set_guest_waiver", input: { body: was } } : null;
      },
    }),
  refund_ticket: write("events", "Refund an event ticket", `{ ticket, why: "cant_come" | "host" | "error" | "other" } (ticket: its id from list_event_tickets; only a paid ticket, or one whose refund in Stripe's dashboard failed; Stripe refunds it in full)`,
    (c, i) => adminRefundTicket(c, i), {
      card: ticketCard, destructive: true, notifies: true,
      outcome: (c, i) => queued(c, typeof i.ticket === "string" ? i.ticket : null, "ticket"),
    }),
  refund_headshot: write("events", "Refund a headshot session", "{ id, payment, reason } (id and payment: the request's id and payment_id from list_headshot_requests; reason: one line she reads in the refund email; it declines the request)",
    (c, i) => refundHeadshot(c, { ...(isObject(i) ? i : {}), confirm: true }), {
      card: headshotCard, destructive: true, notifies: true,
      outcome: (c, i) => queued(c, paymentOf(c, i), "headshot payment"),
    }),
};

/** Admin actions this area has no operation for yet, by `<file>#<function>` (the coverage test reads it). */
export const EVENTS_PENDING: Record<string, string> = {};
