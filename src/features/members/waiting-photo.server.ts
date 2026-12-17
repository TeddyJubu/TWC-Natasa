// Server-only: her own answer to "Is this you?" about the portrait an admin put up before she had an account
// (claim-photo.ts; owner's ask, 2026-12-17: whoever makes an account is asked whether the photo is hers).
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import { tx } from "@/server/db";
import { AccessError, requireSession } from "@/server/guard";
import { copyMedia } from "@/server/media";
import { bad, isObject, str } from "@/server/validate";
import { letGo, waitingFor, waitingPhoto } from "./claim-photo";

export const PHOTO_CHANGED = "That photo isn’t waiting for you any more. Reload the page to see what is there now.";

/**
 * Her answer about the photo she was shown (`path`; when another one waits by now it is a 409). Yes makes it her own
 * portrait, copied into her folder, and lets go of whatever else waited; no deletes it, and the next one waiting, if
 * any, is asked about after. Only her portrait changes: never her directory listing or any visibility.
 */
export function answerWaitingPhoto({ db, actor }: Ctx, input: unknown): void {
  const me = requireSession(actor);
  if (!isObject(input) || typeof input.mine !== "boolean") throw bad("answer");
  const path = str(input.path, "photo", 300);
  if (waitingPhoto(db, me.id) !== path) throw new AccessError(PHOTO_CHANGED, 409);
  const row = { actor: me.id, subject: { type: "member", id: me.id } };
  if (!input.mine) {
    tx(db, () => {
      letGo(db, [path]);
      logAudit(db, { ...row, kind: "member.photo_refused" });
    });
    return;
  }
  const name = `${me.id}/avatar-${Date.now()}.${path.split(".").pop()}`;
  if (!copyMedia("avatars", path, name)) throw new AccessError(PHOTO_CHANGED, 409);
  tx(db, () => {
    db.prepare("update profiles set avatar_path = ? where id = ?").run(name, me.id);
    letGo(db, waitingFor(db, me.id));
    logAudit(db, { ...row, kind: "member.photo_confirmed" });
  });
}
