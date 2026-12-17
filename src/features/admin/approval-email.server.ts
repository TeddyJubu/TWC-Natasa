// Server-only: the approval welcome email, an outbox row under the topic `welcome:<application id>` (audit A-12, task
// M-7b): the worker sends and retries it, and its row is the delivery state the admin reads (decisionMails). Callers
// check the admin first (admin.server.ts approvalEmail).
import { tx, type DB } from "@/server/db";
import { signupUrl } from "@/server/email";
import { notify, type Notice } from "@/server/notify";
import { approvalOffer } from "@/features/billing/price.server";
import { paymentsEnabled } from "@/server/stripe.server";
import { welcomeTopic } from "./mail-topics";

/** Reasons are fixed codes, never upstream text. */
export type ApprovalEmailResult = { queued: true } | { queued: false; reason: "not-approved" };

/**
 * Queues the welcome to the applicant of an approved application. Never for declines: the status must be `approved`
 * now, and her profile's too when the application is linked to one. A welcome still waiting to go is not doubled: asking again while one waits answers queued and adds nothing.
 * Inside an approval's transaction (approveAndWelcome) it joins it, so the approval and its welcome land together.
 */
export function queueApprovalEmail(db: DB, applicationId: string): ApprovalEmailResult {
  return tx(db, (): ApprovalEmailResult => {
    const notice = welcomeNotice(db, applicationId);
    if (!notice) return { queued: false, reason: "not-approved" };
    if (db.prepare("select 1 from outbox where topic = ? and status in ('pending', 'sending')").get(notice.topic)) return { queued: true };
    notify(db, notice);
    return { queued: true };
  });
}

/**
 * The welcome while its email is paused (welcomeEmailPaused): only the notice on her bell, when the application
 * is an account's or an account has its address. Nothing is queued. Joins the approval's transaction as queueApprovalEmail does.
 */
export function ringWelcome(db: DB, applicationId: string): void {
  tx(db, () => {
    const notice = welcomeNotice(db, applicationId);
    if (notice) notify(db, { ...notice, noEmail: true });
  });
}

/** The welcome to an approved application's applicant, or null when she isn't approved. */
function welcomeNotice(db: DB, applicationId: string): (Notice & { topic: string }) | null {
  // Her membership decides too: an older application stays approved when she is declined later, and is no welcome.
  const app = db.prepare(`select a.user_id, a.email, a.full_name, a.status, p.status as member from applications a
    left join profiles p on p.id = a.user_id where a.id = ?`).get(applicationId) as
    | { user_id: string | null; email: string; full_name: string; status: string; member: string | null }
    | undefined;
  if (app?.status !== "approved" || (app.member !== null && app.member !== "approved")) return null;
  // Create account, where she types her address (the link carries none): most approved applicants have no account yet.
  // What her saved card will actually be charged, where it differs from the list price (SYE-98).
  const offer = paymentsEnabled() ? approvalOffer(db, applicationId) : null;
  // Her own account's bell, also when she applied signed in with another address; the email goes to the address she gave.
  return { kind: "decision.welcome", userId: app.user_id, to: app.email, subject: "Welcome to The Women’s Collective", text: welcomeText(app.full_name, signupUrl(), offer), topic: welcomeTopic(applicationId), button: "Sign in" };
}

const welcomeText = (name: string, signIn: string, offer: string | null) => `Dear ${name},

Your application to The Women’s Collective has been approved. Welcome!
${offer ? `\nYour membership: ${offer}.\n` : ""}
Sign in (or create your account with this email address) to set up your member card, see upcoming events and meet other members:
${signIn}

Your account page opens with your welcome: five short prompts for your member card (under five minutes in total), up to two upcoming public events, if any, and how to show your card to other members when you’re ready.

We’re so glad you’re here.

The Women’s Collective
`;
