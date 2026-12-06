// Server-only: the outbox topics the decision emails are written under (task M-7b), and the rule that a decision takes
// back the ones it contradicts. Its own module: admin.server.ts and the two email modules both use it.
import type { DB } from "@/server/db";
import { retireEmails } from "@/server/outbox";

export const welcomeTopic = (applicationId: string) => `welcome:${applicationId}`;
export const declineTopic = (kind: "application" | "member", id: string) => `decline:${kind}:${id}`;

/**
 * A decision that changed takes back the decision emails it contradicts while they still wait (a retry included), so
 * an undone decline never arrives after the undo and a welcome never arrives after a decline. Sent ones stay: they
 * are the record of what she was told. Runs in the decision's own transaction.
 */
export function retireContradicted(db: DB, status: string, { applicationId, memberId }: { applicationId?: string | null; memberId?: string | null }): void {
  if (status !== "approved" && applicationId) retireEmails(db, welcomeTopic(applicationId));
  if (status === "declined") return;
  if (applicationId) retireEmails(db, declineTopic("application", applicationId));
  if (memberId) retireEmails(db, declineTopic("member", memberId));
}
