// Server-only: the admins' command to remove an application (audit A-28, task M-9c; owner's answer to question 38:
// admins, confirmed and logged). Confirmed in the page (askConfirm), refused without `confirm: true`, and recorded in
// `audit_log` (logAudit, migration 0030) in the same transaction as the removal, with ids only.
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import { tx } from "@/server/db";
import { requireAdmin } from "@/server/guard";
import { bad, isObject, str } from "@/server/validate";
import { dropWaitingPhotos } from "@/features/members/claim-photo";
import { releaseSetups } from "@/features/billing/setup.server";
import { noSuch } from "./admin.server";

/**
 * Removes one application for good. Its notes and logged actions go with it (their foreign keys cascade); the
 * `application.removed` log row keeps its id, its status and whether an account was linked, never her name or address.
 * Its decision emails and admin alerts go too, sent or not (`welcome:<id>`, `decline:application:<id>` and
 * `application-alert:<id>`, task M-7b), as erasePerson
 * takes them: a waiting welcome would invite her to claim what the removal took away, and a row to another address
 * (or to an admin) would no longer be found by her erasure once the application that named it is gone.
 * A portrait waiting on it (0080) goes with it, file and all.
 * Nothing about her account or profile moves: a member stays a member and a decision already made stands. What goes
 * is what the application still promised: one approved and not yet claimed no longer lets her in when she signs up,
 * and a pending one leaves the list that waits on a decision.
 */
export function removeApplication({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || input.confirm !== true) throw bad("application");
  const id = str(input.id, "application", 64);
  tx(db, () => {
    const app = db.prepare("select status, user_id, photo_path from applications where id = ?").get(id) as { status: string; user_id: string | null; photo_path: string | null } | undefined;
    if (!app) throw noSuch("application");
    logAudit(db, { actor: me.id, kind: "application.removed", subject: { type: "application", id }, detail: { status: app.status, linked: app.user_id !== null } });
    db.prepare("delete from outbox where topic in (?, ?, ?)").run(`welcome:${id}`, `decline:application:${id}`, `application-alert:${id}`);
    releaseSetups(db, id);
    db.prepare("delete from applications where id = ?").run(id);
    if (app.photo_path) dropWaitingPhotos(db, [app.photo_path]);
  });
}
