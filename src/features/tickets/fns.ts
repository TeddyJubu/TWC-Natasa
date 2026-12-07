// Tickets' admin server functions (SYE-79, slice T3). Both start with requireAdmin in tickets.server.ts; a visitor's
// Get tickets and the return page's question are server routes (routes.server.ts).
import { createServerFn } from "@tanstack/react-start";
import type { AdminRefundWhy } from "./tickets.server";

const pass = <T,>(input: unknown) => input as T;
const load = () => Promise.all([import("@/server/context.server"), import("./tickets.server")]);

/** An event's paid tickets, for its admin page. */
export const adminTicketsFn = createServerFn()
  .validator(pass<{ uid: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.adminTickets(c, data));
  });

/** Refund ticket: queued for a full refund; her seat is given back once Stripe has refunded it. */
export const adminRefundTicketFn = createServerFn({ method: "POST" })
  .validator(pass<{ ticket: string; why: AdminRefundWhy }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.adminRefundTicket(c, data));
  });
