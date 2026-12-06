// Server-only: the admins' removal commands (audit A-28). Each is confirmed in the page (askConfirm), refused without
// `confirm: true`, and recorded in `audit_log` (logAudit, migration 0030) inside the same transaction as the removal,
// with ids only.
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import { tx } from "@/server/db";
import { erasePerson, eraseUploads } from "@/server/erase-person";
import { AccessError, hasAdminRole, requireAdmin } from "@/server/guard";
import { bad, isObject, str } from "@/server/validate";
import { noSuch } from "./admin.server";

export const ADMIN_NOT_REMOVED = "An admin can’t be removed. Take away her admin role first.";

/**
 * Removes a member for good (task M-9a): everything the club keeps about her, by her account and her address, goes
 * as when she deletes her own account (`erasePerson`: the account and its sessions, so she is signed out, her
 * profile, applications, imported record, messages, form answers, and her newsletter subscription through the
 * outbox), then her upload folders. An admin is refused (409): her role is taken away first, by another admin.
 */
export function removeMember({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || input.confirm !== true) throw bad("member");
  const id = str(input.id, "member", 64);
  tx(db, () => {
    const member = db.prepare(`select u.email from profiles p join "user" u on u.id = p.id where p.id = ?`).get(id) as { email: string } | undefined;
    if (!member) throw noSuch("member");
    if (hasAdminRole(db, id)) throw new AccessError(ADMIN_NOT_REMOVED, 409);
    logAudit(db, { actor: me.id, kind: "member.removed", subject: { type: "member", id } });
    erasePerson(db, { userId: id, email: member.email });
  });
  eraseUploads(id);
}
