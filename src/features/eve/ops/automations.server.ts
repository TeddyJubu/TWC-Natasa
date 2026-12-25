// Eve's email automations (/admin/automations; docs/agents/admin.md, "Email automations"): the page's own functions, so
// she sees what the admin sees, members by name and never by address. She reads them, and prepares new ones, changes,
// copies and deletions as confirm cards (owner's ask, 2026-12-15: "so that I don't have to make automations by drag and
// dropping"). A graph she writes in words is laid out on the canvas (`place`), and its card spells out every step in
// reading order with each email's words, the problems that keep it off and whom it can reach, read back from the save
// itself, rolled back. What she makes is a draft or keeps its status. She can prepare switching one off and stopping a
// run, which only ever hold mail back; switching one on, adding members and sending a test stay the admin's own acts of
// sending mail on the builder (coverage.ts).
import {
  automationOptions, automationRuns, createAutomation, deleteAutomation, duplicateAutomation, getAutomation, listAutomations, saveAutomation, setAutomationStatus, stopRun,
} from "@/features/automations/automations.server";
import { ART_KEYS, ART_LABELS } from "@/features/automations/art";
import { nodeName, outline, place, portName, readingOrder, type Choice } from "@/features/automations/edit";
import {
  CONDITION_FIELDS, LIMITS, MERGE_TAGS, NODE_LABELS, TRIGGERS, WAIT_UNITS, defaultConfig, nextOf, parseGraph, portsOf, problems, triggerOf,
  type Graph, type GraphNode, type Problem, type TriggerKind,
} from "@/features/automations/graph";
import { RECIPES, nameFor } from "@/features/automations/recipes";
import { SAMPLE, previewEmail } from "@/features/automations/story";
import type { Automation, AutomationStatus } from "@/features/automations/types";
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { appUrl } from "@/server/email";
import { AccessError } from "@/server/guard";
import { isObject } from "@/server/validate";
import { card, plural, type CardRow, type CardSpec, type In } from "../cards.server";
import { read, write, type EveOperation, type Outcome } from "../define.server";

const quoted = (values: readonly string[]) => values.map((v) => `"${v}"`).join(" | ");
/** The graph's shape for the model, from graph.ts's own lists, so it never drifts from what parseGraph reads. */
const GRAPH = `{ nodes: [{ id: a short lower-case name such as "welcome" (a-z, 0-9, - or _, at most 40 characters; unique), kind: "trigger" | "email" | "reply" | "wait" | "wait_reply" | "condition", config }], edges: [{ from: node id, port: "next" (a condition's are "yes" and "no"), to: node id }] } (config by kind: trigger { trigger: ${quoted(Object.keys(TRIGGERS))} }; email { subject (at most ${LIMITS.subject} characters), body: plain text, at most ${LIMITS.body} characters, which may use ${Object.keys(MERGE_TAGS).map((t) => `{{${t}}}`).join(", ")}, art: optional, the picture under the headline (${quoted(ART_KEYS)}; "" for none; left out, a step already there keeps its own) }; reply { body: plain text, at most ${LIMITS.body} characters, sent as a reply in the sender's conversation with the subject "Re: their subject" }; wait { amount: whole number, unit: ${quoted(Object.keys(WAIT_UNITS))} } (1 minute to 90 days); wait_reply { amount: whole number, unit: ${quoted(Object.keys(WAIT_UNITS))} } (1 minute to 90 days: how long it waits for their reply before it stops; a reply moves it on at once); condition { field: ${quoted(Object.keys(CONDITION_FIELDS))}, value: "" for has_photo and directory_listed, a neighborhood's slug from get_automation_options, a whole number of days for member_days, or for sender_email the text their email address must contain (capitals ignored) }. A member trigger (member.approved, event.going, manual) uses email, wait and member conditions (has_photo, directory_listed, neighborhood, member_days). The email.received trigger (a new conversation at a club address; replies resume its waiting run) uses reply, wait_reply and sender_email, never email, wait or a member condition. Exactly one trigger; each way out carries at most one arrow, none leads into the trigger or back to a step already passed; a way out with no arrow ends the run there; at most ${LIMITS.nodes} nodes. Leave out x and y: the canvas lays the steps out, and steps already on it keep their places)`;

