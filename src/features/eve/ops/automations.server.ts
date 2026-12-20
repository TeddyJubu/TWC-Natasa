// Eve's email automations (/admin/automations; docs/agents/admin.md, "Email automations"): the page's own functions, so
// she sees what the admin sees, members by name and never by address. She reads them, and prepares new ones, changes,
// copies and deletions as confirm cards (owner's ask, 2026-12-15: "so that I don't have to make automations by drag and
// dropping"). A graph she writes in words is laid out on the canvas (`place`), and its card spells out every step in
// reading order with each email's words, the problems that keep it off and whom it can reach, read back from the save
// itself, rolled back. What she makes is a draft or keeps its status: switching one on, adding members and sending a
// test stay the admin's own acts of sending mail on the builder (coverage.ts's EVE_EXCEPTIONS, each with its reason).
import {
  automationOptions, automationRuns, createAutomation, deleteAutomation, duplicateAutomation, getAutomation, listAutomations, saveAutomation,
} from "@/features/automations/automations.server";
import { nodeName, place, portName, readingOrder, type Choice } from "@/features/automations/edit";
import {
  CONDITION_FIELDS, LIMITS, MERGE_TAGS, TRIGGERS, WAIT_UNITS, nextOf, parseGraph, portsOf, problems, type Graph, type GraphNode, type Problem,
} from "@/features/automations/graph";
import type { Automation, AutomationStatus } from "@/features/automations/types";
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { AccessError } from "@/server/guard";
import { isObject } from "@/server/validate";
import { card, plural, type CardRow, type CardSpec, type In } from "../cards.server";
import { read, write, type EveOperation, type Outcome } from "../define.server";

const quoted = (values: readonly string[]) => values.map((v) => `"${v}"`).join(" | ");
/** The graph's shape for the model, from graph.ts's own lists, so it never drifts from what parseGraph reads. */
const GRAPH = `{ nodes: [{ id: a short lower-case name such as "welcome" (a-z, 0-9, - or _, at most 40 characters; unique), kind: "trigger" | "email" | "reply" | "wait" | "wait_reply" | "condition", config }], edges: [{ from: node id, port: "next" (a condition's are "yes" and "no"), to: node id }] } (config by kind: trigger { trigger: ${quoted(Object.keys(TRIGGERS))} }; email { subject (at most ${LIMITS.subject} characters), body: plain text, at most ${LIMITS.body} characters, which may use ${Object.keys(MERGE_TAGS).map((t) => `{{${t}}}`).join(", ")} }; reply { body: plain text, at most ${LIMITS.body} characters, sent as a reply in the sender's conversation with the subject "Re: their subject" }; wait { amount: whole number, unit: ${quoted(Object.keys(WAIT_UNITS))} } (1 minute to 90 days); wait_reply { amount: whole number, unit: ${quoted(Object.keys(WAIT_UNITS))} } (1 minute to 90 days: how long it waits for their reply before it stops; a reply moves it on at once); condition { field: ${quoted(Object.keys(CONDITION_FIELDS))}, value: "" for has_photo and directory_listed, a neighborhood's slug from get_automation_options, a whole number of days for member_days, or for sender_email the text their email address must contain (capitals ignored) }. A member trigger (member.approved, event.going, manual) uses email, wait and member conditions (has_photo, directory_listed, neighborhood, member_days). The email.received trigger (a new conversation at a club address; replies resume its waiting run) uses reply, wait_reply and sender_email, never email, wait or a member condition. Exactly one trigger; each way out carries at most one arrow, none leads into the trigger or back to a step already passed; a way out with no arrow ends the run there; at most ${LIMITS.nodes} nodes. Leave out x and y: the canvas lays the steps out, and steps already on it keep their places)`;

/** Why a graph written in words can't be read, for the model to fix: parseGraph only says that it can't. */
const UNREADABLE = "That graph couldn’t be read. Each node needs a unique id (a-z, 0-9, - or _, at most 40 characters), a kind (trigger, email, wait or condition) and its config; each arrow goes from a node’s way out (next, or a condition’s yes or no) to another node, one arrow per way out and none into the trigger; at most 40 nodes. Read get_automation for one as stored.";

