import { describe, expect, it } from "vitest";
import { CONSTELLATIONS as CANVAS } from "@/app/canvas/constellations";
import { areaOfPlace } from "@/features/applications/schema";
import { CONSTELLATIONS, conName, conOfHood } from "./constellations";
import GEO from "./map-geo.json";

describe("the directory's constellations", () => {
  it("are the home page's five, in its order, with its names, statuses and live flags", () => {
    expect(CONSTELLATIONS.map(({ name, status, live }) => ({ name, status, live })))
      .toEqual(CANVAS.map(({ name, status, live }) => ({ name, status, live })));
    expect(conName("uptown")).toBe("Uptown Manhattan");
  });

  it("draw every neighborhood Brownstone Brooklyn names (owner, 2026-12-16), with a spot for each member there", () => {
    const hoods = CANVAS.find((c) => c.short === "SB")!.hoods.split(" — ");
    expect(hoods).toHaveLength(10);
    const spots = GEO.spots as unknown as Record<string, number[][]>;
    for (const h of hoods) {
      expect(conOfHood(h), h).toBe("sb");
      expect(areaOfPlace(h)?.id, h).toBe("brownstone-brooklyn");
      expect(spots[h], h).toHaveLength(24);
    }
    expect(Object.keys(GEO).sort()).toEqual(["con", "land", "nj", "parks", "spots", "vb"]); // geography only: no member, no address
  });

  it("place a neighborhood the map draws, and nothing for a name that is only an object's own key", () => {
    expect(conOfHood("Sunnyside")).toBe("wq");
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) expect(conOfHood(name), name).toBeUndefined();
  });
});