/** Why a graph written in words can't be read, for the model to fix: parseGraph only says that it can't. */
const UNREADABLE = "That graph couldn’t be read. Each node needs a unique id (a-z, 0-9, - or _, at most 40 characters), a kind (trigger, email, reply, wait, wait_reply or condition) and its config; each arrow goes from a node’s way out (next, or a condition’s yes or no) to another node, one arrow per way out and none into the trigger; at most 40 nodes. Read get_automation for one as stored.";

/**
 * The graph as it would be saved: read by parseGraph, then its cards placed. A node sent with numbers for both x and y
 * keeps them; one already on the canvas (`stored`) stays where it was; the rest are laid out. An email already there
 * sent without `art` keeps its picture: she may not know it has one.
 */
function drawn(raw: unknown, stored?: Graph): Graph {
  const graph = parseGraph(raw);
  if (!graph) throw new AccessError(UNREADABLE, 400);
  const nodes = isObject(raw) && Array.isArray(raw.nodes) ? raw.nodes : [];
  const given = new Set(nodes.filter((n) => isObject(n) && typeof n.id === "string" && typeof n.x === "number" && typeof n.y === "number").map((n) => (n as { id: string }).id));
  const unsaid = new Set(nodes.filter((n) => isObject(n) && !(isObject(n.config) && "art" in n.config)).map((n) => (n as { id?: unknown }).id));
  for (const node of graph.nodes) {
    const was = stored?.nodes.find((n) => n.id === node.id);
    if (node.kind === "email" && was?.kind === "email" && was.config.art && unsaid.has(node.id)) node.config = { ...node.config, art: was.config.art };
  }
  return place(graph, given, stored);
}

const hoods = (c: Ctx): Choice[] => automationOptions(c).neighborhoods;
const activeSlugs = (db: DB) => (db.prepare("select slug from neighborhoods where active = 1").all() as { slug: string }[]).map((r) => r.slug);
const STATUS: Record<AutomationStatus, string> = { draft: "Draft (never switched on)", on: "On", off: "Off" };
const label = (a: Pick<Automation, "name" | "status">) => `Automation: ${a.name} (${STATUS[a.status].split(" ")[0]!.toLowerCase()})`;
const about = (name: string) => `Automation: ${name}`;
const problemLines = (found: Problem[], graph: Graph): string[] => {
  const number = new Map(readingOrder(graph).map((n, i) => [n.id, i + 1]));
  return found.map((p) => (p.node ? `Step ${number.get(p.node)}: ${p.message}` : p.message));
};
const fixFirst = (lines: string[]) => (lines.length ? `Before it can be switched on: ${lines.join(" ")}` : "Nothing keeps it from being switched on, which stays yours to do on the builder.");

/**
 * One step in words: what it does, and the step each way out leads to by name (not by number, so a step added above
 * leaves the lines of the steps it doesn't touch as they were).
 */
function line(graph: Graph, node: GraphNode, choices: Choice[]): string {
  const ways = portsOf(node.kind).map((port) => {
    const to = graph.nodes.find((n) => n.id === nextOf(graph, node.id, port));
    return `${portName(port)}: ${to ? nodeName(to, choices) : "the run ends here"}.`;
  });
  return `${nodeName(node, choices)}. ${ways.join(" ")}`;
}

/**
 * What a step sends, as it arrives: an email's subject and whole text with its tags filled for the preview's made-up
 * member (the builder's own `previewEmail`), a reply's words as written (a reply fills no tags).
 */
