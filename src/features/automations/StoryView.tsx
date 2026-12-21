// The builder's Steps view, where everyone starts: the automation read from top to bottom, joined up on its own
// (story.ts). A + sits in every gap and offers the three kinds of step; a tile from the side, or a step already there,
// can be dragged to any gap; a press on a step opens it. Everything a drag does, a button does too: the + adds, and a
// step's menu has Move, which turns every gap it may go to into "Put it here". A question's two sides sit side by side
// where there is room and one under the other where there isn't (container queries in twc-automations.css).
//
// The drag is heard on the window, so a step let go anywhere ends it; the mouse takes a step by any part of its card, a
// finger by its handle alone, so a swipe that starts on a card still scrolls the page. The ghost under the pointer is
// placed through the CSSOM, as the map's is.
import * as React from "react";
import { cn } from "@/index";
import { Button, Icon, IconButton, Menu, MenuItem, MenuPanel, MenuTrigger } from "@/ui";
import { ring } from "@/app/layout/app-classes";
import { LIMITS, triggerOf, type Graph, type GraphNode, type NodeKind } from "./graph";
import { KIND_ICON, stepKindsFor, type Choice, type Point, type StepKind } from "./edit";
import { MAIN, canMove, says, sideOf, slotKey, spoken, timing, whenSent, type Block, type Lane, type LaneId, type Side, type Slot, type Story } from "./story";

/** What each kind is called here, and what it does in a line. */
const KIND: Record<NodeKind, { name: string; about: string }> = {
  trigger: { name: "Start", about: "What sets it off" },
  email: { name: "Send an email", about: "Write to her" },
  reply: { name: "Reply to the email", about: "Write back to them" },
  wait: { name: "Wait", about: "Leave some time" },
  wait_reply: { name: "Wait for their reply", about: "Hold until they answer" },
  condition: { name: "Ask yes or no", about: "Two ways to go on" },
};
const SIDE: Record<Side, string> = { yes: "Yes", no: "No" };

/** How far (px) a press travels before it is a drag, how far from a gap it still lands there, and how near the window's edge scrolls the page. */
const SLOP = 5;
const REACH = 140;
const EDGE = 90;

export type StoryViewProps = {
  graph: Graph; story: Story;
  neighborhoods: readonly Choice[];
  /** A step's number, counted down the page. */
  numberOf: (id: string) => number;
  /** What each step still needs, by its id. */
  needs: Map<string, string[]>;
  /** A step to move the focus to (after it is moved, copied, or the one before a deleted one); `n` makes a repeat count. */
  focus: { id: string; n: number } | null;
  onOpen: (id: string) => void;
  onInsert: (slot: Slot, kind: StepKind) => void;
  onMove: (id: string, slot: Slot) => void;
  onCopy: (id: string) => void;
  onDelete: (id: string) => void;
  onEndSide: (lane: LaneId, stops: boolean) => void;
  onSay: (message: string) => void;
};

type Held = { kind: StepKind; step?: string };
type Drag = { held: Held; at: Point; over: string | null };

const readSlot = (key: string): Slot => { const at = key.lastIndexOf("|"); return { lane: key.slice(0, at), index: Number(key.slice(at + 1)) }; };

