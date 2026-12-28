// The builder's Steps view reads a graph as a story told from top to bottom: a start, then steps one under another,
// where a question has a Yes side and a No side and whatever comes after both is under it ("then, for everyone"). An
// admin only ever says where a step goes; the arrows follow. This file turns a graph into that story and back, and holds
// every edit the view makes. A graph whose arrows cross (only the map can draw one) has no story, and the view says so.
// Pure and client-safe, over graph.ts and edit.ts.
import {
  CONDITION_FIELDS, LIMITS, MERGE_TAGS, defaultConfig, fillTags, nextOf, triggerOf, waitMs,
  type Edge, type Graph, type GraphNode, type MergeTag, type Port, type TriggerKind, type TriggerNode,
} from "./graph";
import { arrange, newId, nodeById, summary, type Choice, type StepKind } from "./edit";

/** Steps one under another. `stops`: nothing more happens at its end, though the story goes on for others. */
export type Lane = { blocks: Block[]; stops: boolean };
/** One step; a question carries its two sides. */
export type Block = { node: GraphNode; sides?: { yes: Lane; no: Lane } };
export type Story = { trigger: TriggerNode; lane: Lane };

/** A lane's name: "main", or the question and the answer it belongs to ("condition-1:yes"). */
export type LaneId = string;
export const MAIN: LaneId = "main";
export type Side = Exclude<Port, "next">;
export const SIDES: readonly Side[] = ["yes", "no"];
export const sideOf = (question: string, side: Side): LaneId => `${question}:${side}`;
/** A place a step can go: in a lane, before the step now at `index` (or at its end). */
export type Slot = { lane: LaneId; index: number };
export const slotKey = (s: Slot) => `${s.lane}|${s.index}`;

/** The steps so that every arrow points forward, or null when the arrows make a loop. */
function forward(graph: Graph): GraphNode[] | null {
  const into = new Map(graph.nodes.map((n) => [n.id, 0]));
  for (const e of graph.edges) into.set(e.to, into.get(e.to)! + 1);
  const ready = graph.nodes.filter((n) => !into.get(n.id));
  const out: GraphNode[] = [];
  while (ready.length) {
    const node = ready.shift()!;
    out.push(node);
    for (const e of graph.edges) {
      if (e.from !== node.id) continue;
      into.set(e.to, into.get(e.to)! - 1);
      if (!into.get(e.to)) ready.push(nodeById(graph, e.to)!);
    }
  }
  return out.length === graph.nodes.length ? out : null;
}

/** The arrows a story stands for: each step to the one under it, each side's end to what comes after its question. */
function edgesOf(story: Story): Edge[] {
  const edges: Edge[] = [];
  const join = (from: string, port: Port, to: string | null) => { if (to) edges.push({ from, port, to }); };
  const walk = (lane: Lane, after: string | null): string | null => {
    const end = lane.stops ? null : after;
    lane.blocks.forEach((b, i) => {
      const next = lane.blocks[i + 1]?.node.id ?? end;
      if (!b.sides) { join(b.node.id, "next", next); return; }
      for (const side of SIDES) join(b.node.id, side, walk(b.sides[side], next));
    });
    return lane.blocks[0]?.node.id ?? end;
  };
  join(story.trigger.id, "next", walk(story.lane, null));
  return edges;
}

const edgeKey = (e: Edge) => `${e.from}:${e.port}>${e.to}`;

