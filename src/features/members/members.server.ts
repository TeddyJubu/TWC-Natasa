// Server-only: profiles, the directory and member images. The access rules are the old RLS policies
// (0001 members-only directory, 0000/0001 self-only profile edits + protect_profile_fields).
import type { MemberProfile } from "@/index";
import type { Ctx } from "@/server/context.server";
import { afterCommit, tx, type DB } from "@/server/db";
import { storeUploadedCover } from "@/server/covers";
import { AccessError, applicationWaiting, requireAdmin, requireSession } from "@/server/guard";
import { readsDirectory } from "@/server/entitlements";
import { tierHas } from "@/features/membership/plans";
import { areaNames, reachOf, readsMember } from "@/server/reach";
import { checkImage, mediaUrl, removeMedia, writeMedia } from "@/server/media";
import { bad, isObject, str } from "@/server/validate";
import { checkSize, fileBytes, readForm, respond } from "@/server/request";
import { waitingPhoto } from "./claim-photo";
import { prefillProfileFromApplication } from "./prefill-from-application";
import { toMemberProfile } from "./map";
import { CARD_COLORS, type CardColor } from "./card-colors";
import { checkProfileName } from "./profile-name";
import type { Tier } from "@/features/lexicon/prompts";
import { lookingForReadable } from "@/features/lexicon/lexicon.server";
import { syncLookingFor } from "@/features/feed/looking-for.server";

export type MembershipStatus = "pending" | "approved" | "declined";
export type Profile = {
  id: string; full_name: string; role_title: string; business: string; neighborhood: string | null; specialty: string;
  bio: string; looking_for: string; website: string; avatar_path: string | null; business_logo_url: string | null; cover_path: string | null;
  directory_visible: boolean; public_profile: boolean;
  /** Her own yes to her name and portrait on the visitors' /directory page (0086); only counts while approved and listed. */
  directory_public: boolean;
  status: MembershipStatus; catalogue_number: number | null;
  member_since: string | null; card_color: CardColor; created_at: string; updated_at: string;
  /** Admin-set (0042, ruling 6): never hers to change. */
  tier: Tier; founding: boolean; ambassador: boolean;
  /** Her "Currently" line (0042), saved through the Lexicon. */
  currently: string;
};

/**
 * `hasApplication`: she has applied (any status), so /account needn't point her at /join; `appliedAt`: when she sent the
 * newest one still waiting on a decision (not closed as a duplicate), the date on her membership card while she waits. `waitingPhoto`: the stored name
 * of a portrait put up before she had an account, which /account asks her about ("Is this you?", waiting-photo.server.ts).
 */
export type ProfileData = { profile: Profile; avatarUrl: string | undefined; logoUrl?: string; /** Her page's cover image (0082). */ coverUrl?: string; hasApplication: boolean; appliedAt?: string; waitingPhoto?: string };
type ProfileRow = Omit<Profile, "directory_visible" | "public_profile" | "directory_public" | "founding" | "ambassador"> & {
  directory_visible: number; public_profile: number; directory_public: number; founding: number; ambassador: number; card_prompts?: string; application_draft_at?: string | null;
};

export const toProfile = (row: ProfileRow): Profile => {
  const { application_draft_at: _draft, card_prompts: _picks, directory_visible, public_profile, directory_public, founding, ambassador, ...rest } = row;
  return { ...rest, directory_visible: directory_visible === 1, public_profile: public_profile === 1, directory_public: directory_public === 1, founding: founding === 1, ambassador: ambassador === 1 };
};

const avatar = (path: string | null) => mediaUrl("avatars", path);
const card = (row: ProfileRow, area: string, withLogo = false): MemberProfile => ({
  ...toMemberProfile(row, { image: avatar(row.avatar_path), logo: withLogo ? avatar(row.business_logo_url) : undefined }),
  ...(area && { area }),
});

const LISTED = "status = 'approved' and directory_visible = 1";

/** What this reader may see of each: her Looking for line only where her Lexicon's Looking for tab lets them (0042). */
function asSeen(c: Ctx, rows: ProfileRow[]): ProfileRow[] {
  const readable = lookingForReadable(c, rows);
  return rows.map((r) => {
    const seen = readable.has(r.id) ? r : { ...r, looking_for: "" };
    // A Guest is the basic card alone: her specialty, bio and website are never sent (Lexicon §8).
    return tierHas(r.tier, "fullProfile") ? seen : { ...seen, specialty: "", bio: "", website: "" };
  });
}

