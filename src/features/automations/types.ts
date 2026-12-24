// What the automation server functions (fns.ts) take and answer: the contract between the builder and the server.
// Types only.
import type { Graph, Problem, TriggerKind } from "./graph";

/** `draft`: never switched on. `on`: its trigger starts runs and its runs advance. `off`: neither; waiting runs keep their place. */
export type AutomationStatus = "draft" | "on" | "off";

export type AutomationSummary = {
  id: string;
  name: string;
  status: AutomationStatus;
  /** Null when the saved graph has no single trigger yet. */
  trigger: TriggerKind | null;
  /** Runs still in the graph (waiting on a wait, or due). */
  active: number;
  /** Runs that reached an end. */
  finished: number;
  /** Emails its runs have handed to the outbox. */
  emails: number;
  updatedAt: number;
};

export type Automation = AutomationSummary & {
  graph: Graph;
  /** The saved graph's version: every save adds one. A save names the version its draft was read at (409 when it has moved on). */
  version: number;
  /** What keeps the saved graph from being switched on; empty when it can be. */
  problems: Problem[];
};

/** `waiting`: holding at a wait or due to advance. `done`: reached an end. `stopped`: an admin stopped it, or she is no longer a member. `failed`: a step could not run. */
export type RunStatus = "waiting" | "done" | "stopped" | "failed";

export type RunStep = {
  node: string;
  /** The step in the words of the version she started on, or null when that version can't be read. */
  says: string | null;
  /**
   * What happened there, a short fixed word: "started" (at the trigger), "sent" (an email or reply went to the outbox),
   * "skipped" (her Community email is off), "waited" (a wait was over), "yes" / "no" (a condition's answer), "replied"
   * (they answered a wait for their reply), "no_reply" (that wait ran out), "stopped" (an admin stopped the run, or she
   * is no longer a member) or "failed" (the step could not run).
   */
  outcome: string;
  at: number;
};

export type AutomationRun = {
  id: string;
  /** Her name as the admin's member list shows it; never an address. */
  member: string;
  memberId: string;
  status: RunStatus;
  /** The node the run is at (its id in the version the run started on), or null once it ended. */
  node: string | null;
  /** That node in words, as a step's `says`. */
  says: string | null;
  /** When a waiting run moves on. */
  dueAt: number | null;
  startedAt: number;
  steps: RunStep[];
};

export type RunsPage = { runs: AutomationRun[]; total: number };

/** What the builder's pickers offer. */
export type AutomationOptions = { neighborhoods: { value: string; label: string }[] };

/** A member an admin can add to a manual automation. */
export type MemberChoice = { id: string; name: string };
