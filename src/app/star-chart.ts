// The design canvas's starChart() geometry (docs/design-canvas/; StarChart.tsx draws it): its HOOD_POS, its seeded
// generator, its star and spark shapes, and its placement of each member around her own hub. Seeded with the canvas's
// own constellation ids and nothing else, so a chart lays out the same on the server and in the browser.
type Side = "l" | "r" | "b";
// The canvas's HOOD_POS: each neighborhood's place (0–1 of the chart), its star colour and its label's side.
const HOOD_POS: Record<string, Record<string, [number, number, string, Side?]>> = {
  nb: { Greenpoint: [0.16, 0.1, "#3fbf55"], Williamsburg: [0.32, 0.66, "#2f8fd6", "l"], Bushwick: [0.66, 0.5, "#e8332c"] },
  wq: { Astoria: [0.2, 0.06, "#e8834e"], "Long Island City": [0.08, 0.44, "#1ebde7", "r"], "Hunters Point": [0.06, 0.82, "#d86f6a", "b"],
    Sunnyside: [0.4, 0.62, "#7f5bd5"], Woodside: [0.62, 0.8, "#2fae9c", "b"], "Jackson Heights": [0.86, 0.4, "#d4609e"] },
  sb: { DUMBO: [0.36, 0.02, "#2fae9c", "r"], "Brooklyn Heights": [0.18, 0.2, "#c9a21a", "l"], "Fort Greene": [0.62, 0.1, "#1f6fb0", "r"], "Clinton Hill": [0.88, 0.2, "#a8459e"],
    "Cobble Hill": [0.24, 0.44, "#2f8fd6", "l"], "Boerum Hill": [0.46, 0.36, "#7f5bd5", "r"], "Prospect Heights": [0.84, 0.56, "#2f9e45", "r"], "Carroll Gardens": [0.2, 0.7, "#3fbf55", "l"],
    "Park Slope": [0.62, 0.8, "#d4609e", "b"], "Red Hook": [0.06, 0.94, "#e8332c", "b"] },
  uptown: { "Lincoln Square": [0.1, 0.84, "#d4609e", "b"], "Upper West Side": [0.12, 0.4, "#3fbf55"], "Central Park West / West 80s–90s": [0.4, 0.12, "#2fae9c"], "Carnegie Hill": [0.84, 0.1, "#e8834e"], "Upper East Side": [0.66, 0.62, "#2f8fd6", "b"] },
  downtown: { "West Village": [0.12, 0.08, "#3fbf55"], "Greenwich Village": [0.48, 0.06, "#7f5bd5"], SoHo: [0.54, 0.5, "#d4609e", "r"], "Hudson Square": [0.16, 0.5, "#1ebde7"], Tribeca: [0.3, 0.86, "#e8332c", "b"] },
};
/** The canvas's constellation ids (its HOOD_POS keys and chart seeds), by the site's short codes. */
const CANVAS_ID: Record<string, string> = { NB: "nb", WQ: "wq", SB: "sb", UP: "uptown", DT: "downtown" };
/** A label's ink: its star's colour darkened until the 14px name passes WCAG AA on the white sheet (contrast.test.tsx).
 *  The star colour itself is what a highlighted spark takes, as on the canvas. */
export const LABEL_INK: Record<string, string> = {
  "#3fbf55": "#2b823a", "#2f8fd6": "#2778b4", "#e8332c": "#da3029", "#e8834e": "#ac613a", "#1ebde7": "#147d98",
  "#d86f6a": "#b15b57", "#7f5bd5": "#7f5bd5", "#2fae9c": "#238173", "#d4609e": "#b25185",
  "#c9a21a": "#8d7212", "#1f6fb0": "#1f6fb0", "#a8459e": "#a8459e", "#2f9e45": "#27863a",
};
const INK = "#151414";

/** A member as the chart draws her: `id` is shared with her profile card (`data-m`) for the highlight; `card`: the
 *  page shows her card, so her spark is named, larger and a button (the canvas's named stars). */
export type ChartMember = { id: string; name: string; hood: string; job?: string; card: boolean };

