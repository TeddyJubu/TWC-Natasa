// Server-only: the headshot payment (SYE-86, docs/superpowers/specs/2026-12-07-headshot-payment-design.md). With
// payments on, a member's headshot request is paid first ($PRICE.headshot on Stripe's Checkout, the one-off payments of
// src/features/one-off/) and reaches `headshot_bookings` only once the signed webhook says it is paid; a Business
// member's first session of the New York year is included, with no Checkout. A payment covers one session, rescheduling
// included, until that session is confirmed and its day has passed. An admin refunds it in full, which declines the
// request. With payments off, nothing here runs and a request is `requested` at once, as before.
import { randomUUID } from "node:crypto";
import { logAudit } from "@/server/audit-log";
import { appUrl } from "@/server/config";
import { tx, type DB } from "@/server/db";
import { requireAdmin, requireMember } from "@/server/guard";
import type { Ctx } from "@/server/context.server";
import { notify, notifyAdmins, oneLine } from "@/server/notify";
import { HttpError } from "@/server/request";
import { paymentsEnabled, stripeConfig } from "@/server/stripe.server";
import { bad, isObject, str } from "@/server/validate";
import { POLICY } from "@/features/billing/plans";
import { formatCents } from "@/features/cal/types";
import { LIMITS, PRICE, benefitsOf } from "@/features/membership/plans";
import { CHECKOUT_MS, markPaid, openCheckout, queueRefund, type OneOffRow, type Purpose } from "@/features/one-off/one-off.server";
import { tellHeadshotRequest } from "@/features/notifications/tell.server";

type Env = Record<string, string | undefined>;

/** What her request asks for: kept on the payment row (`context`) until it is paid. */
export type HeadshotFields = { preferred_date: string; preferred_time: string; notes: string };
type BookingRow = HeadshotFields & { id: string; user_id: string; status: "requested" | "confirmed" | "declined"; payment_id: string | null; included_year: string | null };

/** The headshot's price in cents, the server's, from the one price list. */
export const HEADSHOT_CENTS = PRICE.headshot * 100;

const refused = (message: string, status: number, code: string) => new HttpError(message, status, code);

