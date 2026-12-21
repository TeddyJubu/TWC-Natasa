// Server-only: following (owner's decision, 2026-12-21; migration 0087). A member follows another member of her own
// constellation; the feed's Following tab (feed.server.ts, `scope: "following"`) then reads the posts of those she
// follows, newest first. Nothing about who follows whom leaves the follower: the member followed is told nothing and
// counts nothing, and a follow is read only by the member who made it (`myFollows`).
//
// A post stays in its writer's constellation (reach.ts), so only a member of her constellation can be followed: any
// other is refused here, and a follow whose pair has since moved apart stays in its table, unread, since the Following
// tab asks the feed's own reach (`feedWriters`) every time. Both ids cascade from their account (erasePerson).
import type { Ctx } from "@/server/context.server";
import { AccessError, isMember, requireMember } from "@/server/guard";
import { readsDirectory, requireFeature } from "@/server/entitlements";
import { constellationOf, readsMember, reachOf } from "@/server/reach";
import { bad, isObject } from "@/server/validate";

/** The member behind a catalogue number, when she is approved and listed in the directory. */
const listed = (c: Ctx, n: number) => c.db.prepare(
  "select id from profiles where catalogue_number = ? and status = 'approved' and directory_visible = 1",
).get(n) as { id: string } | undefined;

/** A catalogue number from the browser: a whole number from 1. */
function numberOf(v: unknown): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1) throw bad("member");
  return v;
}

/**
 * Follows (`on`) or stops following a member, by her catalogue number; idempotent either way. Returns whether she
 * follows her now. Following is refused for anyone but an approved member whose plan reads the directory (an admin with
 * no membership has no constellation to follow in), for a member she can't read, for herself, and for a member of
 * another constellation (409 `OTHER_CONSTELLATION`). Stopping is never refused to a member: it only takes her own row
 * away, whoever the member has become and whatever her plan is now.
 */
export function setFollow(c: Ctx, input: unknown): { following: boolean } {
  const me = requireMember(c.db, c.actor);
  if (!isObject(input) || typeof input.on !== "boolean") throw bad("follow");
  const n = numberOf(input.member);
  if (!input.on) {
    c.db.prepare("delete from follows where follower_id = ? and followed_id = (select id from profiles where catalogue_number = ?)").run(me.id, n);
    return { following: false };
  }
  requireFeature(c.db, c.actor, "directory");
  if (!isMember(c.db, me.id)) throw new AccessError("Only members follow members.");
  const own = c.db.prepare("select catalogue_number as n from profiles where id = ?").get(me.id) as { n: number | null } | undefined;
  if (own?.n === n) throw new AccessError("That’s your own profile.", 400);
  const to = listed(c, n);
  // As the member's page answers one she can't open: no word on whether she exists.
  if (!to || !readsMember(c.db, me, to.id)) throw new AccessError("We couldn’t find that member in the directory.", 404);
  const mine = constellationOf(c.db, me.id);
  if (!mine || constellationOf(c.db, to.id) !== mine) {
    throw new AccessError("You can follow members of your own constellation: a post stays in its writer’s constellation.", 409, "OTHER_CONSTELLATION");
  }
  c.db.prepare("insert into follows (follower_id, followed_id) values (?, ?) on conflict do nothing").run(me.id, to.id);
  return { following: true };
}

/**
 * The catalogue numbers of the members she follows and can still follow (approved, listed, in her constellation and
 * reached by her plan), oldest follow first. Only her own: no one else's follows, and no counts of who follows her, are read anywhere.
 */
export function myFollows(c: Ctx): number[] {
  const me = requireMember(c.db, c.actor);
  const mine = readsDirectory(c.db, me) ? constellationOf(c.db, me.id) : undefined;
  if (!mine) return [];
  const reach = reachOf(c.db, me);
  const rows = c.db.prepare(
    `select p.id, p.catalogue_number as n from follows f join profiles p on p.id = f.followed_id
     where f.follower_id = ? and p.status = 'approved' and p.directory_visible = 1 and p.catalogue_number is not null
     order by f.created_at, p.catalogue_number`,
  ).all(me.id) as { id: string; n: number }[];
  return rows.filter((r) => reach(r.id) && constellationOf(c.db, r.id) === mine).map((r) => r.n);
}
