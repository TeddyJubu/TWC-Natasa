// Server-only: membership applications. Anyone may apply (0001 "Anyone applies"): anonymously (unlinked) or
// signed in (linked to herself). Applicants can't arrive pre-reviewed or link to someone else.
import { assertFormOpen } from "@/features/forms-state/forms-state.server";
import { conName } from "@/features/directory/constellations";
import { conOfApplication } from "@/features/directory/people";
import { queueSubscription } from "@/server/beehiiv";
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { appUrl, signupUrl } from "@/server/email";
import { confirmFooter, confirmSubmitter, firstName, notifyAdmins, oneLine } from "@/server/notify";
import { AccessError } from "@/server/guard";
import { bad, isObject } from "@/server/validate";
import { checkApplication, type ApplicationInput } from "./schema";
import { checkSize, clientIp, HttpError, rateLimit, respond } from "@/server/request";
import { paymentsEnabled } from "@/server/stripe.server";
import { payPath, payToken } from "@/features/billing/pay-link.server";
import { accountOf, periodOffers } from "@/features/billing/price.server";
import { paysAlready } from "@/features/billing/setup.server";
import { isAppliedPlan, planName } from "@/features/membership/plans";

export type Applicant = { email: string; fullName: string };

export type Stored = Applicant & { neighborhood: string; answers: Record<string, unknown>; id?: string };

/** The form's key for one draft (`crypto.randomUUID()`); anything else in the header is refused. */
const IDEMPOTENCY_KEY = /^[A-Za-z0-9-]{16,64}$/;

/** The Idempotency-Key header: undefined when absent (a page from before migration 0033), else checked. */
export function idempotencyKey(headers: Headers): string | undefined {
  const key = headers.get("idempotency-key");
  if (key === null) return undefined;
  if (!IDEMPOTENCY_KEY.test(key)) throw new HttpError("Invalid idempotency key.", 400);
  return key;
}

/** Has a send with this key been stored? */
const replayed = (db: DB, key: string | undefined) =>
  key !== undefined && db.prepare("select 1 from applications where idempotency_key = ?").get(key) !== undefined;

/**
 * Stores the application; returns what was stored so the caller can act on it (the newsletter opt-in and admin alert),
 * or null for a filled honeypot, which is thanked like anyone and stores nothing, and for a replay: a send whose
 * `key` is already stored (audit A-26) is answered as the first one was and stores and sends nothing, whatever its
 * body now says, so a retry after an answer that never arrived can't make a second application. The form mints a new
 * key when her address, plan or area changes, so a send after switching is another application. The form's own check
 * (checkApplication) decides what is stored: its first problem is the 400's message.
 */
export function submitApplication({ db, actor }: Ctx, input: unknown, key?: string): Stored | null {
  if (replayed(db, key)) return null;
  assertFormOpen(db, "application");
  // Before the check: a bot that fills the hidden field learns nothing from a refusal either.
  if (isObject(input) && typeof input.honeypot === "string" && input.honeypot !== "") return null;
  let checked: ApplicationInput;
  try {
    checked = checkApplication(input);
  } catch (error) {
    throw new AccessError((error as Error).message, 400);
  }
  const { email, fullName, neighborhood, answers } = checked;
  const stored = db.prepare(`insert into applications (email, full_name, neighborhood, answers, user_id, idempotency_key)
    values (?, ?, ?, ?, ?, ?) on conflict (idempotency_key) do nothing returning id`).get(
    email, fullName, neighborhood, JSON.stringify(answers), actor?.id ?? null, key ?? null,
  ) as { id: string } | undefined;
  if (!stored) return null;
  return { id: stored.id, email, fullName, neighborhood, answers: answers as unknown as Record<string, unknown> };
}

/** A short answer as a fact line, or undefined when it is blank or not text. */
const fact = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? oneLine(value) : undefined);

/**
 * Queues a mail telling every admin a new application is waiting: who applied, the facts to understand her at a
 * glance (constellation, neighborhood, plan, email, role, business, industry) and where to read the rest. Never a
 * dump of her answers (OPS-384 retired the legacy-key dump). The constellation heads the mail in its colour and name, and the
 * `application-alert:<id>` topic lets account erasure and application removal drop every admin's outbox copy. Never
 * throws: the row is already stored.
 */
