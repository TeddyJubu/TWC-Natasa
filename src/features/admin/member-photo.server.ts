// Server-only: an admin sets or removes a member's portrait (/admin/photos). The admin names the person, by account,
// by imported record or by approved application; nothing here guesses. Only the portrait changes: never her directory listing or any visibility,
// so who sees it is still `canSeeAvatarFolder`'s to say, and she replaces or removes it herself on /account.
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import { afterCommit, tx, type DB } from "@/server/db";
import { AccessError, requireAdmin } from "@/server/guard";
import { checkImage, removeMedia, writeMedia } from "@/server/media";
import { bad, isObject, str } from "@/server/validate";
import { dropWaitingPhotos, waitingFolder } from "@/features/members/claim-photo";
import { clearImage, storeImage } from "@/features/members/members.server";
import { noSuch } from "./admin.server";

/** Whose: a member's account id, or the id of an imported record or an approved application while nobody has claimed it. Exactly one. */
export type PhotoOf = { member: string } | { imported: string } | { application: string };
export const SIGNED_UP_SINCE = "She has signed up since, so her photo goes on her account now. Reload the page and pick her again. Nothing was changed.";
export const NOT_APPROVED = "Only an approved applicant can have a photo. Reload the page. Nothing was changed.";
export const NO_PHOTO = "She has no photo to remove. Reload the page.";

/** Where one waits: its table, its id column, and its name in the audit log. */
const WAITS = {
  imported: { table: "legacy_members", key: "legacy_id", what: "imported member", audit: "import", subject: "legacy_member" },
  application: { table: "applications", key: "id", what: "application", audit: "application", subject: "application" },
} as const;
/**
 * `claimed`: a record or application an account holds, or is about to (its address has one, confirmed or not).
 * `refused`: an application that isn't approved takes no new photo.
 */
type Target = { kind: "member" | keyof typeof WAITS; id: string; photo: string | null; claimed: boolean; refused: boolean };

/** The person named, read from the database: 404 when she isn't there. */
export function photoTarget(db: DB, input: unknown): Target {
  const kinds = (["member", "imported", "application"] as const).filter((k) => isObject(input) && input[k] !== undefined);
  const [kind] = kinds;
  if (!isObject(input) || !kind || kinds.length > 1) throw bad("member");
  if (kind === "member") {
    const id = str(input.member, "member", 64);
    const row = db.prepare("select avatar_path as photo from profiles where id = ?").get(id) as { photo: string | null } | undefined;
    if (!row) throw noSuch("member");
    return { kind: "member", id, photo: row.photo, claimed: false, refused: false };
  }
  const { table, key, what } = WAITS[kind];
  const id = str(input[kind], what, 128);
  const row = db.prepare(`select t.photo_path as photo, t.user_id, exists (select 1 from "user" u where lower(u.email) = lower(trim(t.email))) as account,
      ${kind === "application" ? "t.status" : "'approved'"} as status
    from ${table} t where t.${key} = ?`).get(id) as { photo: string | null; user_id: string | null; account: number; status: string } | undefined;
  if (!row) throw noSuch(what);
  return { kind, id, photo: row.photo, claimed: row.user_id !== null || row.account === 1, refused: row.status !== "approved" };
}

const subject = ({ kind, id }: Target) => ({ type: kind === "member" ? "member" : WAITS[kind].subject, id });

/**
 * Stores her portrait, replacing the one she has. On an account it is her own from then on, as if she had uploaded it;
 * on an imported record or an approved application it waits, seen by admins only, until she signs up with that address
 * and says it is her (`answerWaitingPhoto`). One whose address has an account takes no new one (409): it goes on the account.
 */
export function setMemberPhoto({ db, actor }: Ctx, input: unknown, bytes: Uint8Array): void {
  const me = requireAdmin(db, actor);
  const target = photoTarget(db, input);
  if (target.claimed) throw new AccessError(SIGNED_UP_SINCE, 409);
  if (target.refused) throw new AccessError(NOT_APPROVED, 409);
  const row = { actor: me.id, subject: subject(target), detail: { replaced: target.photo !== null } };
  if (target.kind === "member") {
    storeImage(db, target.id, "avatar", bytes, () => logAudit(db, { ...row, kind: "member.photo_set" }));
    return;
  }
  const { table, key, audit } = WAITS[target.kind];
  const name = `${waitingFolder(target.id)}/avatar-${Date.now()}.${checkImage(bytes)}`;
  writeMedia("avatars", name, bytes);
  tx(db, () => {
    db.prepare(`update ${table} set photo_path = ? where ${key} = ?`).run(name, target.id);
    logAudit(db, { ...row, kind: `${audit}.photo_set` });
  });
  const old = target.photo;
  if (old && old !== name) afterCommit(db, () => removeMedia("avatars", old));
}

/**
 * Takes her portrait away: refused without `confirm: true` (the page asks first). One waiting for her can go
 * until she has said it is hers, her account made or not: a wrong one must never reach her profile.
 */
export function removeMemberPhoto({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || input.confirm !== true) throw bad("member");
  const target = photoTarget(db, input);
  if (!target.photo) throw new AccessError(NO_PHOTO, 409);
  if (target.kind === "member") {
    clearImage(db, target.id, "avatar", () => logAudit(db, { actor: me.id, kind: "member.photo_removed", subject: subject(target) }));
    return;
  }
  const { table, key, audit } = WAITS[target.kind];
  tx(db, () => {
    db.prepare(`update ${table} set photo_path = null where ${key} = ?`).run(target.id);
    logAudit(db, { actor: me.id, kind: `${audit}.photo_removed`, subject: subject(target) });
  });
  dropWaitingPhotos(db, [target.photo]);
}
