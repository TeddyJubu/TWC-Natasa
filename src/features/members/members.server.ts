// Server-only: profiles, the directory and member images. The access rules are the old RLS policies
// (0001 members-only directory, 0000/0001 self-only profile edits + protect_profile_fields).
import type { MemberProfile } from "@/index";
import type { Ctx } from "@/server/context.server";
import { tx } from "@/server/db";
import { storeUploadedCover } from "@/server/covers";
import { AccessError, requireAdmin, requireSession } from "@/server/guard";
import { readsDirectory } from "@/server/entitlements";
import { checkImage, mediaUrl, removeMedia, writeMedia } from "@/server/media";
import { bad, isObject, str } from "@/server/validate";
import { checkSize, fileBytes, readForm, respond } from "@/server/request";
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
  bio: string; looking_for: string; website: string; avatar_path: string | null; business_logo_url: string | null;
  directory_visible: boolean; public_profile: boolean; status: MembershipStatus; catalogue_number: number | null;
  member_since: string | null; card_color: CardColor; created_at: string; updated_at: string;
  /** Admin-set (0042, ruling 6): never hers to change. */
  tier: Tier; founding: boolean; ambassador: boolean;
  /** Her "Currently" line (0042), saved through the Lexicon. */
  currently: string;
};

/** `hasApplication`: she has applied (any status), so /account needn't point her at /join. */
export type ProfileData = { profile: Profile; avatarUrl: string | undefined; logoUrl?: string; hasApplication: boolean };
type ProfileRow = Omit<Profile, "directory_visible" | "public_profile" | "founding" | "ambassador"> & {
  directory_visible: number; public_profile: number; founding: number; ambassador: number; card_prompts?: string; application_draft_at?: string | null;
};

export const toProfile = (row: ProfileRow): Profile => {
  const { application_draft_at: _draft, card_prompts: _picks, directory_visible, public_profile, founding, ambassador, ...rest } = row;
  return { ...rest, directory_visible: directory_visible === 1, public_profile: public_profile === 1, founding: founding === 1, ambassador: ambassador === 1 };
};

const avatar = (path: string | null) => mediaUrl("avatars", path);
const card = (row: ProfileRow, withLogo = false): MemberProfile =>
  toMemberProfile(row, { image: avatar(row.avatar_path), logo: withLogo ? avatar(row.business_logo_url) : undefined });

const LISTED = "status = 'approved' and directory_visible = 1";

/** Her Looking for line only where her Lexicon's Looking for tab lets this reader see it (0042). */
function withLookingFor(c: Ctx, rows: ProfileRow[]): ProfileRow[] {
  const readable = lookingForReadable(c, rows);
  return rows.map((r) => (readable.has(r.id) ? r : { ...r, looking_for: "" }));
}

/** Approved, listed members, for approved members not on the guest tier and admins only (public_directory(); Tiers §2); others get an empty list. */
export function directory({ db, actor }: Ctx): MemberProfile[] {
  const me = requireSession(actor);
  if (!readsDirectory(db, me)) return [];
  const rows = db.prepare(`select * from profiles where ${LISTED} order by catalogue_number`).all() as ProfileRow[];
  return withLookingFor({ db, actor }, rows).map((row) => card(row, true));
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
  if (!row) return null;
  const show = (r: ProfileRow) => ({ ...card(r, true), id: `catalogue-${r.catalogue_number}` });
  const neighbors = row.neighborhood
    ? db.prepare(`select * from profiles where ${LISTED} and neighborhood = ? and id <> ? order by catalogue_number limit ${NEIGHBORS}`)
      .all(row.neighborhood, row.id) as ProfileRow[]
    : [];
  const [member, ...rest] = withLookingFor({ db, actor }, [row, ...neighbors]);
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
  return { profile: toProfile(row), avatarUrl: avatar(row.avatar_path), logoUrl: avatar(row.business_logo_url), hasApplication };
}

const INTROS = 4;

