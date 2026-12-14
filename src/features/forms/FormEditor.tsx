// The sheet on a custom form's Questions tab: the form as visitors see it, in an ink frame, with every word edited in place —
// title, intro, questions (choices as the pills visitors tap) and the thank-you. Keys and choice values are made in
// form-draft.ts and never shown; the link, open/closed and the closed message live on the Settings tab, and a save
// sends only the sheet's own words, so it can never undo them. Writes go through saveAdminForm → saveForm / checkQuestions.
import * as React from "react";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { askConfirm } from "@/app/layout/confirm";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { cn, SelectControl } from "@/index";
import { primaryButton, ring, secondaryButton } from "@/app/layout/app-classes";
import { useFormBar } from "@/app/layout/form-bar";
import { GrowText } from "@/app/layout/GrowText";
import { Icon } from "@/app/layout/icons";
import type { QuestionType } from "./schema";
import { blankQuestion, NEEDS_CHOICES, sameQuestions, type DraftQuestion, type QuestionsDraft } from "./form-draft";
import { SHEET_CHANGED } from "./patch";

/** Question types in the words a visitor would use, grouped as in the picker. */
const TYPE_GROUPS: [group: string, types: [QuestionType, string][]][] = [
  ["Text", [["short", "Short answer"], ["paragraph", "Long answer"], ["email", "Email address"], ["phone", "Phone number"], ["url", "Website link"], ["number", "Number"], ["date", "Date"]]],
  ["Choice", [["radio", "Pick one"], ["dropdown", "Pick one from a list"], ["checkboxes", "Pick any"], ["yesno", "Yes or no"]]],
];
/** What the empty answer box says for each text type. */
const GHOST: Partial<Record<QuestionType, string>> = {
  short: "Short answer", paragraph: "Long answer", email: "name@example.com", phone: "Phone number", url: "https://", number: "0", date: "mm / dd / yyyy",
};
const CHOICE_NOTE: Partial<Record<QuestionType, string>> = {
  radio: "Visitors pick one.", checkboxes: "Visitors can pick any number.", dropdown: "Shown as a drop-down list; visitors pick one.",
};

/** Words edited in place: no box until you point at them (a dashed rule) or type in them (the focus ring). */
const ghost = cn("w-full rounded-sm border-b border-dashed border-transparent bg-transparent text-ink placeholder:text-app-muted/85 hover:border-app-muted/60 focus:border-transparent disabled:opacity-60", ring);
/** 44px on phones, as every control there (DESIGN.md, tap targets). */
const iconButton = cn("grid size-9 max-sm:size-11 shrink-0 place-items-center rounded-full text-app-muted transition-colors duration-150 hover:bg-ink/10 hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-app-muted", ring);
/** Its 22px corners are a pill's on one line and stay clear of the words when a long choice wraps. */
const pill = "inline-flex min-h-11 items-center rounded-[22px] bg-app text-[15px]/[1.3] font-medium text-ink shadow-[inset_0_0_0_1.5px_var(--color-ink)]";

/** A compact on/off switch for inside a question (the card-row `Toggle` is for settings rows). */
function CompactSwitch({ label, ...control }: { label: string } & Omit<React.ComponentProps<typeof Switch>, "children" | "className">) {
  return (
    <label className="air-pick flex cursor-pointer items-center gap-2.5 text-[13px] text-ink has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60">
      <Switch {...control} className="relative h-5.5 w-9.5 shrink-0 cursor-[inherit] rounded-full bg-ink/30 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-app-accent data-checked:bg-ink motion-reduce:transition-none">
        <SwitchThumb className="absolute top-0.75 left-0.75 size-4 rounded-full bg-app transition-transform duration-300 ease-snap data-checked:translate-x-4 motion-reduce:transition-none" />
      </Switch>
      {label}
    </label>
  );
}

/**
 * `changed`: the stored words moved on while this draft was open; Save gives way to `onLoadLatest`, which drops the
 * draft. `onDirty` tells the page whether there are unsaved words, so it knows when the sheet may follow a refetch.
 */
