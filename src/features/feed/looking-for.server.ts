// Server-only: her Lexicon "Looking for" answer as a feed post (Lexicon spec §5.7, "What she posts under Looking for
// appears in her constellation's feed, so others can reply"; task SYE-84). One post of kind 'ask' per member, marked
// `looking_for` (migration 0055): written when she sets or changes her answer, removed when she clears it. Only a
// listed member whose tier has feed posts gets one; the feed shows it only while that is still so, and only to a reader
// her Looking for tab lets see it (feed.server.ts).
import { randomUUID } from "node:crypto";
import type { DB } from "@/server/db";
import { BENEFITS, tierHas } from "@/features/membership/plans";

/** Tiers whose members' Looking for reaches the feed: those with feed posts, so never Guest. */
export const LOOKING_TIERS = (Object.keys(BENEFITS) as (keyof typeof BENEFITS)[]).filter((t) => tierHas(t, "feedPosts"));
/** A looking-for post's author (alias `a`) is still listed on a tier that posts. */
export const LOOKING_SHOWN = `(p.looking_for = 0 or (a.status = 'approved' and a.directory_visible = 1 and a.tier in (${LOOKING_TIERS.map((t) => `'${t}'`).join(", ")})))`;

/**
 * Brings her Looking for post in line with her answer, inside the caller's transaction. A changed answer is a new post
 * (at the top of the feed, with no loves or replies to the old words); the same answer leaves it alone.
 */
export function syncLookingFor(db: DB, userId: string, answer: string, now = Date.now()): void {
  const text = answer.trim();
  const row = db.prepare("select status, directory_visible, tier from profiles where id = ?").get(userId) as { status: string; directory_visible: number; tier: string } | undefined;
  const eligible = !!text && !!row && row.status === "approved" && row.directory_visible === 1 && tierHas(row.tier, "feedPosts");
  const current = db.prepare("select id, body from feed_posts where author_id = ? and looking_for = 1").get(userId) as { id: string; body: string } | undefined;
  if (current && eligible && current.body === text) return;
  if (current) db.prepare("delete from feed_posts where id = ?").run(current.id);
  if (!eligible) return;
  db.prepare("insert into feed_posts (id, author_id, kind, body, looking_for, created_at) values (?, ?, 'ask', ?, 1, ?)")
    .run(randomUUID(), userId, text, new Date(now).toISOString());
}
