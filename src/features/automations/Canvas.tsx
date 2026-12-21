// The builder's canvas: step cards at their x/y over one SVG of arrows, in a scrolling viewport the size of graph.ts's
// canvas. Pointer events with pointer capture move a card, draw an arrow from a way out (a rubber band follows the
// pointer) and pan the background; the palette's tiles can be dragged in, or pressed to add a step at a free spot.
// Every edit goes back through the props to the editor, which applies edit.ts; this file holds only the gesture in
// progress. Cards are buttons in reading order (Tab), moved with the arrow keys and removed with Delete; joining
// without a pointer is the inspector's "Then go to".
//
// For a finger (./touch.ts) a swipe has to look around, so it can't also move whatever card it starts on: a tap chooses
// a card and only the chosen one is dragged (twc-automations.css gives the rest back to the browser's own scrolling). The
// canvas opens only as far as its cards (`roomOf`), so a swipe past the end moves the page on; two fingers, or the
// toolbar's + and −, zoom it; and a card or arrow held at its edge scrolls it.
//
// Positions are runtime values no utility can express, and DESIGN.md allows no inline style for them: they are written
// through the CSSOM in a layout effect (`--x`/`--y` on a card, `--gx`/`--gy` on the drag ghost, as sparkles.ts places
// its stars), read by twc-automations.css; the arrows are SVG geometry (path data), not style.
import * as React from "react";
import { cn } from "@/index";
import { Button, Icon } from "@/ui";
import { ring } from "@/app/layout/app-classes";
import { LIMITS, NODE_LABELS, PORT_LABELS, portsOf, triggerOf, type Graph, type GraphNode, type Port } from "./graph";
import {
  KIND_ICON, NODE_H, NODE_W, arrowPath, boundsOf, clampPoint, clampZoom, fitZoom, moveNode, nodeAt, nodeById, portAnchor, roomOf, stepKindsFor, summary, wirePath,
  type Choice, type Point, type StepKind,
} from "./edit";

export type EdgeKey = { from: string; port: Port };

/** How far (px) a press must travel before it is a drag rather than a click. */
const SLOP = 5;
/** Touch: the margin Fit leaves, how near the canvas's edge a held card or arrow scrolls it, and by how much a frame. */
const FIT_MARGIN = 20;
const EDGE = 36;
const EDGE_STEP = 7;
/** Touch: an arrow let go this near a card (px) joins it, since the dot it aims at sits on the card's edge. */
const NEAR = 24;
/** Touch: an arrow let go this near the dot it started from (px) is put back, unless another card is nearer still. */
const BACK = 10;

/** Writes CSS custom properties through the CSSOM (never a `style` attribute in the markup). */
function useCssVars(ref: React.RefObject<HTMLElement | null>, vars: Record<string, string>) {
  const key = JSON.stringify(vars);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    for (const [name, value] of Object.entries(JSON.parse(key) as Record<string, string>)) el.style.setProperty(name, value);
  }, [ref, key]);
}

type NodeProps = {
  node: GraphNode; label: string; neighborhoods: readonly Choice[]; selected: boolean; bad: boolean; dragging: boolean; target: boolean; touch: boolean;
  onSelect: () => void; onKey: (e: React.KeyboardEvent<HTMLButtonElement>) => void;
  onDragStart: (e: React.PointerEvent<HTMLButtonElement>) => void; onPortDown: (e: React.PointerEvent<HTMLSpanElement>, port: Port) => void;
};

