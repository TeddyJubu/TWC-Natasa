// Server-only: My market (Nataša's Lexicon spec §3 "Items to sell, swap or give away, plus member-only offers", §8;
// task SYE-65; migration 0047). A member keeps a few text listings on her profile's My market tab; who reads the tab is
// the Lexicon's rule (canSee, lexicon.server.ts) on her market_visibility, so only approved members and admins read it
// and only of listed members (and herself). A Guest's tier carries no market (§8: the cover only), and how many
// listings a paid tier keeps is MARKET_ITEMS in plans.ts. Offers are members-only whatever the tab says, and one past
// its end date is shown to nobody but her. An admin may take a listing down; that is logged in audit_log.
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { AccessError, isAdmin, isMember, requireAdmin, requireMember } from "@/server/guard";
import { replays } from "@/server/replays";
import { bad, blank, isObject, oneOf } from "@/server/validate";
import { logAudit } from "@/server/audit-log";
import { firstName } from "@/server/notify";
import { catalogueFromSlug } from "@/features/members/map";
import { canSee, type Reader } from "@/features/lexicon/lexicon.server";
import { VISIBILITIES, type Tier, type Visibility } from "@/features/lexicon/prompts";
import { MARKET_ITEMS, tierHas } from "@/features/membership/plans";
import { may, readsDirectory, requireFeature } from "@/server/entitlements";
import { constellationOf, reachOf } from "@/server/reach";
import { MARKET_KINDS, MARKET_LIMITS, type MarketItemView, type MarketKind, type MarketTab, type OwnMarket } from "./market";

type ItemRow = { id: number; user_id: string; kind: MarketKind; title: string; details: string; price: string; ends_on: string | null };
type OwnerRow = { id: string; full_name: string; neighborhood: string | null; tier: Tier; market_visibility: Visibility };

/** Today in New York, as the club's dates are. */
const today = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);

function readerOf({ db, actor }: Ctx): Reader | null {
  if (!actor) return null;
  const admin = isAdmin(db, actor);
  if (!admin && !isMember(db, actor.id)) return null;
  return { id: actor.id, admin, con: constellationOf(db, actor.id), reach: reachOf(db, actor) };
}

const itemsOf = (db: DB, userId: string) =>
  db.prepare("select * from market_items where user_id = ? order by id").all(userId) as ItemRow[];

function view(r: ItemRow, day: string, own: boolean): MarketItemView {
  return {
    id: r.id, kind: r.kind, title: r.title,
    ...(r.details && { details: r.details }),
    ...(r.price && { price: r.price }),
    ...(r.ends_on && { endsOn: r.ends_on }),
    ...(own && r.ends_on !== null && r.ends_on < day && { expired: true as const }),
  };
}

/**
 * The My market tab of the member at `slug`, or null whenever this reader may not see it: not an approved member or
 * admin, an owner who is not listed (unless it is her own), a tier with no market, a tab she has not opened to this
 * reader, or nothing in it that this reader may see.
 */
export function marketTab(c: Ctx, slug: string, now = new Date()): MarketTab | null {
  const reader = readerOf(c);
  const n = catalogueFromSlug(slug);
  if (!reader || n === null) return null;
  const owner = c.db.prepare(
    `select id, full_name, neighborhood, tier, market_visibility from profiles
     where catalogue_number = ? and status = 'approved' and (directory_visible = 1 or id = ?)`,
  ).get(n, reader.id) as OwnerRow | undefined;
  if (!owner || MARKET_ITEMS[owner.tier] === 0) return null;
  const own = owner.id === reader.id;
  // The guest tier reads no other member (Tiers §2 "Directory and chat rooms: No"; SYE-67).
  if (!own && !readsDirectory(c.db, c.actor)) return null;
  if (!canSee(reader, { id: owner.id, con: constellationOf(c.db, owner.id) }, owner.market_visibility)) return null;
  const day = today(now);
  // Offers are Business's (entitlements, "marketOffers"): one kept from before a change of tier is hers alone.
  const offers = tierHas(owner.tier, "marketOffers");
  const items = itemsOf(c.db, owner.id)
    .filter((r) => own || ((r.kind !== "offer" || offers) && (r.ends_on === null || r.ends_on >= day)))
    .map((r) => view(r, day, own));
  if (!items.length && !own) return null;
  return { name: firstName(owner.full_name), own, admin: reader.admin && !own, items };
}

function ownOf(c: Ctx, id: string, now: Date): OwnMarket {
  const row = c.db.prepare("select tier, market_visibility from profiles where id = ?").get(id) as Pick<OwnerRow, "tier" | "market_visibility"> | undefined;
  if (!row) throw new AccessError("We couldn’t find your profile.", 404);
  const day = today(now);
  return {
    items: itemsOf(c.db, id).map((r) => view(r, day, true)), visibility: row.market_visibility,
    limit: may(c.db, c.actor, "marketSell") ? MARKET_ITEMS[row.tier] || MARKET_ITEMS.member : 0, offers: may(c.db, c.actor, "marketOffers"),
  };
}

/** Her own listings, who reads the tab and her tier's limit: approved members and admins, her own only. */
export function ownMarket(c: Ctx, now = new Date()): OwnMarket {
  return ownOf(c, requireMember(c.db, c.actor).id, now);
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;
function text(v: unknown, what: string, max: number, lines = false): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string" || CONTROL.test(v) || (!lines && /[\r\n]/.test(v))) throw bad(what);
  const t = v.trim();
  if ([...t].length > max) throw new AccessError(`Please keep the ${what} to ${max} characters.`, 400);
  return t;
}

