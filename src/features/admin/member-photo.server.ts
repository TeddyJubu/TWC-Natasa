// Server-only: an admin sets or removes a member's portrait (/admin/photos). The admin names the person, by account or
// by imported record; nothing here guesses. Only the portrait changes: never her directory listing or any visibility,
// so who sees it is still `canSeeAvatarFolder`'s to say, and she replaces or removes it herself on /account.
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import { tx, type DB } from "@/server/db";
import { AccessError, requireAdmin } from "@/server/guard";
import { checkImage, removeMedia, writeMedia } from "@/server/media";
import { bad, isObject, str } from "@/server/validate";
import { dropWaitingPhotos, waitingFolder } from "@/features/members/claim-photo";
import { clearImage, storeImage } from "@/features/members/members.server";
import { noSuch } from "./admin.server";

/** Whose: a member's account id, or an imported record's id while nobody has claimed it. Exactly one. */
export type PhotoOf = { member: string } | { imported: string };
export const SIGNED_UP_SINCE = "She has signed up since, so her photo goes on her account now. Reload the page and pick her again. Nothing was changed.";
export const NO_PHOTO = "She has no photo to remove. Reload the page.";

type Target = { kind: "member" | "imported"; id: string; photo: string | null };

/** The person named, read from the database: 404 when she isn't there, 409 for a record an account holds or is about to. */
export function photoTarget(db: DB, input: unknown): Target {
  if (!isObject(input) || (input.member === undefined) === (input.imported === undefined)) throw bad("member");
  if (input.member !== undefined) {
    const id = str(input.member, "member", 64);
    const row = db.prepare("select avatar_path as photo from profiles where id = ?").get(id) as { photo: string | null } | undefined;
    if (!row) throw noSuch("member");
    return { kind: "member", id, photo: row.photo };
  }
  const id = str(input.imported, "imported member", 128);
  const row = db.prepare(`select l.photo_path as photo, l.user_id, exists (select 1 from "user" u where lower(u.email) = l.email) as account
    from legacy_members l where l.legacy_id = ?`).get(id) as { photo: string | null; user_id: string | null; account: number } | undefined;
  if (!row) throw noSuch("imported member");
  if (row.user_id || row.account) throw new AccessError(SIGNED_UP_SINCE, 409);
  return { kind: "imported", id, photo: row.photo };
}

const subject = ({ kind, id }: Target) => ({ type: kind === "member" ? "member" : "legacy_member", id });

/**
 * Stores her portrait, replacing the one she has. On an account it is her own from then on, as if she had uploaded it;
 * on an imported record it waits, seen by admins only, until she signs up with that address (`claimPhoto`).
 */
export function setMemberPhoto({ db, actor }: Ctx, input: unknown, bytes: Uint8Array): void {
  const me = requireAdmin(db, actor);
  const target = photoTarget(db, input);
  const row = { actor: me.id, subject: subject(target), detail: { replaced: target.photo !== null } };
  if (target.kind === "member") {
    storeImage(db, target.id, "avatar", bytes, () => logAudit(db, { ...row, kind: "member.photo_set" }));
    return;
  }
  const name = `${waitingFolder(target.id)}/avatar-${Date.now()}.${checkImage(bytes)}`;
  writeMedia("avatars", name, bytes);
  tx(db, () => {
    db.prepare("update legacy_members set photo_path = ? where legacy_id = ?").run(name, target.id);
    logAudit(db, { ...row, kind: "import.photo_set" });
  });
  if (target.photo && target.photo !== name) removeMedia("avatars", target.photo);
}

/** Takes her portrait away: refused without `confirm: true` (the page asks first). */
export function removeMemberPhoto({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || input.confirm !== true) throw bad("member");
  const target = photoTarget(db, input);
  if (!target.photo) throw new AccessError(NO_PHOTO, 409);
  if (target.kind === "member") {
    clearImage(db, target.id, "avatar", () => logAudit(db, { actor: me.id, kind: "member.photo_removed", subject: subject(target) }));
    return;
  }
  tx(db, () => {
    db.prepare("update legacy_members set photo_path = null where legacy_id = ?").run(target.id);
    logAudit(db, { actor: me.id, kind: "import.photo_removed", subject: subject(target) });
  });
  dropWaitingPhotos([target.photo]);
}
