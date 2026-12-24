// The Steps view's reading of a graph (story.ts): which graphs can be told from top to bottom, that telling one and
// drawing it again changes nothing, what each edit does to the arrows, and the words it is all said in. Also the
// ready-made automations (recipes.ts): each one is a graph the server takes, without a problem but the words left to write.
import { describe, expect, it } from "vitest";
import { emptyGraph, parseGraph, problems, type Edge, type Graph, type GraphNode } from "./graph";
import { sameGraph } from "./edit";
import { RECIPES, nameFor } from "./recipes";
import { MAIN, canMove, copyStep, dropStep, endSide, gist, insertStep, lasting, locate, moveStep, says, sideOf, spoken, stepsIn, timing, toStory, whenSent } from "./story";

const DAY = 86_400_000;
const node = (id: string): GraphNode =>
  (id === "trigger" ? { id, kind: "trigger", x: 0, y: 0, config: { trigger: "member.approved" } }
    : id.startsWith("wait") ? { id, kind: "wait", x: 0, y: 0, config: { amount: 2, unit: "days" } }
    : id.startsWith("ask") ? { id, kind: "condition", x: 0, y: 0, config: { field: "has_photo", value: "" } }
    : { id, kind: "email", x: 0, y: 0, config: { subject: `About ${id}`, body: "Hello." } }) as GraphNode;
/** A graph from its arrows: "trigger > a", "ask:yes > b". */
const graph = (...arrows: string[]): Graph => {
  const edges: Edge[] = arrows.map((a) => { const [from = "", to = ""] = a.split(" > "); const [id = "", port = "next"] = from.split(":"); return { from: id, port, to } as Edge; });
  return { nodes: [...new Set(["trigger", ...edges.flatMap((e) => [e.from, e.to])])].map(node), edges };
};
const arrows = (g: Graph) => g.edges.map((e) => `${e.from}${e.port === "next" ? "" : `:${e.port}`} > ${e.to}`).sort();
const read = (g: Graph) => { const s = toStory(g); return s && stepsIn(s.lane).map((n) => n.id); };

/** Trigger, a question whose No side has an email, and an email after both sides. */
const FORK = () => graph("trigger > ask", "ask:no > a", "ask:yes > b", "a > b");

describe("reading a graph as steps", () => {
  it("reads a straight line, and a question whose sides come together again", () => {
    expect(read(emptyGraph())).toEqual([]);
    expect(read(graph("trigger > a", "a > wait", "wait > b"))).toEqual(["a", "wait", "b"]);
    const story = toStory(FORK())!;
    expect(story.lane.blocks.map((b) => b.node.id)).toEqual(["ask", "b"]);
    expect(story.lane.blocks[0]!.sides!.no.blocks.map((b) => b.node.id)).toEqual(["a"]);
    expect(story.lane.blocks[0]!.sides!.yes.blocks).toEqual([]);
  });

  it("leaves to the map what it can't tell: a loose step, a loop, and ways that cross", () => {
    const loose = { ...graph("trigger > a"), nodes: ["trigger", "a", "b"].map(node) };
    expect(toStory(loose)).toBeNull();
    expect(toStory(graph("trigger > a", "a > b", "b > a"))).toBeNull();
    // From inside the first question's No side, into the middle of its Yes side.
    expect(toStory(graph("trigger > ask", "ask:yes > a", "a > b", "ask:no > ask2", "ask2:yes > b", "ask2:no > c", "c > a"))).toBeNull();
  });

  it("every edit leaves a graph it can read again", () => {
    const edits: Graph[] = [
      insertStep(FORK(), { lane: MAIN, index: 0 }, "condition")!.graph, insertStep(FORK(), { lane: sideOf("ask", "yes"), index: 0 }, "condition")!.graph,
      moveStep(FORK(), "b", { lane: sideOf("ask", "yes"), index: 0 }), dropStep(FORK(), "ask"), endSide(FORK(), sideOf("ask", "yes"), true), copyStep(FORK(), "a")!.graph,
    ];
    for (const g of edits) expect(toStory(g), arrows(g).join(", ")).not.toBeNull();
  });
});

