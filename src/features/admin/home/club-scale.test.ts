import { describe, expect, it } from "vitest";
import { axisTicks, footLabels, growthChart, monthAt } from "./club-scale";

const year = (totals: number[], from = 2026) => totals.map((total, i) => ({ month: `${from}-${String(i + 1).padStart(2, "0")}`, total, joined: total - (totals[i - 1] ?? 0) }));

describe("the growth chart's scale", () => {
  it("starts at zero and climbs in a few round whole numbers to the total or just over it", () => {
    expect(axisTicks(0)).toEqual([0, 1]);
    expect(axisTicks(1)).toEqual([0, 1]);
    expect(axisTicks(3)).toEqual([0, 1, 2, 3]);
    expect(axisTicks(62)).toEqual([0, 20, 40, 60, 80]);
    expect(axisTicks(148)).toEqual([0, 50, 100, 150]);
    expect(axisTicks(2000)).toEqual([0, 500, 1000, 1500, 2000]);
    for (let max = 0; max <= 3000; max++) {
      const ticks = axisTicks(max);
      expect(ticks[0]).toBe(0);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
      expect(ticks.length, String(max)).toBeLessThanOrEqual(5);
      expect(ticks.every(Number.isInteger)).toBe(true);
    }
  });

  it("puts each total where it falls between zero and the top, a month to each equal share of the width", () => {
    const { points, line } = growthChart(year([0, 50, 100, 200]));
    expect(points.map((p) => [p.x, p.y])).toEqual([[12.5, 100], [37.5, 75], [62.5, 50], [87.5, 0]]);
    expect(line).toBe("M12.5 100L37.5 75L62.5 50L87.5 0");
  });

  it("draws the joiners against the month with the most of them, and none for a month without any", () => {
    expect(growthChart(year([10, 15, 15])).points.map((p) => p.height)).toEqual([100, 50, 0]);
  });

  it("holds with one member after eleven empty months, and with nobody at all", () => {
    const one = growthChart(year([...Array<number>(11).fill(0), 1]));
    expect(one.points.slice(0, 11).every((p) => p.y === 100 && p.height === 0)).toBe(true);
    expect(one.points[11]).toMatchObject({ y: 0, height: 100 });
    expect(growthChart(year(Array<number>(12).fill(0))).line).not.toMatch(/NaN|Infinity/);
  });

  it("finds the month under a point, the end one when it is past the edge", () => {
    expect([-0.2, 0, 0.49, 0.5, 0.999, 1, 3].map((x) => monthAt(x, 12))).toEqual([0, 0, 5, 6, 11, 11, 11]);
  });

  it("names this month and every few before it, with the year where it turns", () => {
    const growth = [...year([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]).slice(5), ...year([1, 1, 1, 1, 1], 2027)];
    expect(footLabels(growth, 1).filter((l) => l.year)).toEqual([{ at: 0, month: "2026-06", year: "2026" }, { at: 7, month: "2027-01", year: "2027" }]);
    expect(footLabels(growth, 3)).toEqual([
      { at: 2, month: "2026-08", year: "2026" }, { at: 5, month: "2026-11", year: null }, { at: 8, month: "2027-02", year: "2027" }, { at: 11, month: "2027-05", year: null },
    ]);
  });
});
