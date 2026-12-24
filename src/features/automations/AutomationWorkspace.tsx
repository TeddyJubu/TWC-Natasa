// One automation's builder at /admin/automations/<id> (lazy-loaded by its route, so none of it is in the chunk every
// page loads). First what it does in one sentence, the On switch and what is left to do before it can go on; then Build,
// People and Settings tabs (`?tab=`, all mounted, only hidden). Build starts as Steps (StoryView.tsx: one under another,
// joined up on their own, each opened in a dialog); Map is the same automation drawn freely on a canvas, for arrows no
// story can tell. The page edits a local draft, the name and the graph, with undo, and Save sends both; switching on
// saves first when there is something to save.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "@/index";
import { Button, DialogPresence, Field, FilterPills, FormAlert, Icon, IconButton, Input, LoadError, Loading, Notice, SaveBar, TextButton, Toggle } from "@/ui";
import { askConfirm } from "@/app/layout/confirm";
import { usePhone } from "@/app/layout/narrow";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { Card } from "@/app/layout/app-ui";
import { errorMessage } from "@/features/account/helpers";
import { LIMITS, NODE_LABELS, nextOf, problems as problemsOf, triggerOf, type GraphNode, type Port, type TriggerKind } from "./graph";
import {
  addStep, connect, disconnect, moveBy, moveNode, nodeById, nodeName, outline, portName, readingOrder, record, redo, removeNode, replacePresent,
  sameGraph, setConfig, startHistory, undo, AUTOMATION_TABS, type AutomationTab, type Choice, type History, type Point, type StepKind,
} from "./edit";
import { automationOptionsQuery, automationQuery, useDeleteAutomation, useDuplicateAutomation, useSaveAutomation, useSetAutomationStatus } from "./queries";
import { Canvas, type EdgeKey, type Zoomer } from "./Canvas";
import { Inspector } from "./Inspector";
import { RunsTab } from "./Runs";
import { StepDialog } from "./StepDialog";
import { StoryView } from "./StoryView";
import { copyStep, dropStep, endSide, gist, insertStep, locate, moveStep, stepsIn, stepsUnder, toStory, type LaneId, type Slot } from "./story";
import { CountLine, StatusChip } from "./StatusChip";
import { useTouch } from "./touch";
import { stopsFor } from "./words";
import type { Automation } from "./types";
import { Tab, TabList, TabPanel, Tabs } from "@/ui";

const TAB_LABEL: Record<AutomationTab, string> = { build: "Build", runs: "People", settings: "Settings" };

const meta = "text-[13px]/[1.5] text-app-muted";
const pad = "px-5 sm:px-7";

/** What switching on means, by the saved trigger: who will get these emails. */
const SWITCH_ON: Record<TriggerKind, string> = {
  "member.approved": "Each member approved from now on will get these emails. Members approved before now won’t.",
  "event.going": "Each member who answers Going to an event from now on will get these emails. Answers given before now don’t count.",
  manual: "Only the members you add on the People tab will get these emails. Nobody gets them until you add her.",
  "email.received": "Each person who writes to one of the club’s addresses from now on gets these replies. Emails that arrived before now don’t count.",
};

/** Switching back on with runs that were waiting: they carry on, their waits moved on by the time it was off. */
const resumeLine = (active: number) => active === 0 ? "" : ` ${active === 1 ? "The 1 member" : `The ${active} members`} already part-way through ${active === 1 ? "picks" : "pick"} up where ${active === 1 ? "she" : "they"} stopped; any wait ${active === 1 ? "she was" : "they were"} on is moved on by the time it was off.`;

