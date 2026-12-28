// Server-only: the admin's email automations (/admin/automations; docs/agents/admin.md, "Email automations"; migration
// 0077). Every function is an admin's (requireAdmin). A graph comes in only through parseGraph; it may be saved with
// problems while it is a draft or off, and is switched on only without any. New automations are drafts, so nothing is
// sent until an admin switches one on. Every write is one audit_log row in its own transaction (ids and short facts,
// never an email's words). Members are named, never addressed: no function here answers an address.
import { randomUUID } from "node:crypto";
import { logAudit } from "@/server/audit-log";
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { appUrl } from "@/server/config";
import { AccessError, requireAdmin } from "@/server/guard";
import { emailHtml } from "@/server/email-layout";
import { HOODS } from "@/server/email-hoods";
import { notify } from "@/server/notify";
import { retireEmails } from "@/server/outbox";
import { HttpError, rateLimit } from "@/server/request";
import { bad, isObject, str } from "@/server/validate";
import { matchesSearch } from "@/features/admin/format";
import { SAMPLE, says } from "./story";
import { conOf } from "@/features/directory/people";
import { isArtKey } from "./art";
import { automationEmail, enroll, eventTopicOf, MANUAL_SUBJECT, tagValues, topicOf, wakeAfterCommit } from "./engine.server";
import { LIMITS, emptyGraph, isTriggerKind, parseGraph, problems, triggerOf, unknownTags, type Graph, type Problem, type TriggerKind } from "./graph";
import type { Automation, AutomationOptions, AutomationRun, AutomationStatus, AutomationSummary, MemberChoice, RunsPage, RunStatus } from "./types";

/** Runs a page of the People tab holds; members an enrolment may add at once; names a search answers. */
export const RUNS_PAGE = 25;
export const ENROLL_MAX = 50;
export const CHOICES_MAX = 20;
/** Test emails one admin may send herself in ten minutes. */
export const TESTS_PER_10_MIN = 10;
const tests = rateLimit(TESTS_PER_10_MIN, 10 * 60_000);

/** The 409 for a save made on a version another save has since moved on from: nothing is written over it. */
/** Switching on a version that is no longer the saved one: the admin confirmed something else. */
export const SWITCHED_CHANGED = "Someone saved this automation since you looked at it, so it wasn’t switched on. Reload the page, check the steps, then switch it on.";
export const NOW_ON = "This automation has been switched on since you opened it, so your changes weren’t saved: they would have gone live at once. The page now shows it as on. Save again if that is what you want.";
export const AUTOMATION_CHANGED = "Someone saved this automation since you opened it, so your changes weren’t saved over theirs. Copy anything you want to keep, then reload the page to see the saved version.";

/** The 409 for switching on (or saving a live automation into) a graph with problems. */
export const HAS_PROBLEMS = "This automation has steps to fix first; the builder marks each one. Nothing was switched on or saved.";

type Row = { id: string; name: string; status: AutomationStatus; trigger_kind: TriggerKind | null; graph: string; version: number; updated_at: number };

const noSuch = () => new AccessError("That automation isn’t here. It may have been deleted.", 404);
const idOf = (input: unknown, key = "id") => str(isObject(input) ? input[key] : undefined, "automation", 64);

function nameOf(input: unknown): string {
  const name = typeof input === "string" ? input.trim() : "";
  if (!name || [...name].length > LIMITS.name) throw bad("name");
  return name;
}

/** The graph from a request: only what parseGraph reads, or a 400. */
function graphFrom(input: unknown): Graph {
  const graph = parseGraph(input);
  if (!graph) throw bad("graph");
  return graph;
}

/** The longest graph the database keeps (0077's check on automations.graph and automation_versions.graph). */
export const GRAPH_MAX_JSON = 400_000;

/** The graph as stored, or a 400 before anything is written when it is longer than the database keeps. */
function jsonOf(graph: Graph): string {
  const json = JSON.stringify(graph);
  if (json.length > GRAPH_MAX_JSON) throw new AccessError("This automation is too long to save. Shorten its emails or take out some steps; nothing was saved.", 400, "TOO_LARGE");
  return json;
}

function readGraph(json: string): Graph {
  try {
    return parseGraph(JSON.parse(json)) ?? emptyGraph();
  } catch {
    return emptyGraph();
  }
}

