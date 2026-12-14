// The automation graph (graph.ts): what parses, every rule that keeps a graph from being switched on, and the tags.
import { describe, expect, it } from "vitest";
import { emptyGraph, fillTags, LIMITS, nextOf, parseGraph, problems, triggerOf, unknownTags, waitMs, type Graph } from "./graph";

const trigger = { id: "t", kind: "trigger", x: 0, y: 0, config: { trigger: "member.approved" } };
const email = (id: string, subject = "Hi {{first_name}}", body = "Welcome.") => ({ id, kind: "email", x: 10, y: 10, config: { subject, body } });
const wait = (id: string, amount = 1, unit = "days") => ({ id, kind: "wait", x: 10, y: 10, config: { amount, unit } });
const cond = (id: string, field = "has_photo", value = "") => ({ id, kind: "condition", x: 10, y: 10, config: { field, value } });
const graph = (nodes: unknown[], edges: unknown[] = []) => parseGraph({ nodes, edges })!;
const messages = (g: Graph, hoods?: string[]) => problems(g, hoods).map((p) => [p.node, p.message]);

describe("parseGraph", () => {
  it("reads a good graph, keeping only the keys it knows and clamping positions to the canvas", () => {
    const g = parseGraph({ nodes: [{ ...trigger, x: -5, y: 99_999, extra: 1 }, { ...email("e"), config: { subject: "S", body: "B", html: "<b>" } }], edges: [{ from: "t", port: "next", to: "e", style: "x" }], other: 1 });
    expect(g).toEqual({
      nodes: [{ id: "t", kind: "trigger", x: 0, y: LIMITS.height, config: { trigger: "member.approved" } }, { id: "e", kind: "email", x: 10, y: 10, config: { subject: "S", body: "B" } }],
      edges: [{ from: "t", port: "next", to: "e" }],
    });
  });

  it("cuts an email's subject and words to their limits", () => {
    const g = graph([trigger, email("e", "s".repeat(500), "b".repeat(9000))]);
    const e = g.nodes[1]!;
    expect(e.kind === "email" && [e.config.subject.length, e.config.body.length]).toEqual([LIMITS.subject, LIMITS.body]);
  });

  it.each([
    ["not an object", null],
    ["no nodes array", { nodes: {}, edges: [] }],
    ["too many nodes", { nodes: Array.from({ length: LIMITS.nodes + 1 }, (_, i) => email(`e${i}`)), edges: [] }],
    ["a node of no kind", { nodes: [{ id: "x", kind: "sms", x: 0, y: 0, config: {} }], edges: [] }],
    ["a bad id", { nodes: [{ ...trigger, id: "Bad Id" }], edges: [] }],
    ["two nodes with one id", { nodes: [trigger, { ...email("t") }], edges: [] }],
    ["an unknown trigger", { nodes: [{ ...trigger, config: { trigger: "sunrise" } }], edges: [] }],
    ["a wait with no unit", { nodes: [{ ...wait("w"), config: { amount: 1, unit: "weeks" } }], edges: [] }],
    ["a condition on an unknown field", { nodes: [cond("c", "age")], edges: [] }],
    ["an arrow to nowhere", { nodes: [trigger], edges: [{ from: "t", port: "next", to: "zz" }] }],
    ["an arrow into the trigger", { nodes: [trigger, email("e")], edges: [{ from: "e", port: "next", to: "t" }] }],
    ["an arrow from a node to itself", { nodes: [email("e")], edges: [{ from: "e", port: "next", to: "e" }] }],
    ["a port the node hasn't", { nodes: [trigger, email("e")], edges: [{ from: "t", port: "yes", to: "e" }] }],
    ["two arrows from one way out", { nodes: [trigger, email("a"), email("b")], edges: [{ from: "t", port: "next", to: "a" }, { from: "t", port: "next", to: "b" }] }],
  ])("refuses %s", (_, raw) => expect(parseGraph(raw)).toBeNull());
});

