// The builder's People tab: every member on her way through the automation, newest first, 25 a page — where she is,
// when she moves on, and the steps behind her as a small timeline — with Stop on a waiting run, and, for a manual
// automation that is on, a panel to add members by name.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { askConfirm } from "@/app/layout/confirm";
import { Card } from "@/app/layout/app-ui";
import { errorMessage } from "@/features/account/helpers";
import { nodeById, type Choice } from "./edit";
import { says } from "./story";
import { automationRunsQuery, memberChoicesQuery, useEnrollMembers, useStopRun } from "./queries";
import type { Automation, AutomationRun, RunStatus } from "./types";
import { Button, Changing, Checkbox, Chip, Empty, Field, FormAlert, LoadError, Loading, Pager, QueryGate, SearchField, type ChipTone } from "@/ui";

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
  replied: "They replied", no_reply: "No reply in time", stopped: "Stopped", failed: "Couldn’t run",
};

/** A moment in the club's own time (New York), short. */
const when = (ms: number) => new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });

/** `stopping`: this run's Stop is on its way; `waiting`: another one's is. */
function RunRow({ run, automation, neighborhoods, onStop, stopping, waiting }: {
  run: AutomationRun; automation: Automation; neighborhoods: readonly Choice[]; onStop: () => void; stopping: boolean; waiting: boolean;
}) {
  // A run's node ids are those of the version it started on; a step since removed is said so.
  const stepName = (id: string | null) => {
    const node = nodeById(automation.graph, id);
    return node ? says(node, neighborhoods) : "a step since changed";
  };
  return (
    <li className={cn(pad, "flex flex-col gap-3 py-4")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 text-[15px] font-medium text-ink">{run.member}</p>
        <Chip tone={RUN_TONE[run.status]}>{RUN_WORD[run.status]}</Chip>
        {run.status === "waiting" && (
          <Button variant="outline" size="compact" busy={stopping} busyLabel="Stopping…" disabled={waiting} onClick={onStop}>Stop<span className="sr-only"> the emails for {run.member}</span></Button>
        )}
      </div>
      <p className={meta}>
        Started {when(run.startedAt)}
        {run.node && <> · At “{stepName(run.node)}”</>}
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
    if (!(await askConfirm(`Add ${who} to “${automation.name}”? ${n === 1 ? "She starts" : "They start"} at step 1 now, and ${n === 1 ? "her" : "their"} first emails can go out right away.`, n === 1 ? "Add 1 member" : `Add ${n} members`))) return;
    enroll.mutate([...chosen.keys()], { onSuccess: (started) => { setStarted(started); setChosen(new Map()); } });
  };
  return (
    <Card title="Add members" subtitle="Choose who gets these emails. Each one starts at step 1 as soon as you add her.">
      <form method="post" role="search" aria-label="Find members"
        onSubmit={(e) => { e.preventDefault(); setStarted(null); setSearch(q.trim()); }}>
        {/* The kit takes the side padding off a row's children here, so the fields sit one level in: Search keeps its own. */}
        <div className={cn(pad, "flex flex-wrap items-end gap-2 py-4")}>
        <Field id={id} label="Name" className="min-w-0 flex-1">
          <SearchField value={q} onValue={setQ} busy={search.length >= 2 && found.isFetching} aria-describedby={`${id}-hint`} className="max-w-100" />
        </Field>
        <Button type="submit" variant="outline" size="compact" disabled={q.trim().length < 2}>Search</Button>
        <p id={`${id}-hint`} className="twc-hint w-full">At least two letters. Only approved members are found.</p>
        </div>
      </form>
      {search.length >= 2 && (
        found.isError ? <LoadError message="We couldn’t search the members right now." onRetry={() => found.refetch()} className="mx-5 sm:mx-7" />
          : found.data === undefined ? <Loading className={cn(pad, "py-3")}>Searching…</Loading>
          : found.data.length === 0 ? <p role="status" className={cn(pad, meta, "py-3")}>No approved member matches “{search}”.</p>
          : (
            <fieldset className={cn(pad, "flex flex-col gap-1 py-3")}>
              <legend className="sr-only">Members found</legend>
              {found.data.map((m) => (
                <Checkbox key={m.id} label={m.name} checked={chosen.has(m.id)} disabled={full && !chosen.has(m.id)}
                  aria-describedby={full ? `${id}-full` : undefined} onChange={(e) => toggle(m.id, m.name, e.currentTarget.checked)} />
              ))}
            </fieldset>
          )
      )}
      <div className={cn(pad, "flex flex-wrap items-center gap-3 py-4")}>
        <Button size="compact" busy={enroll.isPending} busyLabel="Adding…" disabled={chosen.size === 0 && !enroll.isPending} onClick={() => void add()}>
          {chosen.size === 1 ? "Add 1 member" : `Add ${chosen.size} members`}
        </Button>
        {chosen.size > 0 && <p className={meta}>{[...chosen.values()].join(", ")}</p>}
        {full && <p id={`${id}-full`} className="w-full text-sm text-ink">You can add at most {ADD_MAX} members at a time. Add these, then search for more.</p>}
        {enroll.isError ? <FormAlert>{errorMessage(enroll.error)}</FormAlert>
          : started !== null && <p role="status" className="text-sm text-app-muted">{started === 1 ? "Started 1 member." : `Started ${started} members.`}</p>}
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
    if (await askConfirm(`Stop these emails for ${run.member}? She gets none of the ones still ahead of her. This can’t be undone.`, "Stop her emails", true)) stop.mutate(run.id);
  };
  const manual = automation.trigger === "manual";
  return (
    <>
      {manual && (automation.status === "on"
        ? <AddMembers automation={automation} />
        : <p className={cn(meta, "text-[15px]")}>Only members you add here get these emails. Switch it on at the top to add them.</p>)}
      <Card title="Who’s in it" subtitle={runs.data ? `${runs.data.total} in all, newest first.` : "Each member and where she has got to, newest first."}>
        <QueryGate query={runs} what="members" problem={runs.data === undefined ? "We couldn’t load the members right now." : undefined}>
          {(data) => data.runs.length === 0
            ? (
              <div className={cn(pad, "py-5")}>
                <Empty icon="workflow">
                  {automation.status === "on" ? (manual ? "Nobody yet. Add members above." : "Nobody yet. Members show up here as they start.") : "Nobody yet. Members show up here once it’s switched on."}
                </Empty>
              </div>
            )
            : (
              <ul aria-label="Who’s in it" className="divide-y divide-app-rule">
                {data.runs.map((run) => {
                  const mine = stop.isPending && stop.variables === run.id;
                  return <RunRow key={run.id} run={run} automation={automation} neighborhoods={neighborhoods} stopping={mine} waiting={stop.isPending && !mine} onStop={() => void confirmStop(run)} />;
                })}
              </ul>
            )}
        </QueryGate>
        {stop.isError && <FormAlert className={cn(pad, "py-3")}>{errorMessage(stop.error)}</FormAlert>}
        {runs.data && pages > 1 && (
          <Pager label="Pages of members" prev="Newer" next="Older" atStart={page <= 1} atEnd={page >= pages} onPrev={() => setPage((p) => p - 1)} onNext={() => setPage((p) => p + 1)} className={cn(pad, "py-4")}>
            <p className={meta}>Page <Changing value={page} roll>{page}</Changing> of {pages}</p>
          </Pager>
        )}
      </Card>
    </>
  );
}