/** The day in New York, as YYYY-MM-DD. */
export const nyDay = (at: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

/** Her request's fields, checked as the booking always checked them. */
export function headshotFields(input: unknown): HeadshotFields {
  if (!isObject(input)) throw bad("booking");
  const date = str(input.preferred_date, "date", 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw bad("date");
  return { preferred_date: date, preferred_time: str(input.preferred_time, "time", 40), notes: str(input.notes ?? "", "notes").slice(0, 300) };
}

const bookingOf = (db: DB, userId: string) => db.prepare("select * from headshot_bookings where user_id = ?").get(userId) as BookingRow | undefined;
/**
 * A payment that stands: fulfilled, or one Stripe's dashboard tried to refund and Stripe failed, whose money is still the
 * club's (its request was never declined; the admins were told). A refund of ours that failed was declined when it was asked.
 */
const STANDING = "(status = 'seated' or (status = 'refund_failed' and refund_reason = 'dashboard'))";
const paymentStands = (db: DB, id: string) => db.prepare(`select 1 from event_tickets where id = ? and ${STANDING}`).get(id) !== undefined;

/**
 * Whether her current booking already covers a change: a session paid (and not refunded), included, or asked for
 * before payments, until it was confirmed and its day has passed. A free one (included, or from before payments) that
 * an admin declined covers nothing: asking again is a new request.
 */
function covered(db: DB, b: BookingRow | undefined, now: number): boolean {
  if (!b) return false;
  if (b.status === "confirmed" && b.preferred_date < nyDay(now)) return false;
  if (b.payment_id === null && b.status === "declined") return false;
  return b.payment_id === null || paymentStands(db, b.payment_id);
}

/**
 * A Member's or Business member's included session (Tiers §2, `LIMITS.headshotRefreshesPerYear`; Member since 2026-12-15): free while none this New York
 * year. An included request an admin declined was never held, so it doesn't count.
 */
function includedLeft(db: DB, userId: string, b: BookingRow | undefined, now: number): boolean {
  const tier = (db.prepare("select tier from profiles where id = ?").get(userId) as { tier: string } | undefined)?.tier;
  const allowed = LIMITS.headshotRefreshesPerYear[benefitsOf(tier)];
  if (allowed <= 0) return false;
  const year = nyDay(now).slice(0, 4);
  const paid = (db.prepare(`select paid_at from event_tickets where purpose = 'headshot' and subject = ? and ${STANDING} and paid_at is not null`).all(userId) as { paid_at: number }[])
    .filter((r) => nyDay(r.paid_at).slice(0, 4) === year).length;
  const included = b?.included_year === year && !(b.payment_id === null && b.status === "declined");
  return paid + (included ? 1 : 0) < allowed;
}

/**
 * What her next request costs: `cents` to pay, or null when it needs no payment (payments off, covered or included);
 * and `confirming`, whether a payment page of hers is still open, which the card waits on only when Stripe sent her
 * back paid. `kept`: her request was declined and what she paid for it stands.
 */
export function headshotTerms({ db, actor }: Ctx, env: Env = process.env, now = Date.now()): { cents: number | null; confirming: boolean; kept?: true } {
  const me = requireMember(db, actor);
  if (!paymentsEnabled(env)) return { cents: null, confirming: false };
  const b = bookingOf(db, me.id);
  const confirming = db.prepare("select 1 from event_tickets where purpose = 'headshot' and subject = ? and (status = 'paid' or (status = 'open' and checkout_session_id is not null and expires_at > ?))").get(me.id, now) !== undefined;
  return { cents: covered(db, b, now) || includedLeft(db, me.id, b, now) ? null : HEADSHOT_CENTS, confirming, ...(b?.status === "declined" && paymentKept(db, b.id) ? { kept: true as const } : {}) };
}

function writeBooking(db: DB, userId: string, f: HeadshotFields, set: { payment_id?: string | null; included_year?: string }) {
  db.prepare(`insert into headshot_bookings (user_id, preferred_date, preferred_time, notes, status, payment_id, included_year) values (?, ?, ?, ?, 'requested', ?, ?)
     on conflict (user_id) do update set preferred_date = excluded.preferred_date, preferred_time = excluded.preferred_time, notes = excluded.notes, status = 'requested'
     ${"payment_id" in set ? ", payment_id = excluded.payment_id" : ""}${set.included_year ? ", included_year = excluded.included_year" : ""}`)
    .run(userId, f.preferred_date, f.preferred_time, f.notes, set.payment_id ?? null, set.included_year ?? null);
  tellHeadshotRequest(db, userId);
}

/**
 * Writes her request now when her booking covers it or her included Business session is left (logged
 * `headshot.included`); false when it must be paid first.
 */
export function bookIfCovered(db: DB, userId: string, f: HeadshotFields, now = Date.now()): boolean {
  return tx(db, () => {
    const b = bookingOf(db, userId);
    if (covered(db, b, now)) {
      writeBooking(db, userId, f, {});
      return true;
    }
    if (!includedLeft(db, userId, b, now)) return false;
    writeBooking(db, userId, f, { payment_id: null, included_year: nyDay(now).slice(0, 4) });
    logAudit(db, { actor: userId, kind: "headshot.included", subject: { type: "member", id: userId }, detail: { booking: bookingOf(db, userId)!.id } });
    return true;
  });
}

/**
 * Her request when it must be paid: a payment row (`open`, her fields in `context`) and Stripe's page for it. An open
 * page of hers is given back, with the fields she sends now. Refused when her booking covers it (nothing to pay).
 */
export async function openHeadshotCheckout(db: DB, userId: string, f: HeadshotFields, env: Env = process.env, now = Date.now()): Promise<{ url: string }> {
  if (!stripeConfig(env)) throw refused("Payments aren't set up.", 503, "UNAVAILABLE");
  const step = tx(db, () => {
    const b = bookingOf(db, userId);
    if (covered(db, b, now) || includedLeft(db, userId, b, now)) throw refused("This request needs no payment. Please reload the page.", 409, "NOT_DUE");
    db.prepare("update event_tickets set status = 'expired' where purpose = 'headshot' and subject = ? and status = 'open' and expires_at <= ?").run(userId, now);
    if (db.prepare("select 1 from event_tickets where purpose = 'headshot' and subject = ? and status = 'paid'").get(userId)) {
      throw refused("Your payment is being confirmed. Your request appears here in a moment.", 409, "IN_CHECKOUT");
    }
    const held = db.prepare("select id, checkout_url from event_tickets where purpose = 'headshot' and subject = ? and status = 'open'").get(userId) as { id: string; checkout_url: string | null } | undefined;
    if (held?.checkout_url) {
      db.prepare("update event_tickets set context = ? where id = ?").run(JSON.stringify(f), held.id);
      return { url: held.checkout_url, id: "", email: "" };
    }
    if (held) throw refused("Your payment page is opening in another tab. Please try again in a minute.", 409, "IN_CHECKOUT");
    const me = db.prepare(`select u.email, coalesce(nullif(p.full_name, ''), u.name) as name from "user" u left join profiles p on p.id = u.id where u.id = ?`).get(userId) as { email: string; name: string };
    const id = randomUUID();
    const email = me.email.trim().toLowerCase();
    db.prepare(`insert into event_tickets (id, purpose, subject, context, event_uid, user_id, email, name, kind, cents, status, created_at, expires_at)
      values (?, 'headshot', ?, ?, ?, ?, ?, ?, 'member', ?, 'open', ?, ?)`)
      .run(id, userId, JSON.stringify(f), `headshot:${id}`, userId, email, oneLine(me.name || "Member").slice(0, 200), HEADSHOT_CENTS, now, now + CHECKOUT_MS);
    return { url: null, id, email };
  });
  if (step.url) return { url: step.url };
  // Back from a payment, the card waits for the webhook (`#headshot-paid`); back from a cancel, she can send it again.
  const back = `${appUrl(env)}/account#headshot`;
  return { url: await openCheckout(db, { id: step.id, purpose: "headshot", cents: HEADSHOT_CENTS, email: step.email, product: "Headshot session", success: `${back}-paid`, cancel: back }, env, now) };
}

// ---- The headshot as a one-off payment ----

const fieldsOf = (row: OneOffRow): HeadshotFields | null => {
  try {
    const f = JSON.parse(row.context ?? "null") as Partial<HeadshotFields> | null;
    return f && typeof f.preferred_date === "string" && typeof f.preferred_time === "string"
      ? { preferred_date: f.preferred_date, preferred_time: f.preferred_time, notes: typeof f.notes === "string" ? f.notes : "" } : null;
  } catch {
    return null;
  }
};
const longDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Paid: her request is written now, in the webhook's transaction, unless it can't be (erased) or is already covered. */
function paid(db: DB, row: OneOffRow, intent: string, now: number) {
  const userId = row.user_id ?? null;
  const f = fieldsOf(row);
  const b = userId ? bookingOf(db, userId) : undefined;
  if (!userId || !f || covered(db, b, now)) {
    queueRefund(db, row, userId && f ? "duplicate" : "seat_failed", now, { intent, from: ["open", "expired"], code: userId ? undefined : "erased" });
    logAudit(db, { actor: null, kind: "headshot.duplicate", subject: userId ? { type: "member", id: userId } : undefined, detail: { payment: row.id, cents: row.cents } });
    return;
  }
  markPaid(db, row, intent, now, "seated");
  writeBooking(db, userId, f, { payment_id: row.id });
  logAudit(db, { actor: null, kind: "headshot.paid", subject: { type: "member", id: userId }, detail: { payment: row.id, cents: row.cents } });
  if (!row.email) return;
  notify(db, {
    kind: "headshot.requested", to: row.email, topic: `headshot:${row.id}`,
    subject: "Your headshot request is in",
    text: [
      `We have your request for a headshot session on ${longDay(f.preferred_date)} (${oneLine(f.preferred_time)}).`,
      `Paid: ${formatCents(row.cents)}. Stripe sends your receipt.`,
      "",
      `We'll confirm the time on your account: ${appUrl()}/account#headshot`,
      "Changing the date keeps your payment.",
      `Questions? Write to ${POLICY.cancelAddress}.`,
    ].join("\n"),
  }, now);
}

function unmatched(db: DB, { id, session, cents, subject }: { id: string; session: string; cents: number | null; subject: string | null }) {
  logAudit(db, { actor: null, kind: "headshot.unmatched", subject: subject ? { type: "member", id: subject } : undefined, detail: { payment: id, session, cents } });
  notifyAdmins(db, {
    kind: "admin.money",
    subject: "A headshot payment didn't match its request",
    text: `Stripe says Checkout ${session} was paid${cents === null ? "" : ` (${formatCents(cents)})`}, but it doesn't match headshot payment ${id}. Check it in Stripe's dashboard and refund it there if it shouldn't stand.`,
  });
}

const refundTry = (row: OneOffRow): number => {
  try {
    const n = (JSON.parse(row.context ?? "null") as { refund_try?: unknown } | null)?.refund_try;
    return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
};

const reasonOf = (row: OneOffRow): string => {
  try {
    const r = (JSON.parse(row.context ?? "null") as { reason?: unknown } | null)?.reason;
    return typeof r === "string" ? r.replace(/[.\s]+$/, "") : "";
  } catch {
    return "";
  }
};

function refunded(db: DB, row: OneOffRow, now: number) {
  // Refunded in Stripe's dashboard, now confirmed: her request is declined, as an admin's refund declines it.
  if (row.refund_reason === "dashboard") db.prepare("update headshot_bookings set status = 'declined' where payment_id = ?").run(row.id);
  logAudit(db, { actor: null, kind: "headshot.refunded", subject: row.subject ? { type: "member", id: row.subject } : undefined, detail: { payment: row.id, cents: row.cents, reason: row.refund_reason } });
  if (!row.email) return;
  notify(db, {
    kind: "headshot.refunded", to: row.email, topic: `headshot:${row.id}`,
    subject: "Your headshot payment is refunded",
    text: [
      `We refunded your ${formatCents(row.cents)} headshot payment in full${reasonOf(row) ? `: ${reasonOf(row)}` : ""}.`,
      "It reaches your card within 5–10 days.",
      "",
      `Questions? Write to ${POLICY.cancelAddress}.`,
    ].join("\n"),
  }, now);
}

function refundFailed(db: DB, row: OneOffRow, code: string) {
  logAudit(db, { actor: null, kind: "headshot.refund_failed", subject: row.subject ? { type: "member", id: row.subject } : undefined, detail: { payment: row.id, cents: row.cents, code } });
  // Paid for again since: Refund session on her request would now give back the newer payment, so this one is Stripe's to finish.
  const asked = db.prepare("select 1 from headshot_bookings where payment_id = ?").get(row.id) !== undefined;
  const newer = !asked && db.prepare("select 1 from headshot_bookings where user_id = ? and payment_id is not null").get(row.subject) !== undefined;
  notifyAdmins(db, {
    kind: "admin.money",
    subject: "A headshot refund didn't go through",
    text: `A ${formatCents(row.cents)} headshot payment couldn't be refunded (${code}). ${asked
      ? "Press Refund session on the request to try again, or refund it in Stripe's dashboard."
      : `${newer ? "She has asked for another session since, so refund" : "Refund"} this one in Stripe's dashboard${row.payment_intent_id ? ` (payment ${row.payment_intent_id})` : ""}.${newer ? " Refund session on her request is for the newer payment." : ""}`}`,
  });
}

/** Refunded in Stripe's dashboard: her request stands until the worker has Stripe's word that the refund went through. */
function refundQueuedElsewhere(db: DB, row: OneOffRow, reason: string | null) {
  logAudit(db, { actor: null, kind: "headshot.refund_queued", subject: row.subject ? { type: "member", id: row.subject } : undefined, detail: { payment: row.id, cents: row.cents, reason } });
}

function partlyRefunded(db: DB, row: OneOffRow, refunded: number) {
  logAudit(db, { actor: null, kind: "headshot.partly_refunded", subject: row.subject ? { type: "member", id: row.subject } : undefined, detail: { payment: row.id, cents: row.cents, refunded } });
}

export const headshotPurpose: Purpose = { paid, unmatched, refunded, refundFailed, refundQueuedElsewhere, partlyRefunded };

// ---- The admin's side ----

/** Whether this request was paid for and the payment stands: another day costs nothing more. */
export const paymentKept = (db: DB, bookingId: string): boolean =>
  db.prepare(`select 1 from event_tickets where id = (select payment_id from headshot_bookings where id = ?) and ${STANDING}`).get(bookingId) !== undefined;

/** Whether an admin may confirm this request: never one whose payment isn't standing, while payments are on. */
export function confirmable(db: DB, bookingId: string, env: Env = process.env): boolean {
  if (!paymentsEnabled(env)) return true;
  const b = db.prepare("select payment_id from headshot_bookings where id = ?").get(bookingId) as { payment_id: string | null } | undefined;
  return !b?.payment_id || paymentStands(db, b.payment_id);
}

/**
 * Refund session (an admin, `requireAdmin`, with the reason her email gives): her payment refunded in full by the
 * worker and her request declined, in one transaction. A second click while it is under way changes nothing; one after a failed refund tries again.
 */
export function refundHeadshot({ db, actor }: Ctx, input: unknown, env: Env = process.env, now = Date.now()): void {
  const admin = requireAdmin(db, actor);
  if (!paymentsEnabled(env)) throw refused("Not found", 404, "NOT_FOUND");
  if (!isObject(input) || input.confirm !== true) throw refused("Confirm the refund first.", 400, "BAD_REQUEST");
  const id = str(input.id, "booking", 64);
  const payment = str(input.payment, "payment", 64);
  const reason = oneLine(str(input.reason, "reason", 300));
  if (!reason) throw refused("Please give the reason she'll read.", 400, "BAD_REQUEST");
  tx(db, () => {
    const b = db.prepare("select user_id, payment_id from headshot_bookings where id = ?").get(id) as { user_id: string; payment_id: string | null } | undefined;
    if (!b) throw refused("We couldn’t find that headshot request. It may have been removed; reload the page.", 404, "NOT_FOUND");
    // The session the admin was looking at: a request she has since replaced with a new paid one is not refunded by it.
    if (b.payment_id !== payment) throw refused("This request has changed since you opened it. Reload the page.", 409, "STALE");
    const row = b.payment_id ? db.prepare("select * from event_tickets where id = ?").get(b.payment_id) as OneOffRow | undefined : undefined;
    if (!row || !["seated", "refunding", "refund_failed"].includes(row.status)) throw refused("This request has no payment to refund.", 409, "NOT_PAID");
    if (row.status === "refunding") return;
    if (!queueRefund(db, row, "admin", now, { from: ["seated", "refund_failed"] })) return;
    // A retry after a refund Stripe failed is a new refund at Stripe (its own key, `refund_try`); its tries in the worker keep that key.
    db.prepare("update event_tickets set context = json_set(coalesce(context, '{}'), '$.reason', ?, '$.refund_try', ?) where id = ?")
      .run(reason, row.status === "refund_failed" ? refundTry(row) + 1 : refundTry(row), row.id);
    db.prepare("update headshot_bookings set status = 'declined' where id = ?").run(id);
    logAudit(db, { actor: admin.id, kind: "headshot.refund_asked", subject: { type: "member", id: b.user_id }, detail: { payment: row.id, cents: row.cents - row.refunded_cents } });
  });
}
