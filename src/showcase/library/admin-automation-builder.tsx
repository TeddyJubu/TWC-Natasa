import * as React from "react";
import AutomationWorkspace from "@/features/automations/AutomationWorkspace";
import type { AutomationTab } from "@/features/automations/edit";
import { automationQuery } from "@/features/automations/queries";
import type { Seed } from "@/showcase/Seeded";
import { Stage, State, type Entry } from "@/showcase/library-kit";
import { ANSWER, HANG, REFUSE, Staged, type Answer } from "@/showcase/admin-tools-stage";
import { NO_RUNS, UNFINISHED, automation, builderSeeds } from "@/showcase/admin-tools-fixtures";

/** The builder on one tab, its tabs working; Save and a test send are answered by `answer`, never sent. */
function Builder({ id, tab: first }: { id: string; tab: AutomationTab }) {
  const [tab, setTab] = React.useState(first);
  // The page's own column (admin_.automations.$automationId.tsx): its parts are a fragment, spaced by it.
  return <div className="flex w-full flex-col gap-6"><AutomationWorkspace id={id} tab={tab} onTab={setTab} /></div>;
}

/** Each Save state is its own automation, so its name field has its own id to type into. */
const NEW_NAME = "Welcome a new member, spring";
const saving = (id: string, answer: Answer) => ({
  id, data: builderSeeds(automation({ id })), answer, fill: { [`automation-${id}-name`]: NEW_NAME }, press: "Save",
});
const at = (name: string, tab: AutomationTab, opts: { data?: Seed[]; id?: string; failed?: boolean; answer?: Answer; press?: string; fill?: Record<string, string> } = {}) => {
  const id = opts.id ?? "a-welcome";
  return (
    <State name={name} className="w-full">
      <Staged data={opts.data ?? builderSeeds()} failed={opts.failed ? [automationQuery(id).queryKey] : []} answer={opts.answer} press={opts.press} fill={opts.fill}>
        <Builder id={id} tab={tab} />
      </Staged>
    </State>
  );
};

const entry: Entry = {
  id: "admin-automation-builder", name: "Automations: the builder", group: "Admin", source: "src/features/automations/AutomationWorkspace.tsx",
  use: "One automation on /admin/automations/<id>: the canvas and its palette, the step inspector, the runs and the settings, with one Save.",
  render: () => (
    <>
      <Stage title="Build: the canvas" on="app" className="grid grid-cols-1 gap-y-10">
        {at("five steps, saved, on", "build")}
        {at("a step that isn’t finished", "build", { id: UNFINISHED.id, data: builderSeeds(UNFINISHED) })}
      </Stage>
      <Stage title="Build: the inspector, one per kind of step" on="app" className="grid grid-cols-1 gap-y-10">
        {at("the trigger", "build", { press: '[data-node="trigger"]' })}
        {at("an email", "build", { press: '[data-node="email-1"]' })}
        {at("a wait", "build", { press: '[data-node="wait-1"]' })}
        {at("a yes or no", "build", { press: '[data-node="cond-1"]' })}
        {at("an email with no subject", "build", { id: UNFINISHED.id, data: builderSeeds(UNFINISHED), press: '[data-node="email-2"]' })}
      </Stage>
      <Stage title="Save" on="app" className="grid grid-cols-1 gap-y-10">
        {at("renamed, saving", "settings", saving("a-save-1", HANG))}
        {at("renamed, saved", "settings", saving("a-save-2", ANSWER(automation({ id: "a-save-2", name: NEW_NAME, version: 8 }))))}
        {at("renamed, refused", "settings", saving("a-save-3", REFUSE("Someone else saved this automation a moment ago. Load it again to see their change.")))}
      </Stage>
      <Stage title="Runs" on="app" className="grid grid-cols-1 gap-y-10">
        {at("waiting, done, stopped and failed runs", "runs")}
        {at("no runs yet", "runs", { data: builderSeeds(automation(), NO_RUNS) })}
        {at("a manual automation: add members", "runs", { id: "a-hand", data: builderSeeds(automation({ id: "a-hand", name: "Portrait nudge", status: "on", trigger: "manual", active: 0, finished: 0, emails: 0, graph: { ...automation().graph, nodes: automation().graph.nodes.map((n) => (n.kind === "trigger" ? { ...n, config: { trigger: "manual" } } : n)) } }), NO_RUNS) })}
      </Stage>
      <Stage title="Settings and the rest" on="app" className="grid grid-cols-1 gap-y-10">
        {at("settings", "settings")}
        {at("Duplicate on its way", "settings", { answer: HANG, press: "Duplicate" })}
        {at("couldn’t load", "build", { data: [], failed: true })}
        {at("loading", "build", { data: [] })}
      </Stage>
    </>
  ),
};
export default entry;