/**
 * The graph as it would be saved: read by parseGraph, then its cards placed. A node sent with numbers for both x and y
 * keeps them; one already on the canvas (`stored`) stays where it was; the rest are laid out.
 */
function drawn(raw: unknown, stored?: Graph): Graph {
  const graph = parseGraph(raw);
  if (!graph) throw new AccessError(UNREADABLE, 400);
  const nodes = isObject(raw) && Array.isArray(raw.nodes) ? raw.nodes : [];
  const given = new Set(nodes.filter((n) => isObject(n) && typeof n.id === "string" && typeof n.x === "number" && typeof n.y === "number").map((n) => (n as { id: string }).id));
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

/** Each step in reading order, then each email's (or reply's) words: what the card shows for a graph. */
function stepRows(graph: Graph, choices: Choice[]): CardRow[] {
  return readingOrder(graph).flatMap((node, i): CardRow[] => [
    { label: `Step ${i + 1}`, after: line(graph, node, choices) },
    ...(node.kind === "email" || node.kind === "reply" ? [{ label: `Step ${i + 1}, ${node.kind === "reply" ? "reply" : "email"} words`, after: node.config.body.trim() || "None yet" }] : []),
  ]);
}

/**
 * The steps before and after a change, matched by id and numbered as they will read: a new step's "before" is None,
 * and a step taken out is listed after them as Removed.
 */
function changedSteps(was: Graph, now: Graph, choices: Choice[]): CardRow[] {
  const old = new Map(was.nodes.map((n) => [n.id, n]));
  const kept = readingOrder(now).flatMap((node, i): CardRow[] => {
    const prior = old.get(node.id);
    const words = (n: GraphNode | undefined) => (n?.kind === "email" || n?.kind === "reply" ? n.config.body.trim() || "None yet" : "None");
    return [
      { label: `Step ${i + 1}`, before: prior ? line(was, prior, choices) : "None", after: line(now, node, choices) },
      ...(node.kind === "email" || node.kind === "reply" ? [{ label: `Step ${i + 1}, ${node.kind === "reply" ? "reply" : "email"} words`, before: words(prior), after: words(node) }] : []),
    ];
  });
  const gone = readingOrder(was).flatMap((node, i): CardRow[] =>
    (now.nodes.some((n) => n.id === node.id) ? [] : [{ label: `Was step ${i + 1}`, before: line(was, node, choices), after: "Removed" }]));
  return [...kept, ...gone];
}

const reaches = (status: AutomationStatus, trigger: Automation["trigger"]) =>
  status === "on"
    ? trigger === "email.received"
      ? "People who write to a club address from now on get its replies as changed"
      : `Members it starts for from now on${trigger ? ` (when ${TRIGGERS[trigger].label.replace(/^A /, "a ").replace(/^An /, "an ")})` : ""} get its emails as changed`
    : "";

// ---------- create_automation ----------

const newInput = (i: In) => ({ name: i.name, ...(i.graph === undefined ? {} : { graph: drawn(i.graph) }) });

const createCard: CardSpec = {
  rehearse: true,
  keys: ["name", "graph"],
  describe: (c, i) => {
    const made = tx(c.db, () => getAutomation(c, createAutomation(c, newInput(i))), "rollback");
    const choices = hoods(c);
    return card(null, [{ label: "Name", after: made.name }, { label: "Status", after: STATUS.draft }, ...stepRows(made.graph, choices)], {
      emails: "",
      about: about(made.name),
      notes: [
        "It is saved as a draft, so it emails nobody until an admin switches it on on the builder, where every step can still be moved and changed.",
        fixFirst(problemLines(made.problems, made.graph)),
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

/** saveAutomation, refusing a live automation with problems by naming them, so Eve can fix them (the page's 409 points at the builder). */
function saveChange(c: Ctx, input: unknown) {
  const { now, ...change } = changeInput(c, isObject(input) ? input : {});
  if (now.status === "on") {
    const found = problems(change.graph, activeSlugs(c.db));
    if (found.length) throw new AccessError(`It is on, so it can only be saved without problems. ${problemLines(found, change.graph).join(" ")} Nothing was saved.`, 409);
  }
  return saveAutomation(c, change);
}

const updateCard: CardSpec = {
  rehearse: true,
  keys: ["id", "version", "name", "graph"],
  check: (input) => {
    if (!isObject(input) || (input.name === undefined && input.graph === undefined)) throw new AccessError("Say what changes: send name, graph or both.", 400);
  },
  describe: (c, i) => {
    const before = getAutomation(c, { id: i.id });
    const after = tx(c.db, () => saveChange(c, i), "rollback");
    const choices = hoods(c);
    const rows: CardRow[] = [
      ...(i.name === undefined ? [] : [{ label: "Name", before: before.name, after: after.name }]),
      ...(i.graph === undefined ? [] : changedSteps(before.graph, after.graph, choices)),
    ];
    const same = before.name === after.name && JSON.stringify(before.graph) === JSON.stringify(after.graph);
    return card(label(before), rows, {
      emails: reaches(before.status, after.trigger),
      about: about(after.name),
      nothing: same,
      notes: [
        same && "It already says this: nothing changes.",
        before.status === "on" && "It is on: members already part-way through keep the version they started on; only members who start after this get the new steps.",
        before.status !== "on" && `It is ${before.status === "draft" ? "a draft" : "off"}, so it emails nobody until an admin switches it on on the builder.`,
        i.graph !== undefined && before.status !== "on" && fixFirst(problemLines(after.problems, after.graph)),
        i.graph !== undefined && "Steps it already had keep their places on the canvas; new ones are laid out under the step that leads to them.",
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
  get_automation: read("automations", "Read one email automation: its version, steps (trigger, emails, waits, conditions), their arrows and what keeps it from being switched on", "{ id }", (c, i) => getAutomation(c, i)),
  get_automation_options: read("automations", "List the neighborhoods an automation's yes-or-no step can ask about, by slug and name", "{}", (c) => automationOptions(c)),
  list_automation_runs: read("automations", "List one email automation's runs, newest first, 25 a page: whom each is for, where it stands and what happened at each step", "{ id, page? }", (c, i) => automationRuns(c, i)),
  create_automation: write("automations", "Create an email automation, as a draft", `{ name (at most ${LIMITS.name} characters), graph?: ${GRAPH} } (left out, graph is the trigger alone, "A member is approved"; it is saved as a draft with problems allowed and emails nobody until an admin switches it on on the builder)`,
    (c, i) => createAutomation(c, newInput(isObject(i) ? i : {})), { card: createCard, outcome: madeDraft("The automation") }),
  update_automation: write("automations", "Change an email automation's name or steps", `{ id, version, name?, graph?: ${GRAPH} } (version: as get_automation gave it; graph, when sent, replaces every step and arrow, so send each step that should stay with its id unchanged; it keeps its status: switching on or off is the admin's on the builder, and one that is on is saved only without problems)`,
    (c, i) => saveChange(c, i), {
      card: updateCard,
      // What puts it back: the name and the graph as saved now (every card in its place), on the version this save makes.
      undo: (c, i) => {
        const was = getAutomation(c, { id: i.id });
        return { operation: "update_automation", input: { id: was.id, version: was.version + 1, name: was.name, graph: was.graph } };
      },
    }),
  duplicate_automation: write("automations", "Copy an email automation as a new draft", "{ id } (its steps, not its runs; named \"<name> (copy)\")",
    (c, i) => duplicateAutomation(c, i), { card: duplicateCard, outcome: madeDraft("The copy") }),
  delete_automation: write("automations", "Delete an email automation with its runs", "{ id } (its unsent emails are taken back; it can't be undone)",
    (c, i) => deleteAutomation(c, i), { card: deleteCard, destructive: true }),
};
