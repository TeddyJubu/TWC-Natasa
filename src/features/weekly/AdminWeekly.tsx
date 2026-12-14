// /admin/question: the weekly Lexicon question (task SYE-55). Set the question for this week or a later Monday,
// with up to four one-tap choices or none for a short written answer, and the profile tab whose visibility the
// answers follow. A question can be reworded until someone answers it; removing one takes its answers with it.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { DoneNote } from "@/ui";
import { askConfirm } from "@/app/layout/confirm";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { Card, Chip, InlineError } from "@/app/layout/app-ui";
import { cn, SelectControl } from "@/index";
import { fieldClass, growField, linkClass, primaryButton, secondaryButton } from "@/app/layout/app-classes";
import { GrowText } from "@/app/layout/GrowText";
import { errorMessage } from "@/features/account/helpers";
import { tabLabel } from "@/features/lexicon/prompts";
import { adminWeeksQuery, useRemoveWeeklyQuestion, useSetWeeklyQuestion } from "./queries";
import { WEEKLY_LIMITS, WEEKLY_TABS, addWeeks, weekLabel, type AdminWeek, type WeeklyTab } from "./weekly";

const meta = "text-[13px]/[1.5] text-app-muted";
/** How many Mondays ahead the form offers. */
const AHEAD = 8;
type Draft = { week: string; question: string; tab: WeeklyTab; choices: string[] };
const blank = (week: string): Draft => ({ week, question: "", tab: "fun", choices: ["", "", "", ""] });
/** The form for a week: its saved question when it has one, else an empty one. */
const draftFor = (week: string, taken: AdminWeek[]): Draft => {
  const w = taken.find((t) => t.week === week);
  return w ? { week, question: w.question, tab: w.tab, choices: [...w.choices, "", "", "", ""].slice(0, WEEKLY_LIMITS.choices) } : blank(week);
};
/** What the server would store: one-spaced lines, empty choices dropped. */
const tidy = (s: string) => s.trim().replace(/\s+/g, " ");
/** "week of December 7", for inside a sentence. */
const weekPhrase = (week: string) => weekLabel(week).replace(/^Week/, "week");
const sameDraft = (a: Draft, b: Draft) =>
  tidy(a.question) === tidy(b.question) && a.tab === b.tab
  && a.choices.map(tidy).filter(Boolean).join("\n") === b.choices.map(tidy).filter(Boolean).join("\n");

export function WeeklyQuestionPanel() {
  const weeks = useQuery(adminWeeksQuery);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  // This week's question when it has one, so opening the page leaves nothing unsaved.
  React.useEffect(() => { if (weeks.data && !draft) setDraft(draftFor(weeks.data.current, weeks.data.weeks)); }, [weeks.data, draft]);
  const dirty = !!draft && !!weeks.data && !sameDraft(draft, draftFor(draft.week, weeks.data.weeks));
  useUnsavedGuard(dirty, "the weekly question");
  /** Puts another week in the form, asking first when that would drop unsaved changes. */
  const open = async (next: Draft) => {
    if (dirty && !(await askConfirm("Discard your changes to the question?", "Discard changes", true))) return;
    setDraft(next);
  };
  return (
    <Card id="question" title="Weekly question" subtitle="One question a week, from Monday. Members answer from the feed and their account.">
      {weeks.isError ? <InlineError message={errorMessage(weeks.error)} onRetry={() => void weeks.refetch()} />
        : !weeks.data || !draft ? <p className={meta}>Loading the questions…</p>
        : (
          <>
            <QuestionForm draft={draft} setDraft={setDraft} open={open} current={weeks.data.current} taken={weeks.data.weeks} />
            {weeks.data.weeks.length === 0
              ? <p className={cn(meta, "px-3.5 py-3")}>No questions yet.</p>
              : weeks.data.weeks.map((w) => (
                <WeekRow key={w.week} week={w} editing={dirty && draft.week === w.week} onEdit={() => void open(draftFor(w.week, weeks.data.weeks))}
                  // The week open in the form is gone: the form starts that week afresh, so Save can't bring it back unseen.
                  onRemoved={() => { if (draft.week === w.week) setDraft(blank(w.week)); }} />
              ))}
          </>
        )}
    </Card>
  );
}

