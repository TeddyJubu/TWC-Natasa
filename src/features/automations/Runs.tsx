// The builder's Runs tab: every member on her way through the automation, newest first, 25 a page — where she is,
// when she moves on, and the steps behind her as a small timeline — with Stop on a waiting run, and, for a manual
// automation that is on, a panel to add members by name.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { askConfirm } from "@/app/layout/confirm";
import { Card, Chip, InlineError, type ChipTone } from "@/app/layout/app-ui";
import { fieldClass, primaryButton, secondaryButton } from "@/app/layout/app-classes";
import { errorMessage } from "@/features/account/helpers";
import { nodeById, nodeName, type Choice } from "./edit";
import { automationRunsQuery, memberChoicesQuery, useEnrollMembers, useStopRun } from "./queries";
import type { Automation, AutomationRun, RunStatus } from "./types";

const meta = "text-[13px]/[1.5] text-app-muted";
const pad = "px-5 sm:px-7";
export const RUNS_PER_PAGE = 25;
/** The most members one Add starts runs for (the server refuses more). */
export const ADD_MAX = 50;

const RUN_TONE: Record<RunStatus, ChipTone> = { waiting: "pending", done: "ok", stopped: "muted", failed: "no" };
const RUN_WORD: Record<RunStatus, string> = { waiting: "Waiting", done: "Done", stopped: "Stopped", failed: "Failed" };
/** What happened at a step, in words; an outcome this list doesn't know is shown as the server wrote it. */
const OUTCOME: Record<string, string> = {
  started: "Started", sent: "Email sent", skipped: "Not sent (her emails are off)", waited: "Waited", yes: "Answered yes", no: "Answered no",
  stopped: "Stopped", failed: "Couldn’t run",
};

/** A moment in the club's own time (New York), short. */
const when = (ms: number) => new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });

