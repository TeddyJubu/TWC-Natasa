// Server-only: the email automations' engine (docs/agents/admin.md, "Email automations"; migration 0077). A trigger
// enrolls one approved member in every automation that is on with it (`startRuns`, from the trigger's own transaction);
// the worker (`startAutomations`, from src/server.ts, about once a minute) walks each due run through the version it
// started on (`advanceRuns`): an email goes through notify() (kind `automation.email`, outbox topic
// `automation:<id>`), a wait holds the run, a condition reads her profile and follows yes or no, and an open way out
// ends it. Each run's advance is its own transaction; a step that throws fails that run alone.
import { randomUUID } from "node:crypto";
import { afterCommit, tx, type DB } from "@/server/db";
import { appUrl } from "@/server/email";
import { firstName, notify, oneLine } from "@/server/notify";
import { retireEmails } from "@/server/outbox";
import {
  LIMITS, fillTags, nextOf, parseGraph, triggerOf, waitMs, type ConditionConfig, type EmailConfig, type Graph, type MergeTag, type TriggerKind,
} from "./graph";

/** How often the worker looks, and how many due runs one look advances at most. */
export const TICK_MS = 60_000;
export const BATCH = 100;
/** The most nodes one advance walks: more than any graph holds, so a loop the checks missed still ends. */
export const MAX_HOPS = LIMITS.nodes + 1;
/** What a manual enrolment is for: once per member and automation (to send again, duplicate the automation). */
export const MANUAL_SUBJECT = "manual";
/** What a member.approved run is for: once per member and automation, whatever her later decisions. */
export const APPROVED_SUBJECT = "approved";

/** The outbox topic of an automation's mail, so deleting it takes back what it queued and hasn't sent. */
export const topicOf = (automationId: string) => `automation:${automationId}`;
/**
 * The outbox topic of an event.going run's email: its automation and the event, so a cancel or her Can't go takes back
 * exactly that event's mail (retireEmails matches a topic exactly), and deleting the automation takes back each event's.
 */
export const eventTopicOf = (automationId: string, eventUid: string) => `automation:${automationId}:event:${eventUid}`;

export type Outcome = "started" | "sent" | "skipped" | "waited" | "yes" | "no" | "done" | "stopped" | "failed";

/** The values an email's `{{tags}}` take for one person, from her name: links are absolute addresses at APP_URL. */
export function tagValues(name: string): Record<MergeTag, string> {
  const base = appUrl();
  return {
    first_name: firstName(name),
    name: oneLine(name) || "there",
    account_link: `${base}/account`,
    events_link: `${base}/events`,
    directory_link: `${base}/directory`,
  };
}

/** An email node's mail for one person: its subject on one line, its words as written with the tags filled. */
export function automationEmail(config: EmailConfig, values: Record<MergeTag, string>): { subject: string; text: string } {
  return { subject: oneLine(fillTags(config.subject, values)).slice(0, 300), text: `${fillTags(config.body, values).replace(/\s+$/, "")}\n` };
}

const approved = (db: DB, userId: string) => !!db.prepare("select 1 from profiles where id = ? and status = 'approved'").get(userId);

function step(db: DB, runId: string, nodeId: string, outcome: Outcome, at: number) {
  db.prepare("insert into automation_steps (run_id, node_id, outcome, at) values (?, ?, ?, ?)").run(runId, nodeId, outcome, at);
}

/** A stored graph read back; null when it no longer reads (never expected: every save parses it first). */
function readGraph(json: string): Graph | null {
  try {
    return parseGraph(JSON.parse(json));
  } catch {
    return null;
  }
}

/**
 * Enrolls one member in one automation at its current version, for `subject`, inside the caller's transaction: true
 * when a run started, false when she already has one for that subject (the unique index) or the graph has no trigger.
 * The caller has checked that the automation is on and that she is approved. Throws what the database throws.
 */
export function enroll(db: DB, automation: { id: string; version: number; graph: string }, userId: string, subject: string, now: number): boolean {
  const start = readGraph(automation.graph);
  const trigger = start && triggerOf(start);
  if (!trigger) return false;
  const id = randomUUID();
  const added = db.prepare(
    `insert into automation_runs (id, automation_id, version, user_id, trigger_kind, subject_ref, node_id, status, due_at, started_at, updated_at)
     values (?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?) on conflict (automation_id, user_id, subject_ref) do nothing`,
  ).run(id, automation.id, automation.version, userId, trigger.config.trigger, subject.slice(0, 200), trigger.id, now, now, now).changes > 0;
  if (added) step(db, id, trigger.id, "started", now);
  return added;
}

/** After the transaction this runs in commits (or at once outside one): the worker looks now, not at its next tick. */
export const wakeAfterCommit = (db: DB) => afterCommit(db, wake);