/** Follows a press that becomes a drag, to the gap nearest the pointer, and scrolls the page at the window's edges. */
function useDrag(root: React.RefObject<HTMLElement | null>, allowed: (held: Held, slot: Slot) => boolean, drop: (held: Held, slot: Slot) => void) {
  const [drag, setDrag] = React.useState<Drag | null>(null);
  const live = React.useRef({ allowed, drop });
  React.useLayoutEffect(() => { live.current = { allowed, drop }; });
  /** The click a drag ends with is not a press. */
  const dragged = React.useRef(false);
  const stop = React.useRef<(() => void) | null>(null);
  React.useEffect(() => () => stop.current?.(), []);

  const start = (held: Held) => (e: React.PointerEvent) => {
    if (e.button !== 0 || stop.current) return;
    if (held.step && e.pointerType === "touch" && !(e.target as Element).closest("[data-grip]")) return;
    const from = { x: e.clientX, y: e.clientY };
    const pointer = e.pointerId;
    let at = from;
    let over: string | null = null;
    let moving = false;
    let frame = 0;
    dragged.current = false;
    /** The gap under the pointer, else the nearest one within reach; none when the gap under it can't take it (its own place). */
    const nearest = () => {
      let best: string | null = null;
      let near = REACH;
      for (const el of root.current?.querySelectorAll<HTMLElement>("[data-slot]") ?? []) {
        const key = el.dataset.slot!;
        const r = el.getBoundingClientRect();
        const off = Math.hypot(Math.max(r.left - at.x, 0, at.x - r.right), Math.max(r.top - at.y, 0, at.y - r.bottom));
        const takes = live.current.allowed(held, readSlot(key));
        if (off === 0) return takes ? key : null;
        if (takes && off < near) [best, near] = [key, off];
      }
      return best;
    };
    const show = () => { over = nearest(); setDrag({ held, at, over }); };
    const scroll = () => {
      const by = at.y < EDGE ? -12 : at.y > window.innerHeight - EDGE ? 12 : 0;
      if (by) { const was = window.scrollY; window.scrollBy(0, by); if (window.scrollY !== was) show(); }
      frame = requestAnimationFrame(scroll);
    };
    const move = (m: PointerEvent) => {
      if (m.pointerId !== pointer) return;
      at = { x: m.clientX, y: m.clientY };
      if (!moving) {
        if (Math.hypot(at.x - from.x, at.y - from.y) < SLOP) return;
        moving = dragged.current = true;
        frame = requestAnimationFrame(scroll);
      }
      m.preventDefault();
      show();
    };
    /** The click that follows a drag comes before the next task; after it, a press is a press again. */
    const settle = () => { setTimeout(() => { dragged.current = false; }); };
    const end = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", escape, true);
      stop.current = null;
      setDrag(null);
    };
    const up = (u: PointerEvent) => {
      if (u.pointerId !== pointer) return;
      const to = moving ? over : null;
      end();
      settle();
      if (to) live.current.drop(held, readSlot(to));
    };
    // A drag let go with Escape still has its button down: the click that comes with it is swallowed, however late it
    // comes, until the next press or key (not a held key repeating), which can only be a new act of hers.
    const swallow = (c: MouseEvent) => { c.preventDefault(); c.stopPropagation(); };
    const unswallow = (e: Event) => {
      if (e instanceof KeyboardEvent && e.repeat) return; // Escape still held down is not a new key
      window.removeEventListener("click", swallow, true);
      window.removeEventListener("pointerdown", unswallow, true);
      window.removeEventListener("keydown", unswallow, true);
      dragged.current = false;
    };
    const escape = (k: KeyboardEvent) => {
      if (k.key !== "Escape" || !moving) return;
      k.stopPropagation();
      end();
      window.addEventListener("click", swallow, true);
      setTimeout(() => {
        window.addEventListener("pointerdown", unswallow, true);
        window.addEventListener("keydown", unswallow, true);
      });
    };
    const cancel = (c: PointerEvent) => { if (c.pointerId === pointer) { end(); settle(); } };
    stop.current = end;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", escape, true);
  };
  return { drag, start, dragged };
}

/** What is held, following the pointer. */
function Ghost({ kind, words, at }: { kind: StepKind; words: string; at: Point }) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    ref.current?.style.setProperty("--gx", `${at.x}px`);
    ref.current?.style.setProperty("--gy", `${at.y}px`);
  }, [at.x, at.y]);
  return <div ref={ref} aria-hidden className="aut-ghost aut-ghost--step"><Icon name={KIND_ICON[kind]} className="size-4" /><span className="truncate">{words}</span></div>;
}

const Mark = ({ kind }: { kind: NodeKind }) => <span aria-hidden className={cn("aut-mark", `aut-mark--${kind}`)}><Icon name={KIND_ICON[kind]} className="size-5" /></span>;

