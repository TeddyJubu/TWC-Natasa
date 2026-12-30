// Email automation server functions (see src/features/forms/fns.ts for the pattern). Every one is an admin's:
// automations.server.ts starts each with requireAdmin.
import { createServerFn } from "@tanstack/react-start";
import type { Graph } from "./graph";
import type { Automation } from "./types";

const pass = <T,>(input: unknown) => input as T;

const load = () => Promise.all([import("@/server/context.server"), import("./automations.server")]);

/** Every automation, newest change first, with its counts. */
export const listAutomationsFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await load();
  return serve(m.listAutomations);
});

/** One automation with its graph and what keeps it from being switched on. 404 when there is none. */
export const getAutomationFn = createServerFn()
  .validator(pass<{ id: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.getAutomation(c, data));
  });

/** What the builder's pickers offer (the neighborhoods a condition can name). */
export const automationOptionsFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await load();
  return serve(m.automationOptions);
});

/** A new draft, drawn as `graph` (a recipe's) or with only its trigger. Answers its id. */
export const createAutomationFn = createServerFn({ method: "POST" })
  .validator(pass<{ name: string; graph?: Graph }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.createAutomation(c, data));
  });

/**
 * Saves the name and the graph as drawn (problems allowed), only while the automation is still at `version`, the one
 * the draft was read at (409 AUTOMATION_CHANGED when another save came first). Answers the automation as saved.
 */
export const saveAutomationFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; name: string; graph: Graph; version: number; was?: Automation["status"] }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.saveAutomation(c, data));
  });

/** Switches it on (409 while its saved graph has problems, or when `version` is no longer the saved one) or off. Answers the automation. */
export const setAutomationStatusFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; on: boolean; version?: number }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.setAutomationStatus(c, data));
  });

/** A copy as a new draft named "<name> (copy)", without its runs. Answers the copy's id. */
export const duplicateAutomationFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.duplicateAutomation(c, data));
  });

/** Deletes it with its runs; emails already handed to the outbox and not yet sent are taken back. */
export const deleteAutomationFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.deleteAutomation(c, data));
  });

/** Its runs, newest first, 25 a page (`page` from 1), each with its steps. */
export const automationRunsFn = createServerFn()
  .validator(pass<{ id: string; page?: number }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.automationRuns(c, data));
  });

/** Stops one waiting run where it stands. */
export const stopRunFn = createServerFn({ method: "POST" })
  .validator(pass<{ runId: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.stopRun(c, data));
  });

/** Approved members by name, for adding to a manual automation: at most 20, none without a query of 2+ letters. */
export const memberChoicesFn = createServerFn({ method: "POST" })
  .validator(pass<{ q: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.memberChoices(c, data));
  });

/** Starts a run for each of these approved members (a manual automation that is on; at most 50). Answers how many started. */
export const enrollMembersFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; memberIds: string[] }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.enrollMembers(c, data));
  });

/** Sends one email as drawn (saved or not) to the admin herself, its tags filled with her own details. */
export const sendTestEmailFn = createServerFn({ method: "POST" })
  .validator(pass<{ subject: string; body: string; art?: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.sendTestEmail(c, data));
  });

/** One email as drawn (saved or not) in the mail's own designed layout, as a made-up member in the chosen constellation would read it; nothing is sent. */
export const previewAutomationEmailFn = createServerFn({ method: "POST" })
  .validator(pass<{ subject: string; body: string; art?: string; hood?: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.previewAutomationEmail(c, data));
  });
