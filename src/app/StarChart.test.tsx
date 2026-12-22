// @vitest-environment jsdom
// The constellation chart as the design canvas draws it (starChart()), fed only with real roster members: its geometry,
// the members' sparks and counts, open seats only where a constellation isn't live, and label ink that passes AA.
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { CONSTELLATIONS } from "@/app/canvas/constellations";
import { contrast } from "@/test/contrast";
import { StarChart } from "./StarChart";
import { chartOf, H, W, type ChartMember } from "./star-chart";

afterEach(cleanup);

// Every constellation is live (2026-12-23); the chart's not-yet-live drawing is still checked on a copy that isn't.
const NB = CONSTELLATIONS[0], SB = { ...CONSTELLATIONS[2], live: false };
// Invented people: the real roster never enters this public repository.
const member = (n: number, hood: string, card = true): ChartMember => ({ id: `nb-${String(n).padStart(2, "0")}`, name: `Test Person ${n}`, hood, card });
const MEMBERS = [member(1, "Greenpoint"), member(2, "Greenpoint"), member(3, "Williamsburg"), member(4, "Greenpoint"), member(5, "Williamsburg")];
const chart = (c: (typeof CONSTELLATIONS)[number], members: ChartMember[] = []) =>
  render(<StarChart id={c.short} name={c.name} hoods={c.hoods} live={c.live} members={members} />).container.querySelector("svg")!;
const subs = (svg: Element) => [...svg.querySelectorAll("text.sc-sub")].map((t) => t.textContent);

