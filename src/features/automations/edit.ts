// The builder's graph edits, as pure functions over graph.ts's `Graph`: add, move, join, part and remove steps, find a
// free spot, read the flow in order, draw the arrows, and keep a bounded undo history. The canvas components only call
// these, so every rule lives here once. Every edit keeps the graph one `parseGraph` accepts (one arrow per way out,
// none into the trigger, none from a step to itself, ids it reads, positions inside the canvas), and joining refuses a
// loop too, since a graph with one can never be switched on. Pure and client-safe.
import {
  CONDITION_FIELDS, LIMITS, NODE_KINDS, NODE_LABELS, PORT_LABELS, TRIGGERS, defaultConfig, nextOf, parseGraph, portsOf,
  type Edge, type Graph, type GraphNode, type NodeKind, type Port, type TriggerKind,
} from "./graph";
import type { IconName } from "@/app/layout/icons";

/** A step card's size on the canvas, in the canvas's own units (graph.ts `LIMITS.width/height`). */
export const NODE_W = 240;
export const NODE_H = 96;
/** The room kept between cards when a new one is placed. */
const GAP_X = 40;
const GAP_Y = 64;

/** The kinds the palette adds: every kind but the trigger, which every automation has exactly one of. */
export type StepKind = Exclude<NodeKind, "trigger">;
export const STEP_KINDS: readonly StepKind[] = NODE_KINDS.filter((k): k is StepKind => k !== "trigger");
/** The kinds a trigger's automation may add: member automations send emails, email automations reply and wait for replies. */
export const stepKindsFor = (trigger: TriggerKind | null | undefined): readonly StepKind[] =>
  trigger === "email.received" ? ["reply", "wait_reply", "condition"] : ["email", "wait", "condition"];

export type Point = { x: number; y: number };

/** Each kind's mark on its card, the palette and the inspector. */
export const KIND_ICON: Record<NodeKind, IconName> = { trigger: "zap", email: "mail", reply: "reply", wait: "clock", wait_reply: "inbox", condition: "split" };

/** Cards sit on this grid, the arrow keys' small step: a drop or a drag lands on its nearest line, so cards line up. */
export const GRID = 8;
const snap = (n: number) => Math.round(n / GRID) * GRID;
const clampX = (x: number) => Math.min(LIMITS.width - NODE_W, Math.max(0, snap(x)));
const clampY = (y: number) => Math.min(LIMITS.height - NODE_H, Math.max(0, snap(y)));
/** A card's top-left kept inside the canvas, on the grid. */
export const clampPoint = (p: Point): Point => ({ x: clampX(p.x), y: clampY(p.y) });

export const nodeById = (graph: Graph, id: string | null | undefined): GraphNode | undefined => graph.nodes.find((n) => n.id === id);

/** An id graph.ts reads (`email-3`), not yet used in this graph. */
export function newId(graph: Graph, kind: NodeKind): string {
  const used = new Set(graph.nodes.map((n) => n.id));
  let n = 1;
  while (used.has(`${kind}-${n}`)) n++;
  return `${kind}-${n}`;
}

/** Whether a card at `p` would sit on (or too close to) one already there. */
const crowded = (graph: Graph, p: Point, except?: string) =>
  graph.nodes.some((n) => n.id !== except && Math.abs(n.x - p.x) < NODE_W + GAP_X / 2 && Math.abs(n.y - p.y) < NODE_H + GAP_Y / 2);

/**
 * Where a new card goes: under `near` (the step it follows), moving right until there is room, and failing that the
 * first free cell of a grid from the canvas's top-left. Always inside the canvas.
 */
export function freeSpot(graph: Graph, near?: Point): Point {
  if (near) {
    for (let row = 1; row <= 6; row++) {
      for (let col = 0; col < 12; col++) {
        const p = clampPoint({ x: near.x + col * (NODE_W + GAP_X), y: near.y + row * (NODE_H + GAP_Y) });
        if (!crowded(graph, p)) return p;
      }
    }
  }
  for (let y = 80; y <= LIMITS.height - NODE_H; y += NODE_H + GAP_Y) {
    for (let x = 80; x <= LIMITS.width - NODE_W; x += NODE_W + GAP_X) {
      if (!crowded(graph, { x, y })) return { x, y };
    }
  }
  return clampPoint({ x: 80, y: 80 });
}

