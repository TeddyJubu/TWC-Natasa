// The canvas's words and the join flow's area for each constellation, for "Find your constellation" (FindConstellation.tsx).
import type { ConId } from "@/features/directory/constellations";
import type { CONSTELLATIONS } from "./constellations";

/** Each constellation's short name on the canvas and its join area (`AREAS` in applications/schema.ts). */
export const FIND: Record<ConId, { short: (typeof CONSTELLATIONS)[number]["short"]; area: string }> = {
  nb: { short: "NB", area: "north-brooklyn" },
  wq: { short: "WQ", area: "queens" },
  sb: { short: "SB", area: "brownstone-brooklyn" },
  uptown: { short: "UP", area: "uptown-manhattan" },
  downtown: { short: "DT", area: "downtown-manhattan" },
};

/** The join area of the constellation the canvas calls "NB". */
export const areaOf = (short: (typeof CONSTELLATIONS)[number]["short"]) => Object.values(FIND).find((f) => f.short === short)!.area;
