// What a decision on an application or a member did, and the words the card shows for it (audit A-12). The card keeps
// the outcome, not the row: a decided row often leaves the list, and "the email was not sent" must not leave with it.
import type { WelcomeResult } from "./approve-welcome.server";
import type { DeclineEmailResult } from "./decline-email.server";

export type Decision =
  /** `applicationId` is the application the welcome is written to; null when she has none on file. */
  | { did: "approved"; applicationId: string | null; welcome: WelcomeResult }
  /** `not-asked`: the admin declined without the email. */
  | { did: "declined"; email: "sent" | "not-asked" | Exclude<DeclineEmailResult, { sent: true }>["reason"] }
  | { did: "pending" }
  /** An application closed as a duplicate, or reopened: not a decision, and nothing is sent. */
  | { did: "closed" }
  | { did: "reopened" };

export type DecisionText = {
  text: string;
  /** False when the person still hasn't been told: shown as an alert. */
  ok: boolean;
  /** The application a welcome that did not go can be sent to again. */
  resend: string | null;
};

const told = (text: string): DecisionText => ({ text, ok: true, resend: null });
const untold = (text: string, resend: string | null = null): DecisionText => ({ text, ok: false, resend });

export function decisionText(name: string, decision: Decision): DecisionText {
  if (decision.did === "pending") return told(`Undid the decline for ${name}. Back to pending; no email was sent.`);
  if (decision.did === "closed") return told(`Closed ${name}’s application as a duplicate. It stays on file; no email was sent.`);
  if (decision.did === "reopened") return told(`Reopened ${name}’s application. It is pending again.`);
  if (decision.did === "declined") {
    switch (decision.email) {
      case "sent": return told(`Declined ${name}. The email was sent.`);
      case "not-asked": return told(`Declined ${name}. No email was sent.`);
      case "already-declined": return told(`${name} was already declined, so no email was sent.`);
      case "no-address": return untold(`Declined ${name}, but there’s no email address on file, so this person hasn’t been told.`);
      case "not-configured": return untold(`Declined ${name}, but email isn’t set up, so this person hasn’t been told.`);
      case "send-failed": return untold(`Declined ${name}, but the email failed to send, so this person hasn’t been told.`);
    }
  }
  const { welcome, applicationId } = decision;
  if (welcome.sent) return told(`Approved ${name}. The welcome email was sent.`);
  switch (welcome.reason) {
    case "already-approved": return told(`${name} was already approved, so no email was sent.`);
    case "no-application": return untold(`Approved ${name}. There is no application on file to write to, so no welcome email was sent and this person hasn’t been told.`);
    case "not-configured": return untold(`Approved ${name}, but email isn’t set up, so this person hasn’t been told.`, applicationId);
    case "send-failed": return untold(`Approved ${name}, but the welcome email failed to send, so this person hasn’t been told.`, applicationId);
    case "not-approved": return untold(`The welcome email to ${name} was not sent: the application isn’t approved.`);
  }
}

/** After "Send it again" on a welcome that did not go. */
export const resendText = (name: string, sent: boolean): DecisionText["text"] =>
  sent ? `The welcome email to ${name} was sent.` : `The welcome email to ${name} still didn’t send, so this person hasn’t been told.`;