/** The first way out of `node` with no arrow yet, if any. */
export const openPort = (graph: Graph, node: GraphNode): Port | null => portsOf(node.kind).find((p) => !nextOf(graph, node.id, p)) ?? null;

/**
 * Adds a step of `kind` with its default settings: at `at` (a drop), else at a free spot (under `after` when given).
 * With `after` and no `at`, the new step is joined from `after`'s first open way out. Null when the graph is full.
 */
export function addStep(graph: Graph, kind: StepKind, opts: { at?: Point; after?: GraphNode } = {}): { graph: Graph; id: string; joined: Port | null } | null {
  if (graph.nodes.length >= LIMITS.nodes) return null;
  const id = newId(graph, kind);
  const at = opts.at ? clampPoint(opts.at) : freeSpot(graph, opts.after);
  const node = { id, kind, x: at.x, y: at.y, config: defaultConfig(kind) } as GraphNode;
  let next: Graph = { nodes: [...graph.nodes, node], edges: graph.edges };
  const port = !opts.at && opts.after ? openPort(graph, opts.after) : null;
  if (port && opts.after) next = connect(next, opts.after.id, port, id).graph;
  return { graph: next, id, joined: port };
}

/** Moves a step's card to `p` (kept inside the canvas). The same graph when nothing moved. */
export function moveNode(graph: Graph, id: string, p: Point): Graph {
  const to = clampPoint(p);
  const node = nodeById(graph, id);
  if (!node || (node.x === to.x && node.y === to.y)) return graph;
  return { nodes: graph.nodes.map((n) => (n.id === id ? { ...n, x: to.x, y: to.y } : n)), edges: graph.edges };
}

export const moveBy = (graph: Graph, id: string, dx: number, dy: number): Graph => {
  const node = nodeById(graph, id);
  return node ? moveNode(graph, id, { x: node.x + dx, y: node.y + dy }) : graph;
};

/** Whether `from` can be reached from `to`: an arrow from `from` to `to` would then close a loop. */
function reaches(graph: Graph, start: string, goal: string): boolean {
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === goal) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of graph.edges) if (e.from === id) stack.push(e.to);
  }
  return false;
}

/** Why an arrow from `from`'s `port` to `to` can't be drawn, or null when it can (replacing the one there). */
export function joinRefusal(graph: Graph, from: string, port: Port, to: string): string | null {
  const a = nodeById(graph, from);
  const b = nodeById(graph, to);
  if (!a || !b) return "That step is gone.";
  if (!portsOf(a.kind).includes(port)) return "That step has no such way out.";
  if (b.kind === "trigger") return "Nothing can lead into the trigger: it is where every run starts.";
  if (from === to) return "A step can’t lead to itself.";
  if (reaches(graph, to, from)) return "That would make a loop. A run has to end somewhere.";
  return null;
}

/** Draws the arrow from `from`'s `port` to `to`, replacing the one that way out had. Refused: the graph as it was. */
export function connect(graph: Graph, from: string, port: Port, to: string): { graph: Graph; refusal: string | null } {
  const refusal = joinRefusal(graph, from, port, to);
  if (refusal) return { graph, refusal };
  if (nextOf(graph, from, port) === to) return { graph, refusal: null };
  const edge: Edge = { from, port, to };
  const at = graph.edges.findIndex((e) => e.from === from && e.port === port);
  const edges = at === -1 ? [...graph.edges, edge] : graph.edges.map((e, i) => (i === at ? edge : e));
  return { graph: { nodes: graph.nodes, edges }, refusal: null };
}

/** Takes away the arrow from `from`'s `port`; the run then ends there. */
export function disconnect(graph: Graph, from: string, port: Port): Graph {
  if (!nextOf(graph, from, port)) return graph;
  return { nodes: graph.nodes, edges: graph.edges.filter((e) => !(e.from === from && e.port === port)) };
}

/** Removes a step and every arrow into or out of it. The trigger stays: an automation always has one. */
export function removeNode(graph: Graph, id: string): Graph {
  const node = nodeById(graph, id);
  if (!node || node.kind === "trigger") return graph;
  return { nodes: graph.nodes.filter((n) => n.id !== id), edges: graph.edges.filter((e) => e.from !== id && e.to !== id) };
}

