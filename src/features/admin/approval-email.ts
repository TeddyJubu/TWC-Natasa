// The approval welcome email: a server function (secrets stay on the server) plus the client call /admin makes.
import { createServerFn } from "@tanstack/react-start";

export const sendApprovalEmailFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const { applicationId } = (input ?? {}) as Record<string, unknown>;
    if (typeof applicationId !== "string" || !applicationId || applicationId.length > 64) throw new Error("Invalid input");
    return { applicationId };
  })
  // Dynamic imports: the handler (and its secrets) is stripped from the client bundle.
  .handler(async ({ data }) => {
    const [{ serve }, { approvalEmail }] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => approvalEmail(c, data.applicationId));
  });

/**
 * What /admin shows after Send it again: the welcome is queued (its row then shows sent or failed), or why not.
 * `unconfirmed`: the call failed without an answer, so it may or may not be queued; her row says which.
 */
export type ApprovalNotice = { queued: true } | { queued: false; reason: "not-approved" | "unconfirmed" };

/** Queues the welcome to the applicant of an approved application as the signed-in admin. Never throws: the approval already stands. */
export async function emailApproval(applicationId: string): Promise<ApprovalNotice> {
  try {
    const result = await sendApprovalEmailFn({ data: { applicationId } });
    return result.queued ? result : { queued: false, reason: "not-approved" };
  } catch {
    return { queued: false, reason: "unconfirmed" };
  }
}
