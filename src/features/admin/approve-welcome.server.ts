// Server-only: "approve and welcome" as one command (audit A-12). The page used to approve with one call and send the
// welcome with a second one from the browser, so a closed tab, or a caller that never made the second call, left an
// approved applicant who was never told.
import type { Ctx } from "@/server/context.server";
import { welcomeEmailPaused } from "@/server/config";
import { requireAdmin } from "@/server/guard";
import { logAudit } from "@/server/audit-log";
import { tx } from "@/server/db";
import { bad, isObject, oneOf, str } from "@/server/validate";
import { noSuch, reviewApplication, setMemberStatus } from "./admin.server";
import { queueApprovalEmail, ringWelcome, type ApprovalEmailResult } from "./approval-email.server";

/**
 * Fixed codes. Every one but `already-approved` means this call made the approval. `queued` means the welcome is an
 * outbox row (task M-7b): whether it went is its delivery state (decisionMails), not this answer. `paused`: approved
 * while the owner has the welcome switched off (welcomeEmailPaused), so no email was queued; her bell still says she is in.
 */
export type WelcomeResult =
  | { queued: true }
  | { queued: false; reason: "already-approved" | "no-application" | "paused" | Exclude<ApprovalEmailResult, { queued: true }>["reason"] };

/**
 * What the command did. `applicationId` is the application the welcome is written to (null when she has none on
 * file), so a welcome that did not go can be queued again with approvalEmail.
 */
export type ApproveAndWelcomeResult = { applicationId: string | null; welcome: WelcomeResult };

/**
 * Approves an application, or a member directly, and queues the welcome once. The approval is reviewApplication's or
 * setMemberStatus's own, with their refusals (an application from someone who is already a member is never approved
 * again, so she gets no second welcome; nor is one another admin has declined since the page was read, `was`). Only a real change sends, so a double click or a replay can't email twice.
 * Nothing awaits between the status read and the write, so two requests can't both see the change. The welcome is
 * queued in the approval's own transaction (reviewApplication's claim keeps its own, before it, so it outlives a
 * refused decision), and a failed send shows on its outbox row with Send it again. While the welcome is paused the
 * approval and its notice on her bell are the same and no email is queued, then or when the pause ends.
 */
// Async for its callers (the page's server function, Eve, the lifecycle suite), though nothing in it waits now.
export async function approveAndWelcome(c: Ctx, input: unknown): Promise<ApproveAndWelcomeResult> {
  requireAdmin(c.db, c.actor);
  return approveNow(c, input);
}

/** approveAndWelcome's whole step, synchronous, so Eve's card can run it in a transaction it rolls back (reviewApplication and setMemberStatus check the admin). */
export function approveNow(c: Ctx, input: unknown): ApproveAndWelcomeResult {
  if (!isObject(input)) throw bad("approval");
  const kind = oneOf(input.kind, ["application", "member"] as const, "kind");
  const id = str(input.id, kind, 64);
  const before = c.db.prepare(kind === "application" ? "select status from applications where id = ?" : "select status from profiles where id = ?")
    .get(id) as { status: string } | undefined;
  if (!before) throw noSuch(kind);

  // A replay on an approved application changes nothing and is answered as such, before reviewApplication, which
  // refuses approving one that comes from a member (she is one now, by this very approval).
  if (kind === "application" && before.status === "approved") return { applicationId: id, welcome: { queued: false, reason: "already-approved" } };
  // The welcome is queued inside the approval's transaction: both land, or neither does.
  let welcome: WelcomeResult | undefined;
  const paused = welcomeEmailPaused();
  const queue = (applicationId: string | null) => {
    if (!applicationId) return;
    if (paused) ringWelcome(c.db, applicationId);
    welcome = paused ? { queued: false, reason: "paused" } : queueApprovalEmail(c.db, applicationId);
  };
  let applicationId: string | null = id;
  if (kind === "application") reviewApplication(c, { id, status: "approved", was: input.was }, () => queue(id));
  // One already approved is answered as such too, whatever the page showed.
  else applicationId = setMemberStatus(c, { id, status: "approved", was: before.status === "approved" ? undefined : input.was }, queue);
  if (before.status === "approved") return { applicationId, welcome: { queued: false, reason: "already-approved" } };
  if (!applicationId) return { applicationId, welcome: { queued: false, reason: "no-application" } };
  return { applicationId, welcome: welcome ?? { queued: false, reason: "already-approved" } };
}

export type ApproveAllResult = { approved: number; skipped: number };

/**
 * Approves every open application that still waits (not closed as a duplicate), one by one through reviewApplication,
 * and queues NO welcome for any of them, whatever WELCOME_EMAIL says: each gets only the notice on her bell (ringWelcome,
 * as while the welcome is paused). One the rules refuse (she is already a member, another admin just decided) is skipped,
 * never fatal, and so is one from someone declined since she sent it (an older or second application of hers was the one
 * decided): a batch never turns an admin's no into a yes, and that application waits for a decision of its own. Email automations that start on approval still start, as for any approval. One audit row for the batch.
 */
export function approveAllPending(c: Ctx): ApproveAllResult {
  const me = requireAdmin(c.db, c.actor);
  const waiting = c.db.prepare(`select a.id, exists (select 1 from applications d where d.status = 'declined' and d.reviewed_at >= a.created_at
      and (d.user_id = a.user_id or lower(d.email) = lower(a.email))) as declined
    from applications a where a.status = 'pending' and a.closed_as is null order by a.created_at, a.id`).all() as { id: string; declined: number }[];
  let approved = 0;
  let skipped = 0;
  for (const { id, declined } of waiting) {
    if (declined) { skipped++; continue; }
    try {
      reviewApplication(c, { id, status: "approved", was: "pending" }, () => ringWelcome(c.db, id));
      approved++;
    } catch { skipped++; }
  }
  // Nothing decided, nothing to record (a stale tab after another admin cleared the list).
  if (approved > 0) tx(c.db, () => logAudit(c.db, { actor: me.id, kind: "application.bulk_approved", detail: { approved, skipped } }));
  return { approved, skipped };
}
