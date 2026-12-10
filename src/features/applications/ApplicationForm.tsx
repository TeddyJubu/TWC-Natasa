import * as React from "react";
import { Icon } from "@/app/layout/twc";
import { canRetry, Refusal } from "@/app/refusal";
import { useCopy } from "@/features/form-copy/use-copy";
import { GUIDELINES, HONEYPOT, LIMITS, applicationContactOptions, coffeeOptions, communityOptions, contactOptions, connectionOptions, eventOptions, heardOptions, industryOptions, parseApplication, supportOptions, type ApplicationInput, type Area } from "./schema";
import { ApplicationProgress } from "./ApplicationProgress";
import { ErrorSummary } from "./error-summary";
import type { AppliedPlan } from "@/features/membership/plans";
import type { SendAnswer } from "./mutations";
import { FieldErrors, applyDraft, canStoreDrafts, clearDrafts, collectDraft, collectErrors, readDraft, saveDraft, type DraftValues, type FieldError } from "./form-state";
import { Check, Choices, Field, Input, LongAnswer, Notice, Section, Select } from "./twc-fields";

const yesNo = [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }];

/** A date as `<input type="date">` wants it, in the applicant's own time zone. */
const localDay = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/** A draft's idempotency key: a UUID, or 32 random hex digits where `randomUUID` is missing (a page not on https). */
const newKey = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/** Conditional follow-up questions sit in a tinted panel under the answer that opened them. */
const followUp = "twc-ffollow motion-panel-in";

export interface ApplicationFormProps {
  /**
   * Sends the parsed application with the draft's idempotency key (the same on every attempt until the draft is
   * cleared or sent, so a retry the server already stored is not stored twice); reject to show the inline error:
   * a `Refusal`'s own sentence, with Retry only when sending again can work (`canRetry`).
   */
  submit: (application: ApplicationInput, key: string) => Promise<SendAnswer | void>;
  /** Prefills name and email (e.g. for a signed-in applicant) without overwriting anything already typed. */
  initial?: { fullName?: string; email?: string };
  /** Offer "Review another application" after success (showcase demo only). */
  resettable?: boolean;
  /**
   * Called instead of showing the in-place confirmation (the live /join moves on to /join/thanks), with the email she
   * applied with, and step 5's link when the server sent one (a paid plan while payments are on). The honeypot is sent
   * with the rest; the server decides, and thanks a bot like anyone.
   */
  onSent?: (email: string, answer?: SendAnswer, name?: string) => void;
  /** The area she chose: its neighborhoods and its question. */
  area: Area;
  /** The plan she chose on the step before (member or business); sent with her answers. */
  plan?: AppliedPlan;
}

/**
 * `invalid`: the parser rejected the answers (clears on the next edit). `send`: no answer, or the server failed (offers
 * Retry). `refused`: the server's own answer to what was sent, such as closed, too large or too many (audit A-25): its
 * sentence, and no Retry, which would get the same answer.
 */
type Failure = { kind: "invalid" | "send" | "refused"; message: string };

/**
 * What a failed send says, always with her answers kept: a refusal in the server's own sentence; no answer at all in
 * `postApi`'s; the server's own failure (whose sentence is generic) in this form's.
 */
function sendFailure(error: unknown): Failure {
  if (!canRetry(error)) return { kind: "refused", message: `${(error as Refusal).message} Your answers are still here.` };
  if (error instanceof Refusal && error.code === "NETWORK") return { kind: "send", message: `${error.message} Your answers are still here.` };
  return { kind: "send", message: "We couldn’t send your application. Your answers are still here, so please try again." };
}

