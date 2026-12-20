// The builder's pure graph edits (edit.ts): after any of them the graph is one parseGraph reads back unchanged, so the
// canvas can never hold a graph the server would refuse.
import { describe, expect, it } from "vitest";
import { LIMITS, emptyGraph, nextOf, parseGraph, problems, type Graph } from "./graph";
import {
  HISTORY_LIMIT, NODE_H, NODE_W, STEP_KINDS, addStep, boundsOf, clampPoint, connect, disconnect, freeSpot, joinRefusal, moveBy, moveNode,
  newId, nodeAt, nodeName, outline, portAnchor, readingOrder, record, redo, removeNode, replacePresent, sameGraph, setConfig, startHistory,
  summary, targetsFor, undo, wirePath, arrowTip, arrowPath, ZOOM_MAX, ZOOM_MIN, clampZoom, fitZoom, roomOf, arrange, place,
} from "./edit";

/** parseGraph reads it back as it is: nothing dropped, nothing moved, nothing refused. */
const valid = (graph: Graph) => {
  const parsed = parseGraph(JSON.parse(JSON.stringify(graph)));
  expect(parsed).not.toBeNull();
  expect(parsed).toEqual(graph);
  return graph;
};

/** Trigger → email-1 → wait-1, and a condition (condition-1) on its own. */
function sample(): Graph {
  let g = emptyGraph();
  g = addStep(g, "email", { after: g.nodes[0] })!.graph;
  g = addStep(g, "wait", { after: g.nodes[1] })!.graph;
  g = addStep(g, "condition")!.graph;
  return valid(g);
}

describe("adding a step", () => {
  it("the palette offers every kind but the trigger", () => {
    expect(STEP_KINDS).toEqual(["email", "reply", "wait", "wait_reply", "condition"]);
  });

  it("gets an id graph.ts reads, default settings and a free spot inside the canvas", () => {
    const added = addStep(emptyGraph(), "email")!;
    expect(added.id).toBe("email-1");
    expect(added.joined).toBeNull();
    const node = added.graph.nodes[1]!;
    expect(node).toMatchObject({ id: "email-1", kind: "email", config: { subject: "", body: "" } });
    expect(node.x === 80 && node.y === 80).toBe(false); // not on the trigger
    expect(added.graph.edges).toEqual([]);
    valid(added.graph);
  });

  it("after a step, it goes under it and is joined from its first open way out", () => {
    const g = emptyGraph();
    const added = addStep(g, "wait", { after: g.nodes[0] })!;
    expect(added.joined).toBe("next");
    expect(nextOf(added.graph, "trigger", "next")).toBe("wait-1");
    const wait = added.graph.nodes[1]!;
    expect(wait.y).toBeGreaterThan(g.nodes[0]!.y + NODE_H);
    // A condition's first open way out is Yes, then No.
    let c = addStep(added.graph, "condition", { after: wait })!.graph;
    const cond = c.nodes.find((n) => n.kind === "condition")!;
    c = addStep(c, "email", { after: cond })!.graph;
    c = addStep(c, "email", { after: cond })!.graph;
    expect([nextOf(c, cond.id, "yes"), nextOf(c, cond.id, "no")]).toEqual(["email-1", "email-2"]);
    // No open way out left: added, but not joined.
    const third = addStep(c, "email", { after: c.nodes.find((n) => n.id === cond.id)! })!;
    expect(third.joined).toBeNull();
    valid(third.graph);
  });

  it("a drop lands where it was dropped, kept inside the canvas, and is joined to nothing", () => {
    const added = addStep(emptyGraph(), "condition", { at: { x: 99_999, y: -40.6 }, after: emptyGraph().nodes[0] })!;
    expect(added.graph.nodes[1]).toMatchObject({ x: LIMITS.width - NODE_W, y: 0 });
    expect(added.graph.edges).toEqual([]);
    valid(added.graph);
  });

  it("refuses a step past the limit", () => {
    let g = emptyGraph();
    while (g.nodes.length < LIMITS.nodes) g = addStep(g, "wait")!.graph;
    expect(addStep(g, "email")).toBeNull();
    valid(g);
  });

  it("new ids skip the ones in use", () => {
    const g = sample();
    expect(newId(g, "email")).toBe("email-2");
    expect(newId(removeNode(g, "email-1"), "email")).toBe("email-1");
  });

  it("a free spot never sits on a card", () => {
    let g = emptyGraph();
    for (let i = 0; i < 12; i++) g = addStep(g, STEP_KINDS[i % 3]!)!.graph;
    for (const a of g.nodes) for (const b of g.nodes) if (a !== b) expect(Math.abs(a.x - b.x) >= NODE_W || Math.abs(a.y - b.y) >= NODE_H).toBe(true);
    const spot = freeSpot(g);
    expect(nodeAt(g, { x: spot.x + 1, y: spot.y + 1 })).toBeUndefined();
    valid(g);
  });
});