/** Changes some of a step's settings (only those of its own kind). */
export function setConfig<N extends GraphNode>(graph: Graph, id: string, patch: Partial<N["config"]>): Graph {
  return { nodes: graph.nodes.map((n) => (n.id === id ? ({ ...n, config: { ...n.config, ...patch } } as GraphNode) : n)), edges: graph.edges };
}

/** The steps `from`'s `port` may lead to: every step an arrow there would be accepted for. */
export const targetsFor = (graph: Graph, from: string, port: Port): GraphNode[] =>
  graph.nodes.filter((n) => nextOf(graph, from, port) === n.id || !joinRefusal(graph, from, port, n.id));

/**
 * The steps in reading order: from the trigger along its arrows, depth first (a condition's Yes branch before its No),
 * then any step nothing leads to, top to bottom and left to right. The canvas's tab order, step numbers and outline.
 */
export function readingOrder(graph: Graph): GraphNode[] {
  const order: GraphNode[] = [];
  const seen = new Set<string>();
  const visit = (start: GraphNode) => {
    const stack = [start];
    while (stack.length) {
      const node = stack.pop()!;
      if (seen.has(node.id)) continue;
      seen.add(node.id);
      order.push(node);
      // Pushed last-first so the first way out is walked first.
      for (const port of [...portsOf(node.kind)].reverse()) {
        const next = nodeById(graph, nextOf(graph, node.id, port));
        if (next && !seen.has(next.id)) stack.push(next);
      }
    }
  };
  for (const t of graph.nodes) if (t.kind === "trigger") visit(t);
  const rest = graph.nodes.filter((n) => !seen.has(n.id)).sort((a, b) => a.y - b.y || a.x - b.x);
  for (const n of rest) visit(n);
  return order;
}

// ---------- Laying out a graph drawn in words (Eve), not by hand ----------

/** Fills the canvas's free cells in reading order, from its top-left: the fallback when the tidy layout won't fit. */
function gridOf(graph: Graph): Graph {
  let placed: GraphNode[] = [];
  for (const node of readingOrder(graph)) {
    const at = freeSpot({ nodes: placed, edges: [] });
    placed = [...placed, { ...node, ...at }];
  }
  const where = new Map(placed.map((n) => [n.id, n]));
  return { nodes: graph.nodes.map((n) => ({ ...n, x: where.get(n.id)!.x, y: where.get(n.id)!.y })), edges: graph.edges };
}

/**
 * Every card placed for reading top to bottom: a step one row under the furthest step that leads to it, the first
 * way out (Then, or Yes) straight below and each other one in the next free column to the right. A graph too long or
 * too wide for the canvas fills its grid in reading order instead. Positions only: the steps and arrows are unchanged.
 */
export function arrange(graph: Graph): Graph {
  const order = readingOrder(graph);
  // A row each: one under the furthest step that leads to it (a merge sits below both branches). A loop is cut off
  // after as many passes as there are steps.
  const row = new Map(order.map((n) => [n.id, 0]));
  for (let pass = 0; pass < graph.nodes.length; pass++) {
    let moved = false;
    for (const e of graph.edges) {
      const next = row.get(e.from)! + 1;
      if (next > row.get(e.to)! && next < graph.nodes.length) { row.set(e.to, next); moved = true; }
    }
    if (!moved) break;
  }
  const column = new Map<string, number>();
  const taken = new Set<string>();
  let columns = 0;
  for (const node of order) {
    const into = graph.edges.find((e) => e.to === node.id && column.has(e.from) && portsOf(nodeById(graph, e.from)!.kind)[0] === e.port);
    const below = into ? column.get(into.from)! : -1;
    let col = below >= 0 && !taken.has(`${row.get(node.id)}:${below}`) ? below : columns;
    while (taken.has(`${row.get(node.id)}:${col}`)) col++;
    column.set(node.id, col);
    taken.add(`${row.get(node.id)}:${col}`);
    columns = Math.max(columns, col + 1);
  }
  const at = (n: GraphNode): Point => ({ x: 80 + column.get(n.id)! * (NODE_W + GAP_X), y: 80 + row.get(n.id)! * (NODE_H + GAP_Y) });
  if (graph.nodes.some((n) => { const p = at(n); return p.x > LIMITS.width - NODE_W || p.y > LIMITS.height - NODE_H; })) return gridOf(graph);
  return { nodes: graph.nodes.map((n) => ({ ...n, ...at(n) })), edges: graph.edges };
}