/** The graph as a story, or null when it can't be told as one: no single start, a loop, a step nothing leads to, or arrows that cross. */
export function toStory(graph: Graph): Story | null {
  const trigger = triggerOf(graph);
  const order = trigger && forward(graph);
  if (!trigger || !order) return null;
  const reach = new Map<string, Set<string>>();
  for (const n of [...order].reverse()) {
    const all = new Set([n.id]);
    for (const e of graph.edges) if (e.from === n.id) for (const id of reach.get(e.to)!) all.add(id);
    reach.set(n.id, all);
  }
  /** Where a question's two sides come back together: the first step both can reach. */
  const meet = (yes: string | null, no: string | null) =>
    yes && no ? order.find((n) => reach.get(yes)!.has(n.id) && reach.get(no)!.has(n.id))?.id ?? null : null;
  const seen = new Set([trigger.id]);
  let told = true;
  const read = (start: string | null, stop: string | null): Lane => {
    const blocks: Block[] = [];
    let at = start;
    while (at && at !== stop) {
      if (seen.has(at)) { told = false; break; }
      seen.add(at);
      const node = nodeById(graph, at)!;
      if (node.kind !== "condition") {
        blocks.push({ node });
        at = nextOf(graph, node.id, "next");
        continue;
      }
      const yes = nextOf(graph, node.id, "yes");
      const no = nextOf(graph, node.id, "no");
      const together = meet(yes, no);
      const end = together ?? stop;
      // Neither side goes on to what follows out here: it is this whole lane that stops, and the question's own sides
      // stay open, so a step added after it is joined to both.
      if (stop && !together && ![yes, no].some((s) => s && reach.get(s)!.has(stop))) {
        blocks.push({ node, sides: { yes: read(yes, null), no: read(no, null) } });
        return { blocks, stops: true };
      }
      blocks.push({ node, sides: { yes: read(yes, end), no: read(no, end) } });
      if (!together || together === stop) return { blocks, stops: false };
      at = together;
    }
    return { blocks, stops: !at && stop !== null };
  };
  const story: Story = { trigger, lane: read(nextOf(graph, trigger.id, "next"), null) };
  // Told only when it says exactly what the graph says: every step once, and the same arrows.
  if (!told || seen.size !== graph.nodes.length) return null;
  const drawn = new Set(edgesOf(story).map(edgeKey));
  return drawn.size === graph.edges.length && graph.edges.every((e) => drawn.has(edgeKey(e))) ? story : null;
}

/** Every step of a lane, its questions' sides included. */
export const stepsIn = (lane: Lane): GraphNode[] =>
  lane.blocks.flatMap((b) => [b.node, ...(b.sides ? SIDES.flatMap((s) => stepsIn(b.sides![s])) : [])]);
/** The steps inside a question's two sides: what goes with it when it is moved or deleted. */
export const stepsUnder = (block: Block): GraphNode[] => (block.sides ? SIDES.flatMap((s) => stepsIn(block.sides![s])) : []);

/** Where a step sits: its block, and its slot (the place just before it). */
export function locate(story: Story, id: string): { block: Block; slot: Slot } | null {
  const look = (lane: Lane, name: LaneId): { block: Block; slot: Slot } | null => {
    for (const [index, block] of lane.blocks.entries()) {
      if (block.node.id === id) return { block, slot: { lane: name, index } };
      if (!block.sides) continue;
      for (const side of SIDES) {
        const found = look(block.sides[side], sideOf(block.node.id, side));
        if (found) return found;
      }
    }
    return null;
  };
  return look(story.lane, MAIN);
}

/** The story with one lane changed. */
function withLane(story: Story, id: LaneId, change: (lane: Lane) => Lane): Story {
  const walk = (lane: Lane, name: LaneId): Lane => {
    const next = name === id ? change(lane) : lane;
    return {
      ...next,
      blocks: next.blocks.map((b) => (b.sides ? { ...b, sides: { yes: walk(b.sides.yes, sideOf(b.node.id, "yes")), no: walk(b.sides.no, sideOf(b.node.id, "no")) } } : b)),
    };
  };
  return { ...story, lane: walk(story.lane, MAIN) };
}

const put = (slot: Slot, block: Block) => (lane: Lane): Lane => ({ ...lane, blocks: [...lane.blocks.slice(0, slot.index), block, ...lane.blocks.slice(slot.index)] });

/** A story back as a graph: the same steps in the same order (new ones last), the arrows the story stands for, every card laid out for the map. */
function fromStory(graph: Graph, story: Story): Graph {
  const told = new Map([story.trigger as GraphNode, ...stepsIn(story.lane)].map((n) => [n.id, n]));
  const kept = graph.nodes.filter((n) => told.has(n.id));
  const added = [...told.values()].filter((n) => !graph.nodes.some((o) => o.id === n.id));
  return arrange({ nodes: [...kept, ...added], edges: edgesOf(story) });
}

/** Puts a new step of `kind` in `slot`, joined to what is above and below it. Null when the graph is full or has no story. */
export function insertStep(graph: Graph, slot: Slot, kind: StepKind): { graph: Graph; id: string } | null {
  return insertNode(graph, slot, { id: newId(graph, kind), kind, x: 0, y: 0, config: defaultConfig(kind) } as GraphNode);
}

function insertNode(graph: Graph, slot: Slot, node: GraphNode): { graph: Graph; id: string } | null {
  const story = toStory(graph);
  if (!story || graph.nodes.length >= LIMITS.nodes) return null;
  const block: Block = node.kind === "condition" ? { node, sides: { yes: { blocks: [], stops: false }, no: { blocks: [], stops: false } } } : { node };
  return { graph: fromStory(graph, withLane(story, slot.lane, put(slot, block))), id: node.id };
}