/** Approved, listed members within the reader's reach (reach.ts), for approved members and admins only (public_directory()); others get an empty list. */
export function directory({ db, actor }: Ctx): MemberProfile[] {
  const me = requireSession(actor);
  if (!readsDirectory(db, me)) return [];
  const reach = reachOf(db, me);
  const rows = (db.prepare(`select * from profiles where ${LISTED} order by catalogue_number`).all() as ProfileRow[]).filter((r) => reach(r.id));
  const area = areaNames(db);
  return asSeen({ db, actor }, rows).map((row) => card(row, area(row.id), true));
}

/** A member page: always members-only (owner decision, 2026-11-24), so there is no audience left to tell apart. */
export type MemberPage = { member: MemberProfile; neighbors: MemberProfile[] };
const NEIGHBORS = 4;

/**
 * /members/:slug, looked up by catalogue number: approved members and admins see listed (directory-visible) members,
 * as directory() returns them; everyone else (signed out, pending, declined) gets null, the route's 404. Up to four
 * neighbors from her neighborhood, under the same rule. Cards carry no uuid id, only the catalogue number.
 */
export function memberPage({ db, actor }: Ctx, catalogueNumber: number): MemberPage | null {
  if (!actor || !readsDirectory(db, actor)) return null;
  const row = db.prepare(`select * from profiles where ${LISTED} and catalogue_number = ?`).get(catalogueNumber) as ProfileRow | undefined;
  if (!row || !readsMember(db, actor, row.id)) return null;
  const area = areaNames(db);
  const show = (r: ProfileRow) => ({ ...card(r, area(r.id), true), id: `catalogue-${r.catalogue_number}` });
  const neighbors = row.neighborhood
    ? db.prepare(`select * from profiles where ${LISTED} and neighborhood = ? and id <> ? order by catalogue_number limit ${NEIGHBORS}`)
      .all(row.neighborhood, row.id) as ProfileRow[]
    : [];
  const [member, ...rest] = asSeen({ db, actor }, [row, ...neighbors]);
  return { member: show(member!), neighbors: rest.map(show) };
}

/**
 * Her own profile with image URLs, or null. When she is already approved (including the claim path where an
 * application was approved before the account existed), blank fields are filled from her newest approved
 * application — same one-shot draft as admin approve, but skipped when the card is already listed or public
 * (approve itself uses `fromApproval` so a pending saved directory choice still gets the draft).
 */
export function ownProfile({ db, actor }: Ctx): ProfileData | null {
  const me = requireSession(actor);
  let row = db.prepare("select * from profiles where id = ?").get(me.id) as ProfileRow | undefined;
  if (!row) return null;
  if (row.status === "approved") {
    prefillProfileFromApplication(db, me.id);
    row = db.prepare("select * from profiles where id = ?").get(me.id) as ProfileRow;
  }
  const hasApplication = !!db.prepare("select 1 from applications where user_id = ? limit 1").get(me.id);
  return {
    profile: toProfile(row), avatarUrl: avatar(row.avatar_path), logoUrl: avatar(row.business_logo_url), coverUrl: avatar(row.cover_path),
    hasApplication, appliedAt: applicationWaiting(db, me.id), waitingPhoto: waitingPhoto(db, me.id) ?? undefined,
  };
}

const INTROS = 4;

/**
 * Up to four other approved, listed members within her reach, same neighborhood first (T15); without a neighborhood, the first four
 * from anywhere. Like the old profiles policies, only approved members and admins see anyone.
 */
export function intros({ db, actor }: Ctx, neighborhood: string | null): MemberProfile[] {
  const me = requireSession(actor);
  if (!readsDirectory(db, me)) return [];
  const reach = reachOf(db, me);
  const rows = (db.prepare(
    `select * from profiles where id <> ? and ${LISTED}
     order by (case when ? is not null and neighborhood = ? then 0 else 1 end), catalogue_number`,
  ).all(me.id, neighborhood, neighborhood) as ProfileRow[]).filter((r) => reach(r.id)).slice(0, INTROS);
  const area = areaNames(db);
  return asSeen({ db, actor: me }, rows).map((row) => card(row, area(row.id)));
}

