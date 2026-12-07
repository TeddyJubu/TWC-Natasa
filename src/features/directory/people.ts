// Shared constellation lookups: a neighborhood's or an application's constellation, for the neighborhood pages, the
// Lexicon's visibility rules, ambassadors and the admin panels' filters.
import { AREAS, areaOfPlace } from "@/features/applications/schema";
import { conOfHood, type ConId } from "./constellations";

/** Each join-form area's constellation (the club's Queens is Western Queens). */
const CON_OF_AREA: Record<string, ConId> = { "north-brooklyn": "nb", queens: "wq", "brownstone-brooklyn": "sb", "uptown-manhattan": "uptown", "downtown-manhattan": "downtown" };
const conOfAreaId = (id: string | undefined): ConId | undefined => (id && Object.hasOwn(CON_OF_AREA, id) ? CON_OF_AREA[id] : undefined);

/** A member's constellation: her neighborhood's on the map, else her area's. */
export const conOf = (hood: string): ConId | undefined => {
  const name = hood.split(",")[0]!.trim(); // imported records may say "Greenpoint, Brooklyn"
  return conOfHood(name) ?? conOfAreaId(areaOfPlace(name)?.id);
};

/** An application's constellation: the area she applied through (its stored name), else her neighborhood's. */
export const conOfApplication = (area: unknown, hood: string | null | undefined): ConId | undefined =>
  conOfAreaId(AREAS.find((a) => a.name === area)?.id) ?? (hood ? conOf(hood) : undefined);