function sentBy(node: GraphNode | undefined): { what: string; text: string }[] {
  if (node?.kind === "reply") return [{ what: "reply words", text: node.config.body.trim() || "None yet" }];
  if (node?.kind !== "email") return [];
  const mail = previewEmail(node.config, appUrl());
  return [{ what: "email subject", text: mail.subject || "None yet" }, { what: "email words", text: mail.text.trim() || "None yet" }];
}

/** A step's config for an undo: an email without a picture says so, since one left out keeps what is there. */
const whole = (node: GraphNode) => (node.kind === "email" ? { ...node.config, art: node.config.art ?? "" } : node.config);

const picture = (node: GraphNode | undefined) => (node?.kind === "email" && node.config.art ? ART_LABELS[node.config.art] : "None");

/** Says whose details fill the emails on the card, and for which tags; nothing when they use none. */
function sampleNote(nodes: GraphNode[]): string | false {
  const words = nodes.flatMap((n) => (n.kind === "email" ? [n.config.subject, n.config.body] : [])).join("\n");
  const used = Object.keys(MERGE_TAGS).filter((tag) => new RegExp(`\\{\\{\\s*${tag}\\s*\\}\\}`).test(words));
  return used.length > 0 && `Emails are shown as a made-up member called ${SAMPLE.name} would get them. Each member gets her own in place of ${used.map((t) => `{{${t}}}`).join(", ")}.`;
}

/** Each step in reading order, then what it sends: what the card shows for a graph. */
function stepRows(graph: Graph, choices: Choice[]): CardRow[] {
  return readingOrder(graph).flatMap((node, i): CardRow[] => [
    { label: `Step ${i + 1}`, after: line(graph, node, choices) },
    ...sentBy(node).map(({ what, text }) => ({ label: `Step ${i + 1}, ${what}`, after: text })),
    ...(picture(node) === "None" ? [] : [{ label: `Step ${i + 1}, email picture`, after: picture(node) }]),
  ]);
}

/** One step of `now` beside the step with its id in `was`: its line, then what it sends. */
function changedStep(was: Graph, now: Graph, node: GraphNode, choices: Choice[]): CardRow[] {
  const prior = was.nodes.find((n) => n.id === node.id);
  const number = readingOrder(now).findIndex((n) => n.id === node.id) + 1;
  const before = sentBy(prior);
  return [
    { label: `Step ${number}`, before: prior ? line(was, prior, choices) : "None", after: line(now, node, choices) },
    ...sentBy(node).map(({ what, text }) => ({ label: `Step ${number}, ${what}`, before: before.find((b) => b.what === what)?.text ?? "None", after: text })),
    ...(picture(prior) === picture(node) ? [] : [{ label: `Step ${number}, email picture`, before: picture(prior), after: picture(node) }]),
  ];
}

/**
 * The steps before and after a change, matched by id and numbered as they will read: a new step's "before" is None,
 * and a step taken out is listed after them as Removed.
 */
function changedSteps(was: Graph, now: Graph, choices: Choice[]): CardRow[] {
  const kept = readingOrder(now).flatMap((node) => changedStep(was, now, node, choices));
  const gone = readingOrder(was).flatMap((node, i): CardRow[] =>
    (now.nodes.some((n) => n.id === node.id) ? [] : [{ label: `Was step ${i + 1}`, before: line(was, node, choices), after: "Removed" }]));
  return [...kept, ...gone];
}

/** Whom an automation that is on emails, by what starts it. */
const WHO: Record<TriggerKind, string> = {
  "member.approved": "each member approved from now on",
  "event.going": "each member who says she’s going to an event from now on",
  manual: "each member an admin adds to it from now on",
  "email.received": "each person who writes to a club address from now on",
};
/** A graph without its places on the canvas: what it does, so a card moved about changes nobody's emails. */
const flow = (graph: Graph) => JSON.stringify([graph.nodes.map(({ id, kind, config }) => [id, kind, config]), graph.edges]);

// ---------- create_automation ----------