function RunRow({ run, automation, neighborhoods, onStop, stopping }: { run: AutomationRun; automation: Automation; neighborhoods: readonly Choice[]; onStop: () => void; stopping: boolean }) {
  // A run's node ids are those of the version it started on; a step since removed is said so.
  const stepName = (id: string | null) => {
    const node = nodeById(automation.graph, id);
    return node ? nodeName(node, neighborhoods) : "a step since changed";
  };
  return (
    <li className={cn(pad, "flex flex-col gap-3 py-4")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 text-[15px] font-medium text-ink">{run.member}</p>
        <Chip tone={RUN_TONE[run.status]}>{RUN_WORD[run.status]}</Chip>
        {run.status === "waiting" && (
          <button type="button" className={secondaryButton} disabled={stopping} onClick={onStop}>Stop<span className="sr-only"> {run.member}’s run</span></button>
        )}
      </div>
      <p className={meta}>
        Started {when(run.startedAt)}
        {run.node && <> · At {stepName(run.node)}</>}
        {run.status === "waiting" && run.dueAt !== null && <> · Moves on {when(run.dueAt)}</>}
      </p>
      {run.steps.length > 0 && (
        <ol aria-label={`${run.member}’s steps`} className="aut-timeline">
          {run.steps.map((s, i) => (
            <li key={`${s.node}-${s.at}-${i}`}>
              <span className="twc-index">{when(s.at)}</span>
              <span className="text-[13px] text-ink">{OUTCOME[s.outcome] ?? s.outcome}: {stepName(s.node)}</span>
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}

/** Find approved members by name and start a run for each one chosen. */
function AddMembers({ automation }: { automation: Automation }) {
  const [q, setQ] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [chosen, setChosen] = React.useState<Map<string, string>>(new Map());
  const [started, setStarted] = React.useState<number | null>(null);
  const found = useQuery(memberChoicesQuery(search));
  const enroll = useEnrollMembers(automation.id);
  const id = `automation-${automation.id}-members`;
  const toggle = (memberId: string, name: string, on: boolean) => setChosen((m) => {
    if (on && m.size >= ADD_MAX) return m;
    const next = new Map(m);
    if (on) next.set(memberId, name); else next.delete(memberId);
    return next;
  });
  const full = chosen.size >= ADD_MAX;
  // Each one chosen gets the automation's emails as soon as she is added: ask first, naming how many.
  const add = async () => {
    const n = chosen.size;
    const who = n === 1 ? "1 member" : `${n} members`;
    if (!(await askConfirm(`Add ${who} to “${automation.name}”? ${n === 1 ? "She starts" : "Each starts"} at the trigger now, and ${n === 1 ? "her" : "their"} first emails go out as the steps reach them.`, n === 1 ? "Add 1 member" : `Add ${n} members`))) return;
    enroll.mutate([...chosen.keys()], { onSuccess: (started) => { setStarted(started); setChosen(new Map()); } });
  };
  return (
    <Card title="Add members" subtitle="Start a run for members you choose. Each starts at the trigger and goes through the steps.">
      <form method="post" role="search" aria-label="Find members"
        onSubmit={(e) => { e.preventDefault(); setStarted(null); setSearch(q.trim()); }}>
        {/* The kit takes the side padding off a row's children here, so the fields sit one level in: Search keeps its own. */}
        <div className={cn(pad, "flex flex-wrap items-end gap-2 py-4")}>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <label htmlFor={id} className="text-sm font-medium text-ink">Name</label>
          <input id={id} type="search" value={q} autoComplete="off" onChange={(e) => setQ(e.currentTarget.value)} className={cn(fieldClass, "max-w-100")} aria-describedby={`${id}-hint`} />
        </div>
        <button type="submit" className={secondaryButton} disabled={q.trim().length < 2}>Search</button>
        <p id={`${id}-hint`} className={cn(meta, "w-full")}>At least two letters. Only approved members are found.</p>
        </div>
      </form>
      {search.length >= 2 && (
        found.isError ? <InlineError message="We couldn’t search the members right now." onRetry={() => void found.refetch()} />
          : found.data === undefined ? <p role="status" className={cn(pad, meta, "py-3")}>Searching…</p>
          : found.data.length === 0 ? <p role="status" className={cn(pad, meta, "py-3")}>No approved member matches “{search}”.</p>
          : (
            <fieldset className={cn(pad, "flex flex-col gap-1 py-3")}>
              <legend className="sr-only">Members found</legend>
              {found.data.map((m) => (
                <label key={m.id} className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] text-ink">
                  <input type="checkbox" className="size-4.5" checked={chosen.has(m.id)} disabled={full && !chosen.has(m.id)}
                    aria-describedby={full ? `${id}-full` : undefined} onChange={(e) => toggle(m.id, m.name, e.currentTarget.checked)} />
                  {m.name}
                </label>
              ))}
            </fieldset>
          )
      )}
      <div className={cn(pad, "flex flex-wrap items-center gap-3 py-4")}>
        <button type="button" className={primaryButton} disabled={chosen.size === 0 || enroll.isPending}
          onClick={() => void add()}>
          {chosen.size === 1 ? "Add 1 member" : `Add ${chosen.size} members`}
        </button>
        {chosen.size > 0 && <p className={meta}>{[...chosen.values()].join(", ")}</p>}
        {full && <p id={`${id}-full`} className="w-full text-sm text-ink">You can add at most {ADD_MAX} members at a time. Add these, then search for more.</p>}
        {enroll.isError ? <p role="alert" className="text-sm text-danger">{errorMessage(enroll.error)}</p>
          : started !== null && <p role="status" className="text-sm text-app-muted">{started === 1 ? "Started 1 run." : `Started ${started} runs.`}</p>}
      </div>
    </Card>
  );
}

export function RunsTab({ automation, neighborhoods }: { automation: Automation; neighborhoods: readonly Choice[] }) {
  const [page, setPage] = React.useState(1);
  const runs = useQuery(automationRunsQuery(automation.id, page));
  const stop = useStopRun(automation.id);
  const pages = Math.max(1, Math.ceil((runs.data?.total ?? 0) / RUNS_PER_PAGE));
  const confirmStop = async (run: AutomationRun) => {
    if (await askConfirm(`Stop ${run.member}’s run? She stays where she is and gets none of the emails still ahead of her. This can’t be undone.`, "Stop run", true)) stop.mutate(run.id);
  };
  const manual = automation.trigger === "manual";
  return (
    <>
      {manual && (automation.status === "on"
        ? <AddMembers automation={automation} />
        : <p className={cn(meta, "text-[15px]")}>This automation starts only for members you add here. Switch it on in Settings to add them.</p>)}
      <Card title="Runs" subtitle={runs.data ? `${runs.data.total === 1 ? "1 run" : `${runs.data.total} runs`}, newest first.` : "Each member on her way through, newest first."}>
        {runs.data === undefined
          ? runs.isError
            ? <InlineError message="We couldn’t load the runs right now." onRetry={() => void runs.refetch()} />
            : <p role="status" className={cn(pad, meta, "py-4")}>Loading runs…</p>
          : runs.data.runs.length === 0
            ? <p className={cn(pad, "py-6 text-[15px] text-app-muted")}>
                {automation.status === "on" ? (manual ? "No runs yet. Add members above to start some." : "No runs yet. One starts for each member when its trigger happens.") : "No runs yet. Runs start once it’s switched on."}
              </p>
            : (
              <ul aria-label="Runs" className="divide-y divide-app-rule">
                {runs.data.runs.map((run) => (
                  <RunRow key={run.id} run={run} automation={automation} neighborhoods={neighborhoods} stopping={stop.isPending} onStop={() => void confirmStop(run)} />
                ))}
              </ul>
            )}
        {stop.isError && <p role="alert" className={cn(pad, "py-3 text-sm text-danger")}>{errorMessage(stop.error)}</p>}
        {runs.data && pages > 1 && (
          <nav aria-label="Runs pages" className={cn(pad, "flex items-center justify-between gap-3 py-4")}>
            <button type="button" className={secondaryButton} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Newer</button>
            <p className={meta}>Page {page} of {pages}</p>
            <button type="button" className={secondaryButton} disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Older</button>
          </nav>
        )}
      </Card>
    </>
  );
}