describe("problems", () => {
  it("has none for a joined graph with a trigger and a good email", () => {
    expect(problems(graph([trigger, email("e")], [{ from: "t", port: "next", to: "e" }]))).toEqual([]);
  });

  it("asks for a trigger, and for just one", () => {
    expect(messages(graph([email("e")]))).toContainEqual([null, "Add a trigger: what starts this automation."]);
    expect(messages(graph([trigger, { ...trigger, id: "t2" }, email("e")]))).toContainEqual([null, "An automation has one trigger. Remove the others."]);
  });

  it("asks for at least one email", () => {
    expect(messages(graph([trigger, wait("w")], [{ from: "t", port: "next", to: "w" }]))).toContainEqual([null, "Add at least one email."]);
  });

  it("marks a step nothing leads to", () => {
    expect(messages(graph([trigger, email("e"), email("lost")], [{ from: "t", port: "next", to: "e" }]))).toEqual([["lost", "Nothing leads to this step. Join it to the others or remove it."]]);
  });

  it("finds a loop", () => {
    const g = graph([trigger, email("a"), email("b")], [{ from: "t", port: "next", to: "a" }, { from: "a", port: "next", to: "b" }, { from: "b", port: "next", to: "a" }]);
    expect(messages(g)).toContainEqual([null, "The arrows make a loop. A run has to end somewhere."]);
  });

  it("wants an email's subject, its words and only known tags", () => {
    const g = graph([trigger, email("e", " ", ""), email("f", "Hi {{nickname}}", "x")], [{ from: "t", port: "next", to: "e" }, { from: "e", port: "next", to: "f" }]);
    expect(messages(g)).toEqual([
      ["e", "This email needs a subject."], ["e", "This email needs its words."], ["f", "This email uses a tag that doesn’t exist: {{nickname}}."],
    ]);
  });

  it("keeps a wait between a minute and 90 days", () => {
    const at = (amount: number, unit: string) => messages(graph([trigger, wait("w", amount, unit), email("e")], [{ from: "t", port: "next", to: "w" }, { from: "w", port: "next", to: "e" }]));
    expect(at(1, "minutes")).toEqual([]);
    expect(at(90, "days")).toEqual([]);
    expect(at(0, "minutes")).toEqual([["w", "A wait is between 1 minute and 90 days."]]);
    expect(at(91, "days")).toEqual([["w", "A wait is between 1 minute and 90 days."]]);
  });

  it("wants a condition's value to fit its field", () => {
    const at = (field: string, value: string, hoods?: string[]) =>
      messages(graph([trigger, cond("c", field, value), email("e")], [{ from: "t", port: "next", to: "c" }, { from: "c", port: "yes", to: "e" }]), hoods);
    expect(at("has_photo", "")).toEqual([]);
    expect(at("member_days", "30")).toEqual([]);
    expect(at("member_days", "0")).toEqual([["c", "Give a whole number of days, 1 or more."]]);
    expect(at("member_days", "ten")).toEqual([["c", "Give a whole number of days, 1 or more."]]);
    expect(at("neighborhood", "")).toEqual([["c", "Choose a neighborhood."]]);
    expect(at("neighborhood", "astoria", ["astoria"])).toEqual([]);
    expect(at("neighborhood", "atlantis", ["astoria"])).toEqual([["c", "Choose a neighborhood."]]);
  });
});

describe("the walk's helpers", () => {
  it("follows arrows by port, and an open way out is null", () => {
    const g = graph([trigger, cond("c"), email("y"), email("n")], [{ from: "t", port: "next", to: "c" }, { from: "c", port: "yes", to: "y" }]);
    expect(nextOf(g, "t", "next")).toBe("c");
    expect(nextOf(g, "c", "yes")).toBe("y");
    expect(nextOf(g, "c", "no")).toBeNull();
    expect(triggerOf(g)?.id).toBe("t");
    expect(triggerOf(emptyGraph())?.config.trigger).toBe("member.approved");
  });

  it("measures a wait", () => {
    expect(waitMs({ amount: 2, unit: "hours" })).toBe(7_200_000);
    expect(waitMs({ amount: 3, unit: "days" })).toBe(3 * 86_400_000);
  });
});

describe("tags", () => {
  const values = { first_name: "Ana", name: "Ana Lima", account_link: "https://club.test/account", events_link: "https://club.test/events", directory_link: "https://club.test/directory" };
  it("fills the known ones, with or without spaces, and leaves an unknown one as written", () => {
    expect(fillTags("Hi {{first_name}} ({{ name }}): {{account_link}} {{nickname}}", values)).toBe("Hi Ana (Ana Lima): https://club.test/account {{nickname}}");
  });
  it("names the unknown ones once each", () => {
    expect(unknownTags("{{a}} {{ first_name }} {{a}} {{b}}")).toEqual(["a", "b"]);
    expect(unknownTags("no tags {single}")).toEqual([]);
  });
});