function QuestionForm({ draft, setDraft, open, current, taken }: {
  draft: Draft; setDraft: (d: Draft) => void; open: (d: Draft) => Promise<void>; current: string; taken: AdminWeek[];
}) {
  const save = useSetWeeklyQuestion();
  const id = React.useId();
  // The next few Mondays, and any later one that already has a question.
  const mondays = [...new Set([...Array.from({ length: AHEAD + 1 }, (_, i) => addWeeks(current, i)), ...taken.map((w) => w.week).filter((w) => w >= current)])].sort();
  const locked = taken.find((w) => w.week === draft.week && !w.editable);
  const choices = draft.choices.map((c) => c.trim()).filter(Boolean);
  const oneChoice = choices.length === 1;
  const set = (patch: Partial<Draft>) => { save.reset(); setDraft({ ...draft, ...patch }); };
  // A week that has a question opens it, so saving rewords it rather than overwriting it unseen; an empty week keeps what's typed.
  const pickWeek = (week: string) => {
    save.reset();
    if (taken.some((w) => w.week === week)) void open(draftFor(week, taken));
    else setDraft({ ...draft, week });
  };
  function submit(e: React.FormEvent) {
    e.preventDefault();
    save.mutate({ week: draft.week, question: draft.question, tab: draft.tab, choices });
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 py-3.5 max-sm:gap-4 sm:px-3.5">
      <div className="flex flex-wrap gap-3 max-sm:flex-col max-sm:gap-4">
        <div className="flex min-w-48 flex-col gap-1">
          <label htmlFor={`${id}-week`} className={meta}>Week</label>
          <SelectControl id={`${id}-week`} value={draft.week} onValueChange={pickWeek} className={fieldClass}>
            {mondays.map((m) => <option key={m} value={m}>{weekLabel(m)}{m === current ? " (this week)" : ""}</option>)}
          </SelectControl>
        </div>
        <div className="flex min-w-48 flex-col gap-1">
          <label htmlFor={`${id}-tab`} className={meta}>Answers follow the tab</label>
          <SelectControl id={`${id}-tab`} value={draft.tab} onValueChange={(tab) => set({ tab: tab as WeeklyTab })} className={fieldClass}>
            {WEEKLY_TABS.map((t) => <option key={t} value={t}>{tabLabel(t)}</option>)}
          </SelectControl>
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-q`} className={meta}>Question</label>
        <GrowText oneLine id={`${id}-q`} className={growField} value={draft.question} maxLength={WEEKLY_LIMITS.question} required
          onText={(question) => set({ question })} />
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className={cn(meta, "max-sm:mb-1")}>One-tap choices (optional: leave empty for a short written answer)</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {draft.choices.map((c, i) => (
            <input key={i} aria-label={`Choice ${i + 1}`} className={fieldClass} value={c} maxLength={WEEKLY_LIMITS.choice}
              onChange={(e) => set({ choices: draft.choices.map((x, j) => (j === i ? e.currentTarget.value : x)) })} />
          ))}
        </div>
      </fieldset>
      {oneChoice && <p className={meta}>Give at least two choices, or none for a short written answer.</p>}
      {locked && <p className={meta}>Members have answered {weekPhrase(locked.week)}’s question, so it can’t change.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={save.isPending || !!locked || oneChoice || !draft.question.trim()} className={primaryButton}>
          {save.isPending ? "Saving…" : "Save question"}
        </button>
        <button type="button" onClick={() => { save.reset(); setDraft(blank(current)); }} className={secondaryButton}>Clear</button>
        <DoneNote show={save.isSuccess}>Saved</DoneNote>
        {save.isError && <p role="alert" className="text-sm">{errorMessage(save.error)}</p>}
      </div>
    </form>
  );
}

function WeekRow({ week: w, editing, onEdit, onRemoved }: { week: AdminWeek; editing: boolean; onEdit: () => void; onRemoved: () => void }) {
  const remove = useRemoveWeeklyQuestion();
  async function drop() {
    const answers = w.answers ? `Its ${w.answers} answer${w.answers === 1 ? "" : "s"} go with it.` : "No one has answered it.";
    const edits = editing ? " Your unsaved changes to it in the form go too." : "";
    if (!(await askConfirm(`Remove the question for ${weekPhrase(w.week)}? ${answers}${edits}`, "Remove question", true))) return;
    remove.mutate({ week: w.week, answers: w.answers }, { onSuccess: onRemoved });
  }
  return (
    <div className="flex flex-col gap-1.5 border-t border-app-rule px-3.5 py-3.5">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{weekLabel(w.week)}</span>
        {w.current && <Chip tone="ok">This week</Chip>}
        <span className={meta}>{tabLabel(w.tab)} · {w.answers} answer{w.answers === 1 ? "" : "s"}</span>
      </p>
      <p>{w.question}</p>
      {w.choices.length > 0 && <p className={meta}>Choices: {w.choices.join(" · ")}</p>}
      <p className="flex flex-wrap gap-4">
        {w.editable && <button type="button" onClick={onEdit} aria-label={`Edit the question for ${weekPhrase(w.week)}`} className={cn(linkClass, "inline-flex min-h-11 items-center max-sm:min-w-11")}>Edit</button>}
        <button type="button" onClick={drop} disabled={remove.isPending} aria-label={`Remove the question for ${weekPhrase(w.week)}`} className={cn(linkClass, "inline-flex min-h-11 items-center")}>Remove</button>
      </p>
      {remove.isError && <p role="alert" className="text-sm">{errorMessage(remove.error)}</p>}
    </div>
  );
}