/** One step's card: kind, its settings in a line, a mark while it has a problem, its input on top and ways out below. */
function NodeCard({ node, label, neighborhoods, selected, bad, dragging, target, touch, onSelect, onKey, onDragStart, onPortDown }: NodeProps) {
  const ref = React.useRef<HTMLButtonElement>(null);
  useCssVars(ref, { "--x": `${node.x}px`, "--y": `${node.y}px` });
  // A card moved with the keyboard stays in view. Under a finger the canvas scrolls itself (`hold`), and the page stays put.
  const held = React.useRef(false);
  held.current = touch && dragging;
  React.useLayoutEffect(() => {
    if (!held.current && ref.current && document.activeElement === ref.current) ref.current.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [node.x, node.y]);
  const ports = portsOf(node.kind);
  return (
    // eslint-disable-next-line no-restricted-syntax -- a step's card on the automation canvas, dragged and joined
    <button ref={ref} type="button" data-node={node.id} aria-label={label} aria-pressed={selected}
      className={cn("aut-node", `aut-node--${node.kind}`, selected && "is-selected", bad && "is-bad", dragging && "is-dragging", target && "is-target", ring)}
      onFocus={onSelect} onClick={onSelect} onKeyDown={onKey} onPointerDown={onDragStart}>
      {node.kind !== "trigger" && <span aria-hidden className="aut-port aut-port--in" />}
      <span aria-hidden className="aut-node-head">
        <Icon name={KIND_ICON[node.kind]} className="size-3.5" />
        <span className="min-w-0 flex-1 truncate">{NODE_LABELS[node.kind]}</span>
        {bad && <Icon name="octagon-alert" className="aut-node-bad size-4" />}
      </span>
      <span aria-hidden className="aut-node-sum">{summary(node, neighborhoods)}</span>
      {ports.map((port, i) => (
        <span key={port} aria-hidden data-port={port} title={`Drag to join ${PORT_LABELS[port]}`}
          className={cn("aut-port aut-port--out", `aut-port--${i + 1}of${ports.length}`)} onPointerDown={(e) => onPortDown(e, port)}>
          {node.kind === "condition" && <span className="aut-port-label">{PORT_LABELS[port]}</span>}
        </span>
      ))}
    </button>
  );
}

/** The ghost card that follows the pointer while a palette tile is dragged. */
function Ghost({ kind, at }: { kind: StepKind; at: Point }) {
  const ref = React.useRef<HTMLDivElement>(null);
  useCssVars(ref, { "--gx": `${at.x}px`, "--gy": `${at.y}px` });
  return (
    <div ref={ref} aria-hidden className="aut-ghost">
      <Icon name={KIND_ICON[kind]} className="size-3.5" />{NODE_LABELS[kind]}
    </div>
  );
}

export type CanvasProps = {
  graph: Graph;
  /** The cards in reading order (their tab order), each with its accessible name. */
  order: GraphNode[];
  labels: Map<string, string>;
  neighborhoods: readonly Choice[];
  bad: Set<string>;
  selected: string | null;
  selectedEdge: EdgeKey | null;
  /** A card to move the focus to (after an add, a remove or a chosen problem); `n` makes a repeat count. */
  focus: { id: string; n: number } | null;
  /** Bumped by "Fit": scrolls every card into view. */
  fit: number;
  onSelect: (id: string | null) => void;
  onSelectEdge: (edge: EdgeKey | null) => void;
  onMove: (id: string, to: Point) => void;
  onNudge: (id: string, dx: number, dy: number) => void;
  onDelete: (id: string) => void;
  onDeleteEdge: (edge: EdgeKey) => void;
  onConnect: (from: string, port: Port, to: string) => void;
  /** A palette tile pressed (`at` undefined) or dropped on the canvas at `at`. */
  onAdd: (kind: StepKind, at?: Point) => void;
  wireName: (edge: EdgeKey) => string;
  /** Touch: the line above the canvas about what is chosen, with its one action. */
  touch: boolean;
  chosen?: React.ReactNode;
  zoomer?: React.Ref<Zoomer>;
};
/** The toolbar's hold on the zoom: multiplies it about the middle of the view and returns where it stopped. */
export type Zoomer = { by: (factor: number) => number };

type Press =
  | { type: "node"; id: string; pointer: number; start: Point; origin: Point; scroll: Point; moved: boolean }
  | { type: "pan"; pointer: number; start: Point; scroll: Point; moved: boolean }
  | { type: "wire"; pointer: number; from: string; port: Port; start: Point; moved: boolean }
  | { type: "tile"; pointer: number; kind: StepKind; start: Point; moved: boolean };

export function Canvas(props: CanvasProps) {
  const { graph, order, labels, neighborhoods, bad, selected, selectedEdge, focus, fit, touch, onSelect, onSelectEdge } = props;
  const viewport = React.useRef<HTMLDivElement>(null);
  const column = React.useRef<HTMLDivElement>(null);
  const press = React.useRef<Press | null>(null);
  const skipClick = React.useRef(false);
  const markerId = React.useId().replace(/:/g, "");
  const [drag, setDrag] = React.useState<{ id: string; to: Point } | null>(null);
  const [wire, setWire] = React.useState<{ from: string; port: Port; to: Point } | null>(null);
  const [ghost, setGhost] = React.useState<{ kind: StepKind; at: Point } | null>(null);
  const [panning, setPanning] = React.useState(false);
  const shown = drag ? moveNode(graph, drag.id, drag.to) : graph;
  const [scale, setScale] = React.useState(1);
  const zoom = touch ? scale : 1;
  // While a card is dragged the canvas only opens further, so it never shrinks (and scrolls) under the finger.
  const [room, kept] = [roomOf(shown), roomOf(graph)];
  useCssVars(viewport, { "--z": String(zoom), "--rw": `${Math.ceil(Math.max(room.width, kept.width) * zoom)}px`, "--rh": `${Math.ceil(Math.max(room.height, kept.height) * zoom)}px` });

  // Zooming holds one canvas point still: `at` (canvas units) stays `off` px from the view's corner. The scroll follows
  // in the layout effect, once the canvas has its new size.
  const pin = React.useRef<{ at: Point; off: Point } | null>(null);
  const scrollTo = (at: Point, off: Point, z: number) => {
    viewport.current!.scrollLeft = at.x * z - off.x;
    viewport.current!.scrollTop = at.y * z - off.y;
  };
  const zoomTo = (z: number, at: Point, off: Point) => {
    if (z === zoom) { scrollTo(at, off, z); return; }
    pin.current = { at, off };
    setScale(z);
  };
  React.useLayoutEffect(() => {
    if (pin.current) scrollTo(pin.current.at, pin.current.off, zoom);
    pin.current = null;
  }, [zoom]);
  React.useImperativeHandle(props.zoomer, () => ({
    by: (factor) => {
      const v = viewport.current!;
      const off = { x: v.clientWidth / 2, y: v.clientHeight / 2 };
      const z = clampZoom(Math.round(zoom * factor * 20) / 20);
      zoomTo(z, { x: (v.scrollLeft + off.x) / zoom, y: (v.scrollTop + off.y) / zoom }, off);
      return z;
    },
  }));

  /** A pointer's place in canvas units. */
  const toCanvas = (clientX: number, clientY: number): Point => {
    const v = viewport.current;
    if (!v) return { x: 0, y: 0 };
    const r = v.getBoundingClientRect();
    return { x: (clientX - r.left - v.clientLeft + v.scrollLeft) / zoom, y: (clientY - r.top - v.clientTop + v.scrollTop) / zoom };
  };
  const insideViewport = (clientX: number, clientY: number) => {
    const r = viewport.current?.getBoundingClientRect();
    return !!r && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
  };

  // "Fit" (and the first look): the top-left of the cards, with a margin, at the viewport's top-left. Only when asked
  // (`fit`): a card moved never scrolls the view, so the graph is read from a ref. A phone is narrower than two cards, so
  // there the first look is the trigger at full size, and Fit zooms out until every card shows.
  const latest = React.useRef(graph);
  React.useLayoutEffect(() => { latest.current = graph; }, [graph]);
  React.useLayoutEffect(() => {
    const v = viewport.current;
    const { nodes } = latest.current;
    if (!v || !nodes.length) return;
    if (touch) {
      const b = boundsOf(latest.current);
      const t = nodes.find((n) => n.kind === "trigger") ?? nodes[0]!;
      if (!fit || !v.clientWidth) { scrollTo({ x: t.x, y: t.y }, { x: 16, y: 24 }, zoom); return; }
      const z = fitZoom(latest.current, v.clientWidth, v.clientHeight, FIT_MARGIN);
      zoomTo(z, b, { x: Math.max(FIT_MARGIN, (v.clientWidth - b.width * z) / 2), y: FIT_MARGIN });
      return;
    }
    v.scrollLeft = Math.max(0, Math.min(...nodes.map((n) => n.x)) - 40);
    v.scrollTop = Math.max(0, Math.min(...nodes.map((n) => n.y)) - 40);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when asked: never on a zoom or an edit
  }, [fit, touch]);

  React.useEffect(() => {
    if (!focus) return;
    const v = viewport.current;
    const card = v?.querySelector<HTMLElement>(`[data-node="${CSS.escape(focus.id)}"]`);
    if (!touch) { card?.focus(); return; }
    // The card goes to the middle of the canvas and the page to the canvas, its palette and its line above it.
    card?.focus({ preventScroll: true });
    const n = nodeById(latest.current, focus.id);
    if (v && n) scrollTo({ x: n.x + NODE_W / 2, y: n.y + NODE_H / 2 }, { x: v.clientWidth / 2, y: v.clientHeight / 2 }, zoom);
    column.current?.scrollIntoView?.({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per request to focus, at the zoom it finds
  }, [focus]);

  const end = () => { press.current = null; setDrag(null); setWire(null); setGhost(null); setPanning(false); };

  // ---- Two fingers: zoom about the point between them. Native listeners, since React's touchmove can't stop the page.
  const two = React.useRef<{ start: (e: TouchEvent) => void; move: (e: TouchEvent) => void }>(null);
  const pinch = React.useRef<{ gap: number; zoom: number; at: Point } | null>(null);
  const between = ({ touches: [a, b] }: TouchEvent) => ({ x: (a!.clientX + b!.clientX) / 2, y: (a!.clientY + b!.clientY) / 2, gap: Math.hypot(a!.clientX - b!.clientX, a!.clientY - b!.clientY) });
  React.useLayoutEffect(() => {
    two.current = {
      start: (e) => {
        pinch.current = null;
        if (e.touches.length !== 2) return;
        if (e.cancelable) e.preventDefault();
        end();
        const m = between(e);
        pinch.current = { gap: Math.max(1, m.gap), zoom, at: toCanvas(m.x, m.y) };
      },
      move: (e) => {
        const p = pinch.current;
        if (!p || e.touches.length !== 2 || !e.cancelable) return;
        e.preventDefault();
        const m = between(e);
        const r = viewport.current!.getBoundingClientRect();
        zoomTo(clampZoom((p.zoom * m.gap) / p.gap), p.at, { x: m.x - r.left, y: m.y - r.top });
      },
    };
  });
  React.useEffect(() => {
    const v = viewport.current;
    if (!v || !touch) return;
    const start = (e: TouchEvent) => two.current?.start(e);
    const move = (e: TouchEvent) => two.current?.move(e);
    v.addEventListener("touchstart", start, { passive: false });
    v.addEventListener("touchmove", move, { passive: false });
    return () => { v.removeEventListener("touchstart", start); v.removeEventListener("touchmove", move); };
  }, [touch]);

  // ---- A card or arrow held at the canvas's edge scrolls it, as far as the canvas goes.
  const held = React.useRef<Point>({ x: 0, y: 0 });
  const follow = React.useRef<() => void>(() => {});
  const holding = touch && !!(drag || wire);
  React.useLayoutEffect(() => {
    follow.current = () => {
      const v = viewport.current;
      if (!v) return;
      const r = v.getBoundingClientRect();
      const by = (at: number, from: number, to: number) => (at < from + EDGE ? -EDGE_STEP : at > to - EDGE ? EDGE_STEP : 0);
      const [left, top] = [v.scrollLeft, v.scrollTop];
      v.scrollLeft += by(held.current.x, r.left, r.right);
      v.scrollTop += by(held.current.y, r.top, r.bottom);
      if (v.scrollLeft !== left || v.scrollTop !== top) track(held.current);
    };
  });
  React.useEffect(() => {
    if (!holding) return;
    let frame = requestAnimationFrame(function next() { follow.current(); frame = requestAnimationFrame(next); });
    return () => cancelAnimationFrame(frame);
  }, [holding]);

  // ---- A card: press to select, drag to move.
  const startNode = (node: GraphNode) => (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || press.current) return;
    if (touch && e.pointerType === "touch" && selected !== node.id) return; // a swipe looks around; the tap's click chooses
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const v = viewport.current!;
    press.current = { type: "node", id: node.id, pointer: e.pointerId, start: { x: e.clientX, y: e.clientY }, origin: { x: node.x, y: node.y }, scroll: { x: v.scrollLeft, y: v.scrollTop }, moved: false };
  };
  // ---- A way out: drag to another card to join them.
  const startWire = (node: GraphNode) => (e: React.PointerEvent<HTMLSpanElement>, port: Port) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    press.current = { type: "wire", pointer: e.pointerId, from: node.id, port, start: { x: e.clientX, y: e.clientY }, moved: false }; // a tap draws nothing
  };
  // ---- The background: drag to pan (a finger scrolls natively), press to clear the selection.
  const startPan = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || press.current || (e.target as Element).closest("[data-node],[data-wire]")) return;
    const v = viewport.current!;
    if (e.pointerType !== "touch") v.setPointerCapture?.(e.pointerId);
    press.current = { type: "pan", pointer: e.pointerId, start: { x: e.clientX, y: e.clientY }, scroll: { x: v.scrollLeft, y: v.scrollTop }, moved: false };
  };

  /** Puts the held card or the drawn arrow's end under the pointer, wherever the canvas has scrolled to since. */
  const track = (at: Point) => {
    const p = press.current;
    if (p?.type === "wire") setWire({ from: p.from, port: p.port, to: toCanvas(at.x, at.y) });
    else if (p?.type === "node" && p.moved) {
      const v = viewport.current!;
      const by = touch ? { x: v.scrollLeft - p.scroll.x, y: v.scrollTop - p.scroll.y } : { x: 0, y: 0 };
      setDrag({ id: p.id, to: clampPoint({ x: p.origin.x + (at.x - p.start.x + by.x) / zoom, y: p.origin.y + (at.y - p.start.y + by.y) / zoom }) });
    }
  };

  const onMove = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p || p.pointer !== e.pointerId) return;
    held.current = { x: e.clientX, y: e.clientY };
    const dx = e.clientX - p.start.x;
    const dy = e.clientY - p.start.y;
    if (!p.moved && Math.hypot(dx, dy) < SLOP) return;
    p.moved = true;
    if (p.type === "node" || p.type === "wire") track(held.current);
    else if (p.type === "pan" && e.pointerType !== "touch") {
      setPanning(true);
      viewport.current!.scrollLeft = p.scroll.x - dx;
      viewport.current!.scrollTop = p.scroll.y - dy;
    } else if (p.type === "tile") setGhost({ kind: p.kind, at: { x: e.clientX, y: e.clientY } });
  };

  /** The card an arrow let go at `at` (canvas units) would join: the one under it, or by touch the nearest within reach. Let go on the card it left, or that card's dot, it joins nothing. */
  const joins = (from: string, port: Port, at: Point) => {
    const on = nodeAt(graph, at);
    if (on || !touch) return on && on.id !== from ? on : undefined;
    const source = nodeById(graph, from);
    const dot = source && portAnchor(source, port);
    const back = dot ? Math.hypot(at.x - dot.x, at.y - dot.y) : Infinity;
    const reach = back * zoom <= BACK ? back : NEAR / zoom;
    return nodeAt({ ...graph, nodes: graph.nodes.filter((n) => n.id !== from) }, at, reach);
  };

  const onUp = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p || p.pointer !== e.pointerId) return;
    if (p.type === "node" && p.moved && drag) props.onMove(p.id, drag.to);
    else if (p.type === "wire" && p.moved) {
      const target = joins(p.from, p.port, toCanvas(e.clientX, e.clientY));
      if (target) props.onConnect(p.from, p.port, target.id);
    } else if (p.type === "pan" && !p.moved) { onSelect(null); onSelectEdge(null); }
    else if (p.type === "tile" && p.moved) {
      skipClick.current = true;
      if (insideViewport(e.clientX, e.clientY)) {
        const at = toCanvas(e.clientX, e.clientY);
        props.onAdd(p.kind, { x: at.x - NODE_W / 2, y: at.y - NODE_H / 2 });
      }
    }
    end();
  };
  const pointer = { onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: end, onLostPointerCapture: (e: React.PointerEvent) => { if (press.current?.pointer === e.pointerId) end(); } };

  const nodeKey = (node: GraphNode) => (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const step = e.shiftKey ? 40 : 8;
    const move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (move[e.key]) { e.preventDefault(); props.onNudge(node.id, ...move[e.key]!); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); props.onDelete(node.id); }
    else if (e.key === "Escape") { onSelect(null); }
  };

  const edges = shown.edges.flatMap((edge) => {
    const a = shown.nodes.find((n) => n.id === edge.from);
    const b = shown.nodes.find((n) => n.id === edge.to);
    return a && b ? [{ edge, d: arrowPath(a, edge.port, b) }] : [];
  });
  const draftFrom = wire ? shown.nodes.find((n) => n.id === wire.from) : undefined;
  const target = touch && wire ? joins(wire.from, wire.port, wire.to)?.id : undefined;
  const isSelectedEdge = (e: EdgeKey) => selectedEdge?.from === e.from && selectedEdge.port === e.port;

  return (
    <div ref={column} className="flex min-w-0 flex-col gap-3">
      <div role="group" aria-label="Add a step" className="aut-palette">
        <span className="twc-eyebrow mr-1">Add a step</span>
        {stepKindsFor(triggerOf(props.graph)?.config.trigger).map((kind) => (
          <Button key={kind} variant="outline" className="aut-tile" aria-label={`Add ${NODE_LABELS[kind]}`}
            title="Press to add, or drag onto the canvas"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              press.current = { type: "tile", pointer: e.pointerId, kind, start: { x: e.clientX, y: e.clientY }, moved: false };
            }}
            {...pointer}
            onClick={() => { if (skipClick.current) { skipClick.current = false; return; } props.onAdd(kind); }}>
            <Icon name={KIND_ICON[kind]} className="size-4" />{NODE_LABELS[kind]}
          </Button>
        ))}
      </div>
      <div>
      {props.chosen}
      <div ref={viewport} role="group" aria-label="Canvas" aria-describedby="automation-canvas-help"
        className={cn("aut-viewport", panning && "is-panning", wire && "is-wiring")} onPointerDown={startPan} {...pointer}>
        <div className="aut-room">
        <div className="aut-world">
          <svg className="aut-wires" width={LIMITS.width} height={LIMITS.height} viewBox={`0 0 ${LIMITS.width} ${LIMITS.height}`}>
            <defs>
              <marker id={`${markerId}-a`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0 0L10 5L0 10z" className="aut-head" />
              </marker>
              <marker id={`${markerId}-s`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0 0L10 5L0 10z" className="aut-head is-selected" />
              </marker>
            </defs>
            {edges.map(({ edge, d }) => {
              const sel = isSelectedEdge(edge);
              return (
                <g key={`${edge.from}:${edge.port}`}>
                  <path d={d} className={cn("aut-wire", sel && "is-selected")} markerEnd={`url(#${markerId}-${sel ? "s" : "a"})`} />
                  <path d={d} data-wire={`${edge.from}:${edge.port}`} className="aut-wire-hit" role="button" tabIndex={-1}
                    aria-label={props.wireName(edge)} aria-pressed={sel}
                    onClick={(e) => { onSelectEdge({ from: edge.from, port: edge.port }); (e.currentTarget as SVGPathElement).focus(); }}
                    onKeyDown={(e) => {
                      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); props.onDeleteEdge(edge); }
                      else if (e.key === "Escape") onSelectEdge(null);
                    }} />
                </g>
              );
            })}
            {wire && draftFrom && <path d={wirePath(portAnchor(draftFrom, wire.port), wire.to)} className="aut-wire aut-wire--draft" />}
          </svg>
          {order.map((node) => {
            const at = shown.nodes.find((n) => n.id === node.id) ?? node;
            return (
              <NodeCard key={node.id} node={at} label={labels.get(node.id) ?? NODE_LABELS[node.kind]} neighborhoods={neighborhoods}
                selected={selected === node.id} bad={bad.has(node.id)} dragging={drag?.id === node.id} target={target === node.id} touch={touch}
                onSelect={() => { onSelect(node.id); onSelectEdge(null); }} onKey={nodeKey(node)}
                onDragStart={startNode(at)} onPortDown={startWire(at)} />
            );
          })}
        </div>
        </div>
      </div>
      </div>
      <p id="automation-canvas-help" className="text-[13px]/[1.5] text-app-muted">
        {touch
          ? "Tap a card to choose it, then drag it to move it. Drag from a dot under a card to another card to join them, or choose “Then go to” in the step’s settings. Swipe to look around; pinch, or use + and −, to zoom."
          : "Drag a card to move it, or focus it and use the arrow keys (Shift for bigger steps). Drag from a dot under a card to another card to join them, or choose “Then go to” in the step’s settings. Drag the background to look around. Delete removes the focused step or chosen arrow."}
      </p>
      {ghost && <Ghost kind={ghost.kind} at={ghost.at} />}
    </div>
  );
}