/**
 * Starts a run for this member in every automation that is on with this trigger, inside the caller's transaction (it
 * joins one tx() holds open, or opens its own). Never undoes the caller's work: each automation's enrolment is its own
 * savepoint, so a broken one is rolled back to that point and logged while the approval or the RSVP that called it,
 * and the other automations, stand. Only an approved member is enrolled. Returns how many started.
 *
 * It throws only when the database itself has rolled back the caller's transaction (a severe SQLite error, such as a
 * full disk, ends the whole transaction, not just the statement): returning would let the caller's later writes run
 * outside any transaction, so the error goes on to the caller's tx(), which fails as it would have without this.
 *
 * `onBy` (ms) keeps to automations last switched on at or before that time: for a start that comes after the moment
 * she became a member (startIfNewlyApproved), only the automations that were on at that moment.
 */
export function startRuns(db: DB, trigger: Exclude<TriggerKind, "manual">, { userId, subject, onBy }: { userId: string; subject: string; onBy?: number }, now = Date.now()): number {
  const joined = db.isTransaction;
  try {
    return tx(db, () => {
      if (!approved(db, userId)) return 0;
      const automations = db.prepare(
        "select id, version, graph from automations where status = 'on' and trigger_kind = ? and (? is null or switched_on_at <= ?) order by created_at, id",
      ).all(trigger, onBy ?? null, onBy ?? null) as { id: string; version: number; graph: string }[];
      let started = 0;
      for (const automation of automations) {
        db.exec("savepoint automation_start");
        try {
          if (enroll(db, automation, userId, subject, now)) started += 1;
          db.exec("release automation_start");
        } catch (error) {
          // The savepoint went with the whole transaction: there is nothing left to roll back to, or to protect.
          if (!db.isTransaction) throw error;
          db.exec("rollback to automation_start");
          db.exec("release automation_start");
          console.error(`[automations] automation ${automation.id} not started: ${(error as Error | null)?.name ?? "error"}`);
        }
      }
      if (started) wakeAfterCommit(db);
      return started;
    });
  } catch (error) {
    if (joined && !db.isTransaction) throw error;
    console.error(`[automations] ${trigger} not started: ${(error as Error | null)?.name ?? "error"}`);
    return 0;
  }
}

/** How long after her approval a sign-in still counts as the one that made her a member (see startIfNewlyApproved). */
export const CLAIM_WINDOW_MS = 86_400_000;

/** Her profile's status now, for startIfNewlyApproved's before-and-after (auth.server.ts reads it before the claim). */
export const statusOf = (db: DB, userId: string): string | null =>
  (db.prepare("select status from profiles where id = ?").get(userId) as { status: string } | undefined)?.status ?? null;

/**
 * At sign-in (auth.server.ts, right after claimForAccount): starts the member.approved runs of a member whom an approved
 * application she claimed with her account has made one, which the database's sign-up triggers (0004) or the claim do
 * without passing reviewApplication. Only when an application of hers is approved and no imported record of the old
 * CRM is hers (an imported member has been one for years; signing up at last is no welcome), and only from the moment
 * she became one:
 * - `before` is her status before this sign-in's claim: if the claim itself approved her, that was the moment, and
 *   every automation on now starts, as reviewApplication would;
 * - if she was already approved (the triggers approve her at sign-up or at confirmation, before any of our code runs,
 *   and confirming signs her in), only within CLAIM_WINDOW_MS of her approval and only the automations already on
 *   when she was approved (`switched_on_at` ≤ `member_since`): one switched on later starts nothing for her, whenever
 *   she signs in.
 * Idempotent (the unique index), and never throws, as startRuns.
 */
export function startIfNewlyApproved(db: DB, userId: string, before: string | null, now = Date.now()): number {
  const p = db.prepare(
    `select p.member_since from profiles p where p.id = ? and p.status = 'approved'
       and exists (select 1 from applications a where a.user_id = p.id and a.status = 'approved')
       and not exists (select 1 from legacy_members l where l.user_id = p.id)`,
  ).get(userId) as { member_since: string | null } | undefined;
  if (!p) return 0;
  const start = (onBy?: number) => startRuns(db, "member.approved", { userId, subject: APPROVED_SUBJECT, onBy }, now);
  if (before !== "approved") return start();
  const since = p.member_since ? Date.parse(p.member_since) : Number.NaN;
  if (!Number.isFinite(since) || since < now - CLAIM_WINDOW_MS) return 0;
  return start(since);
}

/**
 * Stops the event.going runs for an event, inside the caller's transaction: hers alone when her answer stops being
 * Going (`userId`), everyone's when the event is cancelled. Each waiting run gets a `stopped` step where it stood, and
 * the mail any run for that event queued and the outbox hasn't sent yet (an hourly cap can hold one back), from a run
 * still waiting or one already done, is taken back: hers alone on a withdrawal, everyone's on a cancel. Other events'
 * and other automations' mail stays. Returns how many runs stopped.
 */