/** The recipe a new automation starts from (the page's New automation list), or undefined when none is named. */
function recipeOf(i: In) {
  if (i.recipe === undefined) return undefined;
  if (i.graph !== undefined) throw new AccessError("Send recipe or graph, not both: a recipe brings its own steps.", 400);
  const recipe = RECIPES.find((r) => r.id === i.recipe);
  if (!recipe) throw new AccessError("There is no such recipe. list_automation_recipes gives each one’s id.", 400);
  return recipe;
}

/** What createAutomation is sent: a recipe's steps, named as the page names it unless she gave a name, or the graph as drawn. */
function newInput(c: Ctx, i: In) {
  const recipe = recipeOf(i);
  if (recipe) return { name: i.name ?? nameFor(recipe, listAutomations(c).map((a) => a.name)), graph: recipe.graph };
  return { name: i.name, ...(i.graph === undefined ? {} : { graph: drawn(i.graph) }) };
}

const createCard: CardSpec = {
  rehearse: true,
  keys: ["name", "graph", "recipe"],
  describe: (c, i) => {
    const made = tx(c.db, () => getAutomation(c, createAutomation(c, newInput(c, i))), "rollback");
    const choices = hoods(c);
    const recipe = recipeOf(i);
    return card(null, [{ label: "Name", after: made.name }, ...(recipe ? [{ label: "Starts from", after: recipe.name }] : []), { label: "Status", after: STATUS.draft }, ...stepRows(made.graph, choices)], {
      emails: "",
      about: about(made.name),
      notes: [
        "It is saved as a draft, so it emails nobody until an admin switches it on on the builder, where every step can still be moved and changed.",
        fixFirst(problemLines(made.problems, made.graph)),
        sampleNote(made.graph.nodes),
      ],
    });
  },
};

// ---------- update_automation ----------

/** What saveAutomation is sent: the fields left out read from the saved automation, the graph's cards placed. */
function changeInput(c: Ctx, i: In): { id: string; name: string; version: unknown; graph: Graph; now: Automation } {
  if (typeof i.id !== "string" || !i.id) throw new AccessError("Name the automation to change: send its id.", 400);
  if (!Number.isInteger(i.version)) throw new AccessError("Say which version you are changing: send version, as get_automation gave it.", 400);
  if (i.name === undefined && i.graph === undefined) throw new AccessError("Say what changes: send name, graph or both.", 400);
  const now = getAutomation(c, { id: i.id });
  return { id: now.id, name: (i.name === undefined ? now.name : i.name) as string, version: i.version, graph: i.graph === undefined ? now.graph : drawn(i.graph, now.graph), now };
}

/**
 * saveAutomation, refusing for one that is on a change of what starts it (it would begin emailing other people on a
 * Confirm about its steps), and problems by naming them, so Eve can fix them (the page's 409 points at the builder).
 */
function saveChange(c: Ctx, input: unknown) {
  const { now, ...change } = changeInput(c, isObject(input) ? input : {});
  if (now.status === "on") {
    const trigger = triggerOf(change.graph)?.config.trigger;
    if (trigger && trigger !== now.trigger) throw new AccessError("It is on, so what starts it can’t be changed. Switch it off first, then change how it starts. Nothing was saved.", 409);
    const found = problems(change.graph, activeSlugs(c.db));
    if (found.length) throw new AccessError(`It is on, so it can only be saved without problems. ${problemLines(found, change.graph).join(" ")} Nothing was saved.`, 409);
  }
  return saveAutomation(c, change);
}

