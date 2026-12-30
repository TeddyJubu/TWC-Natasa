import * as React from "react";
import AutomationWorkspace from "@/features/automations/AutomationWorkspace";
import { EmailPreview } from "@/features/automations/EmailPreview";
import { StepFields } from "@/features/automations/StepFields";
import { NODE_LABELS, emptyGraph, type GraphNode } from "@/features/automations/graph";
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

/** One step's settings, an email's beside what she'll see: what StepDialog holds, without the dialog over the page. */
function Settings({ node: first }: { node: GraphNode }) {
  const [node, setNode] = React.useState(first);
  const fields = <StepFields node={node} neighborhoods={[{ value: "astoria", label: "Astoria" }]} onChange={(patch) => setNode((n) => ({ ...n, config: { ...n.config, ...patch } }) as GraphNode)} />;
  return node.kind === "email"
    ? <div className="aut-write w-full max-w-230"><div className="flex min-w-0 flex-col gap-4">{fields}</div><EmailPreview subject={node.config.subject} body={node.config.body} art={node.config.art} /></div>
    : <div className="flex w-full max-w-130 flex-col gap-4">{fields}</div>;
}

/** Each Save state is its own automation, so its name field has its own id to type into. */
const NEW_NAME = "Welcome a new member, spring";
const saving = (id: string, answer: Answer) => ({
  id, data: builderSeeds(automation({ id })), answer, fill: { [`automation-${id}-name`]: NEW_NAME }, press: "Save",
});
const at = (name: string, tab: AutomationTab, opts: { data?: Seed[]; id?: string; failed?: boolean; answer?: Answer; press?: string | readonly string[]; fill?: Record<string, string> } = {}) => {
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
  use: "One automation on /admin/automations/<id>: its steps from top to bottom (or the map of them), the settings of each step, who is in it, and one Save.",
  render: () => (
    <>
      <Stage title="Build: the steps" on="app" className="grid grid-cols-1 gap-y-10">
        {at("five steps, saved, on", "build")}
        {at("a step that isn’t finished", "build", { id: UNFINISHED.id, data: builderSeeds(UNFINISHED) })}
        {at("nothing added yet", "build", { id: "a-new", data: builderSeeds(automation({ id: "a-new", name: "New automation", status: "draft", active: 0, finished: 0, emails: 0, graph: emptyGraph() }), NO_RUNS) })}
      </Stage>
      <Stage title="A step’s settings, as its dialog shows them" on="app" className="grid grid-cols-1 gap-y-10">
        {automation().graph.nodes.slice(0, 4).map((n) => (
          <State key={n.id} name={NODE_LABELS[n.kind].toLowerCase()} className="w-full"><Staged data={[]} answer={HANG}><Settings node={n} /></Staged></State>
        ))}
      </Stage>
      <Stage title="Build: the map" on="app" className="grid grid-cols-1 gap-y-10">
        {at("the same steps", "build", { press: "Map" })}
        {at("an email chosen", "build", { press: ["Map", '[data-node="email-1"]'] })}
      </Stage>
      <Stage title="Save" on="app" className="grid grid-cols-1 gap-y-10">
        {at("renamed, saving", "settings", saving("a-save-1", HANG))}
        {at("renamed, saved", "settings", saving("a-save-2", ANSWER(automation({ id: "a-save-2", name: NEW_NAME, version: 8 }))))}
        {at("renamed, refused", "settings", saving("a-save-3", REFUSE("Someone else saved this automation a moment ago. Load it again to see their change.")))}
      </Stage>
      <Stage title="People" on="app" className="grid grid-cols-1 gap-y-10">
        {at("waiting, done, stopped and failed", "runs")}
        {at("nobody yet", "runs", { data: builderSeeds(automation(), NO_RUNS) })}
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
