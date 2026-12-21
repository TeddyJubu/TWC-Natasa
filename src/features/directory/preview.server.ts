// Server-only: the few members the visitors' /directory page shows (owner's ask, 2026-12-21: "add only 6, then say log in
// to see the full list and the map"; the developer's answer: six at random, from members who already consented, drawn
// anew on every visit). A member is drawn only with a yes she gave for this:
// - her own, the switch on /account ("Show my name and photo to visitors", `profiles.directory_public`, migration 0086,
//   off for everyone until she turns it on), counting only while she is approved and listed in the directory; her name
//   as her card spells it and her current portrait, which `/media/avatars` then serves to anyone (`canSeePublicPortrait`);
// - the home page's: the founder and leads the roster file names in `consent` (`consentedNames`), by name alone.
// Never inferred from `directory_visible`, which is for other members. Nothing else leaves: no profile address, no
// neighborhood, no id, no account address. The answer is a fresh draw each time (`private, no-store` as every server
// function's is, the query keeps none), so it is never cached across visitors; who is behind the preview's PIN is the
// gate's (the function is not in PUBLIC_FNS) and the open home never asks (`directoryPreviewQuery`).
import { randomInt } from "node:crypto";
import type { Ctx } from "@/server/context.server";
import type { DB } from "@/server/db";
import { mediaUrl } from "@/server/media";
import { consentedNames } from "@/features/roster/roster.server";

/** The most members a visitor is shown: the owner's six. */
export const PREVIEW_SIZE = 6;

/** What a visitor reads of one member: her name, and her portrait when she has one and has agreed to it. */
export type PreviewMember = { name: string; photo?: string };
export type DirectoryPreview = { members: PreviewMember[] };

/** `pick(n)`: a whole number from 0 to n - 1; the draw's only source of chance, so a test can set it. */
export type Pick = (n: number) => number;

/** Everyone who may be drawn this moment, each member once. */
export function eligible(db: DB): (PreviewMember & { email: string })[] {
  const own = db.prepare(`select lower(u.email) as email, trim(p.full_name) as name, p.avatar_path as avatar
    from profiles p join "user" u on u.id = p.id
    where p.status = 'approved' and p.directory_visible = 1 and p.directory_public = 1 and trim(p.full_name) <> ''`).all() as { email: string; name: string; avatar: string | null }[];
  const people = own.map((r) => ({ email: r.email, name: r.name, ...(r.avatar && { photo: mediaUrl("avatars", r.avatar) }) }));
  // The roster's consent is a name alone; a member who said yes herself is drawn once, with her portrait.
  const known = new Set(people.map((p) => p.email));
  return [...people, ...consentedNames(db).filter((r) => !known.has(r.email))];
}

/** Up to `size` of them in a random order (Fisher–Yates over a copy), none twice. */
export function draw<T>(pool: readonly T[], size: number, pick: Pick): T[] {
  const left = [...pool];
  const out: T[] = [];
  while (out.length < size && left.length) out.push(left.splice(pick(left.length), 1)[0]);
  return out;
}

/** The visitors' page's members: up to six, a new draw each time; none when nobody has said yes. */
export function directoryPreview({ db }: Ctx, pick: Pick = randomInt): DirectoryPreview {
  return { members: draw(eligible(db), PREVIEW_SIZE, pick).map(({ name, photo }) => ({ name, ...(photo && { photo }) })) };
}
