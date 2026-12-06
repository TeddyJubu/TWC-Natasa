// The directory's people as its cards show them: a member's own facts and the constellation her neighborhood is in.
import type { MemberProfile } from "@/index";
import { areaOfPlace } from "@/features/applications/schema";
import { conName, conOfHood, type ConId } from "./constellations";

/** One card in the grid. */
export type Person = {
  key: string; name: string; role: string; business: string; hood: string; con?: ConId; image?: string;
  /** Her own line (her bio). */
  line?: string;
  /** The database record, when she is a member the viewer may read. */
  member?: MemberProfile;
};

/** A member's constellation: her neighborhood's on the map, else her area's (the club's Queens is Western Queens). */
const conOf = (hood: string): ConId | undefined => {
  const area = areaOfPlace(hood)?.id;
  return conOfHood(hood) ?? (area === "north-brooklyn" ? "nb" : area === "queens" ? "wq" : undefined);
};

export function fromMember(m: MemberProfile): Person {
  return { key: m.id, name: m.name, role: m.role, business: m.business, hood: m.neighborhood, con: m.neighborhood ? conOf(m.neighborhood) : undefined, image: m.image, line: m.bio.trim() || undefined, member: m };
}

export const whereOf = (p: Person) => [p.hood, p.con && conName(p.con)].filter(Boolean).join(" · ");
