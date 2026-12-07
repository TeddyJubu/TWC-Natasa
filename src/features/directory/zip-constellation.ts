// Which constellation a New York City zip code is in, from real boundaries: zip-constellations.json is built by
// scripts/zip-constellations.py from the city's 2020 neighborhood areas and its residential zip code areas (how, and
// which zips straddle a line, is in that script). Pure and same-origin: no geocoding service, no request.
import type { ConId } from "./constellations";
import TABLE from "./zip-constellations.json";

/** From this share of a zip's residential area (by area, not population) inside one constellation, the zip is in it. */
export const IN_SHARE = 0.5;

export type ZipAnswer =
  /** Not a zip code: five digits, optionally with a ZIP+4 suffix. */
  | { kind: "invalid" }
  /** At least IN_SHARE of the zip's residential area (not a count of homes or people) is in `con`. */
  | { kind: "in"; zip: string; con: ConId; share: number }
  /** The zip straddles the line: part of it (`share`, under IN_SHARE) is in `con`, the rest in none of the five. */
  | { kind: "partly"; zip: string; con: ConId; share: number }
  /** A zip code that none of the five constellations covers yet (or one with no homes, such as a PO box). */
  | { kind: "outside"; zip: string };

const ZIPS = (TABLE as unknown as { zips: Record<string, [ConId, number]> }).zips;

/** The five-digit zip in what she typed ("11222", " 11222 ", "11222-1234"), or null. */
export function parseZip(input: string): string | null {
  const m = /^\s*(\d{5})(?:-\d{4})?\s*$/.exec(input);
  return m ? m[1]! : null;
}

export function constellationOfZip(input: string): ZipAnswer {
  const zip = parseZip(input);
  if (!zip) return { kind: "invalid" };
  const hit = Object.hasOwn(ZIPS, zip) ? ZIPS[zip] : undefined;
  if (!hit) return { kind: "outside", zip };
  const [con, share] = hit;
  return { kind: share >= IN_SHARE ? "in" : "partly", zip, con, share };
}