/** The card for a save of an existing automation, read back from the save itself, rolled back. */
function savedCard(c: Ctx, i: In, save: () => Automation, rows: (before: Automation, after: Automation) => CardRow[]) {
  const before = getAutomation(c, { id: i.id });
  const after = tx(c.db, save, "rollback");
  const on = before.status === "on";
  const moved = flow(before.graph) !== flow(after.graph);
  return {
    after,
    card: card(label(before), rows(before, after), {
      emails: on && moved && after.trigger ? `${WHO[after.trigger]}, with the steps as changed here` : "",
      about: about(after.name),
      nothing: before.name === after.name && JSON.stringify(before.graph) === JSON.stringify(after.graph),
      notes: [
        before.name === after.name && JSON.stringify(before.graph) === JSON.stringify(after.graph) && "It already says this: nothing changes.",
        on && moved && "This automation is on, and stays on: the changed steps go out from your Confirm, with nothing more to switch. Anyone already part-way through keeps the version they started on.",
        on && !moved && "This automation is on, and stays on. Its steps and emails don’t change.",
        !on && `It is ${before.status === "draft" ? "a draft" : "off"}, so it emails nobody until an admin switches it on on the builder.`,
        !on && moved && fixFirst(problemLines(after.problems, after.graph)),
      ],
    }),
  };
}

const updateCard: CardSpec = {
  rehearse: true,
  keys: ["id", "version", "name", "graph"],
  check: (input) => {
    if (!isObject(input) || (input.name === undefined && input.graph === undefined)) throw new AccessError("Say what changes: send name, graph or both.", 400);
  },
  describe: (c, i) => {
    const { after, card: made } = savedCard(c, i, () => saveChange(c, i), (was, now) => [
      ...(i.name === undefined ? [] : [{ label: "Name", before: was.name, after: now.name }]),
      ...(i.graph === undefined ? [] : changedSteps(was.graph, now.graph, hoods(c))),
    ]);
    const sample = i.graph !== undefined && sampleNote(after.graph.nodes);
    return {
      ...made,
      notes: [
        ...made.notes,
        ...(i.graph === undefined ? [] : ["Steps it already had keep their places on the canvas; new ones are laid out under the step that leads to them."]),
        ...(sample ? [sample] : []),
      ],
    };
  },
};

// ---------- one step: get_automation_step and update_automation_step ----------

function stepIn(a: Automation, nodeId: unknown): GraphNode {
  const node = a.graph.nodes.find((n) => n.id === nodeId);
  if (!node) throw new AccessError("That step isn’t in this automation. get_automation gives each step’s id.", 404);
  return node;
}

/** Past this many characters get_automation gives an outline: Eve's result limit (60,000) less room for the rest. */
export const OUTLINE_OVER = 50_000;
const short = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);

/** An automation as saved, or, when its words are too long for one answer, its steps by name and their arrows. */
function readWhole(c: Ctx, i: unknown) {
  const a = getAutomation(c, i);
  if (JSON.stringify(a).length <= OUTLINE_OVER) return a;
  const choices = hoods(c);
  return {
    ...a,
    problems: a.problems.map((p) => ({ ...p, message: short(p.message, 200) })),
    graph: { nodes: a.graph.nodes.map((n) => ({ id: n.id, kind: n.kind, name: short(nodeName(n, choices), 120) })), edges: a.graph.edges },
    outline: "This automation is too long to read at once, so these are its steps without their settings. Read a step with get_automation_step and change one with update_automation_step.",
  };
}

function readStep(c: Ctx, i: unknown) {
  const a = getAutomation(c, i);
  const node = stepIn(a, isObject(i) ? i.nodeId : undefined);
  const choices = hoods(c);
  const arrows = portsOf(node.kind).map((port) => {
    const to = a.graph.nodes.find((n) => n.id === nextOf(a.graph, node.id, port));
    return [port, to ? { id: to.id, name: short(nodeName(to, choices), 120) } : null];
  });
  return {
    automation: { id: a.id, name: a.name, status: a.status }, version: a.version,
    step: {
      number: readingOrder(a.graph).findIndex((n) => n.id === node.id) + 1, id: node.id, kind: node.kind, config: node.config,
      arrows: Object.fromEntries(arrows) as Record<string, { id: string; name: string } | null>,
      problems: a.problems.filter((p) => p.node === node.id).map((p) => p.message),
    },
  };
}