function date(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad("end date");
  const d = new Date(`${v}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw bad("end date");
  return v;
}

/** A new listing sent again because its answer was lost is the one already there. */
const addedOnce = replays<number>();

/**
 * Adds a listing, or changes one of hers (`id`). A price only on something for sale, an end date only on an offer;
 * a new listing past her tier's MARKET_ITEMS is refused, and a Guest has none.
 */
export function saveMarketItem(c: Ctx, input: unknown, now = new Date()): OwnMarket {
  if (!isObject(input)) throw bad("listing");
  const kind = oneOf(input.kind, MARKET_KINDS, "kind");
  // Selling, swapping and giving are Member's and up; her own offers are Business's (Tiers §2, src/server/entitlements.ts).
  const me = requireFeature(c.db, c.actor, kind === "offer" ? "marketOffers" : "marketSell");
  const title = text(input.title, "title", MARKET_LIMITS.title);
  if (blank(title)) throw new AccessError("Give it a title.", 400);
  const details = text(input.details, "details", MARKET_LIMITS.details, true);
  const price = text(input.price, "price", MARKET_LIMITS.price);
  if (price && kind !== "sell") throw new AccessError("Only something for sale has a price.", 400);
  const endsOn = date(input.endsOn);
  if (endsOn && kind !== "offer") throw new AccessError("Only an offer has an end date.", 400);
  const change = (id: number) => c.db.prepare(
    `update market_items set kind = ?, title = ?, details = ?, price = ?, ends_on = ?,
     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ? and user_id = ?`,
  ).run(kind, title, details, price, endsOn, id, me.id).changes > 0;
  const add = () => tx(c.db, () => {
    const tier = (c.db.prepare("select tier from profiles where id = ?").get(me.id) as { tier: Tier } | undefined)?.tier ?? "member";
    const limit = MARKET_ITEMS[tier] || MARKET_ITEMS.member;
    const count = (c.db.prepare("select count(*) as n from market_items where user_id = ?").get(me.id) as { n: number }).n;
    if (count >= limit) throw new AccessError(`You can keep ${limit} listings. Remove one to add another.`, 409, "LIMIT");
    return (c.db.prepare("insert into market_items (user_id, kind, title, details, price, ends_on) values (?, ?, ?, ?, ?, ?) returning id")
      .get(me.id, kind, title, details, price, endsOn) as { id: number }).id;
  });
  if (input.id === undefined) {
    // Sent again after a lost answer, with other words by then: the same listing changed, unless it has gone since.
    addedOnce(input.attempt, [me.id], [kind, title, details, price, endsOn], add, (first) => (change(first) ? first : add()));
  } else {
    if (typeof input.id !== "number" || !Number.isSafeInteger(input.id)) throw bad("listing");
    if (!change(input.id)) throw new AccessError("We couldn’t find that listing.", 404);
  }
  return ownOf(c, me.id, now);
}

/** Removes one of her listings. */
export function deleteMarketItem(c: Ctx, input: unknown, now = new Date()): OwnMarket {
  const me = requireMember(c.db, c.actor);
  const id = isObject(input) ? input.id : undefined;
  if (typeof id !== "number" || !Number.isSafeInteger(id)) throw bad("listing");
  if (!c.db.prepare("delete from market_items where id = ? and user_id = ?").run(id, me.id).changes) {
    throw new AccessError("We couldn’t find that listing.", 404);
  }
  return ownOf(c, me.id, now);
}

/** Who may read her My market tab. */
export function setMarketVisibility(c: Ctx, input: unknown, now = new Date()): OwnMarket {
  const me = requireMember(c.db, c.actor);
  const visibility = oneOf(isObject(input) ? input.visibility : undefined, VISIBILITIES, "visibility");
  c.db.prepare("update profiles set market_visibility = ? where id = ?").run(visibility, me.id);
  return ownOf(c, me.id, now);
}

/** A listing as it shows on a member's page, and whose it is. */
export type ClubListing = MarketItemView & { member: { id: string; name: string } };

/**
 * Admins: the listings on every listed member's My market tab, newest first, each read through `marketTab()` as her
 * page shows it to an admin. The admin's own are read as another's are: none from a hidden tab, no ended offer and no
 * offer her tier doesn't carry.
 */
export function adminMarketListings(c: Ctx, now = new Date()): ClubListing[] {
  requireAdmin(c.db, c.actor);
  const owners = c.db.prepare(
    `select id, full_name, catalogue_number, tier from profiles p where status = 'approved' and directory_visible = 1 and catalogue_number is not null
     and market_visibility <> 'hidden' and exists (select 1 from market_items i where i.user_id = p.id)`,
  ).all() as { id: string; full_name: string; catalogue_number: number; tier: Tier }[];
  return owners
    .flatMap((o) => (marketTab(c, String(o.catalogue_number), now)?.items ?? [])
      .filter((i) => !i.expired && (i.kind !== "offer" || tierHas(o.tier, "marketOffers")))
      .map((i) => ({ ...i, member: { id: o.id, name: o.full_name || "A member" } })))
    .sort((a, b) => b.id - a.id);
}

/** Admins: takes a member's listing down, confirmed, with one `market.item-removed` audit_log row (ids only). */
export function removeMarketItem(c: Ctx, input: unknown): { removed: true } {
  const admin = requireAdmin(c.db, c.actor);
  if (!isObject(input) || input.confirm !== true) throw bad("confirmation");
  const id = input.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id)) throw bad("listing");
  tx(c.db, () => {
    const row = c.db.prepare("delete from market_items where id = ? returning user_id, kind").get(id) as { user_id: string; kind: MarketKind } | undefined;
    if (!row) throw new AccessError("We couldn’t find that listing.", 404);
    logAudit(c.db, { actor: admin.id, kind: "market.item-removed", subject: { type: "market_item", id: String(id) }, detail: { member: row.user_id, kind: row.kind } });
  });
  return { removed: true };
}