/** Saving a live automation: what happens to the runs already in it. */
const LIVE_SAVE = "It’s on: members already part-way through keep the version they started on; only members who start after you save get the new one.";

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
      ? <LoadError message="We couldn’t load this automation right now." error={automation.error} onRetry={() => automation.refetch()} />
      : <Loading>Loading the automation…</Loading>;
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
  /** Build's two views: the steps one under another (where it starts), or the map. `open`: the step in the dialog. */
  const [wantsMap, setWantsMap] = React.useState(false);
  const [open, setOpen] = React.useState<string | null>(null);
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
  const story = toStory(graph);
  // A graph no story can tell puts her on the map, and she stays there while she joins it up: never moved mid-drag.
  if (!story && !wantsMap) setWantsMap(true);
  const map = wantsMap || !story;
  // Steps are numbered as they are read on the page: down the story, each question's Yes side before its No side.
  const order: GraphNode[] = map || !story ? readingOrder(graph) : [story.trigger, ...stepsIn(story.lane)];
  const number = new Map(order.map((n, i) => [n.id, i + 1]));
  const nameOf = (n: GraphNode) => nodeName(n, hoods);
  const stepName = (n: GraphNode) => `step ${number.get(n.id)}, ${nameOf(n)}`;
  const labels = new Map(order.map((n, i) => [n.id, `${nameOf(n)}, step ${i + 1} of ${order.length}${bad.has(n.id) ? ", needs attention" : ""}`]));
  const node = nodeById(graph, selected);
  const needs = new Map<string, string[]>();
  for (const p of list) if (p.node) needs.set(p.node, [...(needs.get(p.node) ?? []), p.message]);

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
  // ---- The Steps view's edits: each keeps every step joined up (story.ts).
  const insert = (slot: Slot, kind: StepKind) => {
    const added = insertStep(graph, slot, kind);
    if (!added) { say(`An automation has at most ${LIMITS.nodes} steps.`); return; }
    apply(added.graph);
    say("Step added.");
    setOpen(added.id); // a new step is there to be filled in
  };
  const moveTo = (id: string, slot: Slot) => {
    const next = moveStep(graph, id, slot);
    if (next === graph) return;
    apply(next);
    focusOn(id);
    say("Step moved.");
  };
  const copyOf = (id: string) => {
    const copied = copyStep(graph, id);
    if (!copied) return;
    apply(copied.graph);
    focusOn(copied.id);
    say("Step copied.");
  };
  const drop = async (id: string) => {
    const found = story && locate(story, id);
    if (!found) return;
    const inside = stepsUnder(found.block).length;
    if (inside && !(await askConfirm(`Delete this question and the ${inside === 1 ? "step" : `${inside} steps`} inside it? Undo brings ${inside === 1 ? "it" : "them"} back.`, "Delete", true))) return;
    const before = order[Math.max(0, order.findIndex((n) => n.id === id) - 1)];
    apply(dropStep(graph, id));
    if (before) focusOn(before.id);
    say("Step deleted.");
  };
  const end = (lane: LaneId, stops: boolean) => {
    apply(endSide(graph, lane, stops));
    say(stops ? "This side stops here. The steps after the question are for the other side now." : "This side carries on to the next step.");
  };
  /** To what is still missing: the step's dialog in the Steps view, its card on the map. */
  const goTo = (id: string) => {
    if (current !== "build") select("build");
    if (map) { setSelected(id); setSelectedEdge(null); focusOn(id); } else setOpen(id);
  };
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
  const saveDraft = async (): Promise<Automation | null> => {
    const sent = { name: name.trim(), graph };
    try {
      const saved = await save.mutateAsync({ id: a.id, ...sent, version: base.version, was: a.status });
      const next = saved && typeof saved === "object" && "graph" in saved ? saved : { ...base, ...sent, version: base.version + 1 };
      setBase(next);
      setName((n) => (n.trim() === sent.name ? next.name : n));
      setHist((h) => (sameGraph(h.present, sent.graph) ? replacePresent(h, next.graph) : h));
      say("Saved.");
      return next;
    } catch {
      return null; // the save bar says why
    }
  };

  const isOn = a.status === "on";
  // The server refuses to save a live automation into problems (409 HAS_PROBLEMS): Save waits, and says why.
  const saveBlocked = isOn && dirty && list.length
    ? `It’s on, so it can’t be saved while ${list.length === 1 ? "something is" : "things are"} missing. Finish ${list.length === 1 ? "it" : "them"}, or switch it off first.`
    : null;
  const saveNote = `automation-${a.id}-save-note`;
  const reason = list.length ? `You can switch it on when ${list.length === 1 ? "the one thing" : `the ${list.length} things`} left to do ${list.length === 1 ? "is" : "are"} done.` : !name.trim() ? "Give it a name in Settings first." : null;
  const switchTo = async (on: boolean) => {
    setStatus.reset();
    // What is switched on is what was saved, so unsaved changes are saved first, and the question is about them.
    const unsaved = on && dirty;
    const trigger = unsaved ? triggerOf(graph)?.config.trigger : a.trigger;
    const ok = on
      ? await askConfirm(`Switch on “${unsaved ? name.trim() : base.name}”?${unsaved ? " Your changes are saved first." : ""}${trigger ? ` ${SWITCH_ON[trigger]}` : ""}${a.status === "off" ? resumeLine(a.active) : ""}`, unsaved ? "Save and switch on" : "Switch on")
      : await askConfirm(`Switch off “${base.name}”? Nothing more is sent until you switch it back on. Everyone part-way through keeps her place.`, "Switch off");
    if (!ok) return;
    // What she said yes to: the version she saved just now, or the one on her screen. Another save in between is refused.
    const shown = unsaved ? (await saveDraft())?.version : base.version;
    if (shown === undefined) return;
    setStatus.mutate(on ? { id: a.id, on, version: shown } : { id: a.id, on });
  };
  const copy = async () => {
    // A copy is of what was saved, and opening it leaves this page: her changes are saved first, or nothing is copied.
    if (dirty && (!(await askConfirm(`Duplicate “${name.trim() || base.name}”? Your changes are saved first.`, "Save and duplicate")) || !(await saveDraft()))) return;
    duplicate.mutate(a.id, { onSuccess: (id) => void navigate({ to: "/admin/automations/$automationId", params: { automationId: id } }) });
  };
  const confirmDelete = async () => {
    if (!(await askConfirm(`Delete “${base.name}” for good?${stopsFor(a.active)} Its history goes with it.`, "Delete automation", true))) return;
    remove.mutate(a.id, { onSuccess: () => setGone(true) });
  };
  // Leaves once the guard has let go of the deleted draft.
  React.useEffect(() => { if (gone) void navigate({ to: "/admin/$section", params: { section: "automations" } }); }, [gone, navigate]);

  const panel = (value: AutomationTab, children: React.ReactNode) => (
    <TabPanel value={value} keepMounted id={`automation-panel-${value}`} className="flex flex-col gap-6">{children}</TabPanel>
  );
  const zoomBy = (factor: number) => { if (zoomer.current) say(`Zoom ${Math.round(zoomer.current.by(factor) * 100)}%.`); };
  /** The chosen arrow's two steps, while it is there. */
  const arrow = selectedEdge && (() => {
    const from = nodeById(graph, selectedEdge.from);
    const to = nodeById(graph, nextOf(graph, selectedEdge.from, selectedEdge.port));
    return from && to ? { edge: selectedEdge, from, to } : null;
  })();
  const removeArrow = arrow && (
    <Button variant="outline" size="compact" onClick={() => removeEdge(arrow.edge)}>
      <Icon name="trash" className="size-4" />Remove arrow<span className="sr-only"> from {nameOf(arrow.from)} to {nameOf(arrow.to)}</span>
    </Button>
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
        : node ? <><p>Step {number.get(node.id)}: {NODE_LABELS[node.kind]}</p><Button variant="outline" size="compact" onClick={() => openStep(node.id)}><Icon name="pencil" className="size-4" />Edit step</Button></>
        : <p className="text-app-muted">{graph.nodes.length} of {LIMITS.nodes} steps. Tap one to change it.</p>}
    </div>
  );
  // Save is the editors' shared bar (`SaveBar`) at the page's end, kept at the window's foot while there is something to
  // save (on a phone, what a live save does is said above the tabs instead). Its button turns while the save is on its
  // way; the bar's own mark says when it has landed.
  const saveButton = (
    <Button busy={save.isPending} busyLabel="Saving…" disabled={!save.isPending && (!dirty || !name.trim() || !!saveBlocked)}
      aria-describedby={saveBlocked && !save.isError ? saveNote : undefined} onClick={() => void saveDraft()}>
      Save
    </Button>
  );
  const saveState = save.isError ? "failed" : save.isPending ? "saving" : dirty ? "dirty" : save.isSuccess ? "saved" : "rest";
  const saveRow = (
    <SaveBar state={saveState} error={save.isError ? errorMessage(save.error) : undefined} statusId={saveNote}
      status={!dirty ? "All changes saved." : saveBlocked ?? (isOn && !phone ? `You have unsaved changes. ${LIVE_SAVE}` : "You have unsaved changes.")}>
      {saveButton}
    </SaveBar>
  );
  const nameId = `automation-${a.id}-name`;
  return (
    <>
      <section aria-label="Summary" className={cn("aut-top", isOn && "is-on")}>
        <div className="aut-top-words">
          <StatusChip status={a.status} />
          <p className="font-display text-[26px]/[1.2] text-pretty text-ink sm:text-[30px]/[1.15]">{gist(graph)}</p>
          <p className="text-[14px] text-ink-muted">{a.status === "draft" ? "Nobody gets anything until you switch it on." : <CountLine a={a} />}</p>
        </div>
        <div className="aut-top-switch">
          <Toggle label="Send these emails" checked={isOn} busy={setStatus.isPending} disabled={!setStatus.isPending && !isOn && !!reason}
            description={!isOn && reason ? reason : isOn ? "Emails go out on their own. Switch it off to pause everyone." : "Ready when you are. You’ll be asked before anything goes out."}
            onCheckedChange={(on, details) => {
              // The switch shows the server's answer, not the press: it holds still through the question and the save.
              details.cancel();
              void switchTo(on);
            }} />
          {setStatus.isError && <FormAlert>{errorMessage(setStatus.error)}</FormAlert>}
        </div>
        {list.length > 0 && !(map && current === "build") && (
          <div className="aut-todo">
            <h2 className="text-[15px] font-semibold text-ink">{list.length === 1 ? "1 thing left to do" : `${list.length} things left to do`}</h2>
            <ul aria-label="Left to do">
              {list.map((p, i) => (
                <li key={`${p.node ?? "graph"}-${i}`}>
                  {p.node
                    ? <TextButton className="text-left text-[15px] max-sm:min-h-11" onClick={() => goTo(p.node!)}>Step {number.get(p.node)}: {p.message}</TextButton>
                    : <span className="text-[15px] text-ink">{p.message}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {phone && isOn && <p className={meta}>{LIVE_SAVE}</p>}

      <Tabs value={current} onChange={select} className="contents">
        <TabList label="Automation">
          {AUTOMATION_TABS.map((t) => <Tab key={t} value={t} id={`automation-tab-${t}`}>{TAB_LABEL[t]}</Tab>)}
        </TabList>

        {panel("build", (
          <div className="flex flex-col gap-5" onKeyDown={onKeys}>
            <div className="aut-bar">
            {story
              ? <FilterPills label="How it’s shown" look="words" dots options={[{ value: "steps", label: "Steps" }, { value: "map", label: "Map" }]} value={map ? "map" : "steps"} onChange={(v) => { setWantsMap(v === "map"); setSelected(null); setSelectedEdge(null); setFocus(null); }} />
              : <Notice>This one is shown on the map, because it can’t be read as simple steps: a step isn’t joined yet, or two ways cross.</Notice>}
            <div role="toolbar" aria-label={map ? "Map tools" : "Steps tools"} className={cn("aut-tools", !map && "aut-tools--steps")}>
              <Button variant="outline" size="compact" disabled={!hist.past.length} onClick={doUndo} aria-keyshortcuts="Control+Z Meta+Z">
                <Icon name="undo" className="size-4" /><span>Undo</span>
              </Button>
              <Button variant="outline" size="compact" disabled={!hist.future.length} onClick={doRedo} aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z">
                <Icon name="redo" className="size-4" /><span>Redo</span>
              </Button>
              {map && touch && <>
                <IconButton label="Zoom out" onClick={() => zoomBy(1 / 1.25)}><Icon name="minus" className="size-4" /></IconButton>
                <IconButton label="Zoom in" onClick={() => zoomBy(1.25)}><Icon name="plus" className="size-4" /></IconButton>
              </>}
              {map && <><Button variant="outline" size="compact" onClick={() => setFit((n) => n + 1)}>
                <Icon name="maximize" className="size-4" /><span>Fit</span>
              </Button>
              <Button variant="outline" size="compact" aria-expanded={showOutline} aria-controls="automation-outline" onClick={() => setShowOutline((s) => !s)}>
                <Icon name="notebook-pen" className="size-4" /><span>Outline</span>
              </Button></>}
              {map && !touch && removeArrow}
              {map && !touch && <p className={cn(meta, "ml-auto")}>{graph.nodes.length} of {LIMITS.nodes} steps</p>}
            </div>
            </div>
            {!map && story && (
              <StoryView graph={graph} story={story} neighborhoods={hoods} numberOf={(id) => number.get(id) ?? 0} needs={needs} focus={focus}
                onOpen={setOpen} onInsert={insert} onMove={moveTo} onCopy={copyOf} onDelete={(id) => void drop(id)} onEndSide={end} onSay={say} />
            )}
            {map && <>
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
                ? <p className={meta}>Ready to switch on, at the top.</p>
                : (
                  <ul aria-label="Problems" className="flex flex-col gap-1">
                    {list.map((p, i) => {
                      const n = nodeById(graph, p.node);
                      return (
                        <li key={`${p.node ?? "graph"}-${i}`} className="flex items-start gap-2 text-[15px] text-ink">
                          <Icon name="octagon-alert" className="mt-1 size-4 text-danger" />
                          {n
                            ? <TextButton className="text-left text-[15px] max-sm:min-h-11" onClick={() => { setSelected(n.id); setSelectedEdge(null); focusOn(n.id); }}>
                                {nameOf(n)} (step {number.get(n.id)}): {p.message}
                              </TextButton>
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
            </>}
            <DialogPresence when={open && nodeById(graph, open) ? open : null}>
              {(id) => {
                const opened = nodeById(graph, id);
                return opened && <StepDialog node={opened} neighborhoods={neighborhoods} trigger={triggerOf(graph)?.config.trigger} onClose={() => setOpen(null)} onChange={(patch, field) => apply(setConfig(graph, id, patch), `${id}:${field}`)} />;
              }}
            </DialogPresence>
            <p role="status" aria-live="polite" className="sr-only">{said}</p>
          </div>
        ))}

        {panel("runs", <RunsTab automation={a} />)}

        {panel("settings", (
          <>
            <Card title="Name" subtitle="Only admins see it. Save to keep a new name.">
              <Field id={nameId} label="Name" className={cn(pad, "max-w-120 py-5")}>
                <Input required maxLength={LIMITS.name} value={name} onChange={(e) => setName(e.currentTarget.value)} />
              </Field>
            </Card>
            <Card title="Copy or delete">
              <div className={cn(pad, "flex flex-col gap-3 py-5")}>
                <div className="flex flex-wrap gap-2.5">
                  <Button variant="outline" size="compact" busy={duplicate.isPending} busyLabel="Duplicating…" onClick={() => void copy()}>
                    <Icon name="copy" className="size-4" />Duplicate
                  </Button>
                  <Button variant="danger" size="compact" busy={remove.isPending} busyLabel="Deleting…" onClick={() => void confirmDelete()}>
                    <Icon name="trash" className="size-4" />Delete automation
                  </Button>
                </div>
                <p className={cn(meta, "max-sm:text-pretty")}>A copy is a new draft with the saved steps and nobody in it.</p>
                {(duplicate.isError || remove.isError) && <FormAlert>{errorMessage(duplicate.error ?? remove.error)}</FormAlert>}
              </div>
            </Card>
          </>
        ))}
      </Tabs>
      {saveRow}
    </>
  );
}
