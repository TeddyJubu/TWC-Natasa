// Server-only: removing an imported record nobody has claimed (audit A-28, task M-9b). Confirmed in the page
// (askConfirm), refused without `confirm: true`, and recorded in `audit_log` in the same transaction, ids only.
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import { tx } from "@/server/db";
import { AccessError, requireAdmin } from "@/server/guard";
import { bad, isObject, str } from "@/server/validate";
import { dropWaitingPhotos } from "@/features/members/claim-photo";
import { noSuch } from "./admin.server";

export const IMPORT_CLAIMED = "This record belongs to an account now (she has signed up), so it isn’t removed here. Nothing was changed.";

/**
 * Removes one imported member record that no account holds, the rows All members lists as "Not signed up yet": the
 * record and any portrait waiting on it or on those applications, the Spotlight answers imported under it and the old site's applications
 * imported with its address (the import's own copy of her approval: `app-<her old id>`, or any imported one under that
 * address), so a later sign-up
 * with the address is no longer decided by the import. An application sent on this site stays: an admin decided it. A record an account has claimed, or one an account with its address is about to (unverified), is refused
 * (409): she is a person now, removed with her account. One that isn't there is a 404. Logged as `import.removed`.
 */
export function removeImportedMember({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || input.confirm !== true) throw bad("imported member");
  // An audit_log subject id is at most 128 characters; the importer's ids are old record ids or `m-<hash>`.
  const id = str(input.id, "imported member", 128);
  const photos = tx(db, () => {
    const row = db.prepare(`select l.user_id, l.photo_path, exists (select 1 from "user" u where lower(u.email) = l.email) as account
      from legacy_members l where l.legacy_id = ?`).get(id) as { user_id: string | null; photo_path: string | null; account: number } | undefined;
    if (!row) throw noSuch("imported member");
    if (row.user_id || row.account) throw new AccessError(IMPORT_CLAIMED, 409);
    const answers = db.prepare("delete from spotlight_answers where legacy_member_id = ?").run(id).changes as number;
    const imported = `select id from applications where user_id is null and legacy_id is not null
      and (legacy_id = 'app-' || :id or lower(trim(email)) = (select email from legacy_members where legacy_id = :id))`;
    // The notes and logged actions admins wrote on those applications go with them (the confirm says so); counted here.
    const on = (table: string) => (db.prepare(`select count(*) as n from ${table} where application_id in (${imported})`).get({ id }) as { n: number }).n;
    const [notes, actions] = [on("admin_notes"), on("logged_actions")];
    const onApplications = (db.prepare(`select photo_path as path from applications where photo_path is not null and id in (${imported})`).all({ id }) as { path: string }[]).map((r) => r.path);
    const applications = db.prepare(`delete from applications where id in (${imported})`).run({ id }).changes as number;
    db.prepare("delete from legacy_members where legacy_id = ?").run(id);
    logAudit(db, { actor: me.id, kind: "import.removed", subject: { type: "legacy_member", id }, detail: { spotlight_answers: answers, applications, notes, logged_actions: actions } });
    return [...(row.photo_path ? [row.photo_path] : []), ...onApplications];
  });
  dropWaitingPhotos(db, photos);
}