describe("changing the steps", () => {
  it("puts a new step between two and joins it to both", () => {
    const added = insertStep(graph("trigger > a", "a > b"), { lane: MAIN, index: 1 }, "wait")!;
    expect(arrows(added.graph)).toEqual([`${added.id} > b`, `a > ${added.id}`, "trigger > a"].sort());
  });

  it("a question put above a step leads to it from both sides", () => {
    const { graph: g, id } = insertStep(graph("trigger > a"), { lane: MAIN, index: 0 }, "condition")!;
    expect(arrows(g)).toEqual([`${id}:no > a`, `${id}:yes > a`, `trigger > ${id}`].sort());
  });

  it("moves a step and closes up the place it left; putting it back leaves nothing to save", () => {
    const was = graph("trigger > a", "a > wait", "wait > b");
    const moved = moveStep(was, "a", { lane: MAIN, index: 3 });
    expect(read(moved)).toEqual(["wait", "b", "a"]);
    expect(arrows(moved)).toEqual(["b > a", "trigger > wait", "wait > b"]);
    expect(arrows(moveStep(moved, "a", { lane: MAIN, index: 0 }))).toEqual(arrows(was));
    const told = moveStep(moved, "a", { lane: MAIN, index: 0 });
    expect(sameGraph(moveStep(moveStep(told, "a", { lane: MAIN, index: 2 }), "a", { lane: MAIN, index: 0 }), told)).toBe(true);
  });

  it("a question never goes inside itself, and no step goes where it already is", () => {
    const story = toStory(FORK())!;
    expect(canMove(story, "ask", { lane: sideOf("ask", "no"), index: 0 })).toBe(false);
    expect(canMove(story, "ask", { lane: MAIN, index: 1 })).toBe(false);
    expect(canMove(story, "ask", { lane: MAIN, index: 2 })).toBe(true);
    const g = FORK();
    expect(moveStep(g, "ask", { lane: sideOf("ask", "no"), index: 0 })).toBe(g);
    expect(locate(story, "a")!.slot).toEqual({ lane: sideOf("ask", "no"), index: 0 });
  });

  it("moves a question with both its sides, and deletes it with them", () => {
    expect(read(moveStep(FORK(), "ask", { lane: MAIN, index: 2 }))).toEqual(["b", "ask", "a"]);
    const left = dropStep(FORK(), "ask");
    expect(left.nodes.map((n) => n.id)).toEqual(["trigger", "b"]);
    expect(arrows(left)).toEqual(["trigger > b"]);
  });

  it("stops a side: what came after the question is then the other side's alone", () => {
    const stopped = endSide(FORK(), sideOf("ask", "no"), true);
    expect(arrows(stopped)).toEqual(["ask:no > a", "ask:yes > b", "trigger > ask"]);
    expect(toStory(stopped)!.lane.blocks[0]!.sides!.yes.blocks.map((b) => b.node.id)).toEqual(["b"]);
    // Moved back under the question, it is for both again.
    expect(arrows(moveStep(stopped, "b", { lane: MAIN, index: 1 }))).toEqual(arrows(FORK()));
  });

  it("a question inside a side can stop one of its own, and let it carry on again", () => {
    const nested = graph("trigger > ask", "ask:no > b", "ask:yes > ask2", "ask2:yes > b", "ask2:no > b");
    const stopped = endSide(nested, sideOf("ask2", "no"), true);
    expect(toStory(stopped)!.lane.blocks[0]!.sides!.yes.blocks[0]!.sides!.no.stops).toBe(true);
    expect(arrows(stopped)).toEqual(["ask2:yes > b", "ask:no > b", "ask:yes > ask2", "trigger > ask"]);
    expect(arrows(endSide(stopped, sideOf("ask2", "no"), false))).toEqual(arrows(nested));
  });

  it("reads a side that ends in a question and stops there: a step added after that question is for both its answers", () => {
    // b follows ask, but on ask1's Yes side is a question of its own, neither side of which goes on to it.
    const g = graph("trigger > ask", "ask:no > b", "ask:yes > ask1", "ask1:no > b", "ask1:yes > ask2", "ask2:yes > a", "ask2:no > c");
    const lane = toStory(g)!.lane.blocks[0]!.sides!.yes.blocks[0]!.sides!.yes;
    expect(lane.stops).toBe(true);
    expect([lane.blocks[0]!.sides!.yes.stops, lane.blocks[0]!.sides!.no.stops]).not.toContain(true);
    const added = insertStep(g, { lane: sideOf("ask1", "yes"), index: 1 }, "email")!;
    expect(arrows(added.graph)).toEqual([...arrows(g), `a > ${added.id}`, `c > ${added.id}`].sort());
  });

  it("copies an email or a wait just under itself, never a question", () => {
    const copied = copyStep(graph("trigger > a", "a > b"), "a")!;
    expect(read(copied.graph)).toEqual(["a", copied.id, "b"]);
    expect(copied.graph.nodes.find((n) => n.id === copied.id)!.config).toEqual({ subject: "About a", body: "Hello." });
    expect(copyStep(FORK(), "ask")).toBeNull();
  });
});