/** The same step again, just under it (an email or a wait; a question's sides would come along by surprise). */
export function copyStep(graph: Graph, id: string): { graph: Graph; id: string } | null {
  const story = toStory(graph);
  const found = story && locate(story, id);
  if (!found || found.block.sides) return null;
  const { node } = found.block;
  return insertNode(graph, { ...found.slot, index: found.slot.index + 1 }, { ...node, id: newId(graph, node.kind) } as GraphNode);
}

/** Whether step `id` can go to `slot`: not inside itself, and not where it already is. */
export function canMove(story: Story, id: string, slot: Slot): boolean {
  const found = locate(story, id);
  if (!found) return false;
  if (slot.lane === found.slot.lane && (slot.index === found.slot.index || slot.index === found.slot.index + 1)) return false;
  const own = new Set([id, ...stepsUnder(found.block).map((n) => n.id)]);
  return !own.has(slot.lane.replace(/:(yes|no)$/, ""));
}

/** Moves a step (a question with both its sides) to `slot`; the steps it left close up. The same graph when it can't go there. */
export function moveStep(graph: Graph, id: string, slot: Slot): Graph {
  const story = toStory(graph);
  const found = story && locate(story, id);
  if (!story || !found || !canMove(story, id, slot)) return graph;
  const to = slot.lane === found.slot.lane && slot.index > found.slot.index ? { ...slot, index: slot.index - 1 } : slot;
  const without = withLane(story, found.slot.lane, (lane) => ({ ...lane, blocks: lane.blocks.filter((b) => b.node.id !== id) }));
  return fromStory(graph, withLane(without, to.lane, put(to, found.block)));
}

/** Takes a step out (a question with both its sides) and joins what was above it to what was below. */
export function dropStep(graph: Graph, id: string): Graph {
  const story = toStory(graph);
  const found = story && locate(story, id);
  if (!story || !found) return graph;
  return fromStory(graph, withLane(story, found.slot.lane, (lane) => ({ ...lane, blocks: lane.blocks.filter((b) => b.node.id !== id) })));
}

/** Ends a side here (`stops`), or lets it carry on to what comes after its question. */
export function endSide(graph: Graph, lane: LaneId, stops: boolean): Graph {
  const story = toStory(graph);
  return story && lane !== MAIN ? fromStory(graph, withLane(story, lane, (l) => ({ ...l, stops }))) : graph;
}

// ---------- Saying it in words ----------

/** A made-up member, for showing an email as one person would read it. */
export const SAMPLE = { first_name: "Maya", name: "Maya Rivera" } as const;
const BLANKS: Record<MergeTag, string> = { first_name: "(her first name)", name: "(her full name)", account_link: "(her account)", events_link: "(the events page)", directory_link: "(the directory)" };
/** A text with its tags said in words: "Welcome, (her first name)". */
export const spoken = (text: string) => fillTags(text, BLANKS);
/** Every tag, with the sample member's name and the site's own pages at `origin`. */
export const sampleTags = (origin: string): Record<MergeTag, string> =>
  ({ ...SAMPLE, account_link: `${origin}/account`, events_link: `${origin}/events`, directory_link: `${origin}/directory` }) satisfies Record<keyof typeof MERGE_TAGS, string>;
/** An email as the made-up member would get it, its tags filled: the builder's preview and Eve's confirm card. */
export const previewEmail = (config: { subject: string; body: string }, origin: string): { subject: string; text: string } => {
  const tags = sampleTags(origin);
  return { subject: fillTags(config.subject, tags).trim(), text: fillTags(config.body, tags) };
};