const rowOf = (db: DB, id: string) => db.prepare("select id, name, status, trigger_kind, graph, version, updated_at from automations where id = ?").get(id) as Row | undefined;
const triggerKind = (graph: Graph): TriggerKind | null => triggerOf(graph)?.config.trigger ?? null;

/** The neighborhoods a condition may name: the active ones, by slug. */
const neighborhoods = (db: DB) => db.prepare("select slug as value, name as label from neighborhoods where active = 1 order by sort_order, name").all() as { value: string; label: string }[];
const problemsOf = (db: DB, graph: Graph): Problem[] => problems(graph, neighborhoods(db).map((n) => n.value));

const COUNTS = `
  (select count(*) from automation_runs r where r.automation_id = a.id and r.status = 'waiting') as active,
  (select count(*) from automation_runs r where r.automation_id = a.id and r.status = 'done') as finished,
  (select count(*) from automation_steps s join automation_runs r on r.id = s.run_id where r.automation_id = a.id and s.outcome = 'sent') as emails`;
type Counted = Row & { active: number; finished: number; emails: number };

const summaryOf = (r: Counted): AutomationSummary => ({
  id: r.id, name: r.name, status: r.status, trigger: isTriggerKind(r.trigger_kind) ? r.trigger_kind : null,
  active: Number(r.active), finished: Number(r.finished), emails: Number(r.emails), updatedAt: Number(r.updated_at),
});

function automationOf(db: DB, id: string): Automation {
  const r = db.prepare(`select a.*, ${COUNTS} from automations a where a.id = ?`).get(id) as Counted | undefined;
  if (!r) throw noSuch();
  const graph = readGraph(r.graph);
  return { ...summaryOf(r), graph, version: Number(r.version), problems: problemsOf(db, graph) };
}

/** Every automation, newest change first, with its counts. */
export function listAutomations({ db, actor }: Ctx): AutomationSummary[] {
  requireAdmin(db, actor);
  return (db.prepare(`select a.*, ${COUNTS} from automations a order by a.updated_at desc, a.id`).all() as Counted[]).map(summaryOf);
}

/** One automation with its graph and what keeps it from being switched on. 404 when there is none. */
export function getAutomation({ db, actor }: Ctx, input: unknown): Automation {
  requireAdmin(db, actor);
  return automationOf(db, idOf(input));
}

/** What the builder's pickers offer: the active neighborhoods a condition can name. */
export function automationOptions({ db, actor }: Ctx): AutomationOptions {
  requireAdmin(db, actor);
  return { neighborhoods: neighborhoods(db) };
}

/** Writes a new draft automation at version 1, in the caller's transaction. */
function insert(db: DB, name: string, graph: Graph, by: string, now: number): string {
  const id = randomUUID();
  const json = jsonOf(graph);
  db.prepare("insert into automations (id, name, status, trigger_kind, graph, version, created_by, created_at, updated_at) values (?, ?, 'draft', ?, ?, 1, ?, ?, ?)")
    .run(id, name, triggerKind(graph), json, by, now, now);
  db.prepare("insert into automation_versions (automation_id, version, graph, created_at) values (?, 1, ?, ?)").run(id, json, now);
  return id;
}

/**
 * A new draft: with only its trigger (the builder's New automation), or with the `graph` it is sent (Eve's, drawn in
 * words), which may have problems like any draft. Answers its id.
 */
export function createAutomation({ db, actor }: Ctx, input: unknown): { id: string } {
  const me = requireAdmin(db, actor);
  const name = nameOf(isObject(input) ? input.name : undefined);
  const graph = isObject(input) && input.graph !== undefined ? graphFrom(input.graph) : emptyGraph();
  return tx(db, () => {
    const id = insert(db, name, graph, me.id, Date.now());
    logAudit(db, { actor: me.id, kind: "automation.created", subject: { type: "automation", id }, detail: { name } });
    return { id };
  });
}

/**
 * Saves the name and the graph as drawn, as the next version (a run keeps the version it started on). Problems are
 * allowed while it is a draft or off; a live automation is saved only without any (409), so what members are sent is
 * never a half-drawn graph. `version` is the one the draft was read at: when another save has moved it on since, the
 * answer is 409 AUTOMATION_CHANGED and nothing is written (the forms' rule, saveAdminForm). `was` is the status the page
 * showed: one switched on since is refused too, since the save would go live at once. Answers the automation as saved.
 */