/**
 * Where each card of a graph written in words goes. A card sent with its own place (`given`) keeps it; one that was
 * already on the canvas (by id in `stored`) stays where it was; the rest are new. With nothing kept, the whole graph is
 * laid out (`arrange`); otherwise each new card goes to a free spot under the step that leads to it.
 */
export function place(graph: Graph, given: ReadonlySet<string>, stored?: Graph): Graph {
  const before = new Map((stored?.nodes ?? []).map((n) => [n.id, n]));
  const kept = new Set<string>();
  const nodes = graph.nodes.map((n) => {
    if (given.has(n.id)) { kept.add(n.id); return n; }
    const was = before.get(n.id);
    if (!was) return n;
    kept.add(n.id);
    return { ...n, x: was.x, y: was.y };
  });
  if (!kept.size) return arrange({ nodes, edges: graph.edges });
  let out: Graph = { nodes, edges: graph.edges };
  for (const node of readingOrder(out)) {
    if (kept.has(node.id)) continue;
    const settled: Graph = { nodes: out.nodes.filter((n) => kept.has(n.id)), edges: out.edges };
    const from = out.edges.find((e) => e.to === node.id && kept.has(e.from));
    const spot = freeSpot(settled, from ? nodeById(out, from.from) : undefined);
    out = { nodes: out.nodes.map((n) => (n.id === node.id ? { ...n, ...spot } : n)), edges: out.edges };
    kept.add(node.id);
  }
  return out;
}

/** The neighborhoods a condition can name: value (slug) and label. */
export type Choice = { value: string; label: string };

const plural = (amount: number, unit: string) => `${amount} ${amount === 1 ? unit.replace(/s$/, "") : unit}`;

/** A step's settings in a few words: the trigger's event, the email's subject, "Wait 3 days", the condition asked. */
export function summary(node: GraphNode, neighborhoods: readonly Choice[] = []): string {
  switch (node.kind) {
    case "trigger": return TRIGGERS[node.config.trigger].label;
    case "email": return node.config.subject.trim() || "No subject yet";
    case "reply": return node.config.body.trim().split("\n")[0]?.trim() || "No words yet";
    case "wait": return `Wait ${plural(node.config.amount, node.config.unit)}`;
    case "wait_reply": return `Wait up to ${plural(node.config.amount, node.config.unit)} for a reply`;
    case "condition": {
      const { field, value } = node.config;
      const label: string = CONDITION_FIELDS[field].label;
      const wants = CONDITION_FIELDS[field].value;
      if (wants === "neighborhood") return `${label} ${neighborhoods.find((h) => h.value === value)?.label ?? (value || "…")}`;
      if (wants === "number") return `${label.replace(/\s*\(days\)$/, "")} ${value ? plural(Number(value), "days") : "… days"}`;
      if (wants === "text") return `${label} ${value.trim() ? `“${value.trim()}”` : "…"}`;
      return label;
    }
  }
}

/** A step's name where it is spoken of: its kind, then its settings ("Send an email: Welcome"). */
export const nodeName = (node: GraphNode, neighborhoods: readonly Choice[] = []) => `${NODE_LABELS[node.kind]}: ${summary(node, neighborhoods)}`;

/** A way out's name: "Yes" and "No" for a condition, "Then" for the rest. */
export const portName = (port: Port) => PORT_LABELS[port];

/** The flow in words, one line a step in reading order: what it does, and where each way out goes. */
export function outline(graph: Graph, neighborhoods: readonly Choice[] = []): string[] {
  const order = readingOrder(graph);
  const number = new Map(order.map((n, i) => [n.id, i + 1]));
  return order.map((node, i) => {
    const ways = portsOf(node.kind).map((port) => {
      const to = nodeById(graph, nextOf(graph, node.id, port));
      return `${portName(port)}: ${to ? `go to step ${number.get(to.id)}, ${nodeName(to, neighborhoods)}` : "the run ends here"}.`;
    });
    return `Step ${i + 1}. ${nodeName(node, neighborhoods)}. ${ways.join(" ")}`;
  });
}