// What a member may change on her own card. status, catalogue_number, member_since (and roles) are admin-only
// (the old protect_profile_fields trigger); image paths change only through uploads.
const TEXT_FIELDS = ["full_name", "role_title", "business", "specialty", "bio", "looking_for", "website"] as const;
const FLAGS = ["directory_visible", "public_profile", "directory_public"] as const;
export type ProfilePatch = Partial<Pick<Profile, (typeof TEXT_FIELDS)[number] | (typeof FLAGS)[number] | "neighborhood" | "card_color">>;

/** Self-only edit of her card. Admin-only or unknown fields are rejected, not silently dropped. */
export function saveProfile({ db, actor }: Ctx, patch: unknown): Profile {
  const me = requireSession(actor);
  if (!isObject(patch)) throw bad("profile");
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (key === "full_name") {
      const name = checkProfileName(value);
      if ("error" in name) throw new AccessError(name.error, 400);
      values.push(name.value);
    } else if ((TEXT_FIELDS as readonly string[]).includes(key)) values.push(str(value, key, 1000));
    else if ((FLAGS as readonly string[]).includes(key)) {
      if (typeof value !== "boolean") throw bad(key);
      values.push(value ? 1 : 0);
    } else if (key === "neighborhood") values.push(value === null ? null : str(value, key, 100));
    else if (key === "card_color") {
      if (!(CARD_COLORS as readonly unknown[]).includes(value)) throw bad(key);
      values.push(value as CardColor);
    }
    else throw new AccessError(`You can’t change ${key}.`);
    sets.push(`${key} = ?`);
  }
  if (sets.length) {
    tx(db, () => {
      const before = db.prepare("select looking_for, status, directory_visible from profiles where id = ?").get(me.id) as { looking_for: string; status: MembershipStatus; directory_visible: number } | undefined;
      // Her yes to visitors (0086) is given only by a card that is approved and listed as this save leaves it; the trigger
      // takes it back when she is unlisted or stops being approved, so it never outlives either.
      if (patch.directory_public === true) {
        if (before?.status !== "approved") throw new AccessError("Visitors meet only members who have been welcomed in.", 400);
        if (!(patch.directory_visible ?? before.directory_visible === 1)) throw new AccessError("Turn on your place in the member directory first: visitors only meet members who are listed.", 400);
      }
      db.prepare(`update profiles set ${sets.join(", ")} where id = ?`).run(...values, me.id);
      const after = db.prepare("select looking_for from profiles where id = ?").get(me.id) as { looking_for: string } | undefined;
      // Her Looking for post (SYE-84) follows the answer written here too; her listing only hides or shows it (the feed's rule).
      if (before && after && before.looking_for.trim() !== after.looking_for.trim()) syncLookingFor(db, me.id, after.looking_for);
    });
  }
  return toProfile(db.prepare("select * from profiles where id = ?").get(me.id) as ProfileRow);
}

export type ImageKind = "avatar" | "logo" | "cover";

const IMAGE_COLUMN = { avatar: "avatar_path", logo: "business_logo_url", cover: "cover_path" } as const;

/**
 * Stores a portrait, business logo or cover image in `ownerId`'s folder and points her card at it, then deletes the file it
 * replaced, so each member keeps only her current one of each on disk. Who may do it is the caller's to check:
 * herself (`uploadImage`) or an admin (`setMemberPhoto`, whose log row is written by `also`, in the same transaction).
 */
export function storeImage(db: DB, ownerId: string, kind: ImageKind, bytes: Uint8Array, also?: () => void): Profile {
  const ext = checkImage(bytes);
  const name = `${ownerId}/${kind}-${Date.now()}.${ext}`;
  writeMedia("avatars", name, bytes);
  const column = IMAGE_COLUMN[kind];
  const { old, row } = tx(db, () => {
    const previous = (db.prepare(`select ${column} as path from profiles where id = ?`).get(ownerId) as { path: string | null } | undefined)?.path;
    db.prepare(`update profiles set ${column} = ? where id = ?`).run(name, ownerId);
    also?.();
    return { old: previous, row: db.prepare("select * from profiles where id = ?").get(ownerId) as ProfileRow };
  });
  // After the commit: a failed update never loses the file her card still shows.
  if (old && old !== name) afterCommit(db, () => removeMedia("avatars", old));
  return toProfile(row);
}