export function stopEventRuns(db: DB, eventUid: string, userId?: string, now = Date.now()): number {
  return tx(db, () => {
    const runs = db.prepare(
      `select id, node_id from automation_runs where trigger_kind = 'event.going' and subject_ref = ? and status = 'waiting' and (? is null or user_id = ?)`,
    ).all(eventUid, userId ?? null, userId ?? null) as { id: string; node_id: string }[];
    for (const run of runs) {
      step(db, run.id, run.node_id, "stopped", now);
      end(db, run.id, "stopped", now);
    }
    const automations = db.prepare(
      "select distinct automation_id as id from automation_runs where trigger_kind = 'event.going' and subject_ref = ? and (? is null or user_id = ?)",
    ).all(eventUid, userId ?? null, userId ?? null) as { id: string }[];
    const email = userId === undefined ? undefined
      : (db.prepare(`select email from "user" where id = ?`).get(userId) as { email: string } | undefined)?.email;
    if (userId === undefined || email !== undefined) {
      for (const { id } of automations) retireEmails(db, eventTopicOf(id, eventUid), email);
    }
    return runs.length;
  });
}

/** Whether her profile answers a condition yes, read from the database now. */
function answers(db: DB, userId: string, condition: ConditionConfig, now: number): boolean {
  const p = db.prepare("select avatar_path, directory_visible, neighborhood, member_since from profiles where id = ?").get(userId) as
    { avatar_path: string | null; directory_visible: number; neighborhood: string | null; member_since: string | null } | undefined;
  if (!p) return false;
  switch (condition.field) {
    case "has_photo": return !!p.avatar_path;
    case "directory_listed": return p.directory_visible === 1;
    case "neighborhood": {
      // Her profile keeps the neighborhood's name; a condition names its slug.
      const hood = db.prepare("select name from neighborhoods where slug = ?").get(condition.value) as { name: string } | undefined;
      return !!hood && p.neighborhood === hood.name;
    }
    case "member_days": {
      const since = p.member_since ? Date.parse(p.member_since) : Number.NaN;
      const days = Number(condition.value);
      return Number.isFinite(since) && Number.isFinite(days) && now - since >= days * 86_400_000;
    }
  }
}

/** Hands one email to notify() for her: true when it was queued, false when notify declined (her group turned off). */
function sendTo(db: DB, run: Run, config: EmailConfig, now: number): boolean {
  const who = db.prepare(`select u.email, coalesce(nullif(trim(p.full_name), ''), u.name, '') as name from "user" u join profiles p on p.id = u.id where u.id = ?`)
    .get(run.user_id) as { email: string; name: string } | undefined;
  if (!who) throw new Error("NoAccount");
  const mail = automationEmail(config, tagValues(who.name));
  // A version saved as a draft may hold an empty email; it is never sent as one.
  if (!mail.subject || !mail.text.trim()) throw new Error("BadEmail");
  return notify(db, { kind: "automation.email", to: who.email, userId: run.user_id, ...mail, topic: run.trigger_kind === "event.going" ? eventTopicOf(run.automation_id, run.subject_ref) : topicOf(run.automation_id) }, now);
}

/** The engine's own reasons a run fails: the only error messages it logs (a database's could name a value). */
const OWN_CODES = new Set(["GraphUnreadable", "TooManySteps", "NoSuchNode", "NoAccount", "BadEmail"]);

type Run = { id: string; automation_id: string; version: number; user_id: string; trigger_kind: TriggerKind; subject_ref: string; node_id: string; due_at: number };

/** The graph of each version a batch walks, read once. */
type Graphs = Map<string, Graph | null>;
function graphOf(db: DB, run: Run, graphs: Graphs): Graph | null {
  const key = `${run.automation_id}@${run.version}`;
  if (!graphs.has(key)) {
    const row = db.prepare("select graph from automation_versions where automation_id = ? and version = ?").get(run.automation_id, run.version) as { graph: string } | undefined;
    graphs.set(key, row ? readGraph(row.graph) : null);
  }
  return graphs.get(key) ?? null;
}

function end(db: DB, runId: string, status: "done" | "stopped" | "failed", now: number) {
  db.prepare("update automation_runs set status = ?, node_id = null, due_at = null, updated_at = ? where id = ? and status = 'waiting'").run(status, now, runId);
}

/**
 * Walks one due run from where it stands, in its own transaction, until it holds at a wait or ends. A run that comes
 * due at a wait has waited it out; the trigger moves on to its first step. A member no longer approved is stopped.
 */
