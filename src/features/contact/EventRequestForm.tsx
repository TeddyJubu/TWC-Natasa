// The /events/propose and /events/host forms (owner's request, 2026-12-14): inline errors from the shared check, then
// POST /api/event-requests; on success a confirmation replaces the form. Same shape as ContactForm. Signed in, her name
// and email are filled in for her (the /join prefill), hers to change.
import { useEffect, useRef, useState, type ComponentProps, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Icon } from "@/app/layout/twc";
import { applicantQuery } from "@/features/applications/queries";
import { sendEventRequest } from "./event-mutation";
import {
  checkEventRequest, CONSTELLATION_NAMES, EVENT_FIELDS, EVENT_LIMITS as L, EVENT_TYPES, type EventErrors, type EventField, type EventRequest, type EventRequestKind,
} from "./event-request";

const WORDS = {
  event_proposal: { form: "Propose an event", type: "Type of event", message: "Your idea", hint: "What it is, who it’s for, and whether you’d like to lead it.", send: "Send my idea", received: "Idea received", thanks: "Thanks for the idea.", failed: "Your idea didn’t send." },
  event_host: { form: "Host an event", type: "What would you like to host?", message: "Anything else? (optional)", hint: "Dates that work, and what you offer: space, drinks, a discount.", send: "Send", received: "Offer received", thanks: "Thanks for the offer.", failed: "Your offer didn’t send." },
} as const;

export function EventRequestForm({ kind, send = sendEventRequest }: { kind: EventRequestKind; send?: (input: EventRequest) => Promise<void> }) {
  const words = WORDS[kind];
  const host = kind === "event_host";
  const [errors, setErrors] = useState<EventErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const thanks = useRef<HTMLHeadingElement>(null);

  // A convenience, as on /join: while it loads, or if it fails, the fields stay empty; what she typed is never replaced.
  const { data: member } = useQuery(applicantQuery);
  useEffect(() => {
    for (const [name, value] of [["name", member?.fullName], ["email", member?.email]] as const) {
      const input = form.current?.querySelector<HTMLInputElement>(`[name="${name}"]`);
      if (input && !input.value && value) input.value = value;
    }
  }, [member]);

  // Once sent, the form and its focused button are gone: the focus goes to the confirmation as it is drawn, so it is announced.
  useEffect(() => {
    if (sentTo) thanks.current?.focus();
  }, [sentTo]);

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

  if (sentTo) {
    return (
      <div role="status" className="twc-fdone twc-c-lime">
        <p className="twc-fmono">{words.received}</p>
        <h2 ref={thanks} tabIndex={-1} className="twc-h3 text-[32px] outline-none sm:text-[40px]">{words.thanks}</h2>
        <p className="text-[17px] [overflow-wrap:anywhere]">We’ll be in touch at {sentTo}.</p>
      </div>
    );
  }

  const describe = (f: EventField) => (errors[f] ? `e-${f}-error` : undefined);
  const invalid = (f: EventField) => (errors[f] ? true : undefined);
  const error = (f: EventField) => errors[f] && <p id={`e-${f}-error`} className="twc-error">{errors[f]}</p>;
  const line = (f: "name" | "email" | "business" | "place" | "guests", label: string, props: ComponentProps<"input"> = {}) => (
    <div className="twc-field">
      <label htmlFor={`e-${f}`}>{label}</label>
      <input className="twc-input" id={`e-${f}`} name={f} type="text" maxLength={L[f]} aria-invalid={invalid(f)} aria-describedby={describe(f)} {...props} />
      {error(f)}
    </div>
  );
  const choices = (f: "constellation" | "event_type", legend: string, options: readonly string[]) => (
    <fieldset className="twc-field m-0 border-0 p-0" aria-describedby={describe(f)}>
      <legend className="twc-label mb-2.5">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => <label key={o} className="twc-choice"><input type="radio" name={f} value={o} required aria-invalid={invalid(f)} />{o}</label>)}
      </div>
      {error(f)}
    </fieldset>
  );

  return (
    <form ref={form} onSubmit={submit} noValidate aria-label={words.form} className="twc-form twc-form--panel flex flex-col gap-6">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-5">
        {line("name", "Your name", { autoComplete: "name", required: true })}
        {line("email", "Email", { type: "email", autoComplete: "email", required: true })}
      </div>
      {choices("constellation", "Constellation", CONSTELLATION_NAMES)}
      {host && (
        <>
          {line("business", "Venue or business", { autoComplete: "organization", required: true })}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-5">
            {line("place", "Address or neighborhood (optional)")}
            {line("guests", "How many guests fit? (optional)")}
          </div>
        </>
      )}
      {choices("event_type", words.type, EVENT_TYPES[kind])}
      <div className="twc-field">
        <label htmlFor="e-message">{words.message}</label>
        <textarea className="twc-input" id="e-message" name="message" rows={host ? 4 : 6} required={!host} maxLength={L.message}
          aria-invalid={invalid("message")} aria-describedby={["e-message-hint", describe("message")].filter(Boolean).join(" ")} />
        <p id="e-message-hint" className="twc-hint">{words.hint}</p>
        {error("message")}
      </div>
      {/* Not a .twc-field: its labels are set in capitals, and this is a sentence. */}
      <div className="flex min-w-0 flex-col gap-2">
        <label className="twc-check">
          <input type="checkbox" name="consent" required aria-invalid={invalid("consent")} aria-describedby={describe("consent")} />
          <span>I’m happy for The Women’s Collective to hold these details in order to reply. Nothing is added to any mailing list.</span>
        </label>
        {error("consent")}
      </div>
      {/* Honeypot: off-screen and out of the tab order and accessibility tree; people never fill it, bots do. */}
      <p aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>If you can see this, leave it empty <input name="honeypot" type="text" tabIndex={-1} autoComplete="off" defaultValue="" /></label>
      </p>
      {failure && (
        <div role="alert" className="twc-notice twc-notice--danger">
          <p className="twc-notice__title">{words.failed}</p>
          <p className="text-[15px]">{failure}</p>
        </div>
      )}
      <button type="submit" className="twc-btn self-start" disabled={sending}>
        {sending ? "Sending…" : words.send} <Icon name="arrow" className="twc-arrow" />
      </button>
    </form>
  );
}
