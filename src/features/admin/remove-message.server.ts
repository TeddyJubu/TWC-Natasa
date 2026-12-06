// Server-only: an admin removes an inbox message for good (audit A-28, task M-9d). Confirmed in the page (askConfirm),
// refused without `confirm: true`, and recorded in `audit_log` (logAudit, migration 0030) in the same transaction as
// the delete: the message's id and kind, never its sender, address or text.
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import { tx } from "@/server/db";
import { requireAdmin } from "@/server/guard";
import { bad, isObject, str } from "@/server/validate";
import { noSuch } from "./admin.server";

/** Deletes a contact or partnership message, new or archived (task M-9d). 404 when it is already gone. */
export function removeMessage({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || input.confirm !== true) throw bad("message");
  const id = str(input.id, "message", 64);
  tx(db, () => {
    const gone = db.prepare("delete from inbox_messages where id = ? returning kind").get(id) as { kind: string } | undefined;
    if (!gone) throw noSuch("message");
    logAudit(db, { actor: me.id, kind: "inbox.message-removed", subject: { type: "inbox_message", id }, detail: { kind: gone.kind } });
  });
}