/** The saved graph with one step's sent settings laid over it: every other step, arrow and place as it was. */
function withStep(c: Ctx, i: In): In {
  const a = getAutomation(c, { id: i.id });
  const node = stepIn(a, i.nodeId);
  const takes: Record<string, unknown> = { ...defaultConfig(node.kind), ...(node.kind === "email" ? { art: "" } : {}) };
  const refused = () => new AccessError(`Those settings can’t be read. A “${NODE_LABELS[node.kind]}” step’s config takes ${Object.keys(takes).join(" and ")}, as create_automation describes them; send only the ones that change. Nothing was saved.`, 400);
  const sent = i.config;
  if (!isObject(sent) || !Object.keys(sent).length) throw refused();
  if (Object.entries(sent).some(([key, value]) => !Object.hasOwn(takes, key) || typeof value !== typeof takes[key])) throw refused();
  // Another question starts without the last one's answer, as in the builder.
  const asksAnew = node.kind === "condition" && sent.field !== undefined && sent.field !== node.config.field;
  const config: Record<string, unknown> = { ...node.config, ...(asksAnew ? { value: "" } : {}), ...sent };
  const graph = parseGraph({ nodes: a.graph.nodes.map((n) => (n.id === node.id ? { ...n, config } : n)), edges: a.graph.edges });
  // parseGraph cuts a text that is too long: refused here, so what she is told was saved is what was sent.
  const read: Record<string, unknown> = { ...graph?.nodes.find((n) => n.id === node.id)?.config };
  if (!graph || Object.entries(config).some(([key, value]) => (read[key] ?? "") !== value)) throw refused();
  return { id: a.id, version: i.version, graph: { ...graph, nodes: graph.nodes.map((n) => ({ ...n, config: whole(n) })) } };
}

const stepCard: CardSpec = {
  rehearse: true,
  keys: ["id", "version", "nodeId", "config"],
  describe: (c, i) => {
    const { after, card: made } = savedCard(c, i, () => saveChange(c, withStep(c, i)), (was, now) => changedStep(was.graph, now.graph, stepIn(now, i.nodeId), hoods(c)));
    const sample = sampleNote([stepIn(after, i.nodeId)]);
    return { ...made, notes: [...made.notes, "Only this step changes; the others stay as they are.", ...(sample ? [sample] : [])] };
  },
};

// ---------- switch_automation_off ----------

/** Off and nothing else: `on` is never read from the input, and its keys refuse one, so this can't switch one on. */
const switchOff = (c: Ctx, i: unknown) => setAutomationStatus(c, { id: isObject(i) ? i.id : undefined, on: false });

const offCard: CardSpec = {
  rehearse: true,
  keys: ["id"],
  describe: (c, i) => {
    const a = getAutomation(c, { id: i.id });
    const now = STATUS[a.status];
    if (a.status !== "on") return card(label(a), [{ label: "Status", before: now, after: now }], { emails: "", about: about(a.name), nothing: true });
    return card(label(a), [
      { label: "Status", before: STATUS.on, after: STATUS.off },
      { label: "Runs held", after: a.active ? `${plural(a.active, "run")} part-way through` : "None: nobody is part-way through" },
    ], {
      emails: "",
      about: about(a.name),
      notes: [
        "It starts for nobody while it is off.",
        a.active > 0 && "Runs part-way through keep their place and get nothing more until it is switched back on; a wait then carries on with the time it had left.",
        a.trigger === "email.received" && "A reply that arrives while it is off doesn’t move a run on.",
        "Emails it has already queued still go.",
        "Switching it back on is yours to do on the builder.",
      ],
    });
  },
};

// ---------- stop_automation_run ----------

