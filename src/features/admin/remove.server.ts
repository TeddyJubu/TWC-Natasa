// Server-only: the admins' removal commands (audit A-28). Each is confirmed in the page (askConfirm), refused without
// `confirm: true`, and recorded in `audit_log` (logAudit, migration 0030) inside the same transaction as the removal,
// with ids only.
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import type { DB } from "@/server/db";
import { tx } from "@/server/db";
import { erasePerson, eraseUploads, forgetNewsletter } from "@/server/erase-person";
import { AccessError, hasAdminRole, requireAdmin } from "@/server/guard";
import { HttpError } from "@/server/request";
import { bad, isObject, str } from "@/server/validate";
import { noSuch } from "./admin.server";

export const ADMIN_NOT_REMOVED = "An admin can’t be removed. Take away her admin role first.";
export const CAL_NOT_REACHED = "We couldn’t reach the events calendar to cancel her RSVPs, so nothing was removed. Please try again in a moment.";

type Member = { email: string; verified: boolean };

function memberToRemove(db: DB, id: string): Member {
  const row = db.prepare(`select u.email, u.emailVerified as verified from profiles p join "user" u on u.id = p.id where p.id = ?`).get(id) as
    { email: string; verified: number } | undefined;
  if (!row) throw noSuch("member");
  if (hasAdminRole(db, id)) throw new AccessError(ADMIN_NOT_REMOVED, 409);
  return { email: row.email, verified: !!row.verified };
}

const calErase = async (db: DB, email: string) => (await import("@/features/cal/cal.server")).eraseFromCal(db, email);

/**
 * Removes a member for good (task M-9a), as when she deletes her own account: first her upcoming answers in Cal become
 * "can't go" (`eraseFromCal`; when Cal can't be read nothing is removed, 503), then in one transaction the
 * `member.removed` log row, `erasePerson` (the account and its sessions, so she is signed out, her profile and
 * everything keyed by her account or her address), the newsletter claim of any other address she applied under while
 * signed in, and her upload folders. An address never confirmed was never proved hers: an unconfirmed account loses
 * only what the account holds, and Cal and everything under that address are left alone. An admin is refused (409).
 */
export async function removeMember({ db, actor }: Ctx, input: unknown, eraseFromCal = calErase): Promise<void> {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || input.confirm !== true) throw bad("member");
  const id = str(input.id, "member", 64);
  const first = memberToRemove(db, id);
  if (first.verified) {
    try {
      await eraseFromCal(db, first.email);
    } catch {
      console.error("[remove-member] Cal unreachable; nothing removed");
      throw new HttpError(CAL_NOT_REACHED, 503, "CAL_UNAVAILABLE");
    }
  }
  tx(db, () => {
    // Read again: the await above let other requests run.
    const member = memberToRemove(db, id);
    const account = member.email.trim().toLowerCase();
    const applied = (db.prepare("select distinct lower(trim(email)) as email from applications where user_id = ?").all(id) as { email: string }[])
      .map((a) => a.email).filter((e) => e !== account);
    logAudit(db, { actor: me.id, kind: "member.removed", subject: { type: "member", id } });
    erasePerson(db, { userId: id, email: member.verified ? member.email : null });
    for (const email of applied) forgetNewsletter(db, email);
    // Inside the transaction: a folder that can't be removed rolls the removal back, so a retry still finds her.
    eraseUploads(id);
  });
}
