// The /contact form: inline errors from the shared check, then POST /api/contact; on success a confirmation
// replaces the form. A hidden honeypot field travels with the message; the server ignores anything it fills.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "@/app/layout/twc";
import { useCopy } from "@/features/form-copy/use-copy";
import { sendContact, type ContactMessage } from "./mutations";
import { checkContact, LIMITS, SEAT_TOPIC, TOPICS, type ContactErrors, type ContactField } from "./schema";

const FIELDS: ContactField[] = ["name", "email", "topic", "message", "consent"];

/** `seat`: the leadership seat she is applying for, which picks the topic and starts her message. */
export function ContactForm({ send = sendContact, seat }: { send?: (input: ContactMessage) => Promise<void>; seat?: string }) {
  const t = useCopy();
  const [errors, setErrors] = useState<ContactErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const thanks = useRef<HTMLHeadingElement>(null);

  // Once sent, the form and its focused button are gone: the focus goes to the confirmation as it is drawn, so it is announced.
  useEffect(() => {
    if (sentTo) thanks.current?.focus();
  }, [sentTo]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const checked = checkContact(Object.fromEntries(data));
    setFailure(null);
    if ("errors" in checked) {
      setErrors(checked.errors);
      const first = FIELDS.find((f) => checked.errors[f]);
      form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setErrors({});
    setSending(true);
    try {
      await send({ ...checked.value, honeypot: String(data.get("honeypot") ?? "") });
      setSentTo(checked.value.email);
    } catch (error) {
      setFailure((error as Error).message || "We couldn’t send your message just now. Please try again in a little while.");
    } finally {
      setSending(false);
    }
  }

  if (sentTo) {
    return (
      <div role="status" className="twc-fdone twc-c-lime">
        <p className="twc-fmono">{t("Message received")}</p>
        <h2 ref={thanks} tabIndex={-1} className="twc-h3 text-[32px] outline-none sm:text-[40px]">{t("Thanks for reaching out.")}</h2>
        <p className="text-[17px] [overflow-wrap:anywhere]">We’ll be in touch at {sentTo}.</p>
      </div>
    );
  }

  const describe = (f: ContactField) => (errors[f] ? `c-${f}-error` : undefined);
  const error = (f: ContactField) => errors[f] && <p id={`c-${f}-error`} className="twc-error">{errors[f]}</p>;

  return (
    <form
      method="post"
      ref={form}
      onSubmit={submit}
      noValidate
      aria-label="Contact form"
      className="twc-form twc-form--panel flex flex-col gap-6"
    >
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-5">
        <div className="twc-field">
          <label htmlFor="c-name">{t("Your name")}</label>
          <input className="twc-input" id="c-name" name="name" type="text" autoComplete="name" required maxLength={LIMITS.name}
            aria-invalid={errors.name ? true : undefined} aria-describedby={describe("name")} />
          {error("name")}
        </div>
        <div className="twc-field">
          <label htmlFor="c-email">{t("Email")}</label>
          <input className="twc-input" id="c-email" name="email" type="email" autoComplete="email" required maxLength={LIMITS.email}
            aria-invalid={errors.email ? true : undefined} aria-describedby={describe("email")} />
          {error("email")}
        </div>
      </div>
      <fieldset className="twc-field m-0 border-0 p-0" aria-describedby={describe("topic")}>
        <legend className="twc-label mb-2.5">{t("What’s it about?")}</legend>
        <div className="flex flex-wrap gap-2">
          {TOPICS.map((t, i) => (
            <label key={t} className="twc-choice">
              <input type="radio" name="topic" value={t} defaultChecked={seat ? t === SEAT_TOPIC : i === 0} />{t}
            </label>
          ))}
        </div>
        {error("topic")}
      </fieldset>
      <div className="twc-field">
        <label htmlFor="c-message">{t("Message")}</label>
        <textarea className="twc-input" id="c-message" name="message" rows={6} required maxLength={LIMITS.message}
          defaultValue={seat && `I’d like to apply for: ${seat}.\n\n`}
          aria-invalid={errors.message ? true : undefined} aria-describedby={describe("message")} />
        {error("message")}
      </div>
      <div className="twc-field">
        <label className="twc-check">
          <input type="checkbox" name="consent" required aria-invalid={errors.consent ? true : undefined} aria-describedby={describe("consent")} />
          <span>
            I’m happy for The Women’s Collective to hold these details in order to reply. Nothing is added to any mailing list.
          </span>
        </label>
        {error("consent")}
      </div>
      {/* Honeypot: off-screen and out of the tab order and accessibility tree; people never fill it, bots do. */}
      <p aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>If you can see this, leave it empty <input name="honeypot" type="text" tabIndex={-1} autoComplete="off" defaultValue="" /></label>
      </p>
      {failure && (
        <div role="alert" className="twc-notice twc-notice--danger">
          <p className="twc-notice__title">Your message didn’t send.</p>
          <p className="text-[15px]">{failure}</p>
        </div>
      )}
      <button type="submit" className="twc-btn self-start" disabled={sending}>
        {sending ? "Sending…" : t("Send message")} <Icon name="arrow" className="twc-arrow" />
      </button>
    </form>
  );
}