const stopCard: CardSpec = {
  rehearse: true,
  keys: ["runId"],
  describe: (c, i) => {
    // Named as the People tab names her; her step from the version her run started on, which a later save doesn't move.
    const run = c.db.prepare(
      `select coalesce(nullif(trim(p.full_name), ''), u.name, r.email, '') as who, r.user_id, r.node_id, a.name, a.status, v.graph
       from automation_runs r join automations a on a.id = r.automation_id
       join automation_versions v on v.automation_id = r.automation_id and v.version = r.version
       left join "user" u on u.id = r.user_id left join profiles p on p.id = r.user_id where r.id = ?`,
    ).get(String(i.runId)) as { who: string; user_id: string | null; node_id: string | null; name: string; status: AutomationStatus; graph: string } | undefined;
    if (!run) throw new AccessError("That run isn’t here.", 404);
    const node = parseGraph(JSON.parse(run.graph))?.nodes.find((n) => n.id === run.node_id);
    return card(`${run.user_id ? "Member" : "Sender"}: ${run.who || "No name"}`, [
      { label: "Automation", after: `${run.name} (${STATUS[run.status].split(" ")[0]!.toLowerCase()})` },
      { label: run.user_id ? "Step she is at" : "Step they are at", after: node ? nodeName(node, hoods(c)) : "A step that can’t be read" },
      { label: "Run", before: "Waiting", after: "Stopped" },
    ], {
      emails: "",
      notes: [
        `${run.user_id ? "She gets" : "They get"} none of the emails still ahead in this run. One already queued still goes.`,
        "Nobody else’s run changes. This can’t be undone.",
      ],
    });
  },
};

// ---------- duplicate_automation ----------

const duplicateCard: CardSpec = {
  rehearse: true,
  keys: ["id"],
  describe: (c, i) => {
    const from = getAutomation(c, { id: i.id });
    const copy = tx(c.db, () => getAutomation(c, duplicateAutomation(c, { id: from.id })), "rollback");
    return card(label(from), [{ label: "New automation", after: copy.name }, { label: "Status", after: STATUS.draft }, { label: "Steps", after: String(copy.graph.nodes.length) }], {
      emails: "",
      about: about(copy.name),
      notes: ["Its steps are copied as saved; its runs are not. The copy emails nobody until an admin switches it on on the builder."],
    });
  },
};

// ---------- delete_automation ----------

const deleteCard: CardSpec = {
  rehearse: true,
  keys: ["id"],
  describe: (c, i) => {
    const a = getAutomation(c, { id: i.id });
    const runs = (c.db.prepare("select count(*) as n from automation_runs where automation_id = ?").get(a.id) as { n: number }).n;
    return card(label(a), [
      { label: "Automation", before: a.name, after: "Deleted" },
      { label: "Runs", before: runs ? `${plural(runs, "run")}, ${a.active} still under way` : "None", after: runs ? "Deleted, with their history" : "None" },
    ], {
      emails: "",
      about: about(a.name),
      notes: [
        a.active > 0 && `The ${plural(a.active, "member")} part-way through get none of its remaining emails.`,
        runs > 0 && "Its emails not yet sent are taken back.",
        "This can’t be undone. To keep a copy, duplicate it first.",
      ],
    });
  },
};

const idOfResult = (result: unknown) => (isObject(result) && typeof result.id === "string" ? result.id : "");
const madeDraft = (what: string) => (_c: Ctx, _i: In, result: unknown): Outcome => {
  const id = idOfResult(result);
  return { text: `${what} is saved as a draft (id ${id}), at /admin/automations/${id}. It emails nobody until an admin switches it on there.`, ok: true };
};

