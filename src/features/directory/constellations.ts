// The five constellations and where a neighborhood falls among them, for the directory's map, cards and filters.
import GEO from "./map-geo.json";

export type ConId = "nb" | "wq" | "sb" | "uptown" | "downtown";
/** The five constellations, as the home page names them. */
export const CONSTELLATIONS: { id: ConId; name: string; status: string }[] = [
  { id: "nb", name: "North Brooklyn", status: "Live · Founding 50" },
  { id: "wq", name: "Western Queens", status: "Live" },
  { id: "sb", name: "Brownstone Brooklyn", status: "Launching" },
  { id: "uptown", name: "Uptown Manhattan", status: "Ambassador wanted" },
  { id: "downtown", name: "Downtown Manhattan", status: "Ambassador wanted" },
];
export const conName = (id: ConId) => CONSTELLATIONS.find((c) => c.id === id)!.name;

const hoods = GEO as unknown as { con: Record<ConId, { hoods: Record<string, unknown> }> };
/** The neighborhood a name belongs to on the map, if the map draws it. */
export function conOfHood(hood: string): ConId | undefined {
  return (Object.keys(hoods.con) as ConId[]).find((id) => hood in hoods.con[id].hoods);
}