export function saveAutomation({ db, actor }: Ctx, input: unknown): Automation {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("automation");
  const id = idOf(input);
  const name = nameOf(input.name);
  const expected = input.version;
  if (typeof expected !== "number" || !Number.isInteger(expected) || expected < 1) throw bad("version");
  const graph = graphFrom(input.graph);
  const json = jsonOf(graph);
  tx(db, () => {
    const row = rowOf(db, id);
    if (!row) throw noSuch();
    // Read and compared inside the write's transaction: two tabs saving from one version can't both win.
    if (row.version !== expected) throw new AccessError(AUTOMATION_CHANGED, 409, "AUTOMATION_CHANGED");
    if (row.status === "on" && input.was !== undefined && input.was !== "on") throw new AccessError(NOW_ON, 409, "AUTOMATION_CHANGED");
    const found = problemsOf(db, graph);
    if (row.status === "on" && found.length) throw new AccessError(HAS_PROBLEMS, 409, "HAS_PROBLEMS");
    const now = Date.now();
    const version = row.version + 1;
    db.prepare("update automations set name = ?, graph = ?, trigger_kind = ?, version = ?, updated_at = ? where id = ?").run(name, json, triggerKind(graph), version, now, id);
    db.prepare("insert into automation_versions (automation_id, version, graph, created_at) values (?, ?, ?, ?)").run(id, version, json, now);
    logAudit(db, { actor: me.id, kind: "automation.saved", subject: { type: "automation", id }, detail: { name, version, problems: found.length } });
  });
  return automationOf(db, id);
}

/**
 * Switches it on (409 while its saved graph has problems) or off. A draft switched off stays a draft. Answers the
 * automation. Off holds its runs where they are; switching back on moves each waiting run's due time on by as long as
 * it was off (`switched_off_at`), so a wait keeps its length and the emails due while it was off are not all sent at
 * once on the next tick.
 */
export function setAutomationStatus({ db, actor }: Ctx, input: unknown): Automation {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || typeof input.on !== "boolean") throw bad("automation");
  const id = idOf(input);
  const on = input.on;
  // The version the admin was shown when she said yes; switching on anything else is refused (409), off is always safe.
  const expected = input.version;
  if (expected !== undefined && (typeof expected !== "number" || !Number.isInteger(expected))) throw bad("automation");
  tx(db, () => {
    const row = rowOf(db, id);
    if (!row) throw noSuch();
    if (on) {
      if (row.status === "on") return;
      if (expected !== undefined && row.version !== expected) throw new AccessError(SWITCHED_CHANGED, 409, "AUTOMATION_CHANGED");
      if (problemsOf(db, readGraph(row.graph)).length) throw new AccessError(HAS_PROBLEMS, 409, "HAS_PROBLEMS");
    } else if (row.status !== "on") return;
    const now = Date.now();
    const off = db.prepare("select switched_off_at from automations where id = ?").get(id) as { switched_off_at: number | null };
    if (on && off.switched_off_at !== null) {
      db.prepare("update automation_runs set due_at = due_at + ?, updated_at = ? where automation_id = ? and status = 'waiting'")
        .run(Math.max(0, now - off.switched_off_at), now, id);
    }
    db.prepare("update automations set status = ?, switched_off_at = ?, switched_on_at = coalesce(?, switched_on_at), updated_at = ? where id = ?")
      .run(on ? "on" : "off", on ? null : now, on ? now : null, now, id);
    logAudit(db, { actor: me.id, kind: on ? "automation.switched_on" : "automation.switched_off", subject: { type: "automation", id }, detail: { name: row.name, version: row.version } });
  });
  return automationOf(db, id);
}

/** A copy as a new draft named "<name> (copy)", without its runs. Answers the copy's id. */
export function duplicateAutomation({ db, actor }: Ctx, input: unknown): { id: string } {
  const me = requireAdmin(db, actor);
  const from = idOf(input);
  return tx(db, () => {
    const row = rowOf(db, from);
    if (!row) throw noSuch();
    const name = [...`${row.name} (copy)`].slice(0, LIMITS.name).join("").trim();
    const id = insert(db, name, readGraph(row.graph), me.id, Date.now());
    logAudit(db, { actor: me.id, kind: "automation.duplicated", subject: { type: "automation", id }, detail: { name, from } });
    return { id };
  });
}