function advance(db: DB, runId: string, now: number, graphs: Graphs): void {
  let at: string | null = null;
  try {
    tx(db, () => {
      const run = db.prepare(
        `select r.id, r.automation_id, r.version, r.user_id, r.trigger_kind, r.subject_ref, r.node_id, r.due_at from automation_runs r join automations a on a.id = r.automation_id
         where r.id = ? and r.status = 'waiting' and a.status = 'on' and r.due_at <= ?`,
      ).get(runId, now) as Run | undefined;
      if (!run) return;
      at = run.node_id;
      if (!approved(db, run.user_id)) {
        step(db, run.id, run.node_id, "stopped", now);
        end(db, run.id, "stopped", now);
        return;
      }
      const graph = graphOf(db, run, graphs);
      if (!graph) throw new Error("GraphUnreadable");
      let id = run.node_id;
      let arrived = false;
      for (let hop = 0; ; hop += 1) {
        if (hop > MAX_HOPS) throw new Error("TooManySteps");
        at = id;
        const node = graph.nodes.find((n) => n.id === id);
        if (!node) throw new Error("NoSuchNode");
        let next: string | null;
        if (node.kind === "wait") {
          if (arrived) {
            const ms = Math.min(LIMITS.waitMaxMs, Math.max(LIMITS.waitMinMs, waitMs(node.config)));
            db.prepare("update automation_runs set node_id = ?, due_at = ?, updated_at = ? where id = ?").run(id, now + ms, now, run.id);
            return;
          }
          step(db, run.id, id, "waited", now);
          next = nextOf(graph, id, "next");
        } else if (node.kind === "email") {
          step(db, run.id, id, sendTo(db, run, node.config, now) ? "sent" : "skipped", now);
          next = nextOf(graph, id, "next");
        } else if (node.kind === "condition") {
          const yes = answers(db, run.user_id, node.config, now);
          step(db, run.id, id, yes ? "yes" : "no", now);
          next = nextOf(graph, id, yes ? "yes" : "no");
        } else {
          next = nextOf(graph, id, "next");
        }
        if (next === null) {
          end(db, run.id, "done", now);
          return;
        }
        id = next;
        arrived = true;
      }
    });
  } catch (error) {
    // One line: the run and the node, never her address or the email's words. The walk's transaction is rolled back,
    // so nothing it queued goes; only the engine's own reasons (a node missing from its version, the hop limit, a step
    // it can't send) fail the run for good. Anything else (a busy or full database) leaves it waiting for the next tick.
    const message = (error as Error | null)?.message ?? "";
    const own = OWN_CODES.has(message);
    console.error(`[automations] run ${runId} ${own ? "failed" : "will be tried again"} at ${at ?? "?"}: ${own ? message : (error as Error | null)?.name ?? "error"}`);
    if (!own) return;
    try {
      tx(db, () => {
        if (db.prepare("select 1 from automation_runs where id = ? and status = 'waiting'").get(runId)) {
          if (at) step(db, runId, at, "failed", now);
          end(db, runId, "failed", now);
        }
      });
    } catch (again) {
      console.error(`[automations] run ${runId} not marked failed: ${(again as Error | null)?.name ?? "error"}`);
    }
  }
}

/**
 * Advances the due waiting runs of automations that are on, oldest due first, at most `limit` of them. An automation
 * that is off or a draft neither advances nor loses its runs: they keep their place. Returns how many were looked at.
 */
export function advanceRuns(db: DB, now = Date.now(), limit = BATCH): number {
  const due = db.prepare(
    `select r.id from automation_runs r join automations a on a.id = r.automation_id
     where r.status = 'waiting' and a.status = 'on' and r.due_at <= ? order by r.due_at, r.id limit ?`,
  ).all(now, limit) as { id: string }[];
  const graphs: Graphs = new Map();
  for (const { id } of due) advance(db, id, now, graphs);
  return due.length;
}

let worker: { db: DB; timer: ReturnType<typeof setInterval>; running: boolean } | null = null;

function tick() {
  const w = worker;
  if (!w || w.running) return;
  w.running = true;
  try {
    advanceRuns(w.db);
  } catch (error) {
    console.error(`[automations] tick failed: ${(error as Error | null)?.name ?? "error"}`);
  } finally {
    w.running = false;
  }
}

/** After a run starts: the worker looks at once instead of at its next tick. */
function wake() {
  if (worker) setTimeout(tick, 0).unref();
}

/** Starts the one worker of this process (src/server.ts), now and every TICK_MS; it never keeps the process alive. Twice does nothing. */
export function startAutomations(db: DB): void {
  if (worker) return;
  worker = { db, timer: setInterval(tick, TICK_MS), running: false };
  worker.timer.unref();
  tick();
}

/** For tests. */
export function stopAutomations(): void {
  if (worker) clearInterval(worker.timer);
  worker = null;
}