describe("StarChart", () => {
  it("draws the canvas's frame: a 960×420 chart, each neighborhood a 15px hub star at its HOOD_POS place, dashed between them", () => {
    const svg = chart(NB);
    expect(svg.getAttribute("viewBox")).toBe(`0 0 ${W} ${H}`);
    expect([W, H]).toEqual([960, 420]);
    // Greenpoint sits at (.16, .10) of the canvas's inner frame: 70 + .16 × 820, 60 + .10 × 300.
    expect(chartOf("NB", NB.hoods, true, []).hubs.map((h) => [h.name, +h.x.toFixed(1), +h.y.toFixed(1), h.side]))
      .toEqual([["Greenpoint", 201.2, 90, "t"], ["Williamsburg", 332.4, 258, "l"], ["Bushwick", 611.2, 210, "t"]]);
    expect(svg.querySelectorAll("path.sc-hub")).toHaveLength(3);
    expect(svg.querySelector("path.sc-hub")!.getAttribute("d")!.startsWith("M201.2 75.0")).toBe(true); // a point 15 above the hub
    expect(svg.querySelectorAll("line.sc-link")).toHaveLength(2);
    expect([...svg.querySelectorAll("text.sc-name")].map((t) => t.textContent)).toEqual(["GREENPOINT", "WILLIAMSBURG", "BUSHWICK"]);
  });

  it("every neighborhood the site names has its canvas place and colour (none falls back to the canvas's ink default)", () => {
    for (const c of CONSTELLATIONS) {
      const { hubs } = chartOf(c.short, c.hoods, c.live, []);
      expect(hubs.length, c.name).toBeGreaterThan(2);
      for (const h of hubs) expect(h.col, `${c.name}: ${h.name}`).not.toBe("#151414");
    }
  });

  it("links each neighborhood to its nearest, so the route never zig-zags across the chart", () => {
    const { hubs, links } = chartOf("SB", SB.hoods, false, []);
    const at = (x: number, y: number) => hubs.find((h) => h.x === x && h.y === y)!.name;
    expect(links.map(([a, b, c, d]) => `${at(a, b)} – ${at(c, d)}`)).toEqual(["DUMBO – Boerum Hill", "Boerum Hill – Fort Greene", "DUMBO – Brooklyn Heights", "Brooklyn Heights – Cobble Hill",
      "Cobble Hill – Carroll Gardens", "Carroll Gardens – Red Hook", "Boerum Hill – Park Slope", "Park Slope – Prospect Heights", "Prospect Heights – Clinton Hill"]);
  });

  it("no open seat is drawn over a neighborhood's star", () => {
    for (const c of CONSTELLATIONS) {
      const { hubs } = chartOf(c.short, c.hoods, false, []);
      for (const h of hubs) for (const o of hubs) expect(Math.hypot(h.seat!.x - o.x, h.seat!.y - o.y), `${h.name} seat, ${o.name}`).toBeGreaterThanOrEqual(26);
    }
  });

  it("with nobody to show: hubs, route and names only on a live constellation, no spark, tie, count or open seat", () => {
    const svg = chart(NB);
    expect(svg.querySelectorAll(".sc-mem, .sc-tie, .sc-open, .sc-pick")).toHaveLength(0);
    expect(subs(svg)).toEqual([]); // what the stars mean is the band's key (canvas-pages.test.tsx)
    expect(svg.getAttribute("aria-label")).toBe("North Brooklyn constellation: Greenpoint, Williamsburg, Bushwick");
  });

  it("a constellation not yet live draws an open seat in each neighborhood without a member, tied to its hub", () => {
    const svg = chart(SB);
    expect([...svg.querySelectorAll("path.sc-open title")].map((t) => t.textContent)).toEqual(
      ["DUMBO", "Brooklyn Heights", "Fort Greene", "Clinton Hill", "Cobble Hill", "Boerum Hill", "Prospect Heights", "Carroll Gardens", "Park Slope", "Red Hook"]
        .map((h) => `Open seat in ${h}: your star here`));
    expect(svg.querySelectorAll("line.sc-tie")).toHaveLength(10);
    expect(subs(svg)).toEqual(Array(10).fill("Your star here"));
    // One member there: her neighborhood has her star and count instead.
    const one = chart(SB, [{ id: "sb-01", name: "Test Person", hood: "Park Slope", card: true }]);
    expect(one.querySelectorAll("path.sc-open")).toHaveLength(9);
    expect(subs(one)).toContain("1 member");
  });

  it("one spark per member, around her own hub, clear of its label and inside the chart; counts are the members'", () => {
    const { hubs } = chartOf("NB", NB.hoods, true, MEMBERS);
    for (const h of hubs) {
      for (const s of h.pts) {
        expect(s.m.hood).toBe(h.name);
        const mine = Math.hypot(s.x - h.x, s.y - h.y);
        for (const o of hubs) if (o !== h) expect(Math.hypot(s.x - o.x, s.y - o.y)).toBeGreaterThanOrEqual(mine);
        expect(s.x).toBeGreaterThanOrEqual(16); expect(s.x).toBeLessThanOrEqual(W - 16);
        expect(s.y).toBeGreaterThanOrEqual(16); expect(s.y).toBeLessThanOrEqual(H - 30);
        if (h.side === "t") expect(s.y < h.y - 8 && Math.abs(s.x - h.x) < 80 && s.y > h.y - 58).toBe(false);
        if (h.side === "l") expect(s.x < h.x - 12 && s.x > h.x - 190 && Math.abs(s.y - h.y) < 30).toBe(false);
      }
    }
    expect(hubs.map((h) => [h.pts.length, h.count])).toEqual([[3, 3], [2, 2], [0, 0]]);

    const svg = chart(NB, MEMBERS);
    expect(svg.querySelectorAll("path.sc-mem.sc-named")).toHaveLength(5);
    expect(svg.querySelectorAll("line.sc-tie")).toHaveLength(5); // a spanning tree: one tie per spark
    expect(svg.querySelectorAll("path.sc-open")).toHaveLength(0); // live: Bushwick keeps just its hub
    expect(subs(svg)).toEqual(["3 members", "2 members"]);
    expect(svg.getAttribute("aria-label")).toBe("North Brooklyn constellation: Greenpoint, Williamsburg, Bushwick, 5 members");
    expect([...svg.querySelectorAll("g.sc-pick title")].map((t) => t.textContent)).toEqual(
      ["Test Person 1, Greenpoint", "Test Person 2, Greenpoint", "Test Person 4, Greenpoint", "Test Person 3, Williamsburg", "Test Person 5, Williamsburg"]);
  });

  it("a member whose neighborhood has no hub on this chart is left off it: no spark, no count, not in the total", () => {
    const off = [...MEMBERS, { id: "nb-06", name: "Test Person 6", hood: "Ridgewood", card: true }, { id: "nb-07", name: "Test Person 7", hood: "bushwick ", card: true },
      { id: "nb-08", name: "Test Person 8", card: true } as unknown as ChartMember]; // roster.json is hand-written: no neighborhood at all
    const { hubs, onChart } = chartOf("NB", NB.hoods, true, off);
    expect(hubs.map((h) => [h.pts.length, h.count])).toEqual([[3, 3], [2, 2], [1, 1]]); // a neighborhood matches whatever its case
    expect(onChart).toBe(6);
    const svg = chart(NB, off);
    expect(svg.querySelectorAll("path.sc-mem")).toHaveLength(6);
    expect(svg.textContent).not.toContain("Ridgewood");
    expect(svg.getAttribute("aria-label")).toBe("North Brooklyn constellation: Greenpoint, Williamsburg, Bushwick, 6 members");
  });

  it("a named spark (her card is on the page) is 7.5 and steady; any other is 4.2–7 and one in five twinkles, done within 5 s", () => {
    const named = chartOf("NB", NB.hoods, true, MEMBERS).hubs.flatMap((h) => h.pts);
    expect(named.every((s) => s.r === 7.5 && !s.tw)).toBe(true);
    const many = Array.from({ length: 60 }, (_, i) => member(i + 1, ["Greenpoint", "Williamsburg", "Bushwick"][i % 3], false));
    const sparks = chartOf("NB", NB.hoods, true, many).hubs.flatMap((h) => h.pts);
    expect(sparks.length).toBeGreaterThan(40);
    expect(sparks.every((s) => s.r >= 4.2 && s.r <= 7)).toBe(true);
    const twinkling = sparks.filter((s) => s.tw);
    expect(twinkling.length).toBeGreaterThan(2);
    expect(twinkling.length).toBeLessThan(sparks.length / 2);
    expect(twinkling.every((s) => s.delay + 3.2 <= 5)).toBe(true);
    const css = readFileSync(`${process.cwd()}/src/app/twc-home.css`, "utf8");
    expect(css).toMatch(/\.twc-starchart \.sc-tw \{ animation: twc-sc-tw 3\.2s ease-in-out 1; \}/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{[^}]*\}\s*\.twc-starchart \.sc-tw \{ animation: none; \}/);
    const svg = chart(NB, many);
    expect(svg.querySelectorAll("g.sc-pick")).toHaveLength(0); // no card to show: no button
    expect(svg.querySelector("path.sc-mem title")!.textContent).toMatch(/^Member \d+, (Greenpoint|Williamsburg|Bushwick)$/);
  });

  it("lays out the same every time (server and browser alike): seeded by the constellation alone", () => {
    const html = () => renderToStaticMarkup(<StarChart id="WQ" name="Western Queens" hoods={CONSTELLATIONS[1].hoods} live members={[
      { id: "wq-01", name: "Test Person", hood: "Astoria", card: true }, { id: "wq-02", name: "Test Person Two", hood: "Woodside", card: true }]} />);
    expect(html()).toBe(html());
    expect(html()).not.toMatch(/NaN|undefined/);
  });

  it("each neighborhood's name is in ink that passes AA on the white sheet", () => {
    const paper = readFileSync(`${process.cwd()}/src/styles.css`, "utf8").match(/--color-sb-paper:\s*(#[0-9a-f]{6})/i)![1];
    for (const c of CONSTELLATIONS) {
      for (const t of chart(c).querySelectorAll("text.sc-name")) {
        expect(contrast(t.getAttribute("fill")!, paper), `${c.name}: ${t.textContent}`).toBeGreaterThanOrEqual(4.5);
      }
      cleanup();
    }
  });
});