/**
 * Up to four other approved, listed members, same neighborhood first (T15); without a neighborhood, the first four
 * from anywhere. Like the old profiles policies, only approved members and admins see anyone.
 */
export function intros({ db, actor }: Ctx, neighborhood: string | null): MemberProfile[] {
  const me = requireSession(actor);
  if (!readsDirectory(db, me)) return [];
  const rows = db.prepare(
    `select * from profiles where id <> ? and ${LISTED}
     order by (case when ? is not null and neighborhood = ? then 0 else 1 end), catalogue_number limit ${INTROS}`,
  ).all(me.id, neighborhood, neighborhood) as ProfileRow[];
  return withLookingFor({ db, actor: me }, rows).map((row) => card(row));
}

// What a member may change on her own card. status, catalogue_number, member_since (and roles) are admin-only
// (the old protect_profile_fields trigger); image paths change only through uploads.
const TEXT_FIELDS = ["full_name", "role_title", "business", "specialty", "bio", "looking_for", "website"] as const;
const FLAGS = ["directory_visible", "public_profile"] as const;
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
      const before = db.prepare("select looking_for, directory_visible from profiles where id = ?").get(me.id) as { looking_for: string; directory_visible: number } | undefined;
      db.prepare(`update profiles set ${sets.join(", ")} where id = ?`).run(...values, me.id);
      const after = db.prepare("select looking_for, directory_visible from profiles where id = ?").get(me.id) as { looking_for: string; directory_visible: number } | undefined;
      // Her Looking for post (SYE-84) follows the answer written here too, and her listing: unlisted, it goes; listed again, it's back.
      if (before && after && (before.looking_for.trim() !== after.looking_for.trim() || before.directory_visible !== after.directory_visible)) {
        syncLookingFor(db, me.id, after.looking_for);
      }
    });
  }
  return toProfile(db.prepare("select * from profiles where id = ?").get(me.id) as ProfileRow);
}

export type ImageKind = "avatar" | "logo";

/**
 * Stores a portrait or business logo in her own folder and points her card at it, then deletes the file it
 * replaced, so each member keeps only her current portrait and logo on disk.
 */
export function uploadImage({ db, actor }: Ctx, kind: ImageKind, bytes: Uint8Array): Profile {
  const me = requireSession(actor);
  const ext = checkImage(bytes);
  const name = `${me.id}/${kind}-${Date.now()}.${ext}`;
  writeMedia("avatars", name, bytes);
  const column = kind === "avatar" ? "avatar_path" : "business_logo_url";
  const { old, row } = tx(db, () => {
    const previous = (db.prepare(`select ${column} as path from profiles where id = ?`).get(me.id) as { path: string | null } | undefined)?.path;
    db.prepare(`update profiles set ${column} = ? where id = ?`).run(name, me.id);
    return { old: previous, row: db.prepare("select * from profiles where id = ?").get(me.id) as ProfileRow };
  });
  // After the commit: a failed update never loses the file her card still shows.
  if (old && old !== name) removeMedia("avatars", old);
  return toProfile(row);
}

/** Clears her logo (what others see) first, then deletes the file; a leftover file is harmless. */
export function removeLogo({ db, actor }: Ctx): Profile {
  const me = requireSession(actor);
  const profile = tx(db, () => {
    const old = (db.prepare("select business_logo_url from profiles where id = ?").get(me.id) as { business_logo_url: string | null } | undefined)
      ?.business_logo_url;
    db.prepare("update profiles set business_logo_url = null where id = ?").run(me.id);
    return { old, row: db.prepare("select * from profiles where id = ?").get(me.id) as ProfileRow };
  });
  if (profile.old) removeMedia("avatars", profile.old);
  return toProfile(profile.row);
}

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
      return { url: storeUploadedCover(await fileBytes(form)) };
    }
    if (kind !== "avatar" && kind !== "logo") throw bad("upload");
    return uploadImage(c, kind, await fileBytes(form));
  });
}
