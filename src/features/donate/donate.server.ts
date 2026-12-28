// Server-only: donations (owner's request, 2026-12-21, Notion "Payment Stripe Active 01.01.27"; docs/agents/payments.md). A
// member gives a whole number of dollars on Stripe's Checkout (the one-off payments of src/features/one-off/, purpose
// `donation`), confirmed only by the signed webhook, which thanks her once. It opens only while payments are on and
// not before `DONATIONS_FROM` (the first charge, 1 January 2027); until then nothing is asked of Stripe. No card data is
// stored: a row holds the amount, her account and Stripe's ids, and her name and address only until she is erased.
import { randomUUID } from "node:crypto";
import { logAudit } from "@/server/audit-log";
import { appUrl } from "@/server/config";
import { tx, type DB } from "@/server/db";
import { requireMember } from "@/server/guard";
import type { Ctx } from "@/server/context.server";
import { notify, notifyAdmins, oneLine } from "@/server/notify";
import { HttpError } from "@/server/request";
import { paymentsEnabled, stripeConfig } from "@/server/stripe.server";
import { isObject } from "@/server/validate";
import { DONATION, DONATIONS_FROM, POLICY } from "@/features/billing/plans";
import { AMOUNT_RULE, DONATIONS_OPEN_ON, type DonationState } from "./donate";
import { formatCents } from "@/features/cal/types";
import { CHECKOUT_MS, markPaid, openCheckout, type OneOffRow, type Purpose } from "@/features/one-off/one-off.server";

type Env = Record<string, string | undefined>;

export function donationState(env: Env = process.env, now = Date.now()): DonationState {
  if (now < DONATIONS_FROM) return "soon";
  return paymentsEnabled(env) ? "open" : "closed";
}

/** At most this many Checkout pages a member opens in one `CHECKOUT_MS`: a page stays valid that long, and each is a call to Stripe. */
export const PAGES_PER_WINDOW = 5;
/** A page of hers for the same amount is given back while it has at least this long to run. */
const REUSE_MARGIN_MS = 5 * 60_000;

const refused = (message: string, status: number, code: string) => new HttpError(message, status, code);

/** The amount in cents: a whole number of dollars from `DONATION.minDollars` to `DONATION.maxDollars`, anything else refused. */
export function donationCents(input: unknown): number {
  const amount = isObject(input) ? input.amount : undefined;
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < DONATION.minDollars || amount > DONATION.maxDollars) {
    throw refused(AMOUNT_RULE, 400, "INVALID");
  }
  return amount * 100;
}

/** What a member's page needs: whether she may give yet. Members only; a visitor's page never asks. */
export function donationView({ db, actor }: Ctx, env: Env = process.env, now = Date.now()): { state: DonationState } {
  requireMember(db, actor);
  return { state: donationState(env, now) };
}

/**
 * Her gift: a payment row (`open`) and Stripe's page for it. Members only (`requireMember`: approved, or an admin).
 * 404 while payments are off, 409 `NOT_OPEN` while payments are on but the first charge's day hasn't come. An open page
 * of hers for the same amount is given back, so a double click makes one.
 */
export async function donationCheckout({ db, actor }: Ctx, input: unknown, env: Env = process.env, now = Date.now()): Promise<{ url: string }> {
  const me = requireMember(db, actor);
  if (!paymentsEnabled(env)) throw refused("Not found", 404, "NOT_FOUND");
  if (donationState(env, now) !== "open") throw refused(`Donations open on ${DONATIONS_OPEN_ON}.`, 409, "NOT_OPEN");
  const cents = donationCents(input);
  if (!stripeConfig(env)) throw refused("Payments aren't set up.", 503, "UNAVAILABLE");
  const step = tx(db, () => {
    db.prepare("update event_tickets set status = 'expired' where purpose = 'donation' and subject = ? and status = 'open' and expires_at <= ?").run(me.id, now);
    const held = db.prepare("select checkout_url from event_tickets where purpose = 'donation' and subject = ? and status = 'open' and cents = ? and checkout_url is not null and expires_at > ?")
      .get(me.id, cents, now + REUSE_MARGIN_MS) as { checkout_url: string } | undefined;
    if (held) return { url: held.checkout_url, id: "", email: "" };
    // A page Stripe didn't open is no page: a bad minute there never locks her out.
    const recent = (db.prepare("select count(*) as n from event_tickets where purpose = 'donation' and subject = ? and created_at > ? and (checkout_url is not null or status = 'open')").get(me.id, now - CHECKOUT_MS) as { n: number }).n;
    if (recent >= PAGES_PER_WINDOW) throw refused("Too many payment pages are open. Please finish one, or try again in half an hour.", 429, "RATE_LIMITED");
    const who = db.prepare(`select u.email, coalesce(nullif(p.full_name, ''), u.name) as name from "user" u left join profiles p on p.id = u.id where u.id = ?`).get(me.id) as { email: string; name: string };
    const id = randomUUID();
    const email = who.email.trim().toLowerCase();
    db.prepare(`insert into event_tickets (id, purpose, subject, event_uid, user_id, email, name, kind, cents, status, created_at, expires_at)
      values (?, 'donation', ?, ?, ?, ?, ?, 'member', ?, 'open', ?, ?)`)
      .run(id, me.id, `donation:${id}`, me.id, email, oneLine(who.name || "Member").slice(0, 200), cents, now, now + CHECKOUT_MS);
    return { url: null, id, email };
  });
  if (step.url) return { url: step.url };
  // Back from a payment she lands on the thank-you line (`#donate-thanks`, which waits for nothing); from a cancel, on the form.
  const back = `${appUrl(env)}/membership`;
  return { url: await openCheckout(db, { id: step.id, purpose: "donation", cents, email: step.email, product: "Donation to The Women’s Collective", success: `${back}#donate-thanks`, cancel: `${back}#donate` }, env, now) };
}