/** Her own portrait, logo or cover image. */
export const uploadImage = ({ db, actor }: Ctx, kind: ImageKind, bytes: Uint8Array): Profile =>
  storeImage(db, requireSession(actor).id, kind, bytes);

/** Clears an image of hers (what others see) first, then deletes the file; a leftover file is harmless. As `storeImage`, the caller checks who. */
export function clearImage(db: DB, ownerId: string, kind: ImageKind, also?: () => void): Profile {
  const column = IMAGE_COLUMN[kind];
  const profile = tx(db, () => {
    const old = (db.prepare(`select ${column} as path from profiles where id = ?`).get(ownerId) as { path: string | null } | undefined)?.path;
    db.prepare(`update profiles set ${column} = null where id = ?`).run(ownerId);
    also?.();
    return { old, row: db.prepare("select * from profiles where id = ?").get(ownerId) as ProfileRow };
  });
  const { old } = profile;
  if (old) afterCommit(db, () => removeMedia("avatars", old));
  return toProfile(profile.row);
}

/** Her own logo, taken off. */
export const removeLogo = ({ db, actor }: Ctx): Profile => clearImage(db, requireSession(actor).id, "logo");
/** Her page's cover image, taken off. */
export const removeCover = ({ db, actor }: Ctx): Profile => clearImage(db, requireSession(actor).id, "cover");
/** Her own portrait, taken off: her initials show again. */
export const removePortrait = ({ db, actor }: Ctx): Profile => clearImage(db, requireSession(actor).id, "avatar");

export const MAX_UPLOAD_REQUEST = 6 * 1024 * 1024;

/** POST /api/images (FormData `kind`, `file`): size and session are checked before the body is read. */
export function uploadImageRequest(c: Ctx, request: Request): Promise<Response> {
  return respond(async () => {
    checkSize(request, MAX_UPLOAD_REQUEST);
    requireSession(c.actor);
    const form = await readForm(request);
    const kind = form.get("kind");
    // An event's cover (admins): stored on the site, its address saved on the event by the editor.
    if (kind === "event-cover") {
      requireAdmin(c.db, c.actor);
      const bytes = await fileBytes(form);
      if (form.get("eve") === "1") {
        const { stageUpload } = await import("@/features/eve/uploads.server");
        return stageUpload(c, "event-cover", bytes);
      }
      return { url: storeUploadedCover(bytes) };
    }
    // An event flyer: only ever kept for Eve's chat, which reads it and makes a draft event with it as its cover.
    if (kind === "event-flyer") {
      requireAdmin(c.db, c.actor);
      if (form.get("eve") !== "1") throw bad("upload");
      const { stageUpload } = await import("@/features/eve/uploads.server");
      return stageUpload(c, "event-flyer", await fileBytes(form));
    }
    // A member's portrait set by an admin, who names her: `member` (an account) or `imported` (a record not claimed yet) or `application` (an approved one with no account).
    if (kind === "member-photo") {
      requireAdmin(c.db, c.actor);
      const bytes = await fileBytes(form);
      if (form.get("eve") === "1") {
        const { stageUpload } = await import("@/features/eve/uploads.server");
        return stageUpload(c, "member-photo", bytes);
      }
      const { setMemberPhoto } = await import("@/features/admin/member-photo.server");
      setMemberPhoto(c, Object.fromEntries(["member", "imported", "application"].filter((key) => form.has(key)).map((key) => [key, form.get(key)])), bytes);
      return { saved: true };
    }
    // One of her portfolio photos, with her words for what it shows (src/features/portfolio/).
    if (kind === "portfolio") {
      const { addPortfolioPhoto } = await import("@/features/portfolio/portfolio.server");
      return addPortfolioPhoto(c, form.get("alt"), await fileBytes(form), request.headers.get("idempotency-key"));
    }
    if (kind !== "avatar" && kind !== "logo" && kind !== "cover") throw bad("upload");
    return uploadImage(c, kind, await fileBytes(form));
  });
}