// ---------- Geometry: where the ports sit and how an arrow is drawn ----------

/** Where a way out leaves: spread along the card's bottom edge (a condition's Yes left, No right). */
export function portAnchor(node: GraphNode, port: Port): Point {
  const ports = portsOf(node.kind);
  const i = Math.max(0, ports.indexOf(port));
  return { x: node.x + (NODE_W * (i + 1)) / (ports.length + 1), y: node.y + NODE_H };
}

/** How far above a card's top an arrow stops, so its head sits on the input dot (14px) instead of under it. */
const ARROW_GAP = 8;
/** Where an arrow into `node` ends: just above its input dot. */
export const arrowTip = (node: Point): Point => ({ x: node.x + NODE_W / 2, y: node.y - ARROW_GAP });

/**
 * An arrow from a way out down (or round) to a card's top: a cubic curve, SVG path data. Going down, each end leaves
 * straight for half the drop; going sideways or back up, the ends bend out only as far as the square root of the rise,
 * so a card beside or above is reached by a soft S instead of a loop round the card it left.
 */
export function wirePath(a: Point, b: Point): string {
  const dy = b.y - a.y;
  const bend = Math.round(dy >= 0 ? Math.max(40, dy / 2) : 40 + 4 * Math.sqrt(-dy));
  return `M ${a.x} ${a.y} C ${a.x} ${a.y + bend}, ${b.x} ${b.y - bend}, ${b.x} ${b.y}`;
}

/** How far below a card (and above the next) an arrow runs before it turns, and how round its corners are. */
const LEAD = 20;
const CORNER = 12;
/** A drop this deep or more is "downward": the arrow keeps its curve. Less (beside, or above) and it goes round the cards. */
const DOWNWARD = 24;

const fmt = (n: number) => String(Math.round(n * 10) / 10);

