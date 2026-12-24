// Server-only: the two routes of step 5 (membership payments slice B3). Open past the PIN (pin-open.ts), like /join.
import type { DB } from "@/server/db";
import { HttpError, checkSize, clientIp, rateLimit, refusal, respond } from "@/server/request";
import { paymentsEnabled } from "@/server/stripe.server";
import { bad } from "@/server/validate";
import { setupStatus, startSetup } from "./setup.server";

/** 10 Checkout openings per client IP per 10 minutes. */
const allow = rateLimit(10, 10 * 60 * 1000);
/** 400 status checks per client IP per 10 minutes: each return page polls about 40 times, so ten at once fit. */
const allowStatus = rateLimit(400, 10 * 60 * 1000);

/** POST /api/billing/setup (JSON, ≤ 4 KB): `{ t, period }` → `{ url }`, Stripe's Checkout page, which the browser opens. */
export function setupRequest(db: DB, request: Request): Promise<Response> {
  return respond(async () => {
    checkSize(request, 4 * 1024);
    if (!allow(clientIp(request.headers))) throw new HttpError("Too many tries from here. Please try again later.", 429);
    let input: unknown;
    try {
      input = await request.json();
    } catch {
      throw bad("payment request");
    }
    return startSetup(db, input);
  });
}

/** GET /api/billing/setup-status?session=cs_…: `{ status: "saved" | "member" | "pending" | "unknown" }`, never more. */
export function setupStatusRequest(db: DB, request: Request): Response {
  if (!paymentsEnabled()) return new Response("Not found", { status: 404 });
  if (!allowStatus(clientIp(request.headers))) {
    const res = refusal(new HttpError("Too many tries from here. Please try again later.", 429));
    res.headers.set("retry-after", "60");
    return res;
  }
  const status = setupStatus(db, new URL(request.url).searchParams.get("session"));
  return Response.json({ status }, { headers: { "cache-control": "no-store" } });
}
