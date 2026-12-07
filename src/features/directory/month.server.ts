// "This month" on a member's profile (the Lexicon spec §3): the events she said she's going to, from her Cal RSVPs.
// Read only for a reader who may see that tab of hers (T-B's tabVisibleTo: a listed member, her own page, and her
// choice of who sees it); anyone else gets null, the same answer as no such member.
import type { Ctx } from "@/server/context.server";
import { goingSoon } from "@/features/cal/cal.server";
import { tabVisibleTo } from "@/features/lexicon/lexicon.server";
import { catalogueFromSlug } from "@/features/members/map";
import type { MonthEvent } from "./lexicon-shape";

export async function profileMonth({ db, actor }: Ctx, slug: string, now = Date.now()): Promise<MonthEvent[] | null> {
  const n = catalogueFromSlug(slug);
  if (!actor || n === null) return null;
  const owner = db.prepare(`select p.id, u.email from profiles p join "user" u on u.id = p.id where p.catalogue_number = ?`).get(n) as { id: string; email: string } | undefined;
  if (!owner || !tabVisibleTo(db, actor, owner.id, "month")) return null;
  const events = await goingSoon(db, owner.email, now);
  // She may have hidden the tab while Cal answered: asked again before anything leaves.
  if (!tabVisibleTo(db, actor, owner.id, "month")) return null;
  return events.map((e) => ({ id: e.id, slug: e.slug, title: e.title, starts_at: e.starts_at, location: e.location, neighborhood: e.neighborhood }));
}