/** A path through `points` in straight runs, each corner rounded (never more than half the shorter run beside it). */
function roundedPath(raw: Point[]): string {
  const points = raw.filter((p, i) => i === 0 || p.x !== raw[i - 1]!.x || p.y !== raw[i - 1]!.y);
  let d = `M ${fmt(points[0]!.x)} ${fmt(points[0]!.y)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [prev, at, next] = [points[i - 1]!, points[i]!, points[i + 1]!];
    const inLen = Math.hypot(at.x - prev.x, at.y - prev.y);
    const outLen = Math.hypot(next.x - at.x, next.y - at.y);
    const r = Math.min(CORNER, inLen / 2, outLen / 2);
    const p1 = { x: at.x - ((at.x - prev.x) / inLen) * r, y: at.y - ((at.y - prev.y) / inLen) * r };
    const p2 = { x: at.x + ((next.x - at.x) / outLen) * r, y: at.y + ((next.y - at.y) / outLen) * r };
    d += ` L ${fmt(p1.x)} ${fmt(p1.y)} Q ${fmt(at.x)} ${fmt(at.y)}, ${fmt(p2.x)} ${fmt(p2.y)}`;
  }
  const last = points.at(-1)!;
  return `${d} L ${fmt(last.x)} ${fmt(last.y)}`;
}

/**
 * The arrow from `from`'s `port` into the card whose top-left is `to`, SVG path data. A card well below gets the
 * curve (`wirePath`). A card beside or above gets a path that stays in the open, never behind a card: down out of the
 * dot to just under its own card, across to the gap between the two cards (or round the outside of both when they
 * overlap side to side), up or down that gap to just above the target, across over it and down into its dot, every
 * corner rounded.
 */
export function arrowPath(from: GraphNode, port: Port, to: Point): string {
  const a = portAnchor(from, port);
  const b = arrowTip(to);
  if (b.y - a.y >= DOWNWARD) return wirePath(a, b);
  const fromRight = from.x + NODE_W;
  const toRight = to.x + NODE_W;
  const gutter =
    to.x >= fromRight + 2 * CORNER ? (fromRight + to.x) / 2
      : toRight + 2 * CORNER <= from.x ? (toRight + from.x) / 2
      : b.x >= a.x ? Math.max(fromRight, toRight) + LEAD + CORNER
      : Math.min(from.x, to.x) - LEAD - CORNER;
  const below = a.y + LEAD;
  const above = b.y - LEAD;
  return roundedPath([a, { x: a.x, y: below }, { x: gutter, y: below }, { x: gutter, y: above }, { x: b.x, y: above }, b]);
}

/** The step whose card is under `p` (the one drawn last wins), if any; `slack` also takes the nearest card that near `p`. */
export function nodeAt(graph: Graph, p: Point, slack = 0): GraphNode | undefined {
  let best: GraphNode | undefined;
  let near = slack;
  for (const n of graph.nodes) {
    const off = Math.hypot(Math.max(n.x - p.x, 0, p.x - n.x - NODE_W), Math.max(n.y - p.y, 0, p.y - n.y - NODE_H));
    if (off <= near) [best, near] = [n, off];
  }
  return best;
}

/** How far the canvas zooms (a finger's canvas only; with a mouse it stays at 1). */
export const ZOOM_MIN = 0.3;
export const ZOOM_MAX = 1.5;
export const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
/** The zoom that shows every card in a window of `width` × `height` with `margin` round them, never larger than life. */
export function fitZoom(graph: Graph, width: number, height: number, margin: number): number {
  const b = boundsOf(graph);
  return clampZoom(Math.min(1, (width - 2 * margin) / b.width, (height - 2 * margin) / b.height));
}
/** The part of the canvas a finger's canvas opens: the cards and room for one more beside or below them, so a swipe past the last card moves the page on. */
export function roomOf(graph: Graph): { width: number; height: number } {
  const b = boundsOf(graph);
  return { width: Math.min(LIMITS.width, b.x + b.width + ROOM), height: Math.min(LIMITS.height, b.y + b.height + ROOM) };
}
const ROOM = 120;

/** The box around every card, for "Fit". */
export function boundsOf(graph: Graph): { x: number; y: number; width: number; height: number } {
  if (!graph.nodes.length) return { x: 0, y: 0, width: NODE_W, height: NODE_H };
  const xs = graph.nodes.map((n) => n.x);
  const ys = graph.nodes.map((n) => n.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) + NODE_W - x, height: Math.max(...ys) + NODE_H - y };
}

/** Whether two graphs say the same thing (as parseGraph reads them, so key order, stray keys and the arrows' order don't count). */
export function sameGraph(a: Graph, b: Graph): boolean {
  const plain = (graph: Graph) => {
    const g = parseGraph(graph) ?? graph;
    return JSON.stringify([g.nodes, g.edges.map((e) => `${e.from}:${e.port}>${e.to}`).sort()]);
  };
  return plain(a) === plain(b);
}

// ---------- Undo and redo ----------

/** The graph as drawn, with the snapshots before it (`past`) and those undone (`future`). */
export type History = { past: Graph[]; present: Graph; future: Graph[]; key: string | null };
/** How many snapshots undo keeps. */
export const HISTORY_LIMIT = 100;

export const startHistory = (graph: Graph): History => ({ past: [], present: graph, future: [], key: null });

/**
 * Puts `next` on the history. `key` names a run of small edits that undo as one (a word typed in a field, a card
 * nudged with the arrow keys): a second edit with the same key replaces the present instead of adding a snapshot.
 */
export function record(h: History, next: Graph, key: string | null = null): History {
  if (next === h.present) return h;
  if (key !== null && key === h.key) return { ...h, present: next, future: [] };
  return { past: [...h.past, h.present].slice(-HISTORY_LIMIT), present: next, future: [], key };
}

export function undo(h: History): History {
  const prev = h.past.at(-1);
  return prev ? { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future], key: null } : h;
}

export function redo(h: History): History {
  const [next, ...future] = h.future;
  return next ? { past: [...h.past, h.present].slice(-HISTORY_LIMIT), present: next, future, key: null } : h;
}

/** Sets the present without a snapshot (the server's copy after a save), keeping undo. */
export const replacePresent = (h: History, graph: Graph): History => ({ ...h, present: graph, key: null });

/** The builder page's tabs (`?tab=`): Build is the default. */
export const AUTOMATION_TABS = ["build", "runs", "settings"] as const;
export type AutomationTab = (typeof AUTOMATION_TABS)[number];
export const isAutomationTab = (v: unknown): v is AutomationTab => (AUTOMATION_TABS as readonly unknown[]).includes(v);