describe("moving a step", () => {
  it("moves it onto the grid, inside the canvas", () => {
    const g = sample();
    const moved = moveNode(g, "email-1", { x: 300.4, y: 500.6 });
    expect(moved.nodes.find((n) => n.id === "email-1")).toMatchObject({ x: 304, y: 504 });
    expect(moveNode(g, "email-1", { x: -5, y: 1e9 }).nodes[1]).toMatchObject({ x: 0, y: LIMITS.height - NODE_H });
    valid(moved);
  });

  it("by a step, and nothing for a step that isn't there or didn't move", () => {
    const g = sample();
    expect(moveBy(g, "trigger", 8, -8).nodes[0]).toMatchObject({ x: 88, y: 72 });
    expect(moveBy(g, "nope", 8, 8)).toBe(g);
    expect(moveNode(g, "trigger", { x: 80, y: 80 })).toBe(g);
    expect(clampPoint({ x: 5, y: 242.4 })).toEqual({ x: 8, y: 240 });
  });
});

describe("joining steps", () => {
  it("one arrow per way out: a new one replaces the old", () => {
    let g = sample();
    g = connect(g, "trigger", "next", "condition-1").graph;
    expect(g.edges.filter((e) => e.from === "trigger")).toEqual([{ from: "trigger", port: "next", to: "condition-1" }]);
    valid(g);
  });

  it("never into the trigger, never to itself, never a way out the step lacks, never a loop", () => {
    const g = sample();
    for (const [from, port, to] of [
      ["email-1", "next", "trigger"], ["wait-1", "next", "wait-1"], ["email-1", "yes", "condition-1"], ["wait-1", "next", "email-1"], ["email-1", "next", "gone"],
    ] as const) {
      const out = connect(g, from, port, to);
      expect(out.refusal, `${from} ${port} ${to}`).toBeTruthy();
      expect(out.graph).toBe(g);
    }
    expect(joinRefusal(g, "wait-1", "next", "condition-1")).toBeNull();
  });

  it("a condition has a Yes and a No, each with its own arrow", () => {
    let g = sample();
    g = connect(g, "wait-1", "next", "condition-1").graph;
    g = addStep(g, "email", { at: { x: 600, y: 600 } })!.graph;
    g = connect(g, "condition-1", "yes", "email-2").graph;
    expect(connect(g, "condition-1", "no", "email-2").refusal).toBeNull();
    g = connect(g, "condition-1", "no", "email-2").graph;
    expect(g.edges.filter((e) => e.from === "condition-1").map((e) => e.port)).toEqual(["yes", "no"]);
    valid(g);
  });

  it("the steps a way out may lead to leave out the trigger, itself and loops, but keep its current one", () => {
    const g = sample();
    expect(targetsFor(g, "wait-1", "next").map((n) => n.id)).toEqual(["condition-1"]);
    expect(targetsFor(g, "trigger", "next").map((n) => n.id)).toEqual(["email-1", "wait-1", "condition-1"]);
  });

  it("parting takes the arrow away; parting an open way out changes nothing", () => {
    const g = sample();
    const parted = disconnect(g, "trigger", "next");
    expect(nextOf(parted, "trigger", "next")).toBeNull();
    expect(disconnect(parted, "trigger", "next")).toBe(parted);
    valid(parted);
  });
});

