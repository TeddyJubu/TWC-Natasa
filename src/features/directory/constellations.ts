// The five constellations and where a neighborhood falls among them, for the directory's map, cards and filters.
import { CONSTELLATIONS as CANVAS } from "@/app/canvas/constellations";
import GEO from "./map-geo.json";

export type ConId = "nb" | "wq" | "sb" | "uptown" | "downtown";
const ID = { NB: "nb", WQ: "wq", SB: "sb", UP: "uptown", DT: "downtown" } as const satisfies Record<(typeof CANVAS)[number]["short"], ConId>;
/** The five constellations, named and labelled as the home page has them (`src/app/canvas/constellations.ts`); `live`
 *  is whether the constellation is live for its members even while its public band is frozen ("Coming soon"). */
export const CONSTELLATIONS: { id: ConId; name: string; status: string; live: boolean }[] =
  CANVAS.map((c) => ({ id: ID[c.short], name: c.name, status: c.status, live: c.live }));
/** The constellation a roster entry's short code names ("NB" → nb). */
export const conOfShort = (short: (typeof CANVAS)[number]["short"]): ConId => ID[short];
export const conName = (id: ConId) => CONSTELLATIONS.find((c) => c.id === id)!.name;
/** The group's whole name as the home page's band and the footer write it ("North Brooklyn Women Collective", "Western Queens Women’s Collective"); the email banner's words. */
export const conFullName = (id: ConId) => CANVAS.find((c) => ID[c.short] === id)!.full;
/** The constellation a full name names ("Western Queens" → wq), or undefined for any other. */
export const conOfName = (name: string): ConId | undefined => CONSTELLATIONS.find((c) => c.name === name)?.id;

const hoods = GEO as unknown as { con: Record<ConId, { hoods: Record<string, unknown> }> };
/** The neighborhood a name belongs to on the map, if the map draws it. */
export function conOfHood(hood: string): ConId | undefined {
  return (Object.keys(hoods.con) as ConId[]).find((id) => Object.hasOwn(hoods.con[id].hoods, hood));
}
/** The names of the neighborhoods the map draws in one constellation. */
export const mapHoodNames = (id: ConId): string[] => Object.keys(hoods.con[id].hoods);
