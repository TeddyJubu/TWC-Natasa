// The Weekly Spotlight form behind a personal link (/spotlight?t=…): every problem at once, the browser's and then the
// shared check's, beside its field and in one summary; then POST /api/spotlight. On success a confirmation replaces the form; the link is used up on the server.
import * as React from "react";
import { Icon } from "@/app/layout/twc";
import { Choices, Field, Input, Notice, Section } from "@/features/applications/twc-fields";
import { ErrorSummary } from "@/features/applications/error-summary";
import { useFormErrors } from "@/features/applications/form-errors";
import { FieldErrors } from "@/features/applications/form-state";
import { sendSpotlight, type SpotlightPrefill, type SpotlightSubmission } from "./queries";
import { IDENTITY, SPOTLIGHT_LIMITS, SPOTLIGHT_QUESTIONS, checkSpotlight, fieldName, spotlightLabel } from "./spotlight";

const SECTIONS = [
  { section: 2, index: "02 — Your story", title: "Your story", description: "In your own words. The first four are required." },
  { section: 3, index: "03 — The community", title: "The community", description: "All optional — answer whatever you like." },
] as const;

export function SpotlightForm({ token, prefill, send = sendSpotlight }: {
  token: string; prefill: SpotlightPrefill; send?: (input: SpotlightSubmission) => Promise<void>;
}) {
  const [failure, setFailure] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState(false);
  // Correcting her neighborhood above keeps the area question below right.
  const [neighborhood, setNeighborhood] = React.useState(prefill.values.neighborhood);
  const alert = React.useRef<HTMLDivElement>(null);
  const thanks = React.useRef<HTMLDivElement>(null);
  const shown = useFormErrors();

  React.useEffect(() => {
    if (failure) alert.current?.focus();
  }, [failure]);
  React.useEffect(() => {
    if (done) thanks.current?.focus();
  }, [done]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    const checked = checkSpotlight(data);
    setFailure(null);
    if (!shown.report(event.currentTarget, "errors" in checked ? checked.errors : {})) return;
    setBusy(true);
    try {
      await send({ ...data, token, honeypot: data.honeypot ?? "" });
      setDone(true);
    } catch (error) {
      setFailure((error as Error).message || "We couldn’t save your answers just now. Please try again in a little while.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div ref={thanks} tabIndex={-1} role="status" className="twc-fdone twc-c-lime">
        <p className="twc-fmono">Answers received</p>
        <h2 className="twc-h3">Thank you.</h2>
        <p className="text-[17px]">Your answers are with The Women’s Collective. We’ll be in touch before anything is published.</p>
        <ul className="list-disc pl-5 text-[15px]">
          <li>Nothing is published automatically.</li>
          <li>This link is now closed and cannot be used again.</li>
        </ul>
      </div>
    );
  }

  const pending = { "aria-disabled": busy || undefined, className: "aria-disabled:cursor-progress" };
  return (
    <FieldErrors.Provider value={shown.byField}>
    {/* noValidate: the browser would stop at the first problem; the summary lists them all. */}
    <form method="post" className="twc-form" noValidate onSubmit={submit} onChange={shown.onEdit} aria-busy={busy}>
      <div className="flex flex-col gap-12">
        <Section index="01 — About you" title="About you" description="Prefilled from our private records. Correct anything that has changed.">
          <div className="grid gap-[22px] sm:grid-cols-2">
            {IDENTITY.map(({ name, label }, i) => (
              <Field key={name} id={`s-${name}`} label={label} optional={i > 0}>
                <Input name={name} required={i === 0} defaultValue={prefill.values[name]} autoComplete={name === "full_name" ? "name" : undefined}
                  maxLength={SPOTLIGHT_LIMITS.identity} onChange={name === "neighborhood" ? (e) => setNeighborhood(e.currentTarget.value) : undefined} />
              </Field>
            ))}
          </div>
        </Section>
        {SECTIONS.map((s) => (
          <Section key={s.section} index={s.index} title={s.title} description={s.description}>
            {SPOTLIGHT_QUESTIONS.filter((q) => q.section === s.section).map((q) => {
              const name = fieldName(q.key);
              if (q.kind === "yesno") return <Choices key={name} type="radio" name={name} legend={q.label} options={["Yes", "No"]} optional />;
              return (
                <Field key={name} id={`s-${name}`} label={spotlightLabel(q, neighborhood)} optional={!q.required} hint={q.help}>
                  {q.kind === "url"
                    ? <Input name={name} type="url" placeholder="https://" maxLength={SPOTLIGHT_LIMITS.answer} />
                    : <textarea name={name} className="twc-input" rows={4} required={q.required} maxLength={SPOTLIGHT_LIMITS.answer} />}
                </Field>
              );
            })}
          </Section>
        ))}
        {/* Honeypot: off-screen and out of the tab order and accessibility tree; people never fill it, bots do. */}
        <p aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label>If you can see this, leave it empty <input name="honeypot" type="text" tabIndex={-1} autoComplete="off" defaultValue="" /></label>
        </p>
        <div className="flex flex-col gap-6">
          <ErrorSummary ref={shown.summary} errors={shown.errors} />
          {failure && (
            <Notice titleAs="h3" ref={alert} tabIndex={-1} role="alert" tone="danger" title="One more thing" className="outline-none">
              <p>{failure}</p>
            </Notice>
          )}
          <div>
            <button type="submit" {...pending} className={`twc-btn ${pending.className}`}>Send my Spotlight answers <Icon name="arrow" className="twc-arrow" /></button>
          </div>
        </div>
      </div>
    </form>
    </FieldErrors.Provider>
  );
}
