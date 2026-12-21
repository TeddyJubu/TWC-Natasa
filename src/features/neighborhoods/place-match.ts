// Finds a member's neighborhood, and so her constellation, from what she types: an address, a ZIP code or a neighborhood's
// name, spelled right or not (owner's request, 2026-12-21, option A: no AI service, no third party). Plain code over the
// club's own data: the neighborhoods the server lists, the ZIPs of `places.ts`, `zip-constellations.json` and the
// names the directory's map and the join form already know. Pure: no request, no clock, nothing kept; the text is read
// once, and only names from our own lists come back, never an echo of what was typed.
import { AREAS } from "@/features/applications/schema";
import { CONSTELLATIONS, mapHoodNames, type ConId } from "@/features/directory/constellations";
import { conOf } from "@/features/directory/people";
import { constellationOfZip } from "@/features/directory/zip-constellation";
import { PLACES } from "./places";

/** A neighborhood the picker offers, and the constellation it puts her in (none when the five don't cover it yet). */
export type PlaceOption = { name: string; con: ConId | null };
/** The neighborhoods a member may choose: the server's active ones. */
export type HoodRef = { slug: string; name: string };

/** What the text came to. Never carries the text itself. */
export type PlaceAnswer =
  /** Nothing readable was typed. */
  | { kind: "empty" }
  /** One neighborhood, clearly: "Did you mean X?" */
  | { kind: "sure"; hood: PlaceOption }
  /** Several close ones, or one that is only a guess (a street named for a neighborhood, a ZIP shared by several): she picks. */
  | { kind: "unsure"; options: PlaceOption[] }
  /** A constellation is known, but no single neighborhood of the list is: `via` is how (her ZIP, a place we know that isn't on the list, a constellation named). */
  | { kind: "con"; con: ConId; via: "zip" | "place" | "name"; place?: string }
  /** A ZIP code none of the five constellations covers yet. */
  | { kind: "outside" }
  /** Nothing we recognise. */
  | { kind: "none" };

/** The most of what was typed that is read (the server refuses more), and the most words of it. */
export const TEXT_MAX = 300;
const WORDS_MAX = 50;
/** The most buttons an unsure answer offers; a ZIP with more neighborhoods than this sends her to the list. */
export const OPTIONS_MAX = 4;

// -- Reading the text --------------------------------------------------------------------------------------------

