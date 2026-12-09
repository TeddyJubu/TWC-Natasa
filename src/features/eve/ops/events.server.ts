// Eve's event, ticket and guest operations beyond the catalogue's first ones (TWCN-20). Each calls the admin page's own
// domain function; refunds refuse while PAYMENTS_ENABLED is off, as the page's buttons do.
import { adminWaitlist } from "@/features/cal/cal.server";
import { adminGuestWaiver } from "@/features/guest-invites/guest-invites.server";
import { adminTickets } from "@/features/tickets/tickets.server";
import { read, type EveOperation } from "../define.server";

export const EVENT_OPS: Record<string, EveOperation> = {
  list_event_waitlist: read("events", "List an event's waitlist", "{ uid }", (c, i) => adminWaitlist(c, i)),
  list_event_tickets: read("events", "List an event's paid tickets", "{ uid }", (c, i) => adminTickets(c, i)),
  get_guest_waiver: read("events", "Read the guest waiver and how many guests were invited and accepted", "{}", (c) => adminGuestWaiver(c)),
};

/** Admin actions this area has no operation for yet, by `<file>#<function>` (the coverage test reads it). */
export const EVENTS_PENDING: Record<string, string> = {
  "features/guest-invites/guest-invites.server.ts#setGuestWaiver": "TWCN-20 Events & Mail PR",
  "features/tickets/tickets.server.ts#adminRefundTicket": "TWCN-20 Events & Mail PR",
  "features/headshot/headshot.server.ts#refundHeadshot": "TWCN-20 Events & Mail PR",
};
