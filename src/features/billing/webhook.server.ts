// Server-only: Stripe's webhook, `POST /api/stripe/webhook` (membership payments slice B2, SYE-57; the design's
// "Webhooks"). The signature is its authentication: checked on the raw body before anything parses it, within Stripe's
// time tolerance, under MEMBERSHIP_STRIPE_WEBHOOK_SECRET. It is in CSRF_EXEMPT (src/start.ts) and open past the PIN
// (pin-open.ts), decided by the Captain on 2026-12-07: Stripe sends no Origin and no cookie, so a cross-site request
// has no session to ride on. Each event is stored once by its id (`billing_events`), so a retry or a duplicate does
// nothing twice; a subscription or invoice event queues a `sync_subscription` job (jobs.server.ts) rather than trusting
// the event's own copy; a saved card (`setup_intent.succeeded`) is recorded from the signed event. It answers 200 once
// that has committed, and 500 on a failure inside, so Stripe retries. Off (PAYMENTS_ENABLED unset), the route answers
// 404.
import { tx, type DB } from "@/server/db";
import { HttpError, checkSize, refusal } from "@/server/request";
import { paymentsEnabled, stripeConfig, verifySignature } from "@/server/stripe.server";
import { enqueueJob } from "./jobs.server";
import { recordSetup } from "./setup.server";

type Env = Record<string, string | undefined>;

/** A Stripe event is a few kilobytes; anything over this is refused before it is read. */
export const WEBHOOK_MAX_BYTES = 1024 * 1024;

/** The events whose subscription is synced from Stripe; every other type is stored and ignored. */
export const SYNCED = new Set([
  "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted",
  "customer.subscription.paused", "customer.subscription.resumed",
  "invoice.paid", "invoice.payment_failed", "invoice.payment_action_required",
]);

type Event = { id: string; type: string; created?: unknown; data: { object: Record<string, unknown> } };

function eventOf(raw: Uint8Array): Event | null {
  let event: unknown;
  try {
    event = JSON.parse(Buffer.from(raw).toString("utf8"));
  } catch {
    return null;
  }
  const e = event as Partial<Event> | null;
  if (!e || typeof e.id !== "string" || !/^evt_[\w]{1,250}$/.test(e.id) || typeof e.type !== "string" || !/^[a-z0-9_.]{1,100}$/.test(e.type)) return null;
  const object = e.data?.object;
  if (!object || typeof object !== "object" || Array.isArray(object)) return null;
  return e as Event;
}

/**
 * The subscription an event is about: the object itself, or an invoice's subscription, where the endpoint's API version
 * puts it (`subscription` before 2025-03-31, `parent.subscription_details.subscription` from then on).
 */
function subscriptionOf({ type, data: { object } }: Event): string | null {
  if (!SYNCED.has(type)) return null;
  const details = (object.parent as { subscription_details?: { subscription?: unknown } } | null | undefined)?.subscription_details;
  const id = type.startsWith("invoice.") ? object.subscription ?? details?.subscription : object.id;
  return typeof id === "string" && /^sub_\w{1,250}$/.test(id) ? id : null;
}

const BAD_SIGNATURE = () => new HttpError("The signature didn't check.", 400, "BAD_SIGNATURE");

export async function stripeWebhook(db: DB, request: Request, env: Env = process.env, now = Date.now()): Promise<Response> {
  if (!paymentsEnabled(env)) return new Response("Not found", { status: 404 });
  const secret = stripeConfig(env)?.webhookSecret;
  if (!secret) return refusal(new HttpError("Payments aren't set up.", 503));
  try {
    checkSize(request, WEBHOOK_MAX_BYTES);
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.byteLength > WEBHOOK_MAX_BYTES) throw new HttpError("That’s too large to send.", 413);
    if (!verifySignature(raw, request.headers.get("stripe-signature"), secret, now)) {
      console.warn("[stripe] webhook refused: bad-signature");
      throw BAD_SIGNATURE();
    }
    const event = eventOf(raw);
    if (!event) throw new HttpError("That isn't a Stripe event.", 400, "INVALID");
    const subscription = subscriptionOf(event);
    const objectId = typeof event.data.object.id === "string" ? event.data.object.id.slice(0, 255) : null;
    tx(db, () => {
      const stored = db.prepare("insert into billing_events (stripe_event_id, type, object_id, received_at) values (?, ?, ?, ?) on conflict do nothing")
        .run(event.id, event.type, objectId, now).changes > 0;
      if (!stored) return;
      // A saved card (step 5): the signed intent names the card and the setup, so it is recorded here, with no call.
      if (event.type === "setup_intent.succeeded") {
        if (recordSetup(db, event.data.object, typeof event.created === "number" ? event.created * 1000 : now, now)) db.prepare("update billing_events set applied_at = ? where stripe_event_id = ?").run(now, event.id);
        return;
      }
      if (!subscription) return;
      // One sync due now per subscription is enough: it reads Stripe's state when it runs, not the event's. One waiting
      // out a retry's pause doesn't count, so the new event is synced without that wait.
      const waiting = db.prepare("select 1 from billing_jobs where kind = 'sync_subscription' and status = 'queued' and next_at <= ? and json_extract(payload, '$.subscription') = ?").get(now, subscription);
      if (!waiting) enqueueJob(db, { kind: "sync_subscription", payload: { subscription }, key: `sync:${event.id}` }, now);
      db.prepare("update billing_events set applied_at = ? where stripe_event_id = ?").run(now, event.id);
    });
    return Response.json({ received: true });
  } catch (error) {
    return refusal(error);
  }
}
