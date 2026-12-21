// Server-only: the public neighborhood list (anyone reads neighborhoods, 0001) and the search that finds one from what a
// member types.
import type { Ctx } from "@/server/context.server";
import { requireSession } from "@/server/guard";
import { mediaUrl } from "@/server/media";
import { HttpError, rateLimit } from "@/server/request";
import { bad, isObject, str } from "@/server/validate";
import { TEXT_MAX, matchPlace, type PlaceAnswer } from "./place-match";
import type { Neighborhood } from "./queries";

export type NeighborhoodRow = { slug: string; name: string; color: string; logo_path: string | null; sort_order: number; active: boolean; created_at: string };

export const neighborhoodRows = ({ db }: Ctx): NeighborhoodRow[] =>
  (db.prepare("select * from neighborhoods order by sort_order, name").all() as (Omit<NeighborhoodRow, "active"> & { active: number })[])
    .map((row) => ({ ...row, active: row.active === 1 }));

export const listNeighborhoods = (c: Ctx): Neighborhood[] =>
  neighborhoodRows(c).map((row) => ({
    slug: row.slug, name: row.name, color: row.color, logoUrl: mediaUrl("neighborhood-logos", row.logo_path) ?? null, active: row.active,
  }));

// ponytail: in memory, per member (see rateLimit): this only stops a script, a person looking for her place needs a few.
const searches = rateLimit(20, 10 * 60 * 1000);

/**
 * "Where do you live?": the neighborhood, constellation or ZIP that her address, ZIP code or neighborhood name (as she
 * typed it, spelled right or not) points to, from the club's own lists and nothing else (owner's request, 2026-12-21).
 * Anyone signed in, as `saveProfile` is: the profile's neighborhood is the same choice for a member and one still waiting.
 * The text is read here once and thrown away: it is never stored, logged, put in an error, an audit row or an address,
 * and the answer holds only names from our own lists (`matchPlace`). Her choice is saved only as the neighborhood, by
 * `saveProfile`, as the list's always was.
 */
export function findNeighborhood(c: Ctx, input: unknown): PlaceAnswer {
  const me = requireSession(c.actor);
  if (!isObject(input)) throw bad("search");
  const text = str(input.text, "search", TEXT_MAX);
  if (!searches(me.id)) throw new HttpError("That’s a lot of searches just now. Please wait a few minutes, or choose from the list.", 429);
  try {
    return matchPlace(text, neighborhoodRows(c).filter((n) => n.active));
  } catch {
    // Whatever went wrong, the text stays out of the log (publicError logs what it doesn't know).
    throw new HttpError("We couldn’t look that up just now. Please choose from the list.", 500);
  }
}