export function StoryView(props: StoryViewProps) {
  const { graph, story, neighborhoods, numberOf, needs, focus, onSay } = props;
  const root = React.useRef<HTMLDivElement>(null);
  /** The step being moved by its menu: every gap it may go to is a button until one is pressed. */
  const [moving, setMoving] = React.useState<string | null>(null);
  const full = graph.nodes.length >= LIMITS.nodes;
  const times = timing(graph);
  const nodeOf = (id: string) => graph.nodes.find((n) => n.id === id);
  const { drag, start, dragged } = useDrag(root,
    (held, slot) => (held.step ? canMove(story, held.step, slot) : !full),
    (held, slot) => { setMoving(null); if (held.step) props.onMove(held.step, slot); else props.onInsert(slot, held.kind); });

  React.useEffect(() => {
    if (focus) root.current?.querySelector<HTMLElement>(`[data-step="${CSS.escape(focus.id)}"] .aut-step-open`)?.focus();
  }, [focus]);
  // Choosing where it goes starts at the first place it may go.
  React.useEffect(() => {
    if (!moving) return;
    root.current?.querySelector<HTMLElement>(".aut-put")?.focus();
  }, [moving]);
  const cancelMove = () => {
    if (!moving) return;
    root.current?.querySelector<HTMLElement>(`[data-step="${CSS.escape(moving)}"] .aut-step-open`)?.focus();
    setMoving(null);
    onSay("It stays where it was.");
  };

  /** One gap: the + and its menu; "Put it here" while a step is being moved; a landing mark while one is dragged. `under` names what is above it. */
  const gap = (slot: Slot, under: string, sideEnd?: { lane: LaneId; stops: boolean; goesOn: boolean }) => {
    const key = slotKey(slot);
    const over = drag?.over === key;
    const takes = drag && (drag.held.step ? canMove(story, drag.held.step, slot) : !full);
    return (
      <div data-slot={key} className={cn("aut-gap", takes && "is-open", over && "is-over")}>
        {drag ? <span aria-hidden className="aut-land">{over ? "Let go to put it here" : ""}</span>
          : moving ? canMove(story, moving, slot) && (
            <Button size="compact" className="aut-put" aria-label={`Put it here, ${under}`}
              onClick={() => { const id = moving; setMoving(null); props.onMove(id, slot); }}>Put it here</Button>
          )
          : (
            <Menu>
              <MenuTrigger render={<IconButton label={`Add a step ${under}`} className="aut-plus" disabled={full}><Icon name="plus" className="size-5" /></IconButton>} />
              <MenuPanel align="center" className="aut-menu">
                {stepKindsFor(triggerOf(props.graph)?.config.trigger).map((kind) => (
                  <MenuItem key={kind} onSelect={() => props.onInsert(slot, kind)} aria-label={KIND[kind].name}>
                    <Mark kind={kind} />
                    <span className="flex flex-col"><span className="font-semibold">{KIND[kind].name}</span><span className="text-[13px] text-app-muted">{KIND[kind].about}</span></span>
                  </MenuItem>
                ))}
                {sideEnd && sideEnd.goesOn && (
                  <MenuItem icon={sideEnd.stops ? "arrow-down" : "x"} onSelect={() => props.onEndSide(sideEnd.lane, !sideEnd.stops)}>
                    {sideEnd.stops ? "Carry on to the next step" : "Stop here: she gets nothing more"}
                  </MenuItem>
                )}
              </MenuPanel>
            </Menu>
          )}
      </div>
    );
  };

  const card = (node: GraphNode) => {
    const missing = needs.get(node.id) ?? [];
    const words = says(node, neighborhoods);
    const t = times.get(node.id);
    const when = node.kind === "email" && t ? whenSent(t) : null;
    const opening = node.kind === "email" ? spoken(node.config.body).replace(/\s+/g, " ").trim() : "";
    const step = node.kind === "trigger" ? null : node.kind;
    return (
      <div data-step={node.id} className={cn("aut-step", `aut-step--${node.kind}`, missing.length && "is-bad", (drag?.held.step === node.id || moving === node.id) && "is-held")}
        onPointerDown={step ? start({ kind: step, step: node.id }) : undefined}
        onClickCapture={(e) => { if (dragged.current) { e.preventDefault(); e.stopPropagation(); } }}>
        {step && <span aria-hidden data-grip="" className="aut-grip" title="Drag to move it" />}
        {/* eslint-disable-next-line no-restricted-syntax -- a step's whole card is the button that opens it */}
        <button type="button" className={cn("aut-step-open", ring)} onClick={() => props.onOpen(node.id)}
          aria-label={`Step ${numberOf(node.id)}, ${KIND[node.kind].name}: ${words}${when ? `. ${when}` : ""}${missing.length ? `. Needs something: ${missing.join(" ")}` : ""}`}>
          <Mark kind={node.kind} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="aut-step-kind">{numberOf(node.id)} · {KIND[node.kind].name}{when && <span className="aut-step-when">{when}</span>}</span>
            <span className="aut-step-words">{words}</span>
            {opening && <span className="aut-step-more">{opening}</span>}
            {missing.map((m) => <span key={m} className="aut-step-need"><Icon name="octagon-alert" className="mt-0.5 size-4" />{m}</span>)}
          </span>
        </button>
        {step && (
          <Menu>
            <MenuTrigger render={<IconButton label={`More for step ${numberOf(node.id)}`} look="plain" className="aut-step-menu"><Icon name="ellipsis" className="size-5" /></IconButton>} />
            <MenuPanel>
              <MenuItem icon="pencil" onSelect={() => props.onOpen(node.id)}>Change</MenuItem>
              <MenuItem icon="arrow-up-down" onSelect={() => { setMoving(node.id); onSay("Choose where it goes."); }}>Move</MenuItem>
              {step !== "condition" && <MenuItem icon="copy" disabled={full} onSelect={() => props.onCopy(node.id)}>Make a copy</MenuItem>}
              <MenuItem icon="trash" onSelect={() => props.onDelete(node.id)}>Delete</MenuItem>
            </MenuPanel>
          </Menu>
        )}
      </div>
    );
  };

  /** `goesOn`: something comes after this lane's question, so a side that isn't stopped carries on to it. */
  const steps = (lane: Lane, id: LaneId, goesOn: boolean, first: string): React.ReactNode => {
    const end = id === MAIN ? undefined : { lane: id, stops: lane.stops, goesOn };
    const after = (b: Block) => (b.sides ? `after both sides of step ${numberOf(b.node.id)}` : `after step ${numberOf(b.node.id)}`);
    const last = lane.blocks.length - 1;
    return (
      <>
        <li>{gap({ lane: id, index: 0 }, first, last < 0 ? end : undefined)}</li>
        {lane.blocks.map((b, i) => (
          <React.Fragment key={b.node.id}>
            <li>
              {card(b.node)}
              {b.sides && forks(b as Block & { sides: NonNullable<Block["sides"]> }, i < last || (goesOn && !lane.stops))}
            </li>
            <li>{gap({ lane: id, index: i + 1 }, after(b), i === last ? end : undefined)}</li>
          </React.Fragment>
        ))}
      </>
    );
  };
  const forks = (b: Block & { sides: NonNullable<Block["sides"]> }, goesOn: boolean) => (
    <div className="aut-forks-room">
      <div className={cn("aut-forks", goesOn && "goes-on")}>
        {(["yes", "no"] as const).map((side) => {
          const lane = b.sides[side];
          return (
            <section key={side} aria-label={`${SIDE[side]} side of step ${numberOf(b.node.id)}`} className={cn("aut-side", `aut-side--${side}`, goesOn && !lane.stops && "is-through")}>
              <p className="aut-side-name">{SIDE[side]}</p>
              <ol className="aut-lane">{steps(lane, sideOf(b.node.id, side), goesOn, `on the ${SIDE[side]} side of step ${numberOf(b.node.id)}`)}</ol>
              <p className="aut-side-end">{goesOn && !lane.stops ? <>{lane.blocks.length ? "Then she carries on below" : "Nothing extra. She carries on below"}<Icon name="arrow-down" className="size-3.5" /></> : lane.blocks.length ? "Then it ends" : "Nothing happens"}</p>
            </section>
          );
        })}
      </div>
    </div>
  );

  const held = drag && (drag.held.step ? nodeOf(drag.held.step) : null);
  const movingNode = moving ? nodeOf(moving) : undefined;
  return (
    <div ref={root} className={cn("aut-story", drag && "is-dragging")} onKeyDown={(e) => { if (e.key === "Escape" && moving) { e.stopPropagation(); cancelMove(); } }}>
      <div role="group" aria-label="Add a step" className="aut-bank">
        <p className="font-display text-[22px]/[1.2] text-ink">Add a step</p>
        <p className="text-[13px]/[1.5] text-app-muted">Drag one into place, or press a + between two steps.</p>
        {stepKindsFor(triggerOf(props.graph)?.config.trigger).map((kind) => (
          // eslint-disable-next-line no-restricted-syntax -- a tile that is dragged into the story, or pressed to go at its end
          <button key={kind} type="button" disabled={full} className={cn("aut-brick", ring)} title="Drag it into place, or press to add it at the end"
            aria-label={`${KIND[kind].name}: add at the end`}
            onPointerDown={start({ kind })}
            onClick={(e) => { if (dragged.current) { e.preventDefault(); return; } setMoving(null); props.onInsert({ lane: MAIN, index: story.lane.blocks.length }, kind); }}>
            <Mark kind={kind} />
            <span className="flex flex-col text-left"><span className="text-[15px] font-semibold text-ink">{KIND[kind].name}</span><span className="text-[13px] text-app-muted">{KIND[kind].about}</span></span>
          </button>
        ))}
        {full && <p className="text-[13px]/[1.5] text-ink">That’s the most steps one automation can have ({LIMITS.nodes}).</p>}
      </div>
      <div className="min-w-0">
        {movingNode && (
          <div className="aut-moving">
            <p className="min-w-0 flex-1">Where should “{says(movingNode, neighborhoods)}” go?</p>
            <Button variant="outline" size="compact" onClick={cancelMove}>Leave it</Button>
          </div>
        )}
        <ol aria-label="Steps" className="aut-lane aut-lane--main">
          <li>{card(story.trigger)}</li>
          {steps(story.lane, MAIN, false, "after the start")}
          <li><p className="aut-end">The end</p></li>
        </ol>
      </div>
      {drag && <Ghost kind={drag.held.kind} words={held ? says(held, neighborhoods) : KIND[drag.held.kind].name} at={drag.at} />}
    </div>
  );
}