export function ApplicationForm({ submit, initial, resettable, onSent, area, plan }: ApplicationFormProps) {
  const [status, setStatus] = React.useState<"idle" | "sending" | "sent">("idle");
  const [failure, setFailure] = React.useState<Failure | null>(null);
  const [errors, setErrors] = React.useState<FieldError[]>([]);
  // Counts failed submits, so a repeat with the same errors still moves focus to the summary.
  const [attempt, setAttempt] = React.useState(0);
  const [cleared, setCleared] = React.useState(false);
  const [round, setRound] = React.useState(0);
  // A ref, not state: a second submit can arrive before the "sending" render lands. It reopens only after a failed
  // send or "Review another application", never after a stored one (audit A-41: the page may stay mounted).
  const inFlight = React.useRef(false);
  // One key per draft and address (audit A-26): minted on the first send under an address, kept for every retry
  // under it, forgotten with the draft. A replay keeps the first send's answers, so a retry under another address is
  // another application, the address handed to /join/thanks is always the one stored, and going back to an earlier
  // address goes back to its key. The plan and area she chose are part of it too: a retry after switching either is
  // another send, never answered as the first one.
  const keys = React.useRef(new Map<string, string>());
  const keyFor = (application: ApplicationInput) => {
    const address = [application.email.trim().toLowerCase(), application.answers.plan ?? "", application.answers.area ?? ""].join("\n");
    const known = keys.current.get(address);
    if (known) return known;
    const minted = newKey();
    keys.current.set(address, minted);
    return minted;
  };
  const sent = (email: string, answer?: SendAnswer, name?: string) => (onSent ? onSent(email, answer, name) : setStatus("sent"));

  // Submit and Retry both land here, so every attempt re-reads the current answers and re-runs validation.
  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inFlight.current) return;
    const found = collectErrors(event.currentTarget);
    setErrors(found);
    if (found.length) {
      setFailure(null);
      setAttempt((n) => n + 1);
      return;
    }
    let application: ApplicationInput;
    try {
      application = parseApplication(new FormData(event.currentTarget));
    } catch (error) {
      setFailure({ kind: "invalid", message: error instanceof Error ? error.message : "Please check your answers and try again." });
      return;
    }
    inFlight.current = true;
    setStatus("sending");
    // Keep a send failure (and its Retry button, which may hold focus) on screen while retrying.
    setFailure((current) => (current?.kind === "send" ? current : null));
    let answer: SendAnswer | void;
    try {
      answer = await submit(application, keyFor(application));
    } catch (error) {
      setFailure(sendFailure(error));
      setStatus("idle");
      inFlight.current = false;
      return;
    }
    // A filled hidden field is thrown away by the server, so a person whose browser filled it keeps her draft.
    if (!application.honeypot) clearDrafts();
    sent(application.email, answer ?? undefined, application.fullName);
  };

  const onEdit = (form: HTMLFormElement) => {
    setFailure((current) => (current?.kind === "invalid" ? null : current));
    // Only ever shrinks: a follow-up question that just opened isn't an error until the next submit.
    setErrors((current) => {
      if (!current.length) return current;
      const open = new Set(collectErrors(form).map((error) => error.key));
      const next = current.filter((error) => open.has(error.key));
      return next.length === current.length ? current : next;
    });
  };

  const onClear = () => {
    // While a send is out, or after one was stored, the answers on screen are the ones it sent: keep them.
    if (inFlight.current) return;
    clearDrafts();
    keys.current.clear();
    setFailure(null);
    setErrors([]);
    setCleared(true);
    setRound((r) => r + 1);
  };

  const onReset = () => {
    keys.current.clear();
    inFlight.current = false;
    setRound((r) => r + 1);
    setStatus("idle");
  };

  if (status === "sent") return <Received onReset={resettable ? onReset : undefined} />;

  return (
    <ApplicationFields
      area={area}
      plan={plan}
      key={round}
      initial={initial}
      busy={status === "sending"}
      failure={failure}
      errors={errors}
      attempt={attempt}
      cleared={cleared}
      // The showcase specimen must never read or write a real applicant's draft.
      drafts={!resettable}
      onSubmit={(event) => void onSubmit(event)}
      onEdit={onEdit}
      onClear={onClear}
    />
  );
}

function Received({ onReset }: { onReset?: () => void }) {
  const t = useCopy();
  const panel = React.useRef<HTMLDivElement>(null);
  // The long form is gone, so move focus to the confirmation instead of leaving it on a removed button.
  React.useEffect(() => panel.current?.focus(), []);
  return (
    <div ref={panel} tabIndex={-1} role="status" className="twc-fdone twc-c-butter motion-panel-in scroll-mt-28">
      <p className="twc-fmono">{t("Application received")}</p>
      <h2 className="twc-h3">{t("Thank you for introducing yourself.")}</h2>
      <p className="text-[17px]">{t("We are excited to learn more about you and your work. Your application will be reviewed, and we will contact you if we need anything else.")}</p>
      {onReset && <button type="button" className="twc-btn mt-2" onClick={onReset}>Review another application</button>}
    </div>
  );
}

