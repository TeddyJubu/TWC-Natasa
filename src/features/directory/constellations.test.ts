import { describe, expect, it } from "vitest";
import { CONSTELLATIONS as CANVAS } from "@/app/canvas/constellations";
import { CONSTELLATIONS, conName, conOfHood } from "./constellations";

describe("the directory's constellations", () => {
  it("are the home page's five, in its order, with its names and statuses", () => {
    expect(CONSTELLATIONS.map(({ name, status }) => ({ name, status }))).toEqual(CANVAS.map(({ name, status }) => ({ name, status })));
    expect(conName("uptown")).toBe("Uptown Manhattan");
  });

  it("place a neighborhood the map draws, and nothing for a name that is only an object's own key", () => {
    expect(conOfHood("Sunnyside")).toBe("wq");
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) expect(conOfHood(name), name).toBeUndefined();
  });
});
