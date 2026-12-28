// A custom form's questions on the canvas kit (numbered on hairlines, twc-forms.css): every problem at once, the browser's
// and then the shared check's, beside its field and in one summary; then POST /api/forms/<slug>. `onSent` moves on to
// the thank-you page.
import * as React from "react";
import { Icon } from "@/app/layout/twc";
import { Choices, Field, Input, LongAnswer, Notice, Select } from "@/features/applications/twc-fields";
import { Button, Honeypot } from "@/ui";
import { ErrorSummary } from "@/features/applications/error-summary";
import { useFormErrors } from "@/features/applications/form-errors";
import { FieldErrors } from "@/features/applications/form-state";
import { Refusal } from "@/app/refusal";
import { readPublicForm, sendFormAnswers, type FormSubmission, type PublicForm } from "./queries";
import { checkAnswers, choicesOf, MAX_VALUE, type Answers, type Question } from "./schema";

const INPUT: Partial<Record<Question["type"], { type: string; autoComplete?: string; inputMode?: "decimal" }>> = {
  short: { type: "text" }, email: { type: "email", autoComplete: "email" }, phone: { type: "tel", autoComplete: "tel" },
  url: { type: "url" }, number: { type: "text", inputMode: "decimal" }, date: { type: "date" },
};

function QuestionField({ q, kept }: { q: Question; /** What she had written before the questions changed: a question drawn as another kind of field starts from it. */ kept?: string | string[] }) {
  const id = `q-${q.key}`;
  const optional = !q.required;
  const words = typeof kept === "string" ? kept : undefined;
  if (q.type === "radio" || q.type === "yesno" || q.type === "checkboxes") {
    return <Choices type={q.type === "checkboxes" ? "checkbox" : "radio"} name={q.key} legend={q.label} options={choicesOf(q)} hint={q.help} optional={optional} required={q.required} defaultValue={words} />;
  }
  if (q.type === "dropdown") {
    return (
      <Field id={id} label={q.label} optional={optional} hint={q.help}>
        <Select name={q.key} required={q.required} defaultValue={choicesOf(q).some((c) => c.value === words) ? words : ""}>
          <option value="">Choose…</option>
          {choicesOf(q).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
      </Field>
    );
  }
  if (q.type === "paragraph") {
    return <Field id={id} label={q.label} optional={optional} hint={q.help}><LongAnswer name={q.key} required={q.required} rows={5} maxLength={MAX_VALUE} defaultValue={words} /></Field>;
  }
  return <Field id={id} label={q.label} optional={optional} hint={q.help}><Input name={q.key} required={q.required} maxLength={MAX_VALUE} defaultValue={words} {...INPUT[q.type]} /></Field>;
}

/**
 * A dropdown is drawn afresh when its choices change, so it never goes on showing one that has been taken away; and
 * ticks and pick-ones are never each other's boxes, so a question turned from one into the other starts from `carried`.
 */
const fieldKey = (q: Question) => (q.type === "dropdown" ? JSON.stringify([q.key, choicesOf(q).map((c) => c.value)]) : q.type === "checkboxes" ? `${q.key}:many` : q.key);

const WORDS = new Set<Question["type"]>(["short", "paragraph"]);
/** Her answers for the questions as they are now: one she picked, asked in words since, keeps the choice's words, never its stored value. */
function carried(was: Question[], now: Question[], answers: Answers): Answers {
  const kept = { ...answers };
  for (const q of was) {
    const next = now.find((n) => n.key === q.key);
    if (!next || !choicesOf(q).length) continue;
    const picked = [kept[q.key] ?? []].flat();
    if (choicesOf(next).length) {
      // Several could be ticked and now one is asked for: a lone tick stays hers, of more she picks again.
      if (q.type === "checkboxes" && next.type !== "checkboxes") kept[q.key] = picked.length === 1 ? picked[0]! : "";
      continue;
    }
    kept[q.key] = WORDS.has(next.type) ? choicesOf(q).filter((c) => picked.includes(c.value)).map((c) => c.label).join(", ") : "";
  }
  return kept;
}

/** What she answered to questions no longer on the form, in words, for her to copy. */
const dropped = (was: Question[], now: Question[], answers: Answers) => was.filter((q) => !now.some((n) => n.key === q.key)).flatMap((q) => {
  const words = [answers[q.key] ?? []].flat().map((v) => choicesOf(q).find((c) => c.value === v)?.label ?? v.trim()).filter(Boolean).join(", ");
  return words ? [{ key: q.key, label: q.label, words }] : [];
});

const CHANGED = "This form has changed since you opened it. What you wrote is still here: check the questions below and send it again.";

export function CustomForm({ form: opened, onSent, send = sendFormAnswers, read = readPublicForm }: {
  form: PublicForm; onSent: () => void; send?: (slug: string, input: FormSubmission) => Promise<void>; read?: (slug: string) => Promise<PublicForm | null>;
}) {
  const [form, setForm] = React.useState(opened);
  const [kept, setKept] = React.useState<Answers>({});
  const [gone, setGone] = React.useState<{ key: string; label: string; words: string }[]>([]);
  const [failure, setFailure] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const alert = React.useRef<HTMLDivElement>(null);
  const shown = useFormErrors();

  React.useEffect(() => {
    if (failure) alert.current?.focus();
  }, [failure]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const answers: Answers = {};
    for (const q of form.questions) {
      if (q.type === "checkboxes") answers[q.key] = data.getAll(q.key).map(String);
      else answers[q.key] = String(data.get(q.key) ?? "");
    }
    const checked = checkAnswers(form.questions, answers);
    setFailure(null);
    if (!shown.report(event.currentTarget, "errors" in checked ? checked.errors : {}) || "errors" in checked) return;
    setBusy(true);
    try {
      await send(form.slug, { answers: checked.value, honeypot: String(data.get("honeypot") ?? ""), version: form.version });
      onSent();
    } catch (error) {
      // Answers that passed the check here and not on the server: an admin has changed the questions since. They are
      // drawn as they are now, each kept with what she typed (a field is its question's key).
      const now = error instanceof Refusal && error.status === 400 ? await read(form.slug).catch(() => null) : null;
      if (now && !now.closed && JSON.stringify(now.questions) !== JSON.stringify(form.questions)) {
        setKept(carried(form.questions, now.questions, answers));
        const off = dropped(form.questions, now.questions, answers);
        setGone((before) => [...before, ...off]);
        setForm(now);
        setFailure(CHANGED);
        return setBusy(false);
      }
      setFailure((error as Error).message || "We couldn’t send your answers just now. Please try again in a little while.");
      setBusy(false);
    }
  }

  return (
    <FieldErrors.Provider value={shown.byField}>
    {/* noValidate: the browser would stop at the first problem; the summary lists them all. */}
    <form method="post" className="twc-form flex max-w-[760px] flex-col gap-[22px]" noValidate onSubmit={submit} onChange={shown.onEdit} aria-busy={busy}>
      {form.questions.map((q) => <QuestionField key={fieldKey(q)} q={q} kept={kept[q.key]} />)}
      <Honeypot />
      <ErrorSummary ref={shown.summary} errors={shown.errors} />
      {failure && (
        <Notice titleAs="h3" ref={alert} tabIndex={-1} role="alert" tone="danger" title="One more thing" className="outline-none">
          <p>{failure}</p>
        </Notice>
      )}
      {gone.length > 0 && (
        <Notice titleAs="h3" title="No longer asked">
          <p>These questions were taken off the form, so what you wrote for them won’t be sent. Copy anything you want to keep.</p>
          {gone.map((g) => <p key={g.key} className="whitespace-pre-wrap break-words"><strong>{g.label}</strong>{"\n"}{g.words}</p>)}
        </Notice>
      )}
      <div>
        <Button type="submit" busy={busy}>Send <Icon name="arrow" className="twc-arrow" /></Button>
      </div>
    </form>
    </FieldErrors.Provider>
  );
}