/** Deletes it with its runs and their steps; its mail still waiting in the outbox (or a summary) is taken back. */
export function deleteAutomation({ db, actor }: Ctx, input: unknown): { id: string } {
  const me = requireAdmin(db, actor);
  const id = idOf(input);
  return tx(db, () => {
    const row = rowOf(db, id);
    if (!row) throw noSuch();
    const runs = (db.prepare("select count(*) as n from automation_runs where automation_id = ?").get(id) as { n: number }).n;
    // Its mail under its own topic, and each event's (an event.going run's email carries the event: eventTopicOf).
    const events = db.prepare("select distinct subject_ref as uid from automation_runs where automation_id = ? and trigger_kind = 'event.going'").all(id) as { uid: string }[];
    const retired = events.reduce((n, { uid }) => n + retireEmails(db, eventTopicOf(id, uid)), retireEmails(db, topicOf(id)));
    db.prepare("delete from automations where id = ?").run(id);
    logAudit(db, { actor: me.id, kind: "automation.deleted", subject: { type: "automation", id }, detail: { name: row.name, runs, retired } });
    return { id };
  });
}

type RunRow = { id: string; version: number; user_id: string | null; member: string; status: RunStatus; node_id: string | null; due_at: number | null; started_at: number };

/**
 * Its runs, newest first, RUNS_PAGE a page (`page` from 1), each with its steps. A member is her name, never her
 * address; an email.received run is the sender's address, which is who the run is for.
 */
export function automationRuns({ db, actor }: Ctx, input: unknown): RunsPage {
  requireAdmin(db, actor);
  const id = idOf(input);
  const asked = isObject(input) ? input.page : undefined;
  if (asked !== undefined && (!Number.isSafeInteger(asked) || (asked as number) < 1)) throw bad("page");
  const page = (asked as number | undefined) ?? 1;
  if (!rowOf(db, id)) throw noSuch();
  const total = (db.prepare("select count(*) as n from automation_runs where automation_id = ?").get(id) as { n: number }).n;
  const rows = db.prepare(
    `select r.id, r.version, r.user_id, coalesce(nullif(trim(p.full_name), ''), u.name, r.email, '') as member, r.status, r.node_id, r.due_at, r.started_at
     from automation_runs r left join "user" u on u.id = r.user_id left join profiles p on p.id = r.user_id
     where r.automation_id = ? order by r.started_at desc, r.id limit ? offset ?`,
  ).all(id, RUNS_PAGE, (page - 1) * RUNS_PAGE) as RunRow[];
  const steps = new Map<string, Omit<AutomationRun["steps"][number], "says">[]>();
  if (rows.length) {
    const list = db.prepare(`select run_id, node_id, outcome, at from automation_steps where run_id in (select value from json_each(?)) order by id`)
      .all(JSON.stringify(rows.map((r) => r.id))) as { run_id: string; node_id: string; outcome: string; at: number }[];
    for (const s of list) steps.set(s.run_id, [...(steps.get(s.run_id) ?? []), { node: s.node_id, outcome: s.outcome, at: Number(s.at) }]);
  }
  // Each run is told in the words of the version it started on: a later save can give a removed step's id to a new one.
  const hoods = neighborhoods(db);
  const graphs = new Map((db.prepare("select version, graph from automation_versions where automation_id = ? and version in (select value from json_each(?))")
    .all(id, JSON.stringify([...new Set(rows.map((r) => r.version))])) as { version: number; graph: string }[]).map((v) => [v.version, readGraph(v.graph)]));
  const words = (version: number, nodeId: string | null) => {
    const node = graphs.get(version)?.nodes.find((n) => n.id === nodeId);
    return node ? says(node, hoods) : null;
  };
  return {
    total: Number(total),
    runs: rows.map((r) => ({
      id: r.id, member: r.member, memberId: r.user_id ?? "", status: r.status, node: r.node_id, says: words(r.version, r.node_id),
      dueAt: r.due_at === null ? null : Number(r.due_at), startedAt: Number(r.started_at),
      steps: (steps.get(r.id) ?? []).map((s) => ({ ...s, says: words(r.version, s.node) })),
    })),
  };
}

