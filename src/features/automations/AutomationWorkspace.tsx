// One automation's builder at /admin/automations/<id> (lazy-loaded by its route, so none of it is in the chunk every
// page loads): a summary, the save bar, then Build (the canvas, the inspector, problems and the outline), Runs and
// Settings tabs (`?tab=`, all mounted, only hidden). The page edits a local draft — the name and the graph, with undo —
// and Save sends both; the On switch waits until the saved graph has no problems.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { cn } from "@/index";
import { SaveBar } from "@/ui";
import { askConfirm } from "@/app/layout/confirm";
import { usePhone } from "@/app/layout/narrow";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { Card, InlineError, Toggle } from "@/app/layout/app-ui";
import { dangerButton, fieldClass, linkClass, mainButton, ring, secondaryButton } from "@/app/layout/app-classes";
import { Icon } from "@/app/layout/icons";
import { errorMessage } from "@/features/account/helpers";
import { LIMITS, NODE_LABELS, TRIGGERS, nextOf, problems as problemsOf, type GraphNode, type Port, type TriggerKind } from "./graph";
import {
  addStep, connect, disconnect, moveBy, moveNode, nodeById, nodeName, outline, portName, readingOrder, record, redo, removeNode, replacePresent,
  sameGraph, setConfig, startHistory, undo, AUTOMATION_TABS, type AutomationTab, type Choice, type History, type Point, type StepKind,
} from "./edit";
import { automationOptionsQuery, automationQuery, useDeleteAutomation, useDuplicateAutomation, useSaveAutomation, useSetAutomationStatus } from "./queries";
import { Canvas, type EdgeKey, type Zoomer } from "./Canvas";
import { Inspector } from "./Inspector";
import { RunsTab } from "./Runs";
import { CountLine, StatusChip } from "./StatusChip";
import { useTouch } from "./touch";
import type { Automation } from "./types";

const TAB_LABEL: Record<AutomationTab, string> = { build: "Build", runs: "Runs", settings: "Settings" };

const meta = "text-[13px]/[1.5] text-app-muted";
const pad = "px-5 sm:px-7";

/** What switching on means, by the saved trigger: who will get these emails. */
const SWITCH_ON: Record<TriggerKind, string> = {
  "member.approved": "Each member approved from now on will get these emails. Members approved before now won’t.",
  "event.going": "Each member who answers Going to an event from now on will get these emails. Answers given before now don’t count.",
  manual: "Only the members you add on the Runs tab will get these emails. Nobody gets them until you add her.",
};

/** Switching back on with runs that were waiting: they carry on, their waits moved on by the time it was off. */
const resumeLine = (active: number) => active === 0 ? "" : ` ${active === 1 ? "The 1 member" : `The ${active} members`} already part-way through ${active === 1 ? "picks" : "pick"} up where ${active === 1 ? "she" : "they"} stopped; any wait ${active === 1 ? "she was" : "they were"} on is moved on by the time it was off.`;

/** Saving a live automation: what happens to the runs already in it. */
const LIVE_SAVE = "It’s on: members already part-way through keep the version they started on; only members who start after you save get the new one.";

const STATUS_LINE = { draft: "Never switched on: nothing is sent.", on: "On: its trigger starts runs and their emails go out.", off: "Off: nothing starts or moves on; waiting runs keep their place." } as const;

/** Re-reads the same words in the live region: a zero-width mark alternates, so a repeated message is a change. */
function useAnnouncer() {
  const [said, setSaid] = React.useState("");
  const flip = React.useRef(false);
  const say = React.useCallback((message: string) => { flip.current = !flip.current; setSaid(message + (flip.current ? "​" : "")); }, []);
  return [said, say] as const;
}

function NotFound() {
  return <Card title="Automation not found"><p className={cn(pad, "py-4 text-[15px] text-app-muted")}>There is no automation here. It may have been deleted.</p></Card>;
}

