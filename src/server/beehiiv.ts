// Server-only: the one way anyone reaches the Beehiiv newsletter list (FIX-IN-REBUILD CRM-182, OPS-450/520/521).
// Applications and the site newsletter form call queueSubscription(), which:
//   1. needs an explicit `consent === true` from the caller (null, "yes", 1, a missing answer: all no);
//   2. never sends an address that is already in `newsletter_subscribers` — the imported Beehiiv list (consent null:
//      "never recorded here") and every earlier opt-in are already on the list or were unsubscribed on purpose, so a
//      replayed row or a restored backup can't re-subscribe anyone (OPS-521);
//   3. asks Beehiiv NOT to reactivate (the old sync's `reactivate_existing: true` re-subscribed people who had left);
//   4. stores the subscribe as an outbox row (kind 'newsletter', migration 0040; audit A-06, task M-7a) in the
//      caller's transaction, so the request answers before Beehiiv is called; the outbox worker sends it through
//      sendSubscription() with its retries, and releases the claim if it fails for good.
// Env names: BEEHIIV_API_KEY, BEEHIIV_PUBLICATION_ID. Without them nothing is queued and nothing is recorded; they are
// read again at send time, so the key is never stored in the outbox.
import { tx, type DB } from "./db";
import type { EmailResult } from "./email";
import { enqueueSubscription } from "./outbox";

export type Optin = {
  email: string;
  name?: string;
  /** Must be exactly `true`: the person ticked the box. */
  consent: unknown;
  /** Beehiiv's utm fields, e.g. { source: "nbwc.site", medium: "membership", campaign: "membership-optin" }. */
  utm: { source: string; medium: string; campaign: string };
  /** Add to the list without Beehiiv's confirmation or welcome email: only for a backfill of consent already given. */
  quiet?: boolean;
};
/** What an outbox row of kind 'newsletter' asks Beehiiv: no key, no name. */
export type SubscriptionRequest = { utm: Optin["utm"]; quiet: boolean };
export type QueueResult =
  | { queued: true }
  | { queued: false; reason: "no-consent" | "invalid-email" | "already-known" | "not-configured" };

const env = (name: string) => process.env[name] || undefined;
const KEY = /^[\x20-\x7e]{8,512}$/;
const PUBLICATION = /^[A-Za-z0-9_-]{1,80}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const settings = () => {
  const key = env("BEEHIIV_API_KEY");
  const publication = env("BEEHIIV_PUBLICATION_ID");
  return key && KEY.test(key) && publication && PUBLICATION.test(publication) ? { key, publication } : null;
};

/** Whether this server can reach Beehiiv at all. */
export const beehiivConfigured = () => settings() !== null;

/**
 * Queues `email` for Beehiiv only with explicit consent and only once: the address is claimed in SQLite (the unique
 * email makes two racing opt-ins one) and its subscribe stored in the outbox, both in the caller's transaction. Fixed
 * reason codes only.
 */
export function queueSubscription(db: DB, { email, name = "", consent, utm, quiet = false }: Optin): QueueResult {
  if (consent !== true) return { queued: false, reason: "no-consent" };
  const address = email.trim().toLowerCase();
  if (address.length > 254 || !EMAIL.test(address)) return { queued: false, reason: "invalid-email" };
  if (!settings()) return { queued: false, reason: "not-configured" };
  // The claim and its row commit together (the caller's transaction when there is one), so no claim is left without a send.
  return tx(db, (): QueueResult => claimAndQueue(db, address, name, { utm, quiet }));
}

function claimAndQueue(db: DB, address: string, name: string, { utm, quiet }: SubscriptionRequest): QueueResult {
  const claimed = db.prepare("insert into newsletter_subscribers (email, full_name, source, consent) values (?, ?, 'website', 1) on conflict(email) do nothing")
    .run(address, name.trim().slice(0, 120)).changes;
  if (!claimed) return { queued: false, reason: "already-known" };
  try {
    enqueueSubscription(db, address, { utm, quiet });
  } catch (error) {
    db.prepare("delete from newsletter_subscribers where email = ? and legacy_id is null").run(address);
    throw error;
  }
  return { queued: true };
}

/**
 * The outbox worker's send for an 'unsubscribe' row (task M-8b): deletes the address's subscription at Beehiiv, so
 * nothing of hers stays on the list (owner's answer to question 36). Done when Beehiiv has none, whether it just
 * deleted it or never had it (404). No key or upstream text is ever returned or logged.
 */
export async function sendUnsubscribe(address: string): Promise<EmailResult> {
  const config = settings();
  if (!config) return { sent: false, reason: "not-configured" };
  const base = `https://api.beehiiv.com/v2/publications/${config.publication}/subscriptions`;
  const headers = { Authorization: `Bearer ${config.key}` };
  try {
    const found = await fetch(`${base}/by_email/${encodeURIComponent(address)}`, { headers, signal: AbortSignal.timeout(8_000) });
    if (found.status === 404) return { sent: true };
    if (!found.ok) return { sent: false, reason: "send-failed" };
    const id = ((await found.json()) as { data?: { id?: unknown } }).data?.id;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) return { sent: false, reason: "send-failed" };
    const gone = await fetch(`${base}/${id}`, { method: "DELETE", headers, signal: AbortSignal.timeout(8_000) });
    return gone.ok || gone.status === 404 ? { sent: true } : { sent: false, reason: "send-failed" };
  } catch {
    return { sent: false, reason: "send-failed" };
  }
}

/** The outbox worker's send for a 'newsletter' row. No key or upstream text is ever returned or logged. */
export async function sendSubscription(address: string, { utm, quiet }: SubscriptionRequest): Promise<EmailResult> {
  const config = settings();
  if (!config) return { sent: false, reason: "not-configured" };
  try {
    const response = await fetch(`https://api.beehiiv.com/v2/publications/${config.publication}/subscriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: address, reactivate_existing: false, send_welcome_email: !quiet, double_opt_override: quiet ? "off" : "on",
        utm_source: utm.source, utm_medium: utm.medium, utm_campaign: utm.campaign,
      }),
      signal: AbortSignal.timeout(8_000),
    });
    return response.ok ? { sent: true } : { sent: false, reason: "send-failed" };
  } catch {
    return { sent: false, reason: "send-failed" };
  }
}