describe("removing a step", () => {
  it("takes its arrows with it", () => {
    const g = removeNode(sample(), "email-1");
    expect(g.nodes.map((n) => n.id)).toEqual(["trigger", "wait-1", "condition-1"]);
    expect(g.edges).toEqual([]);
    valid(g);
  });

  it("never the trigger", () => {
    const g = sample();
    expect(removeNode(g, "trigger")).toBe(g);
    expect(removeNode(g, "nope")).toBe(g);
  });
});

describe("settings", () => {
  it("changes only what it is given, and the graph still reads", () => {
    let g = setConfig(sample(), "email-1", { subject: "Welcome" });
    expect(g.nodes[1]!.config).toEqual({ subject: "Welcome", body: "" });
    g = setConfig(g, "wait-1", { amount: 3 });
    expect(summary(g.nodes[2]!)).toBe("Wait 3 days");
    valid(g);
  });

  it("each step in words", () => {
    let g = sample();
    expect(summary(g.nodes[0]!)).toBe("A member is approved");
    expect(nodeName(g.nodes[1]!)).toBe("Send an email: No subject yet");
    expect(summary(g.nodes[2]!)).toBe("Wait 1 day");
    expect(summary(g.nodes[3]!)).toBe("She has a portrait");
    g = setConfig(g, "condition-1", { field: "neighborhood", value: "astoria" });
    expect(summary(g.nodes[3]!, [{ value: "astoria", label: "Astoria" }])).toBe("Her neighborhood is Astoria");
    g = setConfig(g, "condition-1", { field: "member_days", value: "30" });
    expect(summary(g.nodes[3]!)).toBe("She has been a member for at least 30 days");
  });
});

describe("reading order and the outline", () => {
  it("follows the arrows from the trigger, Yes before No, then what nothing leads to", () => {
    let g = sample();
    g = connect(g, "wait-1", "next", "condition-1").graph;
    g = addStep(g, "email", { at: { x: 900, y: 900 } })!.graph; // email-2: No
    g = addStep(g, "email", { at: { x: 100, y: 900 } })!.graph; // email-3: Yes
    g = addStep(g, "wait", { at: { x: 2000, y: 50 } })!.graph; // wait-2: on its own
    g = connect(g, "condition-1", "no", "email-2").graph;
    g = connect(g, "condition-1", "yes", "email-3").graph;
    expect(readingOrder(g).map((n) => n.id)).toEqual(["trigger", "email-1", "wait-1", "condition-1", "email-3", "email-2", "wait-2"]);
    expect(outline(g)[3]).toBe("Step 4. Yes or no: She has a portrait. Yes: go to step 5, Send an email: No subject yet. No: go to step 6, Send an email: No subject yet.");
    expect(outline(g).at(-1)).toBe("Step 7. Wait: Wait 1 day. Then: the run ends here.");
  });
});