export const AUTOMATION_OPS: Record<string, EveOperation> = {
  list_automations: read("automations", "List the email automations, each with its trigger, whether it is on, and how many runs and emails it has", "{}", (c) => listAutomations(c)),
  get_automation: read("automations", "Read one email automation: its version, steps (trigger, emails, replies, waits, conditions), their arrows and what keeps it from being switched on; a very long one comes as an outline, each step then read with get_automation_step", "{ id }", (c, i) => readWhole(c, i)),
  get_automation_step: read("automations", "Read one step of an email automation in full: its settings, where its arrows lead, its problems, and the automation's version", "{ id, nodeId } (nodeId: the step's id, from get_automation)", (c, i) => readStep(c, i)),
  list_automation_recipes: read("automations", "List the ready-made email automations the New automation page offers, each with its id, what it does and its steps", "{}",
    (c) => RECIPES.map((r) => ({ id: r.id, name: r.name, about: r.about, steps: outline(r.graph, hoods(c)) }))),
  get_automation_options: read("automations", "List the neighborhoods an automation's yes-or-no step can ask about, by slug and name", "{}", (c) => automationOptions(c)),
  list_automation_runs: read("automations", "List one email automation's runs, newest first, 25 a page: its id (the runId stop_automation_run takes), whom it is for, where it stands and what happened at each step", "{ id, page? }", (c, i) => automationRuns(c, i)),
  create_automation: write("automations", "Create an email automation, as a draft", `{ name (at most ${LIMITS.name} characters; optional with a recipe), recipe?: an id from list_automation_recipes, to start from its steps (never with graph), graph?: ${GRAPH} } (with neither, it is the trigger alone, "A member is approved"; it is saved as a draft with problems allowed and emails nobody until an admin switches it on on the builder)`,
    (c, i) => createAutomation(c, newInput(c, isObject(i) ? i : {})), { card: createCard, outcome: madeDraft("The automation") }),
  update_automation: write("automations", "Change an email automation's name or steps", `{ id, version, name?, graph?: ${GRAPH} } (version: as get_automation gave it; graph, when sent, replaces every step and arrow, so send each step that should stay with its id unchanged; for one step's settings send update_automation_step instead; it keeps its status, and one that is on is saved only without problems and with the trigger it has: switch it off first to change that)`,
    (c, i) => saveChange(c, i), {
      card: updateCard,
      // What puts it back: the name and the graph as saved now (every card in its place), on the version this save makes.
      undo: (c, i) => {
        const was = getAutomation(c, { id: i.id });
        return { operation: "update_automation", input: { id: was.id, version: was.version + 1, name: was.name, ...(i.graph === undefined ? {} : { graph: { ...was.graph, nodes: was.graph.nodes.map((n) => ({ ...n, config: whole(n) })) } }) } };
      },
    }),
  update_automation_step: write("automations", "Change one step of an email automation", `{ id, version, nodeId, config } (version and nodeId: as get_automation or get_automation_step gave them; config: only the settings that change, as create_automation describes them for that kind of step; every other step stays as it is. Adding, removing or joining steps is update_automation's. One that is on is saved only without problems, and its trigger can't change until it is off)`,
    (c, i) => saveChange(c, withStep(c, isObject(i) ? i : {})), {
      card: stepCard,
      undo: (c, i) => {
        const was = getAutomation(c, { id: i.id });
        return { operation: "update_automation_step", input: { id: was.id, version: was.version + 1, nodeId: i.nodeId, config: whole(stepIn(was, i.nodeId)) } };
      },
    }),
  switch_automation_off: write("automations", "Switch an email automation off", "{ id } (it only switches off: its runs keep their place; switching one on is the admin's own on the builder)",
    switchOff, { card: offCard }),
  stop_automation_run: write("automations", "Stop one person's run of an email automation", "{ runId } (a waiting run's id, from list_automation_runs; it can't be undone)",
    (c, i) => stopRun(c, i), { card: stopCard, destructive: true }),
  duplicate_automation: write("automations", "Copy an email automation as a new draft", "{ id } (its steps, not its runs; named \"<name> (copy)\")",
    (c, i) => duplicateAutomation(c, i), { card: duplicateCard, outcome: madeDraft("The copy") }),
  delete_automation: write("automations", "Delete an email automation with its runs", "{ id } (its unsent emails are taken back; it can't be undone)",
    (c, i) => deleteAutomation(c, i), { card: deleteCard, destructive: true }),
};
