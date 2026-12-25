// /admin/question: the weekly Lexicon question (task SYE-55). Set the question for this week or a later Monday,
// with up to four one-tap choices or none for a short written answer, and the profile tab whose visibility the
// answers follow. A question can be reworded until someone answers it; removing one takes its answers with it.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, DoneNote, Field, FormAlert, Input, LineField, LoadError, Loading, Select, TextButton } from "@/ui";
import { askConfirm } from "@/app/layout/confirm";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { Card, Chip } from "@/app/layout/app-ui";
import { cn } from "@/index";
import { errorMessage } from "@/features/account/helpers";
import { tabLabel } from "@/features/lexicon/prompts";
import { adminWeeksQuery, useRemoveWeeklyQuestion, useSetWeeklyQuestion } from "./queries";
import { WEEKLY_LIMITS, WEEKLY_TABS, addWeeks, weekLabel, type AdminWeek, type WeeklyTab } from "./weekly";

const meta = "text-[13px]/[1.5] text-app-muted";
/** How many Mondays ahead the form offers. */
const AHEAD = 8;
type Draft = { week: string; question: string; tab: WeeklyTab; choices: string[];
  /** The week's question as the form took it (`AdminWeek.saved`), null for none: another admin's save since is never overwritten. */
  was: string | null };
const blank = (week: string): Draft => ({ was: null, week, question: "", tab: "fun", choices: ["", "", "", ""] });
/** The form for a week: its saved question when it has one, else an empty one. */
const draftFor = (week: string, taken: AdminWeek[]): Draft => {
  const w = taken.find((t) => t.week === week);
  return w ? { was: w.saved, week, question: w.question, tab: w.tab, choices: [...w.choices, "", "", "", ""].slice(0, WEEKLY_LIMITS.choices) } : blank(week);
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
      {weeks.isError && !weeks.data ? <LoadError message={errorMessage(weeks.error)} error={weeks.error} onRetry={() => weeks.refetch()} />
        : !weeks.data || !draft ? <Loading className="px-3.5 py-3.5">Loading the questions…</Loading>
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
  draft: Draft; setDraft: React.Dispatch<React.SetStateAction<Draft | null>>; open: (d: Draft) => Promise<void>; current: string; taken: AdminWeek[];
}) {
  const save = useSetWeeklyQuestion();
  const id = React.useId();
  // The next few Mondays, and any later one that already has a question.
  const mondays = [...new Set([...Array.from({ length: AHEAD + 1 }, (_, i) => addWeeks(current, i)), ...taken.map((w) => w.week).filter((w) => w >= current)])].sort();
  const locked = taken.find((w) => w.week === draft.week && !w.editable);
  const choices = draft.choices.map((c) => c.trim()).filter(Boolean);
  const oneChoice = choices.length === 1;
  // Words typed while a save is on its way keep it: its answer is what the next save is made on (`was`).
  const settled = () => { if (!save.isPending) save.reset(); };
  const set = (patch: Partial<Draft>) => { settled(); setDraft((d) => d && { ...d, ...patch }); };
  // A week that has a question opens it, so saving rewords it rather than overwriting it unseen; an empty week keeps what's typed.
  const pickWeek = (week: string) => {
    settled();
    if (taken.some((w) => w.week === week)) void open(draftFor(week, taken));
    else setDraft((d) => d && { ...d, week, was: null });
  };
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (save.isPending) return;
    save.mutate({ week: draft.week, question: draft.question, tab: draft.tab, choices, was: draft.was }, {
      onSuccess: (now) => setDraft((d) => (d?.week === draft.week ? { ...d, was: now.weeks.find((w) => w.week === draft.week)?.saved ?? null } : d)),
    });
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 py-3.5 max-sm:gap-4">
      <div className="flex flex-wrap gap-3 max-sm:flex-col max-sm:gap-4">
        <Field id={`${id}-week`} label="Week" className="min-w-48">
          <Select value={draft.week} onValueChange={pickWeek}>
            {mondays.map((m) => <option key={m} value={m}>{weekLabel(m)}{m === current ? " (this week)" : ""}</option>)}
          </Select>
        </Field>
        <Field id={`${id}-tab`} label="Answers follow the tab" className="min-w-48">
          <Select value={draft.tab} onValueChange={(tab) => set({ tab: tab as WeeklyTab })}>
            {WEEKLY_TABS.map((t) => <option key={t} value={t}>{tabLabel(t)}</option>)}
          </Select>
        </Field>
      </div>
      <Field id={`${id}-q`} label="Question">
        <LineField value={draft.question} maxLength={WEEKLY_LIMITS.question} required onValue={(question) => set({ question })} />
      </Field>
      <fieldset className="flex flex-col gap-1">
        <legend className="twc-label max-sm:mb-1">One-tap choices <span className="normal-case tracking-normal text-app-muted">(optional: leave empty for a short written answer)</span></legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {draft.choices.map((c, i) => (
            <Input key={i} aria-label={`Choice ${i + 1}`} value={c} maxLength={WEEKLY_LIMITS.choice}
              onChange={(e) => set({ choices: draft.choices.map((x, j) => (j === i ? e.currentTarget.value : x)) })} />
          ))}
        </div>
      </fieldset>
      {oneChoice && <p className={meta}>Give at least two choices, or none for a short written answer.</p>}
      {locked && <p className={meta}>Members have answered {weekPhrase(locked.week)}’s question, so it can’t change.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" busy={save.isPending} busyLabel="Saving…" disabled={!!locked || oneChoice || !draft.question.trim()}>Save question</Button>
        <Button variant="outline" disabled={save.isPending} onClick={() => { save.reset(); setDraft({ ...blank(current), was: draftFor(current, taken).was }); }}>Clear</Button>
        <DoneNote show={save.isSuccess && save.variables.week === draft.week && sameDraft(draft, { ...draft, ...save.variables })}>Saved</DoneNote>
        {save.isError && <FormAlert>{errorMessage(save.error)}</FormAlert>}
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
        {w.editable && <TextButton onClick={onEdit} aria-label={`Edit the question for ${weekPhrase(w.week)}`} className="inline-flex min-h-11 items-center max-sm:min-w-11">Edit</TextButton>}
        <TextButton onClick={() => { void drop(); }} disabled={remove.isPending} aria-label={`Remove the question for ${weekPhrase(w.week)}`} className="inline-flex min-h-11 items-center">Remove</TextButton>
      </p>
      {remove.isError && <FormAlert>{errorMessage(remove.error)}</FormAlert>}
    </div>
  );
}