export function alertApplication(db: DB, { id, fullName, email, neighborhood, answers }: Stored): void {
  const con = conOfApplication(answers.area, neighborhood);
  const plan = isAppliedPlan(answers.plan) ? planName(answers.plan) : undefined;
  const industry = Array.isArray(answers.industry) ? answers.industry.filter((v): v is string => typeof v === "string" && !!v.trim()).join(", ") : undefined;
  const facts = [
    `Email: ${oneLine(email)}`,
    ...(con ? [`Constellation: ${conName(con)}`] : []),
    `Neighborhood: ${oneLine(neighborhood)}`,
    ...(plan ? [`Plan: ${plan}`] : []),
    ...(fact(answers.role) ? [`Role: ${fact(answers.role)}`] : []),
    ...(fact(answers.business) ? [`Business: ${fact(answers.business)}`] : []),
    ...(industry ? [`Industry: ${oneLine(industry)}`] : []),
  ];
  const text = [`${oneLine(fullName)} has sent a membership application.`, "", ...facts, "",
    `Read it in the Applications card: ${appUrl()}/admin/applications`].join("\n");
  if (!notifyAdmins(db, {
    kind: "admin.application",
    subject: oneLine(`New application: ${fullName}`),
    text,
    ...(id ? { topic: `application-alert:${id}` } : {}),
    ...(con ? { constellation: con } : {}),
  })) console.warn("[application] stored, but no admin alert was queued");
}

/**
 * Queues a short thank-you to the applicant after a successful store, with what happens next (the same true facts as
 * /join/thanks: no review time, price or payment) and the Create account link. No admin links. Never throws: the row is
 * already stored.
 */
export function confirmApplication(db: DB, { email, fullName }: Stored, pay?: string, offers: string[] = [], signedIn = false): void {
  const hi = firstName(fullName);
  const text = [
    `Hi ${hi},`, "",
    "Thank you for applying to The Women's Collective. We've received your application.", "",
    "What happens next:",
    "1. The collective reads every application and replies by email.",
    "2. Once you're approved, we send a welcome email, and your member card, events and the members' directory open to you.",
    // Sent from her account: the application is that account's already, whatever address she typed on it.
    ...(signedIn ? ["3. This application is linked to the account you sent it from. You can see where it stands there:", `${appUrl()}/account`, ""]
      : ["3. You can create your login now, with this email address:", signupUrl(), ""]),
    // Membership payments (slice B3): step 5's link, for a card not saved yet. Nothing is charged until she is approved.
    ...(pay ? ["Finish your payment details: save your card for your plan. " + (offers.length ? "Nothing is charged until you're approved." : "Your first payment is taken when you're approved."), `${appUrl()}${pay}`, ""] : []),
    // What she would actually pay, where it differs from the list price (the founding free year).
    ...(pay && offers.length ? ["What you'll pay:", ...offers, ""] : []),
    confirmFooter("membership application"),
  ].join("\n");
  // The login is her one action unless a payment link follows it; then neither is the button.
  confirmSubmitter(db, { kind: "application.received", to: email, subject: "We got your application", text, ...(pay ? {} : { button: signedIn ? "Open your account" : "Create your login" }) }, "[application]");
}

/**
 * Did she explicitly opt in to email? Both must hold (OPS-118/357, CRM-182): she asked for the newsletter AND ticked the
 * email-consent box. The form's shape is { newsletter: { subscribe: true, emailConsent: true } }; imported legacy
 * answers use `newsletter: "yes"` + `email_subscription_consent: "yes"`. Anything else — "no", missing, half — is no.
 */
export function newsletterConsent(answers: Record<string, unknown>): boolean {
  const n = answers.newsletter;
  if (isObject(n)) return n.subscribe === true && n.emailConsent === true;
  return n === "yes" && answers.email_subscription_consent === "yes";
}

/** After the application is stored: the opt-in is queued for Beehiiv only with consent. A failure never touches the application. */
export function optInApplicant(db: DB, { email, fullName, answers }: Stored, quiet = false): void {
  try {
    queueSubscription(db, {
      email, name: fullName, consent: newsletterConsent(answers), quiet, utm: { source: "nbwc.site", medium: "membership", campaign: "membership-optin" },
    });
  } catch {
    console.warn("[newsletter] application stored, but the newsletter opt-in was not queued");
  }
}

/**
 * Site applications (never imported ones) that opted in but whose address is not in `newsletter_subscribers`: the
 * opt-ins that went nowhere while the Beehiiv keys were missing. Oldest first, one per address. Read-only; the
 * backfill script queues them through optInApplicant() (quiet: no Beehiiv confirmation), so consent and the
 * already-known check still apply.
 */
export function missedOptIns(db: DB): Stored[] {
  const rows = db.prepare(`select email, full_name, neighborhood, answers from applications
    where json_extract(answers, '$.legacy') is null
      and lower(email) not in (select lower(email) from newsletter_subscribers)
    order by created_at, rowid`).all() as { email: string; full_name: string; neighborhood: string; answers: string }[];
  const seen = new Set<string>();
  return rows.flatMap(({ email, full_name, neighborhood, answers }) => {
    const parsed = JSON.parse(answers) as Record<string, unknown>;
    const key = email.trim().toLowerCase();
    if (!newsletterConsent(parsed) || seen.has(key)) return [];
    seen.add(key);
    return [{ email, fullName: full_name, neighborhood, answers: parsed }];
  });
}

