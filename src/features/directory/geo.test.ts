// The map's drawing in degrees: the canvas's shapes land on the real city, and every mark stands inside its constellation.
import { describe, expect, it } from "vitest";
import { CON_IDS, HUB, LABEL, boundsFor, constellationShapes, degrees, geo, lngLat, type XY } from "./geo";

/** Whether a place is inside a shape (the crossings of a ray, every ring counted). */
const inside = ([x, y]: XY, rings: number[][][]) => rings.reduce((n, ring) => n + ring.slice(1).filter((b, i) => {
  const a = ring[i]!;
  return a[1]! > y !== b[1]! > y && x < ((b[0]! - a[0]!) * (y - a[1]!)) / (b[1]! - a[1]!) + a[0]!;
}).length, 0) % 2 === 1;
const near = ([lng, lat]: XY, [toLng, toLat]: XY) => Math.hypot((lng - toLng) * 84_400, (lat - toLat) * 111_000); // metres

describe("the directory map's geography", () => {
  it("puts each neighborhood where the city has it", () => {
    // The middles of the city's own areas of the same names (NYC Open Data 9nt8-h7nd), whose edges differ a little from the map's.
    for (const [con, hood, place] of [["nb", "Greenpoint", [-73.9495, 40.7295]], ["sb", "Park Slope", [-73.9798, 40.6718]], ["sb", "Prospect Heights", [-73.9676, 40.6776]], ["downtown", "West Village", [-74.0059, 40.7348]]] as const)
      expect(near(lngLat(geo.con[con].hoods[hood]!.c), place as unknown as XY), hood).toBeLessThan(450);
  });

  it("closes every ring and keeps every member's spot inside her constellation", () => {
    for (const { properties, geometry } of constellationShapes.features) {
      const rings = geometry.coordinates.map((p) => p[0]!);
      for (const ring of rings) expect(ring.at(-1)).toEqual(ring[0]);
      for (const name of Object.keys(geo.con[properties.con].hoods)) for (const spot of geo.spots[name] ?? [])
        expect(inside(lngLat(spot), rings), `${name} ${spot}`).toBe(true);
    }
  });

  it("frames the whole drawing, or one constellation inside it, with every name and hub in sight", () => {
    const [[w, s], [e, n]] = boundsFor("all");
    for (const con of CON_IDS) {
      for (const [lng, lat] of [HUB[con], LABEL[con].at, LABEL[con].turn].map(lngLat)) expect(lng > w && lng < e && lat > s && lat < n, con).toBe(true);
      const [[cw, cs], [ce, cn]] = boundsFor(con);
      expect((ce - cw) * (cn - cs)).toBeLessThan((e - w) * (n - s) / 2);
    }
  });

  it("writes a place in degrees, minutes and seconds", () => {
    expect(degrees(40.7328, ["N", "S"])).toBe("40° 43′ 58″ N");
    expect(degrees(-73.99999, ["E", "W"])).toBe("74° 00′ 00″ W");
  });
});
