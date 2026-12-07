// Server-only: the two routes of tickets sold online (SYE-79): Get tickets, and the return page's question.
import type { DB } from "@/server/db";
import type { Actor } from "@/server/guard";
import { HttpError, checkSize, clientIp, rateLimit, refusal, respond } from "@/server/request";
import { paymentsEnabled } from "@/server/stripe.server";
import { bad } from "@/server/validate";
import { openTicketCheckout, ticketStatus } from "./tickets.server";

/** 10 Checkout openings per client IP per 10 minutes, as for step 5's card. */
const allow = rateLimit(10, 10 * 60 * 1000);
/** 400 status checks per client IP per 10 minutes: a return page asks about 40 times. */
const allowStatus = rateLimit(400, 10 * 60 * 1000);

const tooMany = () => new HttpError("Too many tries from here. Please try again later.", 429);

/** POST /api/tickets/<event uid>/checkout (JSON, ≤ 4 KB): a visitor's `{ name, email }`, or `{}` signed in → `{ url, ticket }`. */
export function checkoutRequest(db: DB, actor: Actor, request: Request, uid: string): Promise<Response> {
  return respond(async () => {
    if (!paymentsEnabled()) throw new HttpError("Not found", 404);
    checkSize(request, 4 * 1024);
    if (!allow(clientIp(request.headers))) throw tooMany();
    let input: unknown;
    try {
      input = await request.json();
    } catch {
      throw bad("ticket request");
    }
    return openTicketCheckout(db, actor, uid, input);
  });
}

/** GET /api/tickets/<ticket id>: `{ status: "confirming" | "confirmed" | "refunded" | "unknown" }`, never more. */
export function ticketStatusRequest(db: DB, request: Request, id: string): Response {
  if (!paymentsEnabled()) return new Response("Not found", { status: 404 });
  if (!allowStatus(clientIp(request.headers))) {
    const res = refusal(tooMany());
    res.headers.set("retry-after", "60");
    return res;
  }
  return Response.json({ status: ticketStatus(db, id) }, { headers: { "cache-control": "no-store" } });
}