/** Lower case, no accents or punctuation, one space between words: "Hunter’s Pt." → "hunters pt". */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’`]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
}

/** The short ways people write a word that is part of a name ("Jackson Hts"). */
const SAME: Record<string, string> = { hts: "heights", hgts: "heights", hghts: "heights", pk: "park", ft: "fort", mt: "mount" };
const words = (text: string): string[] => {
  const plain = fold(text);
  return plain ? plain.split(" ").map((w) => SAME[w] ?? w) : [];
};

/** A word that makes what comes before it a street or a unit, not a neighborhood: "Astoria Blvd", "Steinway St". */
const STREET = new Set([
  "street", "st", "avenue", "ave", "av", "road", "rd", "boulevard", "blvd", "place", "pl", "drive", "dr", "lane", "ln", "court", "ct",
  "terrace", "ter", "parkway", "pkwy", "way", "bridge", "expressway", "expy", "highway", "hwy",
]);

/** A five-digit ZIP, or ZIP+4, standing alone in the text; the last one, since a street's number comes first. */
const ZIP = /(?<!\d)(\d{5})(?:-\d{4})?(?!\d)/g;
const zipIn = (text: string): string | null => [...text.matchAll(ZIP)].at(-1)?.[1] ?? null;

// -- What we know ------------------------------------------------------------------------------------------------

/**
 * Other names for a neighborhood or a place the club knows (keyed by its folded name). Code, not columns: a
 * neighborhood an admin adds has none until someone writes them here.
 */
const ALIASES: Record<string, string[]> = {
  "long island city": ["LIC", "Hunters Point", "Queensbridge", "Ravenswood", "Dutch Kills"],
  astoria: ["Ditmars", "Steinway", "Ditmars Steinway", "Astoria Heights", "Hallets Point"],
  sunnyside: ["Sunnyside Gardens"],
  "forest hills": ["Forest Hills Gardens"],
  "rego park": ["Rego"],
  williamsburg: ["Williamsburgh", "South Williamsburg", "Billyburg"],
  "upper west side": ["UWS"],
  "upper east side": ["UES"],
};
/** A name that is on the line between two neighborhoods of the list: both are offered. */
const SHARED: [phrase: string, names: string[]][] = [["East Williamsburg", ["Williamsburg", "Bushwick"]]];

type Target =
  | { kind: "hood"; name: string }
  | { kind: "place"; name: string; con: ConId }
  | { kind: "zone"; con: ConId };
/** A way of writing a target: its words, joined, so "Green Point" and "Greenpoint" are one. */
type Phrase = { compact: string; targets: Target[] };

/** Every phrase worth looking for, the neighborhoods of the list first so that one of them is never taken for a place beside it. */
function phrases(listed: readonly HoodRef[]): Phrase[] {
  const out = new Map<string, Phrase>();
  const add = (text: string, targets: Target[]) => {
    const compact = words(text).join("");
    if (compact.length >= 3 && targets.length && !out.has(compact)) out.set(compact, { compact, targets });
  };
  const names = new Map(listed.map((h) => [fold(h.name), h.name]));
  for (const h of listed) {
    add(h.name, [{ kind: "hood", name: h.name }]);
    for (const alias of ALIASES[fold(h.name)] ?? []) add(alias, [{ kind: "hood", name: h.name }]);
  }
  for (const [phrase, shared] of SHARED) {
    add(phrase, shared.flatMap((n) => (names.has(fold(n)) ? [{ kind: "hood" as const, name: names.get(fold(n))! }] : [])));
  }
  // Places the club knows and the list doesn't (Woodside, Park Slope): we can name their constellation, not save them.
  const known = [...AREAS.flatMap((a) => a.neighborhoods), ...CONSTELLATIONS.flatMap((c) => mapHoodNames(c.id))];
  for (const name of known) {
    const con = conOf(name);
    if (!con || names.has(fold(name))) continue;
    add(name, [{ kind: "place", name, con }]);
    for (const alias of ALIASES[fold(name)] ?? []) add(alias, [{ kind: "place", name, con }]);
  }
  for (const c of CONSTELLATIONS) add(c.name, [{ kind: "zone", con: c.id }]);
  return [...out.values()];
}

// -- Spelling ----------------------------------------------------------------------------------------------------

/** How many letters may be wrong in a name of this length (four letters or fewer must be exact: "rego" is not "reno"). */
const allowed = (length: number) => (length <= 4 ? 0 : length <= 6 ? 1 : length <= 10 ? 2 : 3);

/** Edits (a letter added, dropped, changed, or two side by side swapped) between two words, or `limit + 1` when it is plainly more. */
export function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) rows[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = d;
    }
  }
  return Math.min(rows[a.length]![b.length]!, limit + 1);
}

type Hit = { target: Target; score: number; length: number };
/** Under this a spelling is not a match. */
const FLOOR = 0.6;
/** A hit this sure may be offered alone, as "Did you mean X?". */
const CLEAR = 0.75;
/** A street named for a neighborhood counts this much of what its spelling does. */
const STREET_WEIGHT = 0.7;
/** What a ZIP that is a neighborhood's own is worth, and what it adds when the name says the same. */
const ZIP_SCORE = 0.95;
const AGREE = 0.05;
/** Hits this close to the best are in the running for it. */
const TIE = 0.12;
/** Hits this close to the best are offered. */
const NEAR = 0.25;

/** Every phrase any run of up to four of the words spells, best spelling per target. */
function hitsIn(tokens: string[], table: Phrase[]): Hit[] {
  const best = new Map<string, Hit>();
  for (let i = 0; i < tokens.length; i++) {
    for (let size = 1; size <= 4 && i + size <= tokens.length; size++) {
      const run = tokens.slice(i, i + size).join("");
      if (run.length < 3) continue;
      const street = STREET.has(tokens[i + size] ?? "");
      for (const p of table) {
        const limit = allowed(p.compact.length);
        const d = editDistance(run, p.compact, limit);
        // A first letter wrong is rarely a slip of the fingers: "Pushwick" is not Bushwick.
        if (d > limit || (d > 0 && run[0] !== p.compact[0])) continue;
        const score = (1 - d / p.compact.length) * (street ? STREET_WEIGHT : 1);
        if (score < FLOOR) continue;
        for (const target of p.targets) {
          const key = target.kind === "zone" ? `zone:${target.con}` : `${target.kind}:${target.name}`;
          const seen = best.get(key);
          if (!seen || score > seen.score) best.set(key, { target, score, length: p.compact.length });
        }
      }
    }
  }
  return [...best.values()];
}

// -- The answer --------------------------------------------------------------------------------------------------

const optionOf = (name: string): PlaceOption => ({ name, con: conOf(name) ?? null });

/**
 * Reads what she typed against the neighborhoods she may choose (`listed`, the server's active ones) and says what it
 * is: one neighborhood to confirm, a few to pick from, only the constellation, or nothing. A street address with no
 * ZIP and no neighborhood in it can't be placed: we hold no street map.
 */
export function matchPlace(text: string, listed: readonly HoodRef[]): PlaceAnswer {
  const typed = text.slice(0, TEXT_MAX);
  const zip = zipIn(typed);
  const tokens = words(typed).slice(0, WORDS_MAX);
  if (!tokens.length) return { kind: "empty" };

  const found = hitsIn(tokens, phrases(listed));
  // The neighborhoods of the list, scored: a name a street might only be named for is worth less (STREET_WEIGHT).
  const scored = new Map<string, { score: number; length: number; name: string }>();
  for (const h of found) {
    if (h.target.kind === "hood" && h.score > (scored.get(h.target.name)?.score ?? 0)) scored.set(h.target.name, { score: h.score, length: h.length, name: h.target.name });
  }
  const own = zip ? listed.find((h) => PLACES[h.slug]?.zip === zip) : undefined;
  if (own) {
    const before = scored.get(own.name);
    scored.set(own.name, { name: own.name, length: before?.length ?? 0, score: Math.min(1, Math.max(before?.score ?? 0, ZIP_SCORE) + (before ? AGREE : 0)) });
  }
  const ranked = [...scored.values()].sort((a, b) => b.score - a.score || b.length - a.length || a.name.localeCompare(b.name));
  const top = ranked[0];

  // A place we know that the list doesn't, said more fully than a neighborhood inside its name ("East Elmhurst" is not Elmhurst).
  const place = found.filter((h): h is Hit & { target: Extract<Target, { kind: "place" }> } => h.target.kind === "place")
    .sort((a, b) => b.score - a.score || b.length - a.length)[0];
  if (place && place.score >= CLEAR && (!top || (place.score >= top.score && place.length > top.length))) {
    return { kind: "con", con: place.target.con, via: "place", place: place.target.name };
  }

  if (top) {
    const close = ranked.filter((r) => r.score >= top.score - TIE);
    if (close.length === 1 && top.score >= CLEAR) return { kind: "sure", hood: optionOf(top.name) };
    return { kind: "unsure", options: ranked.filter((r) => r.score >= Math.max(FLOOR, top.score - NEAR)).slice(0, OPTIONS_MAX).map((r) => optionOf(r.name)) };
  }

  // A constellation known, by her ZIP or by its name: the neighborhoods of the list in it, when there are only a few.
  const inCon = (con: ConId, via: "zip" | "name"): PlaceAnswer => {
    const here = listed.filter((h) => conOf(h.name) === con);
    return here.length >= 1 && here.length <= OPTIONS_MAX ? { kind: "unsure", options: here.map((h) => optionOf(h.name)) } : { kind: "con", con, via };
  };
  const zone = found.find((h) => h.target.kind === "zone");
  if (zone && zone.score >= CLEAR) return inCon((zone.target as Extract<Target, { kind: "zone" }>).con, "name");
  if (place) return { kind: "con", con: place.target.con, via: "place", place: place.target.name };

  if (zip) {
    const answer = constellationOfZip(zip);
    return answer.kind === "outside" || answer.kind === "invalid" ? { kind: "outside" } : inCon(answer.con, "zip");
  }
  return { kind: "none" };
}
