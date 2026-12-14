// Server-only: the portrait an admin uploaded for an imported member before she had an account (migration 0074).
// Relative imports only, like claim.ts: erase-person.ts, which plain-Node scripts may load, reads it too.
import { createHash } from "node:crypto";
import { afterCommit, tx, type DB } from "../../server/db.ts";
import { copyMedia, removeMediaFolder } from "../../server/media.ts";

/** Her waiting portrait's folder in the avatars bucket: her record's id may hold any character, so its hash names it. */
export const waitingFolder = (legacyId: string) => `waiting-${createHash("sha256").update(legacyId).digest("hex").slice(0, 32)}`;

/** Deletes the waiting portraits at these `photo_path`s, folder and all, once the change that lets go of them is committed. */
export function dropWaitingPhotos(db: DB, paths: readonly string[]): void {
  if (paths.length) afterCommit(db, () => { for (const path of paths) removeMediaFolder("avatars", path.split("/")[0]!); });
}

/**
 * At sign-in: the portrait waiting on an imported record that is hers now (its `user_id`, which only a verified address
 * sets, 0004 and claimForAccount) becomes her own, copied into her folder; a portrait she already has stays, and the
 * waiting one is let go. Nothing else about her card moves: it is seen by whoever may see her portrait. The files go
 * after the commit, so a failure leaves it waiting for her next sign-in. Calling it again changes nothing.
 */
export function claimPhoto(db: DB, userId: string): void {
  const waiting = (db.prepare("select photo_path as path from legacy_members where user_id = ? and photo_path is not null order by member_since desc, legacy_id")
    .all(userId) as { path: string }[]).map((r) => r.path);
  if (!waiting.length) return;
  const own = db.prepare("select avatar_path as path from profiles where id = ?").get(userId) as { path: string | null } | undefined;
  if (!own) return;
  // The first whose file is still there.
  const copied = own.path ? undefined : waiting.map((path) => ({ path, name: `${userId}/avatar-${Date.now()}.${path.split(".").pop()}` }))
    .find(({ path, name }) => copyMedia("avatars", path, name))?.name;
  tx(db, () => {
    if (copied) db.prepare("update profiles set avatar_path = ? where id = ?").run(copied, userId);
    db.prepare("update legacy_members set photo_path = null where user_id = ?").run(userId);
  });
  dropWaitingPhotos(db, waiting);
}
