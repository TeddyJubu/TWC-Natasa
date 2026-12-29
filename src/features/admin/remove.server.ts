// Server-only: the admins' removal commands (audit A-28). Each is confirmed in the page (askConfirm), refused without
// `confirm: true`, and recorded in `audit_log` (logAudit, migration 0030) inside the same transaction as the removal,
// with ids only.
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import type { DB } from "@/server/db";
import { tx } from "@/server/db";
import { dropUploadsSetAside, erasePerson, setUploadsAside } from "@/server/erase-person";
import { AccessError, hasAdminRole, requireAdmin } from "@/server/guard";
import type { FolderAside } from "@/server/media";
import { HttpError } from "@/server/request";
import { bad, isObject, str } from "@/server/validate";
import { dropWaitingPhotos } from "@/features/members/claim-photo";
import { eraseMessagesOf } from "@/features/messages/erase.server";
import { noSuch } from "./admin.server";

export const ADMIN_NOT_REMOVED = "An admin can’t be removed. Take away her admin role first.";
export const CAL_NOT_REACHED = "We couldn’t reach the events calendar to cancel her RSVPs, so she wasn’t removed. Please try again in a moment.";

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
 * Removes a member for good (task M-9a), as when she deletes her own account. First her sessions go (logged as
 * `member.signed-out`), so she can't RSVP while Cal is read, and her upcoming answers in Cal become "can't go" (`eraseFromCal`; when Cal can't be read
 * nothing else is removed, 503, and she can sign in again). Then in one transaction the `member.removed` log row,
 * `erasePerson` (her account, profile and everything keyed by her account or her address) and her upload folders
 * moved aside, which are put back if the transaction fails and deleted once it commits (a delete that fails is
 * logged, and the next removal deletes what is left). An address never confirmed
 * was never proved hers: an unconfirmed account loses only what the account holds, and Cal and everything under that
 * address are left alone; so is any other address she typed on an application. An admin is refused (409).
 */
export async function removeMember({ db, actor }: Ctx, input: unknown, eraseFromCal = calErase): Promise<void> {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || input.confirm !== true) throw bad("member");
  const id = str(input.id, "member", 64);
  const first = memberToRemove(db, id);
  if (first.verified) {
    tx(db, () => {
      db.prepare("delete from session where userId = ?").run(id);
      logAudit(db, { actor: me.id, kind: "member.signed-out", subject: { type: "member", id }, detail: { for: "removal" } });
    });
    try {
      await eraseFromCal(db, first.email);
    } catch {
      console.error("[remove-member] Cal unreachable; nothing removed");
      throw new HttpError(CAL_NOT_REACHED, 503, "CAL_UNAVAILABLE");
    }
  }
  let uploads: FolderAside | undefined;
  let waiting: string[] = [];
  try {
    tx(db, () => {
      // Read again: the await above let other requests run.
      const member = memberToRemove(db, id);
      logAudit(db, { actor: me.id, kind: "member.removed", subject: { type: "member", id } });
      waiting = erasePerson(db, member.verified ? { userId: id, email: member.email } : { userId: id, email: null });
      uploads = setUploadsAside(id);
    });
  } catch (error) {
    uploads?.restore();
    throw error;
  }
  dropWaitingPhotos(db, waiting);
  // Her conversations at the messages service, now that the removal is in (best effort; the hourly comparison finishes it).
  eraseMessagesOf(id);
  try {
    uploads?.drop();
    dropUploadsSetAside(db);
  } catch {
    console.error("[remove-member] removed; an upload folder set aside could not be deleted (the next removal tries again)");
  }
}