/** Stops one waiting run where it stands (409 for a run that already ended). */
export function stopRun({ db, actor }: Ctx, input: unknown): { id: string } {
  const me = requireAdmin(db, actor);
  const runId = idOf(input, "runId");
  return tx(db, () => {
    const run = db.prepare("select r.id, r.automation_id, r.user_id, r.status, r.node_id, a.name from automation_runs r join automations a on a.id = r.automation_id where r.id = ?")
      .get(runId) as { id: string; automation_id: string; user_id: string | null; status: RunStatus; node_id: string | null; name: string } | undefined;
    if (!run) throw new AccessError("That run isn’t here.", 404);
    if (run.status !== "waiting") throw new AccessError("That run has already ended. Nothing was changed.", 409, "NOT_WAITING");
    const now = Date.now();
    if (run.node_id) db.prepare("insert into automation_steps (run_id, node_id, outcome, at) values (?, ?, 'stopped', ?)").run(run.id, run.node_id, now);
    db.prepare("update automation_runs set status = 'stopped', node_id = null, due_at = null, arrived = 0, updated_at = ? where id = ?").run(now, run.id);
    logAudit(db, {
      actor: me.id, kind: "automation.run_stopped",
      ...(run.user_id ? { subject: { type: "member", id: run.user_id } } : { subject: { type: "automation_run", id: run.id } }),
      detail: { automation: run.automation_id, run: run.id, name: run.name },
    });
    return { id: run.id };
  });
}

/** Approved members by name, for adding to a manual automation: at most CHOICES_MAX, none without 2+ letters to look for. */
export function memberChoices({ db, actor }: Ctx, input: unknown): MemberChoice[] {
  requireAdmin(db, actor);
  const q = str(isObject(input) ? input.q : undefined, "search", 200).trim();
  if ((q.match(/\p{L}/gu) ?? []).length < 2) return [];
  // Every approved member is read and matched as the admin's other searches are: accents, apostrophes and word order aside.
  return (db.prepare(
    `select p.id, coalesce(nullif(trim(p.full_name), ''), u.name, '') as name from profiles p join "user" u on u.id = p.id
     where p.status = 'approved' order by name collate nocase, p.id`,
  ).all() as MemberChoice[]).filter((m) => matchesSearch(q, [m.name])).slice(0, CHOICES_MAX);
}

/**
 * Starts a run for each of these members (a manual automation that is on; at most ENROLL_MAX). Only approved members
 * start, each once per automation ever (MANUAL_SUBJECT): anyone else, or one who already had a run, is passed by.
 * Answers how many started.
 */
export function enrollMembers({ db, actor }: Ctx, input: unknown): { started: number } {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || !Array.isArray(input.memberIds) || input.memberIds.length > ENROLL_MAX) throw bad("members");
  const id = idOf(input);
  const members = [...new Set(input.memberIds.map((m) => str(m, "member", 64)))];
  return tx(db, () => {
    const row = rowOf(db, id);
    if (!row) throw noSuch();
    if (row.status !== "on") throw new AccessError("Switch this automation on before adding members to it. Nobody was added.", 409, "NOT_ON");
    if (row.trigger_kind !== "manual") throw new AccessError("Only an automation whose trigger is “An admin adds her” takes members by hand. Nobody was added.", 409, "NOT_MANUAL");
    const now = Date.now();
    let started = 0;
    for (const member of members) {
      if (!db.prepare("select 1 from profiles where id = ? and status = 'approved'").get(member)) continue;
      if (enroll(db, row, member, MANUAL_SUBJECT, now)) started += 1;
    }
    logAudit(db, { actor: me.id, kind: "automation.members_added", subject: { type: "automation", id }, detail: { name: row.name, asked: members.length, started } });
    // Their first step (often an email) goes now, not at the next tick: the worker looks once this commits.
    if (started) wakeAfterCommit(db);
    return { started };
  });
}

/** The words an empty subject or body shows in the builder's preview, as the design's blank emails do. */
export const PREVIEW_HEADLINE = "[Your headline]";
export const PREVIEW_BODY = "Hi {{first_name}},\n\n[Your message]";