describe("saying it", () => {
  it("says tags and questions in words", () => {
    expect(spoken("Hi {{first_name}}, {{events_link}}")).toBe("Hi (her first name), (the events page)");
    expect(says(node("ask"))).toBe("Does she have a photo?");
    expect(says({ ...node("ask"), config: { field: "neighborhood", value: "astoria" } } as GraphNode, [{ value: "astoria", label: "Astoria" }])).toBe("Does she live in Astoria?");
    expect(says({ ...node("a"), config: { subject: " ", body: "" } } as GraphNode)).toBe("No subject yet");
  });

  it("says when each email goes, the shortest and the longest way there", () => {
    const g = graph("trigger > a", "a > ask", "ask:no > wait", "ask:yes > b", "wait > b", "b > wait2", "wait2 > c");
    const at = timing(g);
    expect(at.get("c")).toEqual({ min: 2 * DAY, max: 4 * DAY });
    expect([at.get("a")!, at.get("b")!, at.get("c")!].map(whenSent)).toEqual(["Right away", "Right away, or after 2 days", "After 2 to 4 days"]);
  });

  it("says a wait that isn't a whole number of days or hours as it is", () => {
    const HOUR = 3_600_000;
    expect([36 * HOUR, 1.5 * HOUR, 48 * HOUR, 60_000].map(lasting)).toEqual(["1 day and 12 hours", "1 hour and 30 minutes", "2 days", "1 minute"]);
    expect(whenSent({ min: 36 * HOUR, max: 72 * HOUR })).toBe("After 1 day and 12 hours to 3 days");
  });

  it("says the whole automation in one sentence", () => {
    expect(gist(emptyGraph())).toBe("When a member is approved, nothing is sent yet. Add an email.");
    expect(gist(graph("trigger > a"))).toBe("When a member is approved, she gets 1 email right away.");
    expect(gist(graph("trigger > wait", "wait > a"))).toBe("When a member is approved, she gets 1 email after 2 days.");
    expect(gist(graph("trigger > a", "a > ask", "ask:no > wait", "wait > b"))).toBe("When a member is approved, she gets 1 to 2 emails over 2 days.");
    expect(gist(graph("trigger > ask", "ask:no > a"))).toBe("When a member is approved, she gets up to 1 email right away.");
  });
});

describe("the ready-made automations", () => {
  it.each(RECIPES.map((r) => [r.id, r] as const))("%s is a graph the server takes and the steps can show", (id, recipe) => {
    expect(parseGraph(JSON.parse(JSON.stringify(recipe.graph)))).toEqual(recipe.graph);
    expect(toStory(recipe.graph)).not.toBeNull();
    const left = problems(recipe.graph).map((p) => p.message);
    expect(left).toEqual(id === "blank" ? ["Add at least one email."] : id === "chosen" ? ["This email needs a subject.", "This email needs its words."] : id === "reply" ? ["This reply needs its words."] : []);
    expect(nameFor(recipe).trim()).not.toBe("");
  });

  it("are numbered when the name is taken", () => {
    const blank = RECIPES.find((r) => r.id === "blank")!;
    expect([nameFor(blank), nameFor(blank, ["New automation"]), nameFor(blank, ["New automation", "New automation 2"])]).toEqual(["New automation", "New automation 2", "New automation 3"]);
  });

  it("say “events”, never “gatherings”, and no price", () => {
    const words = JSON.stringify(RECIPES);
    expect(words).not.toMatch(/gathering|\$|\bfree\b|\bpaid\b/i);
  });
});