describe("geometry", () => {
  it("a condition's Yes leaves left of its No; arrows are curves from port to card top", () => {
    const g = connect(sample(), "wait-1", "next", "condition-1").graph;
    const c = g.nodes[3]!;
    expect(portAnchor(c, "yes").x).toBeLessThan(portAnchor(c, "no").x);
    expect(portAnchor(c, "yes").y).toBe(c.y + NODE_H);
    expect(wirePath({ x: 0, y: 0 }, { x: 10, y: 200 })).toBe("M 0 0 C 0 100, 10 100, 10 200");
    // A short drop still leaves the dot straight down; a card beside or above gets a soft S, not a loop round its source.
    expect(wirePath({ x: 0, y: 0 }, { x: 10, y: 40 })).toBe("M 0 0 C 0 40, 10 0, 10 40");
    expect(wirePath({ x: 0, y: 100 }, { x: 300, y: 0 })).toBe("M 0 100 C 0 180, 300 -80, 300 0");
  });

  it("an arrow to a card beside or above goes round in the open, never behind a card; a card below keeps the curve", () => {
    const email = { id: "email-1", kind: "email", x: 80, y: 240, config: { subject: "", body: "" } } as const;
    // Beside it to the right: down out of the dot, across to the gap's middle (x 350), up to above the target, over, down.
    expect(arrowPath(email, "next", { x: 380, y: 240 })).toBe(
      "M 200 336 L 200 346 Q 200 356, 210 356 L 338 356 Q 350 356, 350 344 L 350 224 Q 350 212, 362 212 L 490 212 Q 500 212, 500 222 L 500 232",
    );
    // Above it and overlapping side to side: round the outside of both cards, right of the wider reach.
    const up = arrowPath(email, "next", { x: 160, y: 40 });
    expect(up.startsWith("M 200 336 ")).toBe(true);
    expect(up).toContain(`${160 + NODE_W + 32}`);
    expect(up.endsWith("L 280 32")).toBe(true);
    // Well below: the curve, as wirePath draws it.
    expect(arrowPath(email, "next", { x: 80, y: 400 })).toBe(wirePath({ x: 200, y: 336 }, { x: 200, y: 392 }));
  });

  it("an arrow's head stops just above the card's input dot, on its middle", () => {
    expect(arrowTip({ x: 80, y: 240 })).toEqual({ x: 80 + NODE_W / 2, y: 232 });
  });

  it("finds the card under a point, and the box round them all", () => {
    const g = sample();
    expect(nodeAt(g, { x: 81, y: 81 })?.id).toBe("trigger");
    expect(nodeAt(g, { x: 3999, y: 2999 })).toBeUndefined();
    expect(boundsOf(emptyGraph())).toEqual({ x: 80, y: 80, width: NODE_W, height: NODE_H });
    // A finger lets go near a card, on the dot at its top: `slack` takes that miss, and no further.
    expect(nodeAt(g, { x: 200, y: 70 })).toBeUndefined();
    expect(nodeAt(g, { x: 200, y: 70 }, 12)?.id).toBe("trigger");
    expect(nodeAt(g, { x: 200, y: 67 }, 12)).toBeUndefined();
    // Between two cards the nearer takes it, whichever was drawn last.
    const pair: Graph = { nodes: ["a", "b"].map((id, i) => ({ id, kind: "wait" as const, x: i * (NODE_W + 40), y: 0, config: { amount: 1, unit: "days" as const } })), edges: [] };
    expect(nodeAt(pair, { x: NODE_W + 6, y: 20 }, 48)?.id).toBe("a");
    expect(nodeAt(pair, { x: NODE_W + 34, y: 20 }, 48)?.id).toBe("b");
  });

  it("two graphs that say the same thing are the same, whatever their key order", () => {
    const g = sample();
    const shuffled = { edges: g.edges.map((e) => ({ to: e.to, port: e.port, from: e.from })), nodes: g.nodes.map((n) => ({ config: n.config, y: n.y, x: n.x, kind: n.kind, id: n.id })) } as Graph;
    expect(sameGraph(g, shuffled)).toBe(true);
    expect(sameGraph(g, moveBy(g, "trigger", 8, 0))).toBe(false);
  });
});