/**
 * The email as drawn (saved or not) in the mail's own designed layout, as one made-up member would read it, for the
 * builder's preview: the same `emailHtml` a sent one goes through, so what she sees while she writes is what is sent.
 * The reader's constellation is the one asked for (`hood`: one of the five, none for a reader with no single one).
 * Empty fields show the design's placeholder lines. Answers the HTML only; nothing is sent or kept.
 */
export function previewAutomationEmail({ db, actor }: Ctx, input: unknown): { html: string } {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("email");
  const subject = str(input.subject, "subject", LIMITS.subject);
  const body = str(input.body, "words", LIMITS.body);
  if (unknownTags(subject).length || unknownTags(body).length) throw new AccessError("This email uses a tag that doesn’t exist.", 400, "UNKNOWN_TAG");
  const hood = typeof input.hood === "string" && Object.hasOwn(HOODS, input.hood) ? (input.hood as keyof typeof HOODS) : undefined;
  const mail = automationEmail({ subject: subject.trim() ? subject : PREVIEW_HEADLINE, body: body.trim() ? body : PREVIEW_BODY }, tagValues(SAMPLE.name));
  const base = appUrl();
  // The two lines every optional mail ends with, as a sample: nothing here is her own token.
  const footer = `To stop emails like this (Community), turn them off in one click: ${base}/unsubscribe#t=preview\nChoose what we email you: ${base}/account/notifications`;
  const to = (db.prepare(`select email from "user" where id = ?`).get(me.id) as { email: string } | undefined)?.email ?? "you@example.com";
  const look = { kind: "automation.email" as const, automation: true as const, ...(hood ? { hood } : {}), ...(isArtKey(input.art) ? { art: input.art } : {}) };
  // The pictures are asked of the page's own address, whatever name the admin reached the site by: the page's policy lets an image come only from its own origin.
  return { html: emailHtml({ to, subject: mail.subject, text: `${mail.text}\n${footer}\n`, look }).replaceAll(`${base}/email/`, "/email/") };
}

/**
 * Sends one email as drawn (saved or not) to the signed-in admin herself, its tags filled with her own details, through
 * notify() like a run's (so with her Community unsubscribe, and refused with 409 while her own Community email is off).
 * TESTS_PER_10_MIN per admin.
 */
export function sendTestEmail({ db, actor }: Ctx, input: unknown): { sent: true } {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("email");
  const subject = str(input.subject, "subject", LIMITS.subject);
  const body = str(input.body, "words", LIMITS.body);
  if (!subject.trim()) throw new AccessError("Give the email a subject before sending a test.", 400, "NO_SUBJECT");
  if (!body.trim()) throw new AccessError("Write the email’s words before sending a test.", 400, "NO_BODY");
  const unknown = [...unknownTags(subject), ...unknownTags(body)];
  if (unknown.length) throw new AccessError(`This email uses a tag that doesn’t exist: {{${unknown[0]}}}.`, 400, "UNKNOWN_TAG");
  if (!tests(me.id)) throw new HttpError("That’s a lot of test emails in a short time. Please try again in a few minutes.", 429);
  tx(db, () => {
    const who = db.prepare(`select u.email, coalesce(nullif(trim(p.full_name), ''), u.name, '') as name from "user" u left join profiles p on p.id = u.id where u.id = ?`)
      .get(me.id) as { email: string; name: string } | undefined;
    if (!who) throw new AccessError("Please sign in.", 401);
    const mail = automationEmail({ subject, body }, tagValues(who.name));
    const hoodName = (db.prepare("select neighborhood from profiles where id = ?").get(me.id) as { neighborhood: string | null } | undefined)?.neighborhood;
    const hood = hoodName ? conOf(hoodName) : undefined;
    if (!notify(db, { kind: "automation.email", to: who.email, userId: me.id, ...mail, ...(hood ? { hood } : {}), ...(isArtKey(input.art) ? { art: input.art } : {}), topic: `automation-test:${me.id}` })) {
      throw new AccessError("Your own Community email is off on Account → Notifications, so a test can’t reach you. Nothing was sent.", 409, "EMAIL_OFF");
    }
    logAudit(db, { actor: me.id, kind: "automation.test_sent", subject: { type: "member", id: me.id } });
  });
  return { sent: true };
}