function rng(seed: string) {
  let h = 2166136261;
  for (const ch of seed) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => { h += 0x6d2b79f5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const f = (n: number) => n.toFixed(1);
export function starPath(x: number, y: number, r: number) {
  let d = "";
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.42 : r; d += (i ? "L" : "M") + f(x + Math.cos(a) * rr) + " " + f(y + Math.sin(a) * rr); }
  return d + "Z";
}
export function sparkPath(x: number, y: number, r: number) {
  const k = r * 0.16;
  return `M${x} ${f(y - r)}Q${f(x + k)} ${f(y - k)} ${f(x + r)} ${y}Q${f(x + k)} ${f(y + k)} ${x} ${f(y + r)}Q${f(x - k)} ${f(y + k)} ${f(x - r)} ${y}Q${f(x - k)} ${f(y - k)} ${x} ${f(y - r)}Z`;
}
// roster.json is written by hand: a neighborhood left out is no match, never a crash.
const same = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
const hoodsOf = (hoods: string) => hoods.split(/\s+—\s+/).map((s) => s.trim()).filter(Boolean);
export const plural = (n: number) => `${n} member${n === 1 ? "" : "s"}`;

export const W = 960, H = 420;
export type Line = [number, number, number, number];
type Spark = { x: number; y: number; r: number; tw: boolean; delay: number; no: number; m: ChartMember };
type Hub = { name: string; x: number; y: number; col: string; side: "t" | Side; pts: Spark[]; count: number; seat?: { x: number; y: number } };

/** Prim's tree from the first node through the rest, each tied to its nearest: no crossing zig-zags. */
function tree(nodes: { x: number; y: number }[]): Line[] {
  const inT = nodes.map((_, i) => i === 0), out: Line[] = [];
  for (let e = 1; e < nodes.length; e++) {
    let bi = -1, bj = -1, bd = 1e9;
    nodes.forEach((a, i) => { if (inT[i]) nodes.forEach((b, j) => { if (!inT[j]) { const d = Math.hypot(a.x - b.x, a.y - b.y); if (d < bd) { bd = d; bi = i; bj = j; } } }); });
    inT[bj] = true; out.push([nodes[bi].x, nodes[bi].y, nodes[bj].x, nodes[bj].y]);
  }
  return out;
}

/** The canvas's starChart() as data: hubs with their sparks and open seats, the route between hubs and the ties. */
export function chartOf(id: string, hoods: string, live: boolean, all: ChartMember[]) {
  const seed = CANVAS_ID[id] ?? id, rnd = rng(seed), names = hoodsOf(hoods), pos = HOOD_POS[seed] ?? {};
  const hubs: Hub[] = names.map((name, i) => {
    const p = pos[name] ?? [0.2 + (0.6 * i) / Math.max(1, names.length - 1), 0.3, INK];
    const count = all.filter((m) => same(m.hood, name)).length;
    return { name, x: 70 + p[0] * (W - 140), y: 60 + p[1] * (H - 120), col: p[2], side: p[3] ?? "t", pts: [], count };
  });
  const placed = hubs.map((h) => ({ x: h.x, y: h.y, r: 26 }));
  const links = tree(hubs), ties: Line[] = []; // each neighborhood linked to its nearest (the prototype's, 2026-12-16)
  // A member whose neighborhood has no hub here is left off the chart (her card still shows), never drawn by the
  // canvas's first hub, which would put her in a neighborhood she isn't in and out of every count.
  const members = all.filter((m) => hubs.some((h) => same(h.name, m.hood)));
  members.forEach((m) => {
    const h = hubs.find((x) => same(x.name, m.hood))!, i = all.indexOf(m);
    let best: { x: number; y: number; d: number } | null = null;
    for (let t = 0; t < 60; t++) {
      const a = rnd() * Math.PI * 2, rad = 44 + rnd() * (70 + Math.sqrt(members.length) * 10);
      const p = { x: h.x + Math.cos(a) * rad * 1.35, y: h.y + Math.sin(a) * rad * 0.85 };
      if (p.x < 16 || p.x > W - 16 || p.y < 16 || p.y > H - 30) continue;
      const onLabel = h.side === "t" ? p.y < h.y - 8 && Math.abs(p.x - h.x) < 80 && p.y > h.y - 58
        : h.side === "l" ? p.x < h.x - 12 && p.x > h.x - 190 && Math.abs(p.y - h.y) < 30
        : h.side === "r" ? p.x > h.x + 12 && p.x < h.x + 190 && Math.abs(p.y - h.y) < 30
        : p.y > h.y + 8 && p.y < h.y + 60 && Math.abs(p.x - h.x) < 80;
      if (onLabel) continue; // keep the label clear
      const mine = Math.hypot(p.x - h.x, p.y - h.y);
      if (hubs.some((o) => o !== h && Math.hypot(p.x - o.x, p.y - o.y) < mine)) continue; // stay in her own cluster
      const d = placed.reduce((mn, q) => Math.min(mn, Math.hypot(q.x - p.x, q.y - p.y) - q.r), 1e9);
      if (!best || d > best.d) best = { ...p, d };
      if (d > 22) break;
    }
    if (!best) return;
    placed.push({ x: best.x, y: best.y, r: 4 });
    h.pts.push({ x: best.x, y: best.y, r: 7.5, tw: false, delay: 0, no: i + 1, m });
  });
  for (const h of hubs) {
    ties.push(...tree([h, ...h.pts])); // the canvas's dotted ties, from the hub through its sparks
    // A named spark is 7.5; any other is 4.2–7, and one in five of those twinkles (the canvas's draws, in its order).
    for (const s of h.pts) if (!s.m.card) { s.r = 4.2 + rnd() * 2.8; s.tw = rnd() < 0.2; if (s.tw) s.delay = rnd() * 1.8; }
    if (!h.pts.length && !live) {
      const beside = { x: Math.min(W - 20, h.x + 80), y: h.y }, below = { x: Math.min(W - 20, h.x + 56), y: h.y + 62 };
      // Below her hub as drawn, unless another hub's star is already there (Brooklyn Heights over Cobble Hill).
      const { x, y } = h.side === "b" || hubs.some((o) => Math.hypot(o.x - below.x, o.y - below.y) < 26) ? beside : below;
      ties.push([h.x, h.y, x, y]); h.seat = { x, y };
    }
  }
  return { names, hubs, links, ties, onChart: members.length };
}

