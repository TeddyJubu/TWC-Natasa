// An automation is a small graph an admin draws on /admin/automations: one trigger, then emails, waits and yes/no
// conditions joined by arrows. This file is the one description of that graph, shared by the builder (the browser) and
// the engine (the server): the node kinds, their settings, their limits, and what makes a graph fit to switch on.
// Pure and client-safe: no imports from the server.
import { isArtKey, type ArtKey } from "./art";

export const NODE_KINDS = ["trigger", "email", "reply", "wait", "wait_reply", "condition"] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

/**
 * What starts a run. Member triggers are for one approved member; `manual` is an admin adding members by hand;
 * `email.received` starts for a new conversation at a club address (replies to it resume its waiting run, never start
 * another).
 */
export const TRIGGERS = {
  "member.approved": { label: "A member is approved", about: "Starts when an admin approves her membership." },
  "event.going": { label: "A member says she’s going", about: "Starts when a member answers Going to an event without tickets. Buying a ticket starts none." },
  manual: { label: "An admin adds her", about: "Starts only for the members an admin adds on the People tab." },
  "email.received": { label: "A new email arrives", about: "Starts when someone writes to one of the club’s addresses, once per conversation." },
} as const;
export type TriggerKind = keyof typeof TRIGGERS;
export const isTriggerKind = (v: unknown): v is TriggerKind => typeof v === "string" && Object.hasOwn(TRIGGERS, v);

export const WAIT_UNITS = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 } as const;
export type WaitUnit = keyof typeof WAIT_UNITS;
export const isWaitUnit = (v: unknown): v is WaitUnit => typeof v === "string" && Object.hasOwn(WAIT_UNITS, v);

/** The facts a condition may ask about the member, each with the kind of value it compares and the question the builder asks with it. Never free text logic. */
export const CONDITION_FIELDS = {
  has_photo: { label: "She has a portrait", ask: "Does she have a photo?", value: "none" },
  directory_listed: { label: "She is listed in the directory", ask: "Is she in the member directory?", value: "none" },
  neighborhood: { label: "Her neighborhood is", ask: "Does she live in a certain neighborhood?", value: "neighborhood" },
  member_days: { label: "She has been a member for at least (days)", ask: "Has she been a member for a while?", value: "number" },
  sender_email: { label: "Their email address contains", ask: "Does their email address contain…?", value: "text" },
} as const;
export type ConditionField = keyof typeof CONDITION_FIELDS;
export const isConditionField = (v: unknown): v is ConditionField => typeof v === "string" && Object.hasOwn(CONDITION_FIELDS, v);

/** The words an email may borrow from the run, written `{{first_name}}`. Anything else in braces is a problem. */
export const MERGE_TAGS = {
  first_name: "Her first name",
  name: "Her full name",
  account_link: "A link to her account",
  events_link: "A link to the events page",
  directory_link: "A link to the directory",
} as const;
export type MergeTag = keyof typeof MERGE_TAGS;

export const LIMITS = {
  nodes: 40,
  name: 80,
  subject: 150,
  body: 5000,
  /** A wait is at least a minute and at most 90 days. */
  waitMinMs: 60_000,
  waitMaxMs: 90 * 86_400_000,
  /** The canvas's size, in its own units: a node's x and y stay inside it. */
  width: 4000,
  height: 3000,
} as const;

export type TriggerConfig = { trigger: TriggerKind };
/** `art`: the picture under the email's headline, for one written here (the designed emails' own subjects bring theirs); none when absent. */
export type EmailConfig = { subject: string; body: string; art?: ArtKey };
/** A reply to the email that started the run: plain words, sent in the same conversation as "Re: their subject". */
export type ReplyConfig = { body: string };
export type WaitConfig = { amount: number; unit: WaitUnit };
/** How long a wait for their reply holds before it gives up. */
export type WaitReplyConfig = WaitConfig;
/** `value`: a neighborhood's slug for `neighborhood`, a whole number of days for `member_days`, text for `sender_email`, "" otherwise. */
export type ConditionConfig = { field: ConditionField; value: string };

type NodeBase = { id: string; x: number; y: number };
export type TriggerNode = NodeBase & { kind: "trigger"; config: TriggerConfig };
export type EmailNode = NodeBase & { kind: "email"; config: EmailConfig };
export type ReplyNode = NodeBase & { kind: "reply"; config: ReplyConfig };
export type WaitNode = NodeBase & { kind: "wait"; config: WaitConfig };
export type WaitReplyNode = NodeBase & { kind: "wait_reply"; config: WaitReplyConfig };
export type ConditionNode = NodeBase & { kind: "condition"; config: ConditionConfig };
export type GraphNode = TriggerNode | EmailNode | ReplyNode | WaitNode | WaitReplyNode | ConditionNode;

/** A node's ways out: a condition has two, the others one. Each carries at most one arrow. */
export type Port = "next" | "yes" | "no";
export const portsOf = (kind: NodeKind): readonly Port[] => (kind === "condition" ? ["yes", "no"] : ["next"]);
export const PORT_LABELS: Record<Port, string> = { next: "Then", yes: "Yes", no: "No" };