/** Loads the automation and its pickers; one editor per automation, so a draft never follows the page to another. */
export default function AutomationWorkspace({ id, tab, onTab }: { id: string; tab: AutomationTab; onTab: (tab: AutomationTab) => void }) {
  const automation = useQuery(automationQuery(id));
  const options = useQuery(automationOptionsQuery);
  if (automation.data === undefined) {
    if ((automation.error as { status?: number } | null)?.status === 404) return <NotFound />;
    return automation.isError
      ? <InlineError message="We couldn’t load this automation right now." onRetry={() => void automation.refetch()} />
      : <p role="status" className="text-sm text-app-muted">Loading the automation…</p>;
  }
  const neighborhoods = options.data?.neighborhoods ?? (options.isError ? null : []);
  return <Editor key={automation.data.id} automation={automation.data} neighborhoods={neighborhoods} tab={tab} onTab={onTab} />;
}

function Editor({ automation: a, neighborhoods, tab, onTab }: { automation: Automation; neighborhoods: Choice[] | null; tab: AutomationTab; onTab: (tab: AutomationTab) => void }) {
  const navigate = useNavigate();
  const save = useSaveAutomation();
  const setStatus = useSetAutomationStatus();
  const duplicate = useDuplicateAutomation();
  const remove = useDeleteAutomation();
  // The saved automation the draft was written over: it follows every refetch while nothing is unsaved.
  const [base, setBase] = React.useState(a);
  const [name, setName] = React.useState(a.name);
  const [hist, setHist] = React.useState<History>(() => startHistory(a.graph));
  const [selected, setSelected] = React.useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = React.useState<EdgeKey | null>(null);
  const [focus, setFocus] = React.useState<{ id: string; n: number } | null>(null);
  const [fit, setFit] = React.useState(0);
  const [showOutline, setShowOutline] = React.useState(false);
  const [current, setCurrent] = React.useState<AutomationTab>(tab);
  const [gone, setGone] = React.useState(false);
  const [said, say] = useAnnouncer();
  const touch = useTouch();
  const phone = usePhone();
  // A keyboard that opens (or a phone that turns) can resize the page, and the canvas above with it: the field being
  // written in the panel stays in sight.
  React.useEffect(() => {
    if (!touch) return;
    const keep = () => document.activeElement?.closest(".aut-inspector :is(input, textarea)")?.scrollIntoView?.({ block: "nearest" });
    window.addEventListener("resize", keep);
    return () => window.removeEventListener("resize", keep);
  }, [touch]);
  const zoomer = React.useRef<Zoomer>(null);
  const graph = hist.present;
  const dirty = !gone && (name.trim() !== base.name || !sameGraph(graph, base.graph));
  useUnsavedGuard(dirty, "this automation");

  React.useEffect(() => { setCurrent(tab); }, [tab]);
  React.useEffect(() => {
    if (dirty) return;
    setBase(a);
    setName(a.name);
    setHist((h) => (sameGraph(h.present, a.graph) ? h : replacePresent(h, a.graph)));
  }, [a, dirty]);

  const hoods = neighborhoods ?? [];
  const list = problemsOf(graph, neighborhoods ? neighborhoods.map((h) => h.value) : undefined);
  const bad = new Set(list.flatMap((p) => (p.node ? [p.node] : [])));
  const order = readingOrder(graph);
  const number = new Map(order.map((n, i) => [n.id, i + 1]));
  const nameOf = (n: GraphNode) => nodeName(n, hoods);
  const stepName = (n: GraphNode) => `step ${number.get(n.id)}, ${nameOf(n)}`;
  const labels = new Map(order.map((n, i) => [n.id, `${nameOf(n)}, step ${i + 1} of ${order.length}${bad.has(n.id) ? ", needs attention" : ""}`]));
  const node = nodeById(graph, selected);

  const select = (tabName: AutomationTab) => { setCurrent(tabName); onTab(tabName); };
  const apply = (next: typeof graph, key: string | null = null) => setHist((h) => record(h, next, key));
  const focusOn = (id: string) => setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }));

  const add = (kind: StepKind, at?: Point) => {
    const after = !at && node ? node : undefined;
    const added = addStep(graph, kind, { at, after });
    if (!added) { say(`An automation has at most ${LIMITS.nodes} steps.`); return; }
    apply(added.graph);
    setSelected(added.id);
    setSelectedEdge(null);
    focusOn(added.id);
    say(added.joined && after ? `${NODE_LABELS[kind]} step added after ${nameOf(after)}.` : `${NODE_LABELS[kind]} step added.`);
  };
  const join = (from: string, port: Port, to: string) => {
    const a1 = nodeById(graph, from);
    if (!a1) return;
    if (!to) {
      if (!nextOf(graph, from, port)) return;
      apply(disconnect(graph, from, port));
      say(`Removed the arrow from ${nameOf(a1)}${a1.kind === "condition" ? ` (${portName(port)})` : ""}. The run ends there.`);
      return;
    }
    const out = connect(graph, from, port, to);
    if (out.refusal) { say(out.refusal); return; }
    if (out.graph === graph) return;
    apply(out.graph);
    const b1 = nodeById(graph, to)!;
    say(`Joined ${nameOf(a1)}${a1.kind === "condition" ? ` (${portName(port)})` : ""} to ${nameOf(b1)}.`);
  };
  const removeStep = (id: string) => {
    const n = nodeById(graph, id);
    if (!n) return;
    if (n.kind === "trigger") { say("The trigger can’t be removed: every automation starts with it."); return; }
    const at = order.findIndex((o) => o.id === id);
    const next = removeNode(graph, id);
    apply(next);
    const land = readingOrder(next)[Math.max(0, at - 1)];
    setSelected(land?.id ?? null);
    setSelectedEdge(null);
    if (land) focusOn(land.id);
    say(`${NODE_LABELS[n.kind]} step removed.`);
  };
  const removeEdge = (edge: EdgeKey) => { join(edge.from, edge.port, ""); setSelectedEdge(null); };
  const doUndo = () => { if (hist.past.length) { setHist(undo); say("Undone."); } };
  const doRedo = () => { if (hist.future.length) { setHist(redo); say("Redone."); } };
  const onKeys = (e: React.KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, [contenteditable=true]")) return; // a field keeps its own undo
    const key = e.key.toLowerCase();
    if (key === "z" && !e.shiftKey) { e.preventDefault(); doUndo(); }
    else if ((key === "z" && e.shiftKey) || key === "y") { e.preventDefault(); doRedo(); }
  };

  // The canvas stays editable while a save is on its way: the server's answer becomes the draft only where the draft
  // still says what was sent; an edit made meanwhile is kept, and stays unsaved against the new baseline. Each save
  // names the version its draft was written over and moves it on when it lands; if another tab or admin saved first,
  // the server refuses (409 AUTOMATION_CHANGED) and its sentence shows above Save while her draft stays as it is.
  const onSave = () => {
    const sent = { name: name.trim(), graph };
    save.mutate({ id: a.id, ...sent, version: base.version }, {
      onSuccess: (saved) => {
        const next = saved && typeof saved === "object" && "graph" in saved ? saved : { ...base, ...sent, version: base.version + 1 };
        setBase(next);
        setName((n) => (n.trim() === sent.name ? next.name : n));
        setHist((h) => (sameGraph(h.present, sent.graph) ? replacePresent(h, next.graph) : h));
        say("Saved.");
      },
    });
  };

  const isOn = a.status === "on";
  // The server refuses to save a live automation into problems (409 HAS_PROBLEMS): Save waits, and says why.
  const saveBlocked = isOn && dirty && list.length
    ? `It’s on, so it can’t be saved with ${list.length === 1 ? "a problem" : "problems"}. Fix ${list.length === 1 ? "it" : "them"}${phone ? "" : " below"}, or switch it off in Settings first.`
    : null;
  const saveNote = `automation-${a.id}-save-note`;
  const reason = dirty ? "Save your changes first." : list.length ? `Fix ${list.length === 1 ? "the problem" : `the ${list.length} problems`} on the Build tab first.` : null;
  const switchTo = async (on: boolean) => {
    setStatus.reset();
    // The saved automation's trigger and runs, never the draft's: switching on runs what was saved.
    const ok = on
      ? await askConfirm(`Switch on “${base.name}”?${a.trigger ? ` ${SWITCH_ON[a.trigger]}` : ""}${a.status === "off" ? resumeLine(a.active) : ""}`, "Switch on")
      : await askConfirm(`Switch off “${base.name}”? Nothing starts or moves on until you switch it back on. Waiting runs keep their place.`, "Switch off");
    if (ok) setStatus.mutate({ id: a.id, on });
  };
  const copy = () => duplicate.mutate(a.id, { onSuccess: (id) => void navigate({ to: "/admin/automations/$automationId", params: { automationId: id } }) });
  const confirmDelete = async () => {
    const runs = a.active === 0 ? "" : ` ${a.active === 1 ? "Its 1 active run stops" : `Its ${a.active} active runs stop`}, and emails not yet sent won’t go.`;
    if (!(await askConfirm(`Delete “${base.name}” for good?${runs} Its history goes with it.`, "Delete automation", true))) return;
    remove.mutate(a.id, { onSuccess: () => setGone(true) });
  };
  // Leaves once the guard has let go of the deleted draft.
  React.useEffect(() => { if (gone) void navigate({ to: "/admin/$section", params: { section: "automations" } }); }, [gone, navigate]);

  const panel = (value: AutomationTab, children: React.ReactNode) => (
    <TabsPanel value={value} keepMounted id={`automation-panel-${value}`} className="flex flex-col gap-6">{children}</TabsPanel>
  );
  const zoomBy = (factor: number) => { if (zoomer.current) say(`Zoom ${Math.round(zoomer.current.by(factor) * 100)}%.`); };
  /** The chosen arrow's two steps, while it is there. */
  const arrow = selectedEdge && (() => {
    const from = nodeById(graph, selectedEdge.from);
    const to = nodeById(graph, nextOf(graph, selectedEdge.from, selectedEdge.port));
    return from && to ? { edge: selectedEdge, from, to } : null;
  })();
  const removeArrow = arrow && (
    <button type="button" className={secondaryButton} onClick={() => removeEdge(arrow.edge)}>
      <Icon name="trash" className="size-4" />Remove arrow<span className="sr-only"> from {nameOf(arrow.from)} to {nameOf(arrow.to)}</span>
    </button>
  );
  /** Touch: on to the step's settings, which sit below the canvas. */
  const openStep = (id: string) => {
    const title = document.getElementById(`step-${id}-title`);
    title?.focus({ preventScroll: true });
    title?.closest("section")?.scrollIntoView({ block: "start" });
  };
  const chosen = touch && (
    <div className="aut-chosen">
      {arrow ? <><p>Arrow from step {number.get(arrow.from.id)} to step {number.get(arrow.to.id)}</p>{removeArrow}</>
        : node ? <><p>Step {number.get(node.id)}: {NODE_LABELS[node.kind]}</p><button type="button" className={secondaryButton} onClick={() => openStep(node.id)}><Icon name="pencil" className="size-4" />Edit step</button></>
        : <p className="text-app-muted">{graph.nodes.length} of {LIMITS.nodes} steps. Tap one to change it.</p>}
    </div>
  );
  // On a phone, where the page is long, Save is the editors' shared bar (`SaveBar`) at its end: it floats at the
  // window's foot while there is something to save. What a live save does is then said above the tabs.
  const saveButton = (
    <button type="button" className={mainButton} disabled={!dirty || save.isPending || !name.trim() || !!saveBlocked}
      aria-describedby={saveBlocked && !save.isError ? saveNote : undefined} onClick={onSave}>
      {save.isPending ? "Saving…" : "Save"}
    </button>
  );
  const saveRow = phone ? (
    <SaveBar
      state={save.isError ? "failed" : save.isPending ? "saving" : dirty ? "dirty" : save.isSuccess ? "saved" : "rest"}
      error={save.isError ? errorMessage(save.error) : undefined}
      status={!dirty ? "All changes saved." : saveBlocked ?? "Unsaved changes."} statusId={saveNote}
    >
      {saveButton}
    </SaveBar>
  ) : (
    <div className="aut-save">
      {save.isError ? <p role="alert" className="text-sm text-danger">{errorMessage(save.error)}</p>
        : <p id={saveNote} className={meta}>{!dirty ? "All changes saved." : saveBlocked ?? (isOn ? `You have unsaved changes. ${LIVE_SAVE}` : "You have unsaved changes.")}</p>}
      {saveButton}
    </div>
  );
  const nameId = `automation-${a.id}-name`;
  return (
    <>
      <section aria-label="Summary" className="flex flex-col bg-app shadow-[inset_0_0_0_1px_var(--color-ink)] sm:flex-row">
        <div className="flex min-w-0 flex-1 flex-col gap-3 p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <StatusChip status={a.status} />
            <p className="text-[15px] text-ink max-sm:min-w-0 max-sm:flex-1 max-sm:basis-44">{STATUS_LINE[a.status]}</p>
            <button type="button" className={cn(linkClass, "inline-flex min-h-11 items-center")} onClick={() => select("settings")}>Change in Settings</button>
          </div>
          <p className="flex items-center gap-2 text-[15px] text-ink">
            <Icon name="zap" className="size-4 text-ink-muted" />
            <span><span className="sr-only">Starts when: </span>{a.trigger ? TRIGGERS[a.trigger].label : "No trigger yet"}</span>
          </p>
        </div>
        <div className="flex shrink-0 flex-col justify-center border-t border-ink px-5 py-4 text-[13px] text-app-muted max-sm:text-pretty sm:w-64 sm:border-t-0 sm:border-l sm:px-6 sm:py-6">
          <CountLine a={a} />
        </div>
      </section>

      {phone && isOn && <p className={meta}>{LIVE_SAVE}</p>}
      {!phone && saveRow}

      <Tabs value={current} onValueChange={(next) => { if (next) select(next as AutomationTab); }} className="contents">
        <TabsList aria-label="Automation" className="flex w-fit gap-1 rounded-full bg-app p-1 shadow-[inset_0_0_0_1.5px_var(--color-ink)]">
          {AUTOMATION_TABS.map((t) => (
            <TabsTab key={t} value={t} id={`automation-tab-${t}`}
              className={cn("min-h-11 rounded-full px-4.5 text-[15px] transition-colors duration-150 motion-reduce:transition-none", t === current ? "bg-ink text-app" : "text-ink hover:bg-app-sunken", ring)}>
              {TAB_LABEL[t]}
            </TabsTab>
          ))}
        </TabsList>

        {panel("build", (
          <div className="flex flex-col gap-5" onKeyDown={onKeys}>
            <div role="toolbar" aria-label="Canvas tools" className="aut-tools">
              <button type="button" className={secondaryButton} disabled={!hist.past.length} onClick={doUndo} aria-keyshortcuts="Control+Z Meta+Z">
                <Icon name="undo" className="size-4" /><span>Undo</span>
              </button>
              <button type="button" className={secondaryButton} disabled={!hist.future.length} onClick={doRedo} aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z">
                <Icon name="redo" className="size-4" /><span>Redo</span>
              </button>
              {touch && <>
                <button type="button" className={secondaryButton} aria-label="Zoom out" onClick={() => zoomBy(1 / 1.25)}><Icon name="minus" className="size-4" /></button>
                <button type="button" className={secondaryButton} aria-label="Zoom in" onClick={() => zoomBy(1.25)}><Icon name="plus" className="size-4" /></button>
              </>}
              <button type="button" className={secondaryButton} onClick={() => setFit((n) => n + 1)}>
                <Icon name="maximize" className="size-4" /><span>Fit</span>
              </button>
              <button type="button" className={secondaryButton} aria-expanded={showOutline} aria-controls="automation-outline" onClick={() => setShowOutline((s) => !s)}>
                <Icon name="notebook-pen" className="size-4" /><span>Outline</span>
              </button>
              {!touch && removeArrow}
              {!touch && <p className={cn(meta, "ml-auto")}>{graph.nodes.length} of {LIMITS.nodes} steps</p>}
            </div>
            <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
              <Canvas graph={graph} order={order} labels={labels} neighborhoods={hoods} bad={bad} selected={selected} selectedEdge={selectedEdge}
                focus={focus} fit={fit} touch={touch} chosen={chosen} zoomer={zoomer}
                onSelect={setSelected} onSelectEdge={setSelectedEdge}
                onMove={(id, to) => apply(moveNode(graph, id, to))}
                onNudge={(id, dx, dy) => apply(moveBy(graph, id, dx, dy), `move:${id}`)}
                onDelete={removeStep} onDeleteEdge={removeEdge} onConnect={join} onAdd={add}
                wireName={(e) => {
                  const from = nodeById(graph, e.from);
                  const to = nodeById(graph, nextOf(graph, e.from, e.port));
                  return from && to ? `Arrow from ${nameOf(from)}${from.kind === "condition" ? ` (${portName(e.port)})` : ""} to ${nameOf(to)}` : "Arrow";
                }} />
              <Inspector node={node} graph={graph} neighborhoods={neighborhoods} nameOf={stepName}
                onChange={(id, patch, field) => apply(setConfig(graph, id, patch), `${id}:${field}`)}
                onJoin={join} onDelete={removeStep} onBack={touch ? focusOn : undefined} />
            </div>
            <section aria-labelledby="automation-problems" className="flex flex-col gap-2 border-t border-ink pt-3.5">
              <h2 id="automation-problems" className="font-display text-[24px]/[1.1] text-ink">{list.length ? `Problems (${list.length})` : "No problems"}</h2>
              {list.length === 0
                ? <p className={meta}>{dirty ? "Ready to switch on once it’s saved." : "Ready to switch on in Settings."}</p>
                : (
                  <ul aria-label="Problems" className="flex flex-col gap-1">
                    {list.map((p, i) => {
                      const n = nodeById(graph, p.node);
                      return (
                        <li key={`${p.node ?? "graph"}-${i}`} className="flex items-start gap-2 text-[15px] text-ink">
                          <Icon name="octagon-alert" className="mt-1 size-4 text-danger" />
                          {n
                            ? <button type="button" className={cn(linkClass, "text-left text-[15px] max-sm:min-h-11")} onClick={() => { setSelected(n.id); setSelectedEdge(null); focusOn(n.id); }}>
                                {nameOf(n)} (step {number.get(n.id)}): {p.message}
                              </button>
                            : <span>{p.message}</span>}
                        </li>
                      );
                    })}
                  </ul>
                )}
            </section>
            <section id="automation-outline" aria-labelledby="automation-outline-title" className={cn("flex flex-col gap-2 border-t border-ink pt-3.5", !showOutline && "sr-only")}>
              <h2 id="automation-outline-title" className="font-display text-[24px]/[1.1] text-ink">Outline</h2>
              <ol className="flex list-none flex-col gap-1.5 text-[15px] text-ink">
                {outline(graph, hoods).map((line, i) => <li key={order[i]?.id ?? i}>{line}</li>)}
              </ol>
            </section>
            <p role="status" aria-live="polite" className="sr-only">{said}</p>
          </div>
        ))}

        {panel("runs", <RunsTab automation={a} neighborhoods={hoods} />)}

        {panel("settings", (
          <>
            <Card title="Name" subtitle="Only admins see it. Save to keep a new name.">
              <div className={cn(pad, "flex max-w-120 flex-col gap-1.5 py-5")}>
                <label htmlFor={nameId} className="text-sm font-medium text-ink">Name</label>
                <input id={nameId} required maxLength={LIMITS.name} value={name} onChange={(e) => setName(e.currentTarget.value)} className={fieldClass} />
              </div>
            </Card>
            <Card title="On or off" subtitle="While it’s on, its trigger starts runs and their emails go out.">
              <Toggle label="On" checked={isOn} disabled={setStatus.isPending || (!isOn && !!reason)}
                description={!isOn && reason ? reason : isOn ? "Switch it off to stop new runs and hold the waiting ones where they are." : "Switching on asks you first."}
                onCheckedChange={(on, details) => {
                  // The switch shows the server's answer, not the press: it holds still through the question and the save.
                  details.cancel();
                  void switchTo(on);
                }} />
              {setStatus.isError && <p role="alert" className={cn(pad, "py-3 text-sm text-danger")}>{errorMessage(setStatus.error)}</p>}
            </Card>
            <Card title="Copy or delete">
              <div className={cn(pad, "flex flex-col gap-3 py-5")}>
                <div className="flex flex-wrap gap-2.5">
                  <button type="button" className={secondaryButton} disabled={duplicate.isPending} onClick={copy}>
                    <Icon name="copy" className="size-4" />Duplicate
                  </button>
                  <button type="button" className={dangerButton} disabled={remove.isPending} onClick={() => void confirmDelete()}>
                    <Icon name="trash" className="size-4" />Delete automation
                  </button>
                </div>
                <p className={cn(meta, "max-sm:text-pretty")}>A copy is a new draft with the saved steps and none of the runs.</p>
                {(duplicate.isError || remove.isError) && <p role="alert" className="text-sm text-danger">{errorMessage(duplicate.error ?? remove.error)}</p>}
              </div>
            </Card>
          </>
        ))}
      </Tabs>
      {phone && saveRow}
    </>
  );
}
