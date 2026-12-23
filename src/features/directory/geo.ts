// The directory map's geography in degrees. The shapes, spots and callouts are kept in the canvas's own 600 × 736 drawing
// (map-geo.json), which is a plain Web Mercator picture: matched against the city's 2020 neighborhood boundaries (NYC Open
// Data 9nt8-h7nd) its corners land within a tenth of a drawing unit, so two numbers a side turn it into real places.
import type { Feature, FeatureCollection, LineString, MultiPolygon } from "geojson";
import type { ConId } from "./constellations";
import GEO from "./map-geo.json";

export type XY = [number, number];
type Hood = { d: string; c: XY; /** Drawn, never lettered. */ fill?: number };
type Con = { d: string; bb: [number, number, number, number]; c: XY; hoods: Record<string, Hood> };
export const geo = GEO as unknown as { vb: XY; con: Record<ConId, Con>; spots: Record<string, XY[]> };
export const CON_IDS = Object.keys(geo.con) as ConId[];

const PER_UNIT = 3.0498e-4, WEST = -74.044991, NORTH = 44.785743;
/** A point of the drawing as [longitude, latitude]. */
export function lngLat([x, y]: XY): XY {
  const mercator = ((NORTH - y * PER_UNIT) * Math.PI) / 180;
  return [WEST + x * PER_UNIT, (Math.atan(Math.sinh(mercator)) * 180) / Math.PI];
}

/** A drawn path ("M1 2L3 4Z…") as polygons, one per ring: none of the canvas's shapes has a hole. */
export function polygons(d: string): MultiPolygon {
  const rings = d.split("M").filter(Boolean).map((ring) => {
    const points = ring.replace(/Z\s*$/, "").split("L").map((p) => lngLat(p.trim().split(/[ ,]+/).map(Number) as XY));
    return [...points, points[0]!];
  });
  return { type: "MultiPolygon", coordinates: rings.filter((r) => r.length > 3).map((r) => [r]) };
}

const collection = <G extends MultiPolygon | LineString, P>(features: Feature<G, P>[]): FeatureCollection<G, P> => ({ type: "FeatureCollection", features });
export const constellationShapes = collection(CON_IDS.map((con) => ({ type: "Feature", properties: { con }, geometry: polygons(geo.con[con].d) })));
export const hoodShapes = collection(CON_IDS.flatMap((con) => Object.values(geo.con[con].hoods).map((h) => ({ type: "Feature" as const, properties: { con }, geometry: polygons(h.d) }))));

export type Bounds = [XY, XY];
/** What the frame shows: the whole drawing, or one constellation with a little air around it (the frame's own shape does the rest). */
export function boundsFor(con: ConId | "all"): Bounds {
  const [x, y, w, h] = con === "all" ? [0, 0, ...geo.vb] : geo.con[con].bb, pad = con === "all" ? 0 : Math.max(w, h) * 0.12;
  return [lngLat([x - pad, y + h + pad]), lngLat([x + w + pad, y - pad])];
}

/** Where each constellation's hub stands: Greenpoint's waterfront, Sunnyside, else its middle. */
export const HUB: Record<ConId, XY> = {
  uptown: geo.con.uptown.c, downtown: geo.con.downtown.c, sb: geo.con.sb.c, nb: [276.7, 388.1], wq: geo.con.wq.hoods.Sunnyside!.c,
};
/** Each name's outer end (a line runs from there under the name, then to the hub) and the corner it turns at. */
export const LABEL: Record<ConId, { at: XY; turn: XY; side: "left" | "right" }> = {
  uptown: { at: [20, 60], turn: [HUB.uptown[0], 60], side: "left" },
  wq: { at: [580, 60], turn: [HUB.wq[0], 60], side: "right" },
  downtown: { at: [20, 296], turn: [HUB.downtown[0], 296], side: "left" },
  nb: { at: [580, 640], turn: [HUB.nb[0] + 640 - HUB.nb[1], 640], side: "right" },
  sb: { at: [20, 704], turn: [HUB.sb[0], 704], side: "left" },
};
const line = (points: XY[]): Feature<LineString, object> => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: points.map(lngLat) } });
export const leaders = collection(CON_IDS.map((con) => line([LABEL[con].at, LABEL[con].turn, HUB[con]])));

// The survey grid: uneven sheets, each a little lighter or darker than its neighbours, wide enough for every zoomed view.
const COLS = [-260, -150, -60, 58, 137, 299, 463, 528, 660, 800], ROWS = [-220, -90, 22, 143, 257, 399, 457, 503, 603, 660, 780, 920];
const TONE = [-0.42, 0.09, -0.16, 0.16, 0, -0.3, 0.12, -0.08];
export const sheets = collection(COLS.slice(1).flatMap((right, i) => ROWS.slice(1).map((foot, j) => {
  const left = COLS[i]!, top = ROWS[j]!, tone = TONE[(i * 5 + j * 3 + ((i * j) % 4)) % TONE.length]!;
  return { type: "Feature" as const, properties: { light: tone > 0 ? 1 : 0, strength: Math.abs(tone) }, geometry: polygons(`M${left} ${top}L${right} ${top}L${right} ${foot}L${left} ${foot}Z`) };
})));
/** The small crosses where two of the grid's lines meet. */
export const CROSSES: XY[] = [[137, 143], [463, 257], [528, 503], [299, 660], [58, 603]];

/** "40° 43′ 41″ N" */
export function degrees(value: number, [positive, negative]: [string, string]): string {
  const s = Math.round(Math.abs(value) * 3600), two = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(s / 3600)}° ${two(Math.floor(s / 60) % 60)}′ ${two(s % 60)}″ ${value < 0 ? negative : positive}`;
}
