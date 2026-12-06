// Server-only: the approval welcome email, an outbox row under the topic `welcome:<application id>` (audit A-12, task
// M-7b): the worker sends and retries it, and its row is the delivery state the admin reads (decisionMails). Callers
// check the admin first (admin.server.ts approvalEmail).
import { tx, type DB } from "@/server/db";
import { signupUrl } from "@/server/email";
import { enqueueEmail } from "@/server/outbox";
import { welcomeTopic } from "./mail-topics";

/** Reasons are fixed codes, never upstream text. */
export type ApprovalEmailResult = { queued: true } | { queued: false; reason: "not-approved" };

/**
 * Queues the welcome to the applicant of an approved application. Never for declines: the status must be `approved`
 * now. A welcome still waiting to go is not doubled: asking again while one waits answers queued and adds nothing.
 * Inside an approval's transaction (approveAndWelcome) it joins it, so the approval and its welcome land together.
 */
export function queueApprovalEmail(db: DB, applicationId: string): ApprovalEmailResult {
  return tx(db, (): ApprovalEmailResult => {
    const app = db.prepare("select email, full_name, status from applications where id = ?").get(applicationId) as
      | { email: string; full_name: string; status: string }
      | undefined;
    if (app?.status !== "approved") return { queued: false, reason: "not-approved" };
    const topic = welcomeTopic(applicationId);
    if (db.prepare("select 1 from outbox where topic = ? and status in ('pending', 'sending')").get(topic)) return { queued: true };
    // Create account, where she types her address (the link carries none): most approved applicants have no account yet.
    enqueueEmail(db, { to: app.email, subject: "Welcome to The Women’s Collective", text: welcomeText(app.full_name, signupUrl()), topic });
    return { queued: true };
  });
}

const welcomeText = (name: string, signIn: string) => `Dear ${name},

Your application to The Women’s Collective has been approved. Welcome!

Sign in (or create your account with this email address) to set up your member card, see upcoming events and meet other members:
${signIn}

We’re so glad you’re here.

The Women’s Collective
`;
