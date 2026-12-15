// The /partnerships inquiry form: inline errors from the shared check, then POST /api/partnerships; on success
// a confirmation replaces the form. Same shape as ContactForm.
import { useRef, useState, type FormEvent } from "react";
import { Icon } from "@/app/layout/twc";
import { Button, Checkbox, Choices, Field, FormSent, Honeypot, Input, Notice, Textarea } from "@/ui";
import { useCopy } from "@/features/form-copy/use-copy";
import { sendPartnership } from "./partnership-mutation";
import { checkPartnership, INTERESTS, PARTNERSHIP_LIMITS as L, type Interest, type PartnershipErrors, type PartnershipField, type PartnershipInput } from "./partnership";

const FIELDS: PartnershipField[] = ["name", "email", "business", "interest", "message", "consent"];

/** `interest`: the choice a "Ways to partner" button made for her, which she can change; null until one is made. */
export function PartnershipForm({ interest, onInterest, send = sendPartnership }: {
  interest: Interest | null; onInterest: (interest: Interest) => void; send?: (input: PartnershipInput) => Promise<void>;
}) {
  const t = useCopy();
  const [found, setErrors] = useState<PartnershipErrors>({});
  // An answered question's complaint goes at once; a "Ways to partner" button can answer the interest from outside the form.
  const errors: PartnershipErrors = interest ? { ...found, interest: undefined } : found;
  const [failure, setFailure] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const checked = checkPartnership(Object.fromEntries(new FormData(event.currentTarget)));
    setFailure(null);
    if ("errors" in checked) {
      setErrors(checked.errors);
      if (checked.errors.form) setFailure(checked.errors.form);
      const first = FIELDS.find((f) => checked.errors[f]);
      form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setErrors({});
    setSending(true);
    try {
      await send(checked.value);
      setSentTo(checked.value.email);
    } catch (error) {
      setFailure((error as Error).message || "We couldn’t send your inquiry just now. Please try again in a little while.");
    } finally {
      setSending(false);
    }
  }

  // FormSent takes the focus as it is drawn: the form it replaces is much taller, so without that she is left below it.
  if (sentTo) {
    return (
      <FormSent size="large" titleAs="h3" kicker={t("Inquiry received")} title={t("Thanks for writing.")}>
        <p className="text-[17px] [overflow-wrap:anywhere]">We’ll be in touch at {sentTo}.</p>
      </FormSent>
    );
  }

  // The first wrong answer takes the focus, so its line isn't announced a second time.
  return (
    <form method="post" ref={form} onSubmit={submit} noValidate aria-label="Partnership inquiry"
      onChange={(e) => { const { name } = e.target as unknown as HTMLInputElement; setErrors((now) => ({ ...now, [name]: undefined })); }}
      className="twc-form flex flex-col gap-6">
      <Honeypot id="p-honeypot" />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-5">
        <Field id="p-name" label={t("Your name")} error={errors.name} announce={false}>
          <Input name="name" type="text" autoComplete="name" required maxLength={L.name} />
        </Field>
        <Field id="p-email" label={t("Email")} error={errors.email} announce={false}>
          <Input name="email" type="email" autoComplete="email" required maxLength={L.email} />
        </Field>
      </div>
      <Field id="p-business" label={t("Business")} optional error={errors.business} announce={false}>
        <Input name="business" type="text" autoComplete="organization" maxLength={L.business} />
      </Field>
      <Choices name="interest" type="radio" legend={t("I’m interested in")} options={[...INTERESTS]}
        value={interest ? [interest] : []} onValueChange={([chosen]) => chosen && onInterest(chosen as Interest)}
        error={errors.interest} announce={false} />
      <Field id="p-message" label={t("What did you have in mind?")} hint={t("A couple of sentences is plenty. Include your neighborhood if it’s relevant.")}
        error={errors.message} announce={false}>
        <Textarea name="message" rows={6} required maxLength={L.message} />
      </Field>
      <Checkbox id="p-consent" name="consent" required error={errors.consent} announce={false}
        label="I’m happy for The Women’s Collective to hold these details in order to reply. Nothing is added to any mailing list." />
      {failure && <Notice tone="danger" title="Your inquiry didn’t send."><p className="text-[15px]">{failure}</p></Notice>}
      <Button type="submit" busy={sending} busyLabel="Sending…" className="self-start">
        {t("Send inquiry")} <Icon name="arrow" className="twc-arrow" />
      </Button>
    </form>
  );
}