export type Edge = { from: string; port: Port; to: string };
export type Graph = { nodes: GraphNode[]; edges: Edge[] };

export const NODE_LABELS: Record<NodeKind, string> = {
  trigger: "Trigger", email: "Send an email", reply: "Reply to the email", wait: "Wait", wait_reply: "Wait for their reply", condition: "Yes or no",
};

/** A new node's settings. */
export function defaultConfig(kind: "trigger"): TriggerConfig;
export function defaultConfig(kind: "email"): EmailConfig;
export function defaultConfig(kind: "reply"): ReplyConfig;
export function defaultConfig(kind: "wait"): WaitConfig;
export function defaultConfig(kind: "wait_reply"): WaitReplyConfig;
export function defaultConfig(kind: "condition"): ConditionConfig;
export function defaultConfig(kind: NodeKind): GraphNode["config"];
export function defaultConfig(kind: NodeKind): GraphNode["config"] {
  if (kind === "trigger") return { trigger: "member.approved" };
  if (kind === "email") return { subject: "", body: "" };
  if (kind === "reply") return { body: "" };
  if (kind === "wait" || kind === "wait_reply") return { amount: 1, unit: "days" };
  return { field: "has_photo", value: "" };
}

/** What a new automation starts as: its trigger alone. */
export const emptyGraph = (): Graph => ({ nodes: [{ id: "trigger", kind: "trigger", x: 80, y: 80, config: defaultConfig("trigger") }], edges: [] });

const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const clamp = (n: unknown, max: number) => (typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(0, Math.round(n))) : 0);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

function readConfig(kind: NodeKind, raw: unknown): GraphNode["config"] | null {
  const c = isObject(raw) ? raw : {};
  if (kind === "trigger") return isTriggerKind(c.trigger) ? { trigger: c.trigger } : null;
  if (kind === "email") return { subject: text(c.subject, LIMITS.subject), body: text(c.body, LIMITS.body), ...(isArtKey(c.art) ? { art: c.art } : {}) };
  if (kind === "reply") return { body: text(c.body, LIMITS.body) };
  if (kind === "wait" || kind === "wait_reply") return isWaitUnit(c.unit) && typeof c.amount === "number" && Number.isFinite(c.amount) ? { amount: Math.round(c.amount), unit: c.unit } : null;
  return isConditionField(c.field) ? { field: c.field, value: text(c.value, 80) } : null;
}

/**
 * Reads a graph from anything (a request, a stored row): the graph with only the keys this file knows, or null when
 * its shape is not one (a node of no kind, two nodes with one id, an arrow from or to nowhere). A graph that parses
 * may still have `problems`: it can be saved as a draft, and switched on only without any.
 */
export function parseGraph(raw: unknown): Graph | null {
  if (!isObject(raw) || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) return null;
  if (raw.nodes.length > LIMITS.nodes || raw.edges.length > LIMITS.nodes * 2) return null;
  const nodes: GraphNode[] = [];
  const kinds = new Map<string, NodeKind>();
  for (const n of raw.nodes) {
    if (!isObject(n) || typeof n.id !== "string" || !ID.test(n.id) || kinds.has(n.id)) return null;
    const kind = NODE_KINDS.find((k) => k === n.kind);
    if (!kind) return null;
    const config = readConfig(kind, n.config);
    if (!config) return null;
    kinds.set(n.id, kind);
    nodes.push({ id: n.id, kind, x: clamp(n.x, LIMITS.width), y: clamp(n.y, LIMITS.height), config } as GraphNode);
  }
  const edges: Edge[] = [];
  const taken = new Set<string>();
  for (const e of raw.edges) {
    if (!isObject(e) || typeof e.from !== "string" || typeof e.to !== "string") return null;
    const from = kinds.get(e.from);
    const to = kinds.get(e.to);
    if (!from || !to) return null;
    const port = portsOf(from).find((p) => p === e.port);
    // One arrow per way out, none into the trigger, none from a node to itself.
    if (!port || to === "trigger" || e.from === e.to || taken.has(`${e.from}:${port}`)) return null;
    taken.add(`${e.from}:${port}`);
    edges.push({ from: e.from, port, to: e.to });
  }
  return { nodes, edges };
}

/** The node an arrow from `from`'s `port` leads to, or null when that way out is open (the run ends there). */
export const nextOf = (graph: Graph, from: string, port: Port): string | null => graph.edges.find((e) => e.from === from && e.port === port)?.to ?? null;

export const triggerOf = (graph: Graph): TriggerNode | null => {
  const triggers = graph.nodes.filter((n): n is TriggerNode => n.kind === "trigger");
  return triggers.length === 1 ? triggers[0]! : null;
};

/** How long a wait node holds a run, in milliseconds. */
export const waitMs = (config: WaitConfig): number => config.amount * WAIT_UNITS[config.unit];