// ---- The donation as a one-off payment ----

/** The thank-you email: the club's voice, no sign-off, and no tax promise (the club is not known to be a registered nonprofit). */
export function donationThanksMail(cents: number): { subject: string; text: string } {
  return {
    subject: "Thank you for supporting The Women’s Collective",
    text: [
      `Thank you for your ${formatCents(cents)} donation to The Women’s Collective. We’re grateful for your support.`,
      "",
      "Stripe sends your receipt. Donations to the club aren’t tax-deductible.",
      "",
      `Questions? Write to ${POLICY.cancelAddress}.`,
    ].join("\n"),
  };
}

const memberOf = (row: Pick<OneOffRow, "user_id" | "subject">) => {
  const id = row.user_id ?? row.subject;
  return id ? { type: "member", id } : undefined;
};

/** Paid: recorded as given (`seated`, nothing is left to do), one audit row and one thank-you, in the webhook's transaction. */
function paid(db: DB, row: OneOffRow, intent: string, now: number) {
  markPaid(db, row, intent, now, "seated");
  logAudit(db, { actor: null, kind: "donation.received", subject: memberOf(row), detail: { payment: row.id, cents: row.cents } });
  // Erased between her page opening and its payment: the money stands, with no name or address to thank.
  if (!row.email) return;
  notify(db, { kind: "donation.thanks", userId: row.user_id, to: row.email, topic: `donation:${row.id}`, ...donationThanksMail(row.cents) }, now);
}

function unmatched(db: DB, { id, session, cents, subject }: { id: string; session: string; cents: number | null; subject: string | null }) {
  logAudit(db, { actor: null, kind: "donation.unmatched", subject: subject ? { type: "member", id: subject } : undefined, detail: { payment: id, session, cents } });
  notifyAdmins(db, {
    kind: "admin.money",
    subject: "A donation payment didn't match its record",
    text: `Stripe says Checkout ${session} was paid${cents === null ? "" : ` (${formatCents(cents)})`}, but it doesn't match donation ${id}. Check it in Stripe's dashboard and refund it there if it shouldn't stand.`,
  });
}

/** Refunded in Stripe's dashboard and confirmed (there is no refund button here): recorded, and nobody is mailed (Stripe sends its own notice). */
function refunded(db: DB, row: OneOffRow) {
  logAudit(db, { actor: null, kind: "donation.refunded", subject: memberOf(row), detail: { payment: row.id, cents: row.cents, reason: row.refund_reason } });
}

function refundFailed(db: DB, row: OneOffRow, code: string) {
  logAudit(db, { actor: null, kind: "donation.refund_failed", subject: memberOf(row), detail: { payment: row.id, cents: row.cents, code } });
  notifyAdmins(db, {
    kind: "admin.money",
    subject: "A donation refund didn't go through",
    text: `A ${formatCents(row.cents)} donation couldn't be refunded (${code}). Check it in Stripe's dashboard and refund it there again.`,
  });
}

/** Stripe's dashboard refunded it: the gift stands in our books until the worker has Stripe's word that the refund went through. */
function refundQueuedElsewhere(db: DB, row: OneOffRow, reason: string | null) {
  logAudit(db, { actor: null, kind: "donation.refund_queued", subject: memberOf(row), detail: { payment: row.id, cents: row.cents, reason } });
}

function partlyRefunded(db: DB, row: OneOffRow, refunded: number) {
  logAudit(db, { actor: null, kind: "donation.partly_refunded", subject: memberOf(row), detail: { payment: row.id, cents: row.cents, refunded } });
}

export const donationPurpose: Purpose = { paid, unmatched, refunded, refundFailed, refundQueuedElsewhere, partlyRefunded };