/** The signed-in applicant's name and email for prefilling /join; null when signed out. */
export function applicant({ db, actor }: Ctx): Applicant | null {
  if (!actor) return null;
  const row = db.prepare(`select u.email, u.name, p.full_name from "user" u left join profiles p on p.id = u.id where u.id = ?`)
    .get(actor.id) as { email: string; name: string; full_name: string | null } | undefined;
  if (!row) return null;
  return { email: row.email, fullName: (row.name.trim() || row.full_name || "").trim() };
}

/** 5 applications per client IP per 10 minutes. */
const allow = rateLimit(5, 10 * 60 * 1000);

/**
 * POST /api/applications (JSON, ≤ 64 KB): size and the per-IP limit are checked before the body is read. The
 * Idempotency-Key header makes a repeat of one send a replay (`submitApplication`), answered before the limit counts
 * it, so a retry of a stored send never meets a 429 that says it failed.
 */
export function submitApplicationRequest(c: Ctx, request: Request): Promise<Response> {
  return respond(async () => {
    checkSize(request, 64 * 1024);
    const key = idempotencyKey(request.headers);
    if (replayed(c.db, key)) return firstAnswer(c, key!);
    if (!allow(clientIp(request.headers))) throw new HttpError("Too many applications from here. Please try again later.", 429);
    let input: unknown;
    try {
      input = await request.json();
    } catch {
      throw bad("application");
    }
    // The application and its mails are one transaction: the request answers once they are stored, before any send.
    return tx(c.db, () => {
      const stored = submitApplication(c, input, key);
      // A concurrent retry that lost the insert is answered as the first send was.
      if (!stored) return key && replayed(c.db, key) ? firstAnswer(c, key) : undefined;
      const row = c.db.prepare("select id, answers, user_id, created_at from applications where id = ?").get(stored.id!) as Sent;
      optInApplicant(c.db, stored);
      alertApplication(c.db, stored);
      confirmApplication(c.db, stored, payLinkFor(c.db, row), payOffers(c.db, row), row.user_id !== null);
      return payAnswer(c, row);
    });
  });
}

type Sent = { id: string; answers: string; user_id: string | null; created_at: string };

/**
 * Step 5's link (membership payments slice B3): for a paid plan while PAYMENTS_ENABLED, valid 30 days from the
 * application, so every copy of it (the answer, a replay's, the email's) is the same link. Nothing otherwise.
 */
/** "Yearly: Free until January 1, 2028, then $145 a year", for each period of her plan where her price differs. */
function payOffers(db: DB, row: Sent): string[] {
  const plan = (JSON.parse(row.answers) as Record<string, unknown>).plan;
  if (!paymentsEnabled() || !isAppliedPlan(plan)) return [];
  const email = (db.prepare("select email from applications where id = ?").get(row.id) as { email: string }).email;
  const offers = periodOffers(db, accountOf(db, row.user_id, email), plan);
  return [["Monthly", offers.month], ["Yearly", offers.year]].flatMap(([period, wording]) => (wording ? [`${period}: ${wording}`] : []));
}

export function payLinkFor(db: DB, row: Sent): string | undefined {
  const plan = (JSON.parse(row.answers) as Record<string, unknown>).plan;
  if (!paymentsEnabled() || !isAppliedPlan(plan)) return undefined;
  // She pays already: step 5 would refuse her card, and Business is one button on her billing page.
  const { email } = db.prepare("select email from applications where id = ?").get(row.id) as { email: string };
  const account = accountOf(db, row.user_id, email);
  return !account || !paysAlready(db, account) ? payPath(payToken(row.id, plan, Date.parse(row.created_at))) : undefined;
}

/**
 * What /join is answered: the link itself only when the application was sent from her signed-in account, so /join goes
 * on to step 5. Signed out, anyone can type any address, so the link goes only to the address applied with (the
 * thank-you email) and the answer says so: a card is never saved on an application by someone who doesn't hold its
 * address or its account. Nothing for a free plan or while payments are off: the 204 it always was.
 */
function payAnswer(c: Ctx, row: Sent): { pay: string } | { emailed: true } | undefined {
  const link = payLinkFor(c.db, row);
  if (!link) return undefined;
  return row.user_id && row.user_id === c.actor?.id ? { pay: link } : { emailed: true };
}
const firstAnswer = (c: Ctx, key: string) =>
  payAnswer(c, c.db.prepare("select id, answers, user_id, created_at from applications where idempotency_key = ?").get(key) as Sent);
