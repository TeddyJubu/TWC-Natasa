// Server-only: the portrait an admin uploaded for someone before she had an account, waiting on her imported record
// (migration 0074) or on her approved application (0080). Her answer to whose it is: waiting-photo.server.ts.
// Relative imports only, like claim.ts: erase-person.ts, which plain-Node scripts may load, reads it too.
import { createHash } from "node:crypto";
import { afterCommit, tx, type DB } from "../../server/db.ts";
import { hasMedia, removeMediaFolder } from "../../server/media.ts";

/** Her waiting portrait's folder in the avatars bucket: a record's id may hold any character, so its hash names it. */
export const waitingFolder = (id: string) => `waiting-${createHash("sha256").update(id).digest("hex").slice(0, 32)}`;

/** Deletes the waiting portraits at these `photo_path`s, folder and all, once the change that lets go of them is committed. */
export function dropWaitingPhotos(db: DB, paths: readonly string[]): void {
  if (paths.length) afterCommit(db, () => { for (const path of paths) removeMediaFolder("avatars", path.split("/")[0]!); });
}

/**
 * The portraits waiting on what is hers now: the imported records, then the applications, that carry her `user_id`,
 * which only a verified address sets on a row made without an account (0004 and claimForAccount).
 */
export const waitingFor = (db: DB, userId: string): string[] =>
  (db.prepare(`select photo_path as path, 0 as kind, member_since as at from legacy_members where user_id = :id and photo_path is not null
    union all select photo_path, 1, created_at from applications where user_id = :id and photo_path is not null order by kind, at desc, path`)
    .all({ id: userId }) as { path: string }[]).map((r) => r.path);

const ownPortrait = (db: DB, userId: string) => db.prepare("select avatar_path as path, status from profiles where id = ?").get(userId) as { path: string | null; status: string } | undefined;

/** Lets go of waiting portraits, rows first, files after the commit. */
export function letGo(db: DB, paths: readonly string[]): void {
  for (const path of paths) {
    db.prepare("update legacy_members set photo_path = null where photo_path = ?").run(path);
    db.prepare("update applications set photo_path = null where photo_path = ?").run(path);
  }
  dropWaitingPhotos(db, paths);
}

/**
 * At sign-in: with a portrait of her own already up, nothing is left to ask, so what waited for her is let go. One
 * waiting for someone without a portrait stays until she answers (`answerWaitingPhoto`, waiting-photo.server.ts). Calling it again changes nothing.
 */
export function settleWaitingPhotos(db: DB, userId: string): void {
  if (!ownPortrait(db, userId)?.path) return;
  const waiting = waitingFor(db, userId);
  if (waiting.length) tx(db, () => letGo(db, waiting));
}

/** The portrait her account page asks her about, or null: none waits, she has her own or was declined, or its file is gone. */
export function waitingPhoto(db: DB, userId: string): string | null {
  const own = ownPortrait(db, userId);
  return !own || own.path || own.status === "declined" ? null : waitingFor(db, userId).find((path) => hasMedia("avatars", path)) ?? null;
}
