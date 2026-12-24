// Server-only: a member's portfolio (the canvas's Portfolio block on "My profile"; migration 0081). A few photos of her
// work, each with her own words for what it shows, in her avatars folder, so `canSeeAvatarFolder` (media.ts) says who
// may open a file and the folder goes with her account. They are part of the full profile: a Guest's page is its cover only.
import { createHash } from "node:crypto";
import type { Ctx } from "@/server/context.server";
import { afterCommit, tx, type DB } from "@/server/db";
import { may, requireFeature } from "@/server/entitlements";
import { readsMember } from "@/server/reach";
import { AccessError, requireMember } from "@/server/guard";
import { checkImage, mediaUrl, removeMedia, writeMedia } from "@/server/media";
import { replays } from "@/server/replays";
import { bad, isObject } from "@/server/validate";
import { catalogueFromSlug } from "@/features/members/map";
import { tierHas } from "@/features/membership/plans";
import { PORTFOLIO_ALT_MAX, PORTFOLIO_MAX, type MemberPortfolio, type OwnPortfolio, type PortfolioPhoto } from "./portfolio";

const photosOf = (db: DB, userId: string): PortfolioPhoto[] =>
  (db.prepare("select id, path, alt from portfolio_photos where user_id = ? order by id").all(userId) as { id: number; path: string; alt: string }[])
    .map((r) => ({ id: r.id, url: mediaUrl("avatars", r.path)!, alt: r.alt }));

/** Her own photos, approved members and admins. */
export function ownPortfolio({ db, actor }: Ctx): OwnPortfolio {
  const me = requireMember(db, actor);
  return { open: may(db, me, "fullProfile"), photos: photosOf(db, me.id) };
}

/**
 * The photos on the page at `slug`, or null when this reader may not see them or there are none: the Lexicon page's own
 * rule (an approved member or admin whose plan and constellation reach her, a listed owner or herself, a tier with the full profile).
 */
export function memberPortfolio({ db, actor }: Ctx, slug: string): MemberPortfolio | null {
  const n = catalogueFromSlug(slug);
  if (!actor || n === null) return null;
  const owner = db.prepare("select id, tier from profiles where catalogue_number = ? and status = 'approved' and (directory_visible = 1 or id = ?)")
    .get(n, actor.id) as { id: string; tier: string } | undefined;
  if (!owner || !tierHas(owner.tier, "fullProfile")) return null;
  const own = owner.id === actor.id;
  if (!readsMember(db, actor, owner.id)) return null;
  const photos = photosOf(db, owner.id);
  return photos.length ? { own, photos } : null;
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** A photo sent again because its answer was lost is the one already there. */
const addedOnce = replays<void>();

/** Adds one of hers, with what it shows. The file is written first and taken back when the row is refused. */
export function addPortfolioPhoto(c: Ctx, alt: unknown, bytes: Uint8Array, attempt?: unknown): OwnPortfolio {
  const me = requireFeature(c.db, c.actor, "fullProfile");
  if (typeof alt !== "string" || CONTROL.test(alt)) throw bad("description");
  const words = alt.trim();
  if (!words) throw new AccessError("Say what the photo shows.", 400);
  if ([...words].length > PORTFOLIO_ALT_MAX) throw new AccessError(`Please keep the description to ${PORTFOLIO_ALT_MAX} characters.`, 400);
  addedOnce(attempt, [me.id], [words, createHash("sha256").update(bytes).digest("hex")], () => store(c, me.id, words, bytes));
  return ownPortfolio(c);
}

function store(c: Ctx, userId: string, words: string, bytes: Uint8Array): void {
  const full = () => {
    const { n } = c.db.prepare("select count(*) as n from portfolio_photos where user_id = ?").get(userId) as { n: number };
    if (n >= PORTFOLIO_MAX) throw new AccessError(`You can keep ${PORTFOLIO_MAX} photos. Remove one to add another.`, 409, "LIMIT");
  };
  full();
  const path = `${userId}/portfolio-${crypto.randomUUID()}.${checkImage(bytes)}`;
  writeMedia("avatars", path, bytes);
  try {
    tx(c.db, () => {
      full();
      c.db.prepare("insert into portfolio_photos (user_id, path, alt) values (?, ?, ?)").run(userId, path, words);
    });
  } catch (error) {
    removeMedia("avatars", path);
    throw error;
  }
}

/** Takes one of hers off: the row, then its file. */
export function removePortfolioPhoto(c: Ctx, input: unknown): OwnPortfolio {
  const me = requireMember(c.db, c.actor);
  const id = isObject(input) ? input.id : undefined;
  if (typeof id !== "number" || !Number.isSafeInteger(id)) throw bad("photo");
  tx(c.db, () => {
    const row = c.db.prepare("delete from portfolio_photos where id = ? and user_id = ? returning path").get(id, me.id) as { path: string } | undefined;
    if (!row) throw new AccessError("We couldn’t find that photo.", 404);
    afterCommit(c.db, () => removeMedia("avatars", row.path));
  });
  return ownPortfolio(c);
}
