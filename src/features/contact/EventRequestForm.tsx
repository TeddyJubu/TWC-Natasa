// The /events/propose and /events/host forms (owner's request, 2026-12-14): inline errors from the shared check, then
// POST /api/event-requests; on success a confirmation replaces the form. Same shape as ContactForm. Signed in, her name
// and email are filled in for her (the /join prefill), hers to change.
import { useRef, useState, type ComponentProps, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Icon } from "@/app/layout/twc";
import { usePrefill } from "@/app/prefill";
import { Button, Checkbox, Choices, Field, FormSent, Honeypot, Input, Notice, Textarea } from "@/ui";
import { LegalNote } from "@/features/legal/LegalNote";
import { applicantQuery } from "@/features/applications/queries";
import { sendEventRequest } from "./event-mutation";
import {
  checkEventRequest, CONSTELLATION_NAMES, EVENT_FIELDS, EVENT_LIMITS as L, EVENT_TYPES, type EventErrors, type EventRequest, type EventRequestKind,
} from "./event-request";

const WORDS = {
  event_proposal: { form: "Propose an event", type: "Type of event", message: "Your idea", hint: "What it is, who it’s for, and whether you’d like to lead it.", send: "Send my idea", received: "Idea received", thanks: "Thanks for the idea.", failed: "Your idea didn’t send." },
  event_host: { form: "Host an event", type: "What would you like to host?", message: "Anything else?", hint: "Dates that work, and what you offer: space, drinks, a discount.", send: "Send", received: "Offer received", thanks: "Thanks for the offer.", failed: "Your offer didn’t send." },
} as const;

export function EventRequestForm({ kind, send = sendEventRequest }: { kind: EventRequestKind; send?: (input: EventRequest) => Promise<void> }) {
  const words = WORDS[kind];
  const host = kind === "event_host";
  const [errors, setErrors] = useState<EventErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  // A convenience, as on /join: while it loads, or if it fails, the fields stay empty; what she typed is never replaced,
  // and what was filled in for her goes when she signs out, in this tab or another.
  const { data: member } = useQuery(applicantQuery);
  usePrefill(form, { name: member?.fullName, email: member?.email });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const checked = checkEventRequest({ kind, ...Object.fromEntries(new FormData(event.currentTarget)) });
    setFailure(null);
    if ("errors" in checked) {
      setErrors(checked.errors);
      if (checked.errors.form) setFailure(checked.errors.form);
      const first = EVENT_FIELDS[kind].find((f) => checked.errors[f]);
      form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setErrors({});
    setSending(true);
    try {
      await send(checked.value);
      setSentTo(checked.value.email);
    } catch (error) {
      setFailure((error as Error).message || "We couldn’t send this just now. Please try again in a little while.");
    } finally {
      setSending(false);
    }
  }

  // Once sent, the form and its focused button are gone: FormSent takes the focus as it is drawn, so it is announced.
  if (sentTo) {
    return (
      <FormSent size="large" kicker={words.received} title={words.thanks}>
        <p className="text-[17px] [overflow-wrap:anywhere]">We’ll be in touch at {sentTo}.</p>
      </FormSent>
    );
  }

  // The first wrong answer takes the focus, so its line isn't announced a second time.
  const line = (f: "name" | "email" | "business" | "place" | "guests", label: string, props: ComponentProps<"input"> = {}, optional = false) => (
    <Field label={label} optional={optional} error={errors[f]} announce={false}>
      <Input name={f} type="text" maxLength={L[f]} {...props} />
    </Field>
  );
  const choices = (f: "constellation" | "event_type", legend: string, options: readonly string[]) => (
    <Choices name={f} type="radio" required legend={legend} options={[...options]} error={errors[f]} announce={false} />
  );

  return (
    <form method="post" ref={form} onSubmit={submit} noValidate aria-label={words.form} className="twc-form twc-form--panel flex flex-col gap-6">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-5">
        {line("name", "Your name", { autoComplete: "name", required: true })}
        {line("email", "Email", { type: "email", autoComplete: "email", required: true })}
      </div>
      {choices("constellation", "Constellation", CONSTELLATION_NAMES)}
      {host && (
        <>
          {line("business", "Venue or business", { autoComplete: "organization", required: true })}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-5">
            {line("place", "Address or neighborhood", {}, true)}
            {line("guests", "How many guests fit?", {}, true)}
          </div>
        </>
      )}
      {choices("event_type", words.type, EVENT_TYPES[kind])}
      <Field label={words.message} optional={host} hint={words.hint} error={errors.message} announce={false}>
        <Textarea name="message" rows={host ? 4 : 6} required={!host} maxLength={L.message} />
      </Field>
      <Checkbox name="consent" required error={errors.consent} announce={false}
        label={<>I’m happy for The Women’s Collective to hold these details in order to reply. Nothing is added to any mailing list. <LegalNote pages={["/privacy"]} /></>} />
      <Honeypot />
      {failure && <Notice tone="danger" title={words.failed}><p className="text-[15px]">{failure}</p></Notice>}
      <Button type="submit" busy={sending} busyLabel="Sending…" className="self-start">
        {words.send} <Icon name="arrow" className="twc-arrow" />
      </Button>
    </form>
  );
}
