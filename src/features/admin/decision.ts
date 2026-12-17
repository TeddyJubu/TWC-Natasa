// What a decision on an application or a member did, and the words the card shows for it (audit A-12). The card keeps
// the outcome, not the row: a decided row often leaves the list, and "the email was not sent" must not leave with it.
import type { ApprovalNotice } from "./approval-email";
import type { WelcomeResult } from "./approve-welcome.server";
import type { DeclineEmailResult } from "./decline-email.server";

export type Decision =
  /** `applicationId` is the application the welcome is written to; null when she has none on file. */
  | { did: "approved"; applicationId: string | null; welcome: WelcomeResult }
  /** `not-asked`: the admin declined without the email. `queued`: on the outbox, its state on her row. */
  | { did: "declined"; email: "queued" | "not-asked" | Exclude<DeclineEmailResult, { queued: true }>["reason"] }
  | { did: "pending" }
  /** An application closed as a duplicate, or reopened: not a decision, and nothing is sent. */
  | { did: "closed" }
  | { did: "reopened" };

export type DecisionText = {
  text: string;
  /** False when the person still hasn't been told: shown as an alert. */
  ok: boolean;
};

const told = (text: string): DecisionText => ({ text, ok: true });
const untold = (text: string): DecisionText => ({ text, ok: false });

export function decisionText(name: string, decision: Decision): DecisionText {
  if (decision.did === "pending") return told(`Undid the decline for ${name}. Back to pending; no email was sent.`);
  if (decision.did === "closed") return told(`Closed ${name}’s application as a duplicate. It stays on file; no email was sent.`);
  if (decision.did === "reopened") return told(`Reopened ${name}’s application. It is pending again.`);
  if (decision.did === "declined") {
    switch (decision.email) {
      case "queued": return told(`Declined ${name}. The email is on its way; whether it went shows on the row.`);
      case "not-asked": return told(`Declined ${name}. No email was sent.`);
      case "already-declined": return told(`${name} was already declined, so no email was sent.`);
      case "no-address": return untold(`Declined ${name}, but there’s no email address on file, so this person hasn’t been told.`);
    }
  }
  const { welcome } = decision;
  if (welcome.queued) return told(`Approved ${name}. The welcome email is on its way; whether it went shows on the row.`);
  switch (welcome.reason) {
    case "already-approved": return told(`${name} was already approved, so no email was sent.`);
    case "paused": return told(`Approved ${name}. The welcome email is paused, so none was sent and this person hasn’t been told.`);
    case "no-application": return untold(`Approved ${name}. There is no application on file to write to, so no welcome email was sent and this person hasn’t been told.`);
    case "not-approved": return untold(`The welcome email to ${name} was not sent: the application isn’t approved.`);
  }
}

/** After "Send it again" on a welcome that did not go. */
export function resendText(name: string, notice: ApprovalNotice): DecisionText["text"] {
  if (notice.queued) return `The welcome email to ${name} is on its way again.`;
  if (notice.reason === "not-approved") return `The welcome email to ${name} wasn’t queued: the application isn’t approved, so this person hasn’t been told.`;
  return `We couldn’t confirm the welcome email to ${name} was queued. Its line above shows whether it is waiting; if it still says failed, try again.`;
}