/** A step's one line on its card, as a person would say it. */
export function says(node: GraphNode, neighborhoods: readonly Choice[] = []): string {
  if (node.kind === "email") return spoken(node.config.subject).trim() || "No subject yet";
  if (node.kind !== "condition") return summary(node, neighborhoods);
  const { field, value } = node.config;
  if (field === "neighborhood") return value ? `Does she live in ${neighborhoods.find((h) => h.value === value)?.label ?? value}?` : "Which neighborhood does she live in?";
  if (field === "member_days") return value ? `Has she been a member for ${value} ${value === "1" ? "day" : "days"} or more?` : "Has she been a member for a while?";
  if (field === "sender_email") return value.trim() ? `Does their email address contain “${value.trim()}”?` : "What should their email address contain?";
  return CONDITION_FIELDS[field].ask;
}

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** A length of time in its largest unit, with the next one when it isn't whole: "3 days", "1 day and 12 hours". */
export const lasting = (ms: number) => {
  const [big, small, one, part] = ms >= DAY ? [DAY, HOUR, "day", "hour"] as const : ms >= HOUR ? [HOUR, MINUTE, "hour", "minute"] as const : [MINUTE, MINUTE, "minute", "minute"] as const;
  if (big === small) return count(Math.max(1, Math.round(ms / MINUTE)), one);
  const rest = Math.floor((ms % big) / small);
  return `${count(Math.floor(ms / big), one)}${rest ? ` and ${count(rest, part)}` : ""}`;
};

/** How long after the start each step comes, the shortest and the longest way there. Empty for a graph with a loop. */
export function timing(graph: Graph): Map<string, { min: number; max: number }> {
  const at = new Map<string, { min: number; max: number }>();
  const start = triggerOf(graph);
  if (!start) return at;
  at.set(start.id, { min: 0, max: 0 });
  for (const node of forward(graph) ?? []) {
    const here = at.get(node.id);
    if (!here) continue;
    const held = node.kind === "wait" || node.kind === "wait_reply" ? waitMs(node.config) : 0;
    for (const e of graph.edges) {
      if (e.from !== node.id) continue;
      const was = at.get(e.to);
      at.set(e.to, { min: Math.min(was?.min ?? Infinity, here.min + held), max: Math.max(was?.max ?? 0, here.max + held) });
    }
  }
  return at;
}
/** When an email goes, in words: "Right away", "After 3 days", "After 3 to 7 days". */
export function whenSent(t: { min: number; max: number }): string {
  if (!t.max) return "Right away";
  const [a, b] = [lasting(t.min), lasting(t.max)];
  if (a === b) return `After ${b}`;
  if (!t.min) return `Right away, or after ${b}`;
  if (a.includes(" and ") || b.includes(" and ")) return `After ${a} to ${b}`;
  return a.split(" ")[1]!.replace(/s$/, "") === b.split(" ")[1]!.replace(/s$/, "") ? `After ${a.split(" ")[0]} to ${b}` : `After ${a} to ${b}`;
}

const STARTS: Record<TriggerKind, string> = {
  "member.approved": "When a member is approved",
  "event.going": "When a member says she’s going to an event",
  manual: "When you add a member",
  "email.received": "When a new email arrives",
};

/** The whole automation in one sentence: "When a member is approved, she gets 2 to 4 emails over 11 days." */
export function gist(graph: Graph): string {
  const start = triggerOf(graph);
  if (!start || !forward(graph)) return "The arrows need fixing before this can run.";
  type Ahead = { min: number; max: number; last: number };
  const memo = new Map<string, Ahead>();
  // From a step to the end: the fewest and most emails, and how long until the last one (-1: none).
  const ahead = (id: string | null): Ahead => {
    const node = nodeById(graph, id);
    if (!node) return { min: 0, max: 0, last: -1 };
    const known = memo.get(node.id);
    if (known) return known;
    let out: Ahead;
    if (node.kind === "condition") {
      const [yes, no] = SIDES.map((s) => ahead(nextOf(graph, node.id, s))) as [Ahead, Ahead];
      out = { min: Math.min(yes.min, no.min), max: Math.max(yes.max, no.max), last: Math.max(yes.last, no.last) };
    } else {
      const rest = ahead(nextOf(graph, node.id, "next"));
      if (node.kind === "email" || node.kind === "reply") out = { min: rest.min + 1, max: rest.max + 1, last: Math.max(0, rest.last) };
      else if (node.kind === "wait" || node.kind === "wait_reply") out = { ...rest, last: rest.last < 0 ? -1 : rest.last + waitMs(node.config) };
      else out = rest;
    }
    memo.set(node.id, out);
    return out;
  };
  const { min, max, last } = ahead(start.id);
  const when = STARTS[start.config.trigger];
  if (!max) return `${when}, nothing is sent yet. Add an email.`;
  const emails = min === max ? count(max, "email") : `${min === 0 ? "up to" : `${min} to`} ${count(max, "email")}`;
  const who = start.config.trigger === "email.received" ? "it sends" : "she gets";
  return `${when}, ${who} ${emails} ${last === 0 ? "right away" : max === 1 ? `after ${lasting(last)}` : `over ${lasting(last)}`}.`;
}