export function QuestionsEditor({ idPrefix, initial, busy, error, saved, changed, onSave, onDirty, onLoadLatest }: {
  idPrefix: string; initial: QuestionsDraft; busy?: boolean; error?: string | null; saved?: boolean; changed?: boolean;
  onSave: (draft: QuestionsDraft) => void; onDirty?: (dirty: boolean) => void; onLoadLatest?: () => void;
}) {
  const [values, setValues] = React.useState(initial);
  const [focusField, setFocusField] = React.useState<string | null>(null);
  const dirty = !sameQuestions(values, initial);
  React.useEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);
  const id = (field: string) => `${idPrefix}-${field}`;
  const qs = values.questions;

  // Leaving the page with unsaved words asks first: another page in the shell's dialog, the tab in the browser's.
  useUnsavedGuard(dirty, "this form’s name, intro, questions and thank-you");

  const bar = useFormBar(dirty || !!busy || !!changed || !!error, !!saved);

  // A newly added question or choice gets focus.
  React.useEffect(() => {
    if (!focusField) return;
    document.getElementById(focusField)?.focus();
    setFocusField(null);
  }, [focusField]);

  const set = (p: Partial<QuestionsDraft>) => setValues((v) => ({ ...v, ...p }));
  const setQuestions = (fn: (q: DraftQuestion[]) => DraftQuestion[]) => setValues((v) => ({ ...v, questions: fn(v.questions) }));
  const patch = (uid: string, p: Partial<DraftQuestion>) => setQuestions((list) => list.map((q) => (q.uid === uid ? { ...q, ...p } : q)));
  const move = (index: number, by: -1 | 1) => setQuestions((list) => {
    const next = [...list];
    [next[index], next[index + by]] = [next[index + by]!, next[index]!];
    return next;
  });
  const add = () => {
    const q = blankQuestion(qs.map((x) => x.key));
    setQuestions((list) => [...list, q]);
    setFocusField(id(`${q.uid}-label`));
  };
  const remove = async (q: DraftQuestion, n: number) => {
    if (q.label.trim() && !(await askConfirm(`Remove question ${n}, “${q.label.trim()}”? Answers already sent keep it in the CSV.`, "Remove question", true))) return;
    setQuestions((list) => list.filter((x) => x.uid !== q.uid));
  };
  const setType = (q: DraftQuestion, type: QuestionType) =>
    patch(q.uid, { type, choices: NEEDS_CHOICES.has(type) && q.choices.length === 0 ? [{ value: "", label: "" }, { value: "", label: "" }] : q.choices });
  const setChoice = (q: DraftQuestion, i: number, label: string) => patch(q.uid, { choices: q.choices.map((c, j) => (j === i ? { ...c, label } : c)) });
  const addChoice = (q: DraftQuestion) => {
    if (q.choices.length >= 40) return;
    patch(q.uid, { choices: [...q.choices, { value: "", label: "" }] });
    setFocusField(id(`${q.uid}-choice-${q.choices.length}`));
  };

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !dirty || changed) return;
    onSave(values);
  }
  // Enter in a one-line box never saves the live form by accident; only the Save button does.
  const noEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter") e.preventDefault(); };

  return (
    <form onSubmit={submit} aria-label="Questions" className="mx-auto flex w-full max-w-185 flex-col">
      <p className="mb-2 px-1 font-display text-[22px]/[1.2] font-extrabold [font-stretch:75%] text-app-accent">psst — <span className="pointer-coarse:hidden">click</span><span className="hidden pointer-coarse:inline">tap</span> any words to change them</p>

      <div className="flex flex-col gap-7 bg-app px-5 py-8 shadow-[inset_0_0_0_1.5px_var(--color-ink)] sm:px-12 sm:py-12">
        <div className="flex flex-col gap-3">
          <GrowText oneLine aria-label="Form name" required maxLength={80} value={values.name} disabled={busy} placeholder="Name your form"
            onKeyDown={noEnter} onText={(name) => set({ name })} className={cn(ghost, "font-display text-[32px]/[1.15] tracking-[-0.5px] max-sm:py-1 sm:text-[40px]/[1.1]")} />
          <GrowText aria-label="Intro" maxLength={1200} value={values.intro} disabled={busy}
            placeholder="Add an intro: a line or two about what this is for. A blank line starts a new paragraph."
            onText={(intro) => set({ intro })} className={cn(ghost, "text-base/[1.6] max-sm:min-h-11 max-sm:py-2")} />
        </div>

        <ol className="flex flex-col gap-1">
          {qs.map((q, index) => {
            const n = index + 1;
            const qid = (field: string) => id(`${q.uid}-${field}`);
            return (
              <li key={q.uid} className="max-sm:border-t max-sm:border-app-rule">
                {/* A fieldset is as wide as its longest line unless told otherwise (min-w-0). On a phone its number and
                    buttons share a strip over the question, so the words get the sheet's whole width. */}
                <fieldset className="relative -mx-3 min-w-0 rounded-md px-3 py-4 transition-colors duration-150 focus-within:bg-app-sunken max-sm:pt-1 sm:-mx-5 sm:px-5">
                  <legend className="sr-only">Question {n}</legend>
                  <div className="flex items-start gap-2 max-sm:flex-col max-sm:items-stretch max-sm:gap-0 sm:gap-3">
                    <span aria-hidden className="twc-index w-6 shrink-0 pt-1.5 tabular-nums max-sm:flex max-sm:h-11 max-sm:items-center max-sm:pt-0 sm:w-7">{String(n).padStart(2, "0")}</span>
                    <div className="flex min-w-0 flex-1 flex-col gap-2.5">
                      <div className="flex items-start gap-1">
                        <GrowText oneLine id={qid("label")} aria-label="Question" required maxLength={300} value={q.label} disabled={busy} placeholder="Type your question"
                          onKeyDown={noEnter} onText={(label) => patch(q.uid, { label })} className={cn(ghost, "min-w-0 flex-1 py-1 text-[17px]/[1.4] font-medium max-sm:min-h-11 max-sm:py-2.5")} />
                        <div className="flex shrink-0 items-center max-sm:absolute max-sm:top-1 max-sm:right-0">
                          <button type="button" className={iconButton} disabled={busy || index === 0} aria-label={`Move question ${n} up`} onClick={() => move(index, -1)}><Icon name="arrow-up" className="size-4" /></button>
                          <button type="button" className={iconButton} disabled={busy || index === qs.length - 1} aria-label={`Move question ${n} down`} onClick={() => move(index, 1)}><Icon name="arrow-down" className="size-4" /></button>
                          <button type="button" className={iconButton} disabled={busy || qs.length <= 1} aria-label={`Remove question ${n}`} onClick={() => remove(q, n)}><Icon name="trash" className="size-4" /></button>
                        </div>
                      </div>
                      <GrowText oneLine aria-label="Help text (optional)" maxLength={500} value={q.help} disabled={busy} placeholder="Add a note (optional)"
                        onKeyDown={noEnter} onText={(help) => patch(q.uid, { help })} className={cn(ghost, "text-[13px]/[1.5] text-app-muted max-sm:-mt-2.5 max-sm:min-h-11 max-sm:py-2.5 max-sm:text-base/[1.5]")} />

                      {NEEDS_CHOICES.has(q.type)
                        ? (
                          <div role="group" aria-label={`Question ${n} choices`} className="flex flex-col gap-2">
                            <div className="flex flex-wrap gap-2">
                              {q.choices.map((c, i) => (
                                <span key={i} className={cn(pill, "max-w-full gap-0.5 pr-1 pl-4.5 max-sm:gap-0 max-sm:pr-0 max-sm:text-base/[1.3] has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-app-accent")}>
                                  <GrowText oneLine id={qid(`choice-${i}`)} aria-label={`Question ${n}, choice ${i + 1}`} maxLength={200} value={c.label} disabled={busy} required={i === 0}
                                    cols={Math.max(c.label.length, c.label ? 2 : 6)} placeholder="Choice"
                                    onText={(label) => setChoice(q, i, label)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addChoice(q); } }}
                                    className="min-w-[2ch] bg-transparent outline-none placeholder:text-app-muted/85 max-sm:py-3 sm:max-w-[40ch]" />
                                  <button type="button" disabled={busy || q.choices.length <= 1} aria-label={`Remove choice ${i + 1} of question ${n}`}
                                    onClick={() => patch(q.uid, { choices: q.choices.filter((_, j) => j !== i) })}
                                    className={cn(iconButton, "size-8 max-sm:size-11")}><Icon name="x" className="size-3.5" /></button>
                                </span>
                              ))}
                              <button type="button" disabled={busy || q.choices.length >= 40} onClick={() => addChoice(q)}
                                className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-full border-[1.5px] border-dashed border-app-muted/60 px-4 text-[15px]/[1.3] font-medium text-app-muted transition-colors duration-150 hover:border-ink hover:text-ink disabled:opacity-50", ring)}>
                                <Icon name="plus" className="size-3.5" />Add choice
                              </button>
                            </div>
                            <p className="text-[13px] text-app-muted">{CHOICE_NOTE[q.type]}</p>
                          </div>
                        )
                        : q.type === "yesno"
                          ? <div aria-hidden className="flex gap-2">{["Yes", "No"].map((c) => <span key={c} className={cn(pill, "px-4.5")}>{c}</span>)}</div>
                          : <div aria-hidden className={cn("twc-input pointer-events-none text-app-muted/85 select-none", q.type === "paragraph" && "min-h-28 rounded-none px-3.5 py-3")}>{GHOST[q.type]}</div>}

                      <div className="flex items-center gap-x-6 gap-y-2 pt-0.5 max-sm:items-end max-sm:gap-x-4 sm:flex-wrap">
                        <div className="flex items-center gap-2 text-[13px] text-app-muted max-sm:min-w-0 max-sm:flex-1 max-sm:flex-col max-sm:items-stretch max-sm:gap-1">
                          <label htmlFor={id(`${q.uid}-type`)}>Answer type</label>
                          <SelectControl id={id(`${q.uid}-type`)} value={q.type} disabled={busy} onValueChange={(next) => setType(q, next as QuestionType)}
                            className={cn("min-h-11 cursor-pointer rounded-full bg-app py-1 pr-2 pl-3 text-[13px] text-ink shadow-[inset_0_0_0_1.5px_var(--color-ink)] disabled:opacity-60", ring)}>
                            {TYPE_GROUPS.map(([group, types]) => (
                              <optgroup key={group} label={group}>{types.map(([t, label]) => <option key={t} value={t}>{label}</option>)}</optgroup>
                            ))}
                          </SelectControl>
                        </div>
                        <CompactSwitch label="Required" checked={q.required} disabled={busy} onCheckedChange={(required) => { patch(q.uid, { required }); }} />
                      </div>
                    </div>
                  </div>
                </fieldset>
              </li>
            );
          })}
        </ol>

        <button type="button" disabled={busy || qs.length >= 80} onClick={add}
          className={cn("flex min-h-14 w-full items-center justify-center gap-2 border-[1.5px] border-dashed border-ink text-[15px] font-medium text-ink transition-colors duration-150 hover:border-ink hover:bg-app-sunken disabled:opacity-50", ring)}>
          <Icon name="plus" className="size-4" />Add question
        </button>

        <div className="flex flex-col gap-2 border-t border-dashed border-app-muted/60 pt-6">
          <label htmlFor={id("thanks")} className="twc-eyebrow">After they send it</label>
          <GrowText id={id("thanks")} maxLength={600} value={values.thanks} disabled={busy}
            placeholder="Your thank-you message. Leave it blank for the standard one."
            onText={(thanks) => set({ thanks })} className={cn(ghost, "text-base/[1.6] max-sm:min-h-11 max-sm:py-2")} />
        </div>
      </div>

      <div {...bar} className="air-formbar mt-5 flex flex-wrap items-center justify-between gap-3 bg-app p-2.5 shadow-[0_0_0_1.5px_var(--color-ink),6px_6px_0_var(--color-ink)] sm:p-3.5">
        {changed || error
          ? <p role="alert" className="max-w-[70ch] px-1.5 text-sm text-danger">{changed ? SHEET_CHANGED : error}</p>
          : <p role="status" className="px-1.5 text-sm text-app-muted">{dirty ? "Unsaved changes" : saved ? "Saved. Visitors see this version now." : "No unsaved changes"}</p>}
        <div className="flex flex-wrap gap-2.5">
          {changed
            ? <button type="button" className={primaryButton} disabled={busy} onClick={onLoadLatest}>Load the latest version</button>
            : (
              <>
                {dirty && <button type="button" className={secondaryButton} disabled={busy} onClick={() => setValues(initial)}>Discard changes</button>}
                <button type="submit" className={primaryButton} disabled={busy || !dirty}>Save changes</button>
              </>
            )}
        </div>
      </div>
    </form>
  );
}