/** The tags a text uses that this file doesn't know. */
export function unknownTags(s: string): string[] {
  const found = new Set<string>();
  for (const m of s.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)) if (!Object.hasOwn(MERGE_TAGS, m[1]!)) found.add(m[1]!);
  return [...found];
}

/** Fills a text's `{{tags}}` from `values`; an unknown tag is left as written (a graph with one can't be switched on). */
export const fillTags = (s: string, values: Record<MergeTag, string>): string =>
  s.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (whole, tag: string) => (Object.hasOwn(MERGE_TAGS, tag) ? values[tag as MergeTag] : whole));

/** A reason a graph can't be switched on, about one node (`node`) or the whole graph. */
export type Problem = { node: string | null; message: string };

/**
 * Everything that keeps a graph from being switched on, in reading order. Checks: exactly one trigger; every node
 * reached from it; no loop; every email has a subject and a body with only known tags; every reply has its words;
 * every wait within its limits; every condition's value fits its field (`neighborhoods`: the slugs that exist, when
 * the caller knows them); a step that fits the trigger (email.received uses replies, a wait for a reply and the
 * sender's address; member triggers use emails, waits and questions about her); and at least one email or reply,
 * since an automation that sends nothing does nothing.
 */
export function problems(graph: Graph, neighborhoods?: readonly string[]): Problem[] {
  const out: Problem[] = [];
  const triggers = graph.nodes.filter((n) => n.kind === "trigger");
  if (triggers.length !== 1) out.push({ node: null, message: triggers.length ? "An automation has one trigger. Remove the others." : "Add a trigger: what starts this automation." });
  const start = triggers[0];
  const fromEmail = start?.config.trigger === "email.received";
  const seen = new Set<string>();
  if (start) {
    const queue = [start.id];
    while (queue.length) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const e of graph.edges) if (e.from === id) queue.push(e.to);
    }
  }
  // A loop: depth-first from every node, an arrow back to one still being walked.
  const state = new Map<string, 1 | 2>();
  const loops = (id: string): boolean => {
    if (state.get(id) === 2) return false;
    if (state.get(id) === 1) return true;
    state.set(id, 1);
    const found = graph.edges.some((e) => e.from === id && loops(e.to));
    state.set(id, 2);
    return found;
  };
  if (graph.nodes.some((n) => loops(n.id))) out.push({ node: null, message: "The arrows make a loop. A run has to end somewhere." });
  if (!graph.nodes.some((n) => n.kind === "email" || n.kind === "reply")) out.push({ node: null, message: "Add at least one email." });
  for (const n of graph.nodes) {
    if (start && !seen.has(n.id)) out.push({ node: n.id, message: "Nothing leads to this step. Join it to the others or remove it." });
    if (n.kind === "email") {
      if (fromEmail) out.push({ node: n.id, message: "When an email arrives, use “Reply to the email” instead of “Send an email”." });
      if (!n.config.subject.trim()) out.push({ node: n.id, message: "This email needs a subject." });
      if (!n.config.body.trim()) out.push({ node: n.id, message: "This email needs its words." });
      const unknown = [...unknownTags(n.config.subject), ...unknownTags(n.config.body)];
      if (unknown.length) out.push({ node: n.id, message: `This email uses a tag that doesn’t exist: {{${unknown[0]}}}.` });
    } else if (n.kind === "reply") {
      if (start && !fromEmail) out.push({ node: n.id, message: "A reply only works when a new email arrives. Use “Send an email” instead." });
      if (!n.config.body.trim()) out.push({ node: n.id, message: "This reply needs its words." });
    } else if (n.kind === "wait") {
      const ms = waitMs(n.config);
      if (!Number.isInteger(n.config.amount) || ms < LIMITS.waitMinMs || ms > LIMITS.waitMaxMs) out.push({ node: n.id, message: "A wait is between 1 minute and 90 days." });
    } else if (n.kind === "wait_reply") {
      if (start && !fromEmail) out.push({ node: n.id, message: "Waiting for a reply only works when a new email arrives." });
      const ms = waitMs(n.config);
      if (!Number.isInteger(n.config.amount) || ms < LIMITS.waitMinMs || ms > LIMITS.waitMaxMs) out.push({ node: n.id, message: "A wait for a reply is between 1 minute and 90 days." });
    } else if (n.kind === "condition") {
      const wants = CONDITION_FIELDS[n.config.field].value;
      if (n.config.field === "sender_email") {
        if (start && !fromEmail) out.push({ node: n.id, message: "Asking about the sender’s address only works when a new email arrives." });
        if (!n.config.value.trim()) out.push({ node: n.id, message: "Say what their email address should contain." });
      } else {
        if (fromEmail) out.push({ node: n.id, message: "When an email arrives, ask about the sender’s address instead." });
        if (wants === "number" && !/^[1-9]\d{0,3}$/.test(n.config.value)) out.push({ node: n.id, message: "Give a whole number of days, 1 or more." });
        if (wants === "neighborhood" && (!n.config.value || (neighborhoods && !neighborhoods.includes(n.config.value)))) out.push({ node: n.id, message: "Choose a neighborhood." });
      }
    }
  }
  return out;
}