interface FieldsProps {
  area: Area;
  plan?: AppliedPlan;
  initial?: ApplicationFormProps["initial"];
  busy: boolean;
  failure: Failure | null;
  errors: FieldError[];
  attempt: number;
  cleared: boolean;
  drafts: boolean;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  onEdit: (form: HTMLFormElement) => void;
  onClear: () => void;
}

type DraftState = "ready" | "saved" | "restored" | "cleared" | "unavailable";
const DRAFT_NOTE: Record<DraftState, string> = {
  ready: "Your answers save on this device as you go, except your signature and consents.",
  saved: "Saved on this device, except your signature and consents.",
  restored: "Your saved answers are back. Please sign and tick the consent boxes again.",
  cleared: "Your saved answers are gone from this device.",
  unavailable: "This browser can’t save a draft, so keep this page open until you send it.",
};

function ApplicationFields({ area, plan, initial, busy, failure, errors, attempt, cleared, drafts, onSubmit, onEdit, onClear }: FieldsProps) {
  const t = useCopy();
  const [industry, setIndustry] = React.useState<string[]>([]);
  const [newsletter, setNewsletter] = React.useState("");
  const [partner, setPartner] = React.useState("no");
  const [draftState, setDraftState] = React.useState<DraftState>(cleared ? "cleared" : "ready");
  const [restored, setRestored] = React.useState<DraftValues | null>(null);
  const [confirmingClear, setConfirmingClear] = React.useState(false);
  const form = React.useRef<HTMLFormElement>(null);
  const savedDraft = React.useRef<DraftValues | null>(null);

  // After hydration, so the server's HTML still matches. Runs before the prefill below, which must not replace a draft.
  React.useEffect(() => {
    if (!drafts) return;
    if (!canStoreDrafts()) return setDraftState("unavailable");
    const values = readDraft();
    if (!values) return;
    savedDraft.current = values;
    setIndustry(values.industry ?? []);
    setPartner(values.partner?.[0] ?? "no");
    setRestored(values);
  }, [drafts]);
  // A second pass: the follow-up questions the draft opens exist only after the render above.
  React.useEffect(() => {
    if (!restored || !form.current) return;
    applyDraft(form.current, restored);
    setDraftState("restored");
  }, [restored]);

  // Prefill arrives asynchronously; fill only fields that are still empty so nothing typed is overwritten.
  const nameInput = React.useRef<HTMLInputElement>(null);
  const emailInput = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (initial?.fullName && nameInput.current && !nameInput.current.value && !savedDraft.current?.["full-name"]) nameInput.current.value = initial.fullName;
  }, [initial?.fullName]);
  React.useEffect(() => {
    if (initial?.email && emailInput.current && !emailInput.current.value && !savedDraft.current?.email) emailInput.current.value = initial.email;
  }, [initial?.email]);

  // Set here, not in the markup: the server doesn't know the applicant's day. `max` also stops a browser taking a 6-digit year.
  const dateInput = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    const input = dateInput.current;
    if (!input) return;
    const now = new Date();
    input.max = localDay(now);
    input.min = localDay(new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()));
    if (!input.value) input.value = input.max;
  }, []);

  // Clearing replaces every field, so put focus back at the start of the form.
  React.useEffect(() => {
    if (cleared) nameInput.current?.focus();
  }, [cleared]);

  // The message sits at the end of a long form, so move focus to it whenever a new one appears.
  const alert = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    if (failure) alert.current?.focus();
  }, [failure]);
  const summary = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    if (attempt) summary.current?.focus();
  }, [attempt]);
  const errorsByField = React.useMemo(() => new Map(errors.map((error) => [error.key, error.message])), [errors]);

  const onFormChange = (event: React.FormEvent<HTMLFormElement>) => {
    onEdit(event.currentTarget);
    setConfirmingClear(false);
    if (!drafts) return;
    const ok = saveDraft(collectDraft(event.currentTarget));
    setDraftState((current) => (!ok ? "unavailable" : current === "restored" ? current : "saved"));
  };

  // aria-disabled rather than disabled while sending: a disabled button would drop keyboard focus.
  const pending = { "aria-disabled": busy || undefined, className: "aria-disabled:cursor-progress" };

  return (
    <FieldErrors.Provider value={errorsByField}>
    {/* noValidate: the browser would stop at the first problem; collectErrors reports them all. */}
    <form ref={form} noValidate className="twc-form" onSubmit={onSubmit} onChange={onFormChange} aria-busy={busy}>
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>Leave this field empty<input name={HONEYPOT} type="text" tabIndex={-1} autoComplete="off" /></label>
      </div>
      <ApplicationProgress form={form} errorCount={errors.length} onShowErrors={() => summary.current?.focus()} />
      {drafts && (
        <div className="mb-10 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] leading-relaxed text-sb-muted">
          <p role="status" className="max-w-[56ch]">{DRAFT_NOTE[draftState]}</p>
          {(draftState === "saved" || draftState === "restored") && (
            <button
              type="button"
              className="min-h-11 font-medium text-sb-blue-ink underline underline-offset-2"
              onBlur={() => setConfirmingClear(false)}
              onClick={() => (confirmingClear ? onClear() : setConfirmingClear(true))}
            >
              {confirmingClear ? "Press again to erase all answers" : "Clear saved answers"}
            </button>
          )}
        </div>
      )}
      <div className="flex flex-col gap-12">
        <input type="hidden" name="area" value={area.id} />
        {plan && <input type="hidden" name="plan" value={plan} />}
        <Section index="01 — Personal information" title="Start with you." description="Private details stay private unless you explicitly authorize publication.">
          <div className="grid gap-[22px] sm:grid-cols-2">
            <Field id="full-name" label="Full name"><Input ref={nameInput} name="full-name" autoComplete="name" maxLength={LIMITS.fullName} required /></Field>
            <Field id="preferred-name" label="Preferred name" optional><Input name="preferred-name" /></Field>
            <Field id="pronouns" label="Pronouns" optional><Input name="pronouns" /></Field>
            <Field id="email" label="Email address"><Input ref={emailInput} name="email" type="email" autoComplete="email" maxLength={254} required /></Field>
            <Field id="phone" label="Phone number"><Input name="phone" type="tel" autoComplete="tel" required /></Field>
            <Field id="neighborhood" label="Where are you based?" hint="Just your neighborhood, not your street address."><Input name="neighborhood" maxLength={LIMITS.neighborhood} required /></Field>
          </div>
          <Choices name="connection" legend={area.connection} hint="Select all that apply." options={connectionOptions} required />
        </Section>

        <Section index="02 — About your work" title="Share what you do." description="Help members understand your work in your own words.">
          <div className="grid gap-[22px] sm:grid-cols-2">
            <Field id="business" label="Business or organization name" optional><Input name="business" /></Field>
            <Field id="role" label="Professional title or role"><Input name="role" required /></Field>
            <Field id="website" label="Business website" optional><Input name="website" type="url" /></Field>
            <Field id="instagram" label="Instagram" optional><Input name="instagram" /></Field>
            <Field id="linkedin" label="LinkedIn" optional><Input name="linkedin" type="url" /></Field>
            <Field id="social" label="Other social or professional profile" optional><Input name="social" type="url" /></Field>
          </div>
          <Field id="story" label="Tell us about yourself and your work"><LongAnswer name="story" rows={4} required /></Field>
          <Choices name="industry" legend="Industry" hint="Select all that apply." options={industryOptions} required onValueChange={setIndustry} />
          {industry.includes("Other") && <div className={followUp}><Field id="other-industry" label="Describe your industry"><Input name="other-industry" required /></Field></div>}
        </Section>

        <Section index="03 — Community connections" title="Find your people." description="Tell us what meaningful support looks like for you.">
          <Choices name="community-goals" legend="What are you hoping to find through the collective?" options={communityOptions} required />
          <div className="grid gap-[22px] sm:grid-cols-2">
            <Field id="ideal-referral" label="Your ideal referral or connection"><LongAnswer name="ideal-referral" required /></Field>
            <Field id="community-support" label="How can the community support you?" optional><LongAnswer name="community-support" /></Field>
          </div>
          <Choices name="member-support" legend="How would you like to support other members?" options={supportOptions} required />
          <Choices type="radio" name="coffee" legend="Are you open to one-to-one meetings or coffee chats?" optional options={coffeeOptions} />
          <Choices name="contact-preference" legend="How do you prefer members to contact you?" optional options={contactOptions} />
          <Field id="local-shoutout" label="Shout out a local business, organization, or resource you love" optional><LongAnswer name="local-shoutout" /></Field>
        </Section>

        <Section index="04 — Events and partnerships" title="Take part your way." description="Attend, contribute, host, or collaborate.">
          <Choices name="events" legend="How would you like to participate in events?" optional options={eventOptions} />
          <Choices type="radio" name="partner" legend="Would you like to become a sponsor or community partner?" defaultValue="no" onValueChange={([value]) => setPartner(value)} options={[yesNo[0], { value: "maybe", label: "Maybe" }, yesNo[1]]} />
          {partner !== "no" && <div className={followUp}><Field id="partner-interest" label="Describe your interest"><LongAnswer name="partner-interest" required /></Field></div>}
        </Section>

        <Section index="05 — Communication" title="Stay in the loop." description="Choose what reaches your inbox.">
          <Choices type="radio" name="newsletter" legend="Receive news, event invitations, opportunities, and updates?" optional onValueChange={([value]) => setNewsletter(value)} options={yesNo} />
          {newsletter === "yes" && <Check name="newsletter-consent" label="I consent to receive collective email and understand I can unsubscribe at any time." required />}
          <Choices type="radio" name="application-contact" legend="May we contact you directly about your application?" optional options={applicationContactOptions} />
        </Section>

        <Section index="06 — Community guidelines" title="Keep it generous." description="Confirm each commitment before submitting.">
          {/* Every guideline is its own required commitment. */}
          <fieldset className="min-w-0">
            <legend className="twc-label mb-4">Community guidelines</legend>
            <div className="flex flex-col gap-4">{GUIDELINES.map((guideline) => <Check key={guideline} name="guidelines" value={guideline} label={guideline} required />)}</div>
          </fieldset>
          <Notice title="Privacy and membership">
            <p>We use submitted information to review applications, communicate with applicants, and manage community programs and events.</p>
            <p>Private information is not intentionally published. Information you choose to share in member groups or at events may be visible to other participants. The collective may moderate spaces and decline or remove participation when needed to protect the community.</p>
          </Notice>
        </Section>

        <Section index="07 — Final confirmation" title="Make it official." description="One final review, then send.">
          <div className="grid gap-[22px] sm:grid-cols-2">
            <Field id="heard" label="How did you hear about us?" optional><Select name="heard" defaultValue=""><option value="">Choose one</option>{heardOptions.map((item) => <option key={item}>{item}</option>)}</Select></Field>
            <Field id="referrer" label="Name of the member who referred you" optional><Input name="referrer" /></Field>
            <Field id="signature" label="Electronic signature" hint="Type your full name to sign."><Input name="signature" required /></Field>
            <Field id="date" label="Date"><Input ref={dateInput} name="date" type="date" data-signing-date required /></Field>
          </div>
          <Check name="final-confirmation" className="bg-sb-cream p-[18px]" label="By submitting, I confirm that I have read, understood, and agreed to the permissions, statements, and community guidelines in this application." required />
          <ErrorSummary ref={summary} id="application-errors" errors={errors} className="scroll-mt-44 outline-none" />
          {failure && (
            <Notice ref={alert} tabIndex={-1} role="alert" tone="danger" title={failure.kind === "send" ? "We couldn’t send that yet" : failure.kind === "refused" ? "We couldn’t send that" : "One more thing"} className="scroll-mt-28 outline-none">
              <p>{failure.message}</p>
              {/* A second submit button: Retry re-reads and re-validates the form as it is now. */}
              {failure.kind === "send" && <button type="submit" {...pending} className={`twc-btn twc-btn--sm self-start ${pending.className}`}>Retry</button>}
            </Notice>
          )}
          <div className="flex flex-wrap items-center gap-4">
            <button type="submit" {...pending} className={`twc-btn ${pending.className}`}>{t("Submit application")} <Icon name="arrow" className="twc-arrow" /></button>
            <p className="max-w-md text-[13px] leading-relaxed text-sb-muted">Leaving an optional question unanswered never counts as permission.</p>
          </div>
        </Section>
      </div>
    </form>
    </FieldErrors.Provider>
  );
}
