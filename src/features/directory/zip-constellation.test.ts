import { describe, expect, it } from "vitest";
import { CONSTELLATIONS, type ConId } from "./constellations";
import { IN_SHARE, constellationOfZip, parseZip } from "./zip-constellation";
import { PLACES } from "@/features/neighborhoods/places";
import TABLE from "./zip-constellations.json";

const zips = (TABLE as unknown as { zips: Record<string, [ConId, number]> }).zips;

describe("parseZip", () => {
  it.each([["11222", "11222"], [" 11222 ", "11222"], ["11222-1234", "11222"]])("%j is %s", (input, zip) => expect(parseZip(input)).toBe(zip));
  it.each(["", "1122", "112222", "11222-12", "abcde", "11 222", "11222x"])("%j is no zip", (input) => expect(parseZip(input)).toBeNull());
});

describe("constellationOfZip", () => {
  it("answers a zip mostly inside a constellation with it", () => {
    expect(constellationOfZip("11222")).toEqual({ kind: "in", zip: "11222", con: "nb", share: 1 });
    expect(constellationOfZip("11106")).toMatchObject({ kind: "in", con: "wq" });
    expect(constellationOfZip("11231")).toMatchObject({ kind: "in", con: "sb" });
    for (const zip of ["11201", "11205", "11215", "11217", "11238"]) // Brownstone Brooklyn with Fort Greene, Clinton Hill and Prospect Heights
      expect(constellationOfZip(zip), zip).toMatchObject({ kind: "in", con: "sb" });
    expect(constellationOfZip("10023")).toMatchObject({ kind: "in", con: "uptown" });
    expect(constellationOfZip("10014")).toMatchObject({ kind: "in", con: "downtown" });
  });

  it("says so when a zip straddles a constellation's line, never placing it silently", () => {
    for (const [zip, con] of [["11221", "nb"], ["11378", "wq"], ["10003", "downtown"], ["10011", "downtown"]] as const)
      expect(constellationOfZip(zip)).toMatchObject({ kind: "partly", zip, con });
  });

  it("answers a zip none of the five covers, and one that isn't a zip", () => {
    expect(constellationOfZip("10451")).toEqual({ kind: "outside", zip: "10451" });
    expect(constellationOfZip("90210")).toEqual({ kind: "outside", zip: "90210" });
    expect(constellationOfZip("not a zip")).toEqual({ kind: "invalid" });
    expect(constellationOfZip("toString")).toEqual({ kind: "invalid" });
  });

  it("a zip that MODZCTA lists under another (11249 under 11211) gets the same answer", () => {
    expect(constellationOfZip("11249")).toEqual({ ...constellationOfZip("11211"), zip: "11249" });
    expect(constellationOfZip("11243")).toEqual({ ...constellationOfZip("11217"), zip: "11243" });
    expect(constellationOfZip("10162")).toEqual({ ...constellationOfZip("10075"), zip: "10162" });
  });

  it("puts every Queens neighborhood's main zip (places.ts) in Western Queens, Elmhurst, Forest Hills and Rego Park too (owner, 2026-12-24)", () => {
    for (const [slug, p] of Object.entries(PLACES)) expect(constellationOfZip(p.zip), slug).toMatchObject({ kind: "in", con: "wq" });
    for (const zip of ["11369", "11370"]) expect(constellationOfZip(zip), zip).toMatchObject({ kind: "in", con: "wq" }); // East Elmhurst
  });
});

describe("the generated table", () => {
  it("names only the five constellations, with shares from 0.15 to 1", () => {
    const ids = new Set(CONSTELLATIONS.map((c) => c.id));
    for (const [zip, [con, share]] of Object.entries(zips)) {
      expect(zip).toMatch(/^\d{5}$/);
      expect(ids.has(con), zip).toBe(true);
      expect(share).toBeGreaterThanOrEqual(0.15);
      expect(share).toBeLessThanOrEqual(1);
    }
  });
  it("gives every constellation at least one zip that is clearly in it", () => {
    for (const c of CONSTELLATIONS) expect(Object.values(zips).some(([con, share]) => con === c.id && share >= IN_SHARE), c.id).toBe(true);
  });
});
