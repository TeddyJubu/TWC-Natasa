// The member review form behind a personal link (/review?t=…): every problem at once, the browser's and then the
// shared check's, beside its field and in one summary; then POST /api/review. On success a confirmation replaces the form; the link is used up on the server.
import * as React from "react";
import { Icon } from "@/app/layout/twc";
import { Check, Choices, Field, Input, Notice, Section } from "@/features/applications/twc-fields";
import { Button, Field as PlainField, FormSent, Honeypot, Textarea } from "@/ui";
import { ErrorSummary } from "@/features/applications/error-summary";
import { useFormErrors } from "@/features/applications/form-errors";
import { FieldErrors } from "@/features/applications/form-state";
import { useCopy } from "@/features/form-copy/use-copy";
import { sendReview, type ReviewPrefill, type ReviewSubmission } from "./queries";
import { CORRECTIONS, INFO_FIELDS, LIMITS, MEMBERSHIP, PERMISSIONS, checkReview } from "./schema";

const INPUT_TYPE: Partial<Record<string, string>> = { email: "email" };
/** "Website or public social link" takes a handle too (her prefill may be one), so it is text with a URL keyboard. */
const INPUT_MODE: Partial<Record<string, "url">> = { website_social: "url" };
const AUTOCOMPLETE: Partial<Record<string, string>> = { full_name: "name", email: "email" };

export function ReviewForm({ token, prefill, send = sendReview }: {
  token: string; prefill: ReviewPrefill; send?: (input: ReviewSubmission) => Promise<void>;
}) {
  const t = useCopy();
  const [failure, setFailure] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState(false);
  const alert = React.useRef<HTMLDivElement>(null);
  const shown = useFormErrors();

  React.useEffect(() => {
    if (failure) alert.current?.focus();
  }, [failure]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const checked = checkReview({
      ...Object.fromEntries(data), public_fields: data.getAll("public_fields"), correction_requests: data.getAll("correction_requests"),
    });
    setFailure(null);
    if (!shown.report(event.currentTarget, "errors" in checked ? checked.errors : {}) || "errors" in checked) return;
    setBusy(true);
    try {
      await send({ ...checked.value, token, honeypot: String(data.get("honeypot") ?? "") });
      setDone(true);
    } catch (error) {
      setFailure((error as Error).message || "We couldn’t save your review just now. Please try again in a little while.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      // The form (and its focused button) is gone: FormSent takes the focus so it is announced.
      <FormSent kicker={t("Response received")} title={t("Thank you — your response is saved.")}>
        <p className="text-[17px]">{t("Your choices have been recorded. A person will review them before anything changes.")}</p>
        <ul>
          <li>Nothing is published automatically.</li>
          <li>If you asked for a correction or removal, it will be handled by a person who will contact you.</li>
          <li>This link is now closed and cannot be used again.</li>
        </ul>
      </FormSent>
    );
  }

  return (
    <FieldErrors.Provider value={shown.byField}>
    {/* noValidate: the browser would stop at the first problem; the summary lists them all. */}
    <form method="post" className="twc-form" noValidate onSubmit={submit} onChange={shown.onEdit} aria-busy={busy}>
      <div className="flex flex-col gap-12">
        <Section index="01 — Your information" title="Your information" description="Prefilled from our private records. Correct anything that has changed.">
          <div className="grid gap-[22px] sm:grid-cols-2">
            {INFO_FIELDS.map(({ name, label }, i) => (
              <Field key={name} id={`r-${name}`} label={label} optional={i > 1}>
                <Input name={name} type={INPUT_TYPE[name] ?? "text"} inputMode={INPUT_MODE[name]} required={i < 2} defaultValue={prefill.values[name]}
                  autoComplete={AUTOCOMPLETE[name]} maxLength={name === "full_name" ? LIMITS.name : name === "email" ? LIMITS.email : LIMITS.text}
                  placeholder={name === "website_social" ? "https://" : undefined} />
              </Field>
            ))}
          </div>
        </Section>
        <Section index="02 — Membership" title="Membership" description="Choose one.">
          <Choices type="radio" name={MEMBERSHIP.name} legend={MEMBERSHIP.legend} options={[...MEMBERSHIP.options]} />
        </Section>
        <Section index="03 — Permissions" title="Your permissions, separately" description="Each of these is its own decision. Say yes, no, or leave anything blank.">
          {PERMISSIONS.map((p) => (
            <Choices key={p.name} type="radio" name={p.name} legend={p.legend} options={[...p.options]} optional />
          ))}
          <p className="text-[13px] text-sb-muted">Leaving a question unanswered means we will treat it as unanswered — never as a yes.</p>
        </Section>
        <Section index="04 — Corrections" title="Corrections & removal requests" description="Tick anything you would like us to do. A person handles each request.">
          <fieldset className="flex min-w-0 flex-col gap-2 max-sm:gap-0">
            <legend className="sr-only">Corrections and removal requests</legend>
            {CORRECTIONS.map((c) => <Check key={c.value} name="correction_requests" value={c.value} label={c.label} />)}
          </fieldset>
          <PlainField id="correction_request" label={t("Anything we should correct, or details about your request")} optional>
            <Textarea name="other_note" rows={4} maxLength={LIMITS.note} />
          </PlainField>
          <Honeypot />
          <ErrorSummary ref={shown.summary} errors={shown.errors} />
          {failure && (
            <Notice titleAs="h3" ref={alert} tabIndex={-1} role="alert" tone="danger" title="One more thing" className="outline-none">
              <p>{failure}</p>
            </Notice>
          )}
          <div>
            <Button type="submit" busy={busy}>{t("Submit my review")} <Icon name="arrow" className="twc-arrow" /></Button>
          </div>
        </Section>
      </div>
    </form>
    </FieldErrors.Provider>
  );
}