describe("undo and redo", () => {
  it("steps back and forward through snapshots; a new edit drops what was undone", () => {
    const a = emptyGraph();
    const b = addStep(a, "email")!.graph;
    const c = addStep(b, "wait")!.graph;
    let h = record(record(startHistory(a), b), c);
    h = undo(h);
    expect(h.present).toBe(b);
    h = undo(h);
    expect(h.present).toBe(a);
    expect(undo(h)).toBe(h);
    h = redo(h);
    expect(h.present).toBe(b);
    const d = addStep(b, "condition")!.graph;
    h = record(h, d);
    expect(h.future).toEqual([]);
    expect(redo(h)).toBe(h);
  });

  it("a run of edits with one key undoes as one", () => {
    const a = emptyGraph();
    let h = startHistory(a);
    h = record(h, moveBy(h.present, "trigger", 8, 0), "move:trigger");
    h = record(h, moveBy(h.present, "trigger", 8, 0), "move:trigger");
    h = record(h, moveBy(h.present, "trigger", 8, 0), "move:trigger");
    expect(h.past).toHaveLength(1);
    expect(undo(h).present).toBe(a);
    expect(record(h, h.present)).toBe(h);
  });

  it("keeps at most its limit, and a replaced present keeps undo", () => {
    let h = startHistory(emptyGraph());
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) h = record(h, moveBy(h.present, "trigger", 8, 0));
    expect(h.past).toHaveLength(HISTORY_LIMIT);
    const saved = moveBy(h.present, "trigger", 0, 8);
    expect(replacePresent(h, saved)).toMatchObject({ present: saved, past: h.past });
  });

  it("no edit ever leaves a graph the server would refuse, or one with a loop", () => {
    let g = emptyGraph();
    const ids = () => g.nodes.map((n) => n.id);
    // A fixed walk of every edit, joins tried every way round.
    for (let i = 0; i < 60; i++) {
      const kind = STEP_KINDS[i % 3]!;
      if (i % 7 === 6) g = removeNode(g, ids()[(i * 5) % ids().length]!);
      else if (i % 5 === 4) g = moveBy(g, ids()[(i * 3) % ids().length]!, 37 * (i % 3) - 30, 53);
      else g = addStep(g, kind, i % 2 ? { after: g.nodes[(i * 7) % g.nodes.length] } : {})?.graph ?? g;
      for (const from of g.nodes) for (const to of g.nodes) if ((from.id.length + to.id.length + i) % 4 === 0) g = connect(g, from.id, from.kind === "condition" ? (i % 2 ? "yes" : "no") : "next", to.id).graph;
      valid(g);
      expect(problems(g).some((p) => p.message.includes("loop"))).toBe(false);
    }
  });
});

describe("a finger's canvas", () => {
  const two = moveNode(sample(), "condition-1", { x: 800, y: 1000 });
  it("Fit zooms out until every card shows with its margin, and never larger than life", () => {
    const b = boundsOf(two);
    const z = fitZoom(two, 358, 414, 20);
    expect(b.width * z).toBeLessThanOrEqual(318.01);
    expect(b.height * z).toBeLessThanOrEqual(374.01);
    expect(fitZoom(emptyGraph(), 358, 414, 20)).toBe(1);
    expect(fitZoom(moveNode(two, "condition-1", { x: 3600, y: 2800 }), 288, 318, 20)).toBe(ZOOM_MIN);
    expect([clampZoom(9), clampZoom(0)]).toEqual([ZOOM_MAX, ZOOM_MIN]);
  });
  it("opens only as far as the cards and room for one more, never past the canvas", () => {
    const b = boundsOf(two);
    const room = roomOf(two);
    expect([room.width - b.x - b.width, room.height - b.y - b.height]).toEqual([120, 120]);
    expect(roomOf(moveNode(two, "condition-1", { x: LIMITS.width, y: LIMITS.height }))).toEqual({ width: LIMITS.width, height: LIMITS.height });
  });
});

