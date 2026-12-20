// The growth chart's arithmetic (club-growth.tsx draws it): every place is a percentage of the plot, so the chart is any
// width without its words scaling with it. The axis always starts at zero, so the line never looks steeper than it is.
import type { GrowthMonth } from "./home";

const MOST_STEPS = 4;

/** Round whole numbers from zero to the first one at or over `max`, at most four steps up; an empty club still has a 0 and a 1. */
export function axisTicks(max: number): number[] {
  const least = Math.max(max, 1) / MOST_STEPS;
  const ten = 10 ** Math.floor(Math.log10(least));
  const step = Math.max(1, [1, 2, 5, 10].map((n) => n * ten).find((n) => n >= least)!);
  return Array.from({ length: Math.ceil(Math.max(max, 1) / step) + 1 }, (_, i) => i * step);
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Where everything stands: `x` from the left, `y` from the top, a bar's `height` up from the foot. Each month has an equal share of the width. */
export function growthChart(growth: GrowthMonth[]) {
  const ticks = axisTicks(Math.max(0, ...growth.map((g) => g.total)));
  const top = ticks.at(-1)!, most = Math.max(1, ...growth.map((g) => g.joined));
  const y = (value: number) => round(100 - (value / top) * 100);
  const points = growth.map((g, i) => ({ x: round(((i + 0.5) / growth.length) * 100), y: y(g.total), height: round((g.joined / most) * 100) }));
  return {
    ticks: ticks.map((value) => ({ value, y: y(value) })), points,
    line: points.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join(""),
  };
}

/** The month under a point that far across the plot (0 to 1), the nearest one when it is past either end. */
export const monthAt = (across: number, months: number) => Math.min(months - 1, Math.max(0, Math.floor(across * months)));

/** The months named along the foot: every `every`th, counted back from this one, each with its year where the year is new. */
export function footLabels(growth: GrowthMonth[], every: number): { at: number; month: string; year: string | null }[] {
  const named = growth.map(({ month }, at) => ({ at, month })).filter(({ at }) => (growth.length - 1 - at) % every === 0);
  return named.map((l, i) => ({ ...l, year: l.month.slice(0, 4) === named[i - 1]?.month.slice(0, 4) ? null : l.month.slice(0, 4) }));
}
