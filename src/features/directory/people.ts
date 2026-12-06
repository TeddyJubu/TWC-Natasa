// The directory's people as its cards show them: a member's own facts and the constellation her neighborhood is in.
import type { MemberProfile } from "@/index";
import { AREAS, areaOfPlace } from "@/features/applications/schema";
import { conName, conOfHood, type ConId } from "./constellations";

/** One card in the grid. */
export type Person = {
  key: string; name: string; role: string; business: string; hood: string; con?: ConId; image?: string;
  /** Her own line (her bio). */
  line?: string;
  /** The database record, when she is a member the viewer may read. */
  member?: MemberProfile;
};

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

export function fromMember(m: MemberProfile): Person {
  return { key: m.id, name: m.name, role: m.role, business: m.business, hood: m.neighborhood, con: m.neighborhood ? conOf(m.neighborhood) : undefined, image: m.image, line: m.bio.trim() || undefined, member: m };
}

export const whereOf = (p: Person) => [p.hood, p.con && conName(p.con)].filter(Boolean).join(" · ");