describe("laying out a graph written in words", () => {
  /** Trigger → welcome → wait → ask: Yes → photo-thanks, No → nudge → (merges into) end-note. Every card at 0,0. */
  const words = (): Graph => parseGraph({
    nodes: [
      { id: "trigger", kind: "trigger", config: { trigger: "member.approved" } },
      { id: "welcome", kind: "email", config: { subject: "Welcome", body: "Hi {{first_name}}" } },
      { id: "pause", kind: "wait", config: { amount: 3, unit: "days" } },
      { id: "ask", kind: "condition", config: { field: "has_photo", value: "" } },
      { id: "thanks", kind: "email", config: { subject: "Thanks", body: "Lovely photo" } },
      { id: "nudge", kind: "email", config: { subject: "Add a photo", body: "Please" } },
      { id: "end-note", kind: "email", config: { subject: "See you", body: "Bye" } },
    ],
    edges: [
      { from: "trigger", port: "next", to: "welcome" }, { from: "welcome", port: "next", to: "pause" }, { from: "pause", port: "next", to: "ask" },
      { from: "ask", port: "yes", to: "thanks" }, { from: "ask", port: "no", to: "nudge" }, { from: "thanks", port: "next", to: "end-note" }, { from: "nudge", port: "next", to: "end-note" },
    ],
  })!;
  const at = (g: Graph, id: string) => { const n = g.nodes.find((x) => x.id === id)!; return { x: n.x, y: n.y }; };

  it("reads top to bottom: Then and Yes straight below, No in the next column, a merge under both branches", () => {
    const g = valid(arrange(words()));
    expect(at(g, "trigger")).toEqual({ x: 80, y: 80 });
    expect(at(g, "welcome").x).toBe(80);
    expect(at(g, "welcome").y).toBeGreaterThan(at(g, "trigger").y);
    expect(at(g, "thanks").x).toBe(at(g, "ask").x);
    expect(at(g, "nudge").x).toBeGreaterThan(at(g, "ask").x);
    expect(at(g, "nudge").y).toBe(at(g, "thanks").y);
    expect(at(g, "end-note").y).toBeGreaterThan(at(g, "nudge").y);
    // No two cards overlap, and the steps and arrows are the ones it was given.
    for (const a of g.nodes) for (const b of g.nodes) if (a !== b) expect(Math.abs(a.x - b.x) >= NODE_W || Math.abs(a.y - b.y) >= NODE_H).toBe(true);
    expect(g.edges).toEqual(words().edges);
    expect(g.nodes.map((n) => n.config)).toEqual(words().nodes.map((n) => n.config));
  });

  it("a flow too long for the canvas fills its grid instead, every card inside it and apart", () => {
    const nodes = [{ id: "trigger", kind: "trigger", config: { trigger: "manual" } }, ...Array.from({ length: LIMITS.nodes - 1 }, (_, i) => ({ id: `e${i}`, kind: "email", config: { subject: "S", body: "B" } }))];
    const edges = nodes.slice(1).map((n, i) => ({ from: nodes[i]!.id, port: "next", to: n.id }));
    const g = valid(arrange(parseGraph({ nodes, edges })!));
    for (const n of g.nodes) {
      expect(n.x).toBeLessThanOrEqual(LIMITS.width - NODE_W);
      expect(n.y).toBeLessThanOrEqual(LIMITS.height - NODE_H);
    }
    expect(new Set(g.nodes.map((n) => `${n.x},${n.y}`)).size).toBe(g.nodes.length);
  });

  it("place: a graph with nothing kept is laid out whole", () => {
    expect(place(words(), new Set())).toEqual(arrange(words()));
  });

  it("place: cards already on the canvas stay, a card sent with its place keeps it, and a new one goes under the step before it", () => {
    const stored = arrange(words());
    const moved = { ...stored, nodes: stored.nodes.map((n) => (n.id === "welcome" ? { ...n, x: 1200, y: 1200 } : n)) };
    const extra = parseGraph({
      nodes: [...moved.nodes, { id: "late", kind: "email", config: { subject: "Late", body: "Words" } }],
      edges: [...moved.edges, { from: "end-note", port: "next", to: "late" }],
    })!;
    const g = valid(place(extra, new Set(["welcome"]), stored));
    expect(at(g, "welcome")).toEqual({ x: 1200, y: 1200 });
    for (const id of ["trigger", "pause", "ask", "thanks", "nudge", "end-note"]) expect(at(g, id)).toEqual(at(stored, id));
    expect(at(g, "late").y).toBeGreaterThan(at(g, "end-note").y);
    expect(g.nodes.filter((n) => n.id !== "late").every((n) => Math.abs(n.x - at(g, "late").x) >= NODE_W || Math.abs(n.y - at(g, "late").y) >= NODE_H)).toBe(true);
  });
});
