// The light inside her profile star (owner's design "Profile Star · Interactive", 2026-12-20): an ordered dither. The
// star is cut into small squares, each grows as the light on it passes its own threshold, and the light stands between
// the count in the star's heart and the point she is on. Plain sums, no drawing: StarLight.tsx draws them.
import { POINT_ORDER, type PointProgress } from "./star-points";
import type { StarPoint } from "@/features/lexicon/prompts";

export type Pt = readonly [number, number];
/** The star on its 610 × 627 field: its heart, and how far its tips and its hollows are from it. */
export const FIELD = { w: 610, h: 627, x: 305, y: 322.35, out: 200, in: 80 } as const;
/** The way arm `i` points, clockwise from the top. */
export const armAngle = (i: number) => (Math.PI * 2 * i) / 5 - Math.PI / 2;
const at = (r: number, a: number): Pt => [FIELD.x + r * Math.cos(a), FIELD.y + r * Math.sin(a)];
export const TIPS = POINT_ORDER.map((_, i) => at(FIELD.out, armAngle(i)));
export const HOLLOWS = POINT_ORDER.map((_, i) => at(FIELD.in, armAngle(i + 0.5)));
export const xy = (p: Pt) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
export const BODY = `M${TIPS.flatMap((t, i) => [xy(t), xy(HOLLOWS[i]!)]).join("L")}Z`;

/** A light along one arm: how bright, the way it points, and how far toward the tip it runs (0 to 1). */
export type Beam = { level: number; angle: number; reach: number };
/** What the star shows: the beam on the open point, and the glow each lit or begun arm keeps. */
export type Glow = { beam: Beam; arms: number[]; reach: number[] };

/** The light for where she is: a point's share of it grows with its answers, and a lit arm is bright to its tip. */
export function glowOf(points: Record<StarPoint, Pick<PointProgress, "done" | "of" | "lit">>, current: StarPoint): Glow {
  const share = POINT_ORDER.map((p) => (points[p].lit ? 1 : Math.min(points[p].done / points[p].of, 0.9)));
  const i = POINT_ORDER.indexOf(current);
  return {
    beam: { level: 0.5 + 0.48 * share[i]!, angle: armAngle(i), reach: points[current].lit ? 1 : 0 },
    arms: POINT_ORDER.map((p, k) => (points[p].lit ? 0.85 : 0.35 * share[k]!)),
    reach: POINT_ORDER.map((p) => (points[p].lit ? 1 : 0)),
  };
}

const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];
/** The light a square needs before it starts to show, spread evenly over every eight by eight. */
export const threshold = (col: number, row: number) => (BAYER[(row & 7) * 8 + (col & 7)]! + 0.5) / 64;
const SOFT = 0.1;
/** How much of its square a dot fills, 0 to 1. */
export const dotSize = (light: number, needs: number) => Math.min(Math.max((light - needs) / SOFT, 0), 1);
export const smooth = (from: number, to: number, v: number) => { const x = Math.min(Math.max((v - from) / (to - from), 0), 1); return x * x * (3 - 2 * x); };

/** How much of a beam reaches a place, its distance taken from the line the beam runs along; its sums done once. */
function reaching({ level, angle, reach }: Beam, from: number) {
  const cos = Math.cos(angle), sin = Math.sin(angle), to = from + reach * 90;
  return (x: number, y: number) => {
    const along = Math.min(Math.max(x * cos + y * sin, from), to);
    const dx = x - along * cos, dy = y - along * sin;
    return level / (1 + (dx * dx + dy * dy) / 2600);
  };
}

/**
 * The light at each place, measured from the star's heart, for one drawing. `time` in seconds moves it: slow rings run
 * out from the heart and the beam sways; null is the still star. `from` is where a beam starts, just outside the clear heart.
 */
export function lightOf(glow: Glow, time: number | null, from: number) {
  const { beam } = glow;
  const beams = [time === null ? beam : { ...beam, angle: beam.angle + 0.16 * Math.sin(time * 0.7), level: beam.level * (1 + 0.08 * Math.sin(time * 1.1)) },
    ...glow.arms.map((level, i) => ({ level, angle: armAngle(i), reach: glow.reach[i]! }))].filter((b) => b.level > 0).map((b) => reaching(b, from));
  return (x: number, y: number) => {
    let light = 0;
    for (const reaches of beams) light = Math.max(light, reaches(x, y));
    if (time !== null) light *= 1 + 0.28 * Math.sin(Math.hypot(x, y) / 17 - time * 2.4);
    return Math.min(light + 0.03, 0.97);
  };
}

/** The short way round from one angle to another. */
export const turnTo = (from: number, to: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from));
