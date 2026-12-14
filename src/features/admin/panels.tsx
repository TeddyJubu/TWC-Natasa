// The /admin cards (sidebar anchors). Data and rules live in ./queries, ./mutations and ./format; these only render.
import * as React from "react";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { askConfirm } from "@/app/layout/confirm";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { useQuery, type UseMutationResult } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn, constellationLogoSrcSet, initials, SelectControl } from "@/index";
import { dangerButton, fieldClass, growField, linkClass, primaryButton, ring, rowDanger, secondaryButton } from "@/app/layout/app-classes";
import { Card, Chip, InlineError, MailTo, Toggle, type ChipTone } from "@/app/layout/app-ui";
import { useFormBar } from "@/app/layout/form-bar";
import { GrowText } from "@/app/layout/GrowText";
import { Icon } from "@/app/layout/icons";
import { useNarrow } from "@/app/layout/narrow";
import { sectionItem, type AdminSection } from "@/app/layout/shell-nav";
import { toneFor } from "@/features/neighborhoods/tone";
import { useNeighborhoods } from "@/features/neighborhoods/queries";
import { pickerNames } from "@/features/neighborhoods/options";
import {
  adminActivityQuery, adminApplicationsQuery, adminBookingsQuery, adminInboxQuery, adminLoggedActionsQuery,
  adminImportedMembersQuery, adminMembersQuery, adminNeighborhoodsQuery, adminNewsletterQuery, adminNotesQuery, decisionMailsQuery,
  type AdminApplication, type AdminBooking, type AdminMember, type AdminNeighborhood, type AdminNote,
  type ImportedMember, type InboxMessage, type LoggedAction, type MailState,
} from "./queries";
import { usePage } from "./use-page";
import {
  LogoNotSavedError, useAddLoggedAction, useAddNote, useArchiveMessage, useRemoveMessage, useCreateNeighborhood, useDeleteNote,
  useDownloadCsv, useEditLoggedAction, useRemoveApplication, useRemoveLoggedAction, useRemoveMember, useResendWelcome, useRestoreLoggedAction, useReviewApplication,
  useSetBookingStatus, useSetMemberNeighborhood, useSetMemberStatus, useUpdateNeighborhood, type LoggedActionInput, type MemberReview, type NoteInput, type Review,
} from "./mutations";
import { usePaymentAction, useRefundHeadshot, useRemoveImportedMember, useSetStanding, type StandingChange } from "./mutations";
import { formatCents, isEmail } from "@/features/cal/types";
import type { PaymentAction } from "./fns";
import { adminRegistered2026Query, adminStandingsQuery, type BillingStanding } from "./queries";
import { COHORTS, PLANS as BILLING_PLANS, type Cohort, type PlanKey } from "@/features/billing/plans";
import { formatPrice } from "@/features/billing/price";
import { useSetMemberTier } from "@/features/lexicon/queries";
import { useSetAwardedBadge } from "@/features/badges/queries";
import { AWARDED, BADGES, type AwardedBadge } from "@/features/badges/rules";
import { ArticleLimitLift } from "@/features/articles/ArticleLimitLift";
import { TIERS, type Tier } from "@/features/lexicon/prompts";
import { decisionText, resendText, type Decision } from "./decision";
import { DeclineDialog } from "./DeclineDialog";
import { useMailOn, useWaiting } from "./waiting";
import { InboxReply } from "@/features/mail/InboxReply";
import { inboxText } from "@/features/contact/inbox-kinds";
import { ACTIVITY_MAX_PAGES } from "./activity";
import { AREAS } from "@/features/applications/schema";
import { CONSTELLATIONS, type ConId } from "@/features/directory/constellations";
import { conOf, conOfApplication } from "@/features/directory/people";
import { PLANS, isAppliedPlan, planName } from "@/features/membership/plans";
import {
  applicationOrigin, checkLogo, DUPLICATE_TEXT, formatAnswers, formatDate, formatDateTime, formatDay, humanizeKey,
  LOGGED_ACTION_KINDS, LOGGED_ACTION_LABELS, matchesSearch, newestByUser, newsletterLabel, subscriberConsentLabel,
  isWaiting, reviewerName, answerTitle, FORM_TABS, NO_NAME, type AnswerEntry, type FormTab, type LoggedActionKind,
} from "./format";
import {
  adminReviewsQuery, adminSpotlightsQuery, memberReviewHistoryQuery, reviewLinkStatesQuery, spotlightLinkStatesQuery, useMarkReviewDone, useMintReviewLink, useRevokeReviewLink,
  type AdminReview, type AdminSpotlight, type LinkState, type PastReview, type Purpose,
} from "@/features/member-links/queries";
import { reviewEntries } from "@/features/member-links/schema";
import { spotlightEntries } from "@/features/member-links/spotlight";
import { QuestionsEditor } from "@/features/forms/FormEditor";
import { draftFromQuestions, questionsFromDraft, starterQuestions } from "@/features/forms/form-draft";
import { untouched } from "@/features/forms/patch";
import { interestOf } from "@/features/contact/schema";
import { BUILT_IN_COPIES } from "@/features/forms/built-in-copies";
import { adminFormResponsesQuery, useCreateAdminForm, useDeleteAdminForm, useDownloadFormCsv, useSaveAdminForm, useSetFormOpen, type AdminForm } from "@/features/forms/queries";
import { BUILT_IN, BUILT_IN_INFO, COPY_FIELDS, COPY_MAX, LONG_TEXT, isCopyForm, type BuiltIn, type CopyForm } from "@/features/form-copy/manifest";
import { adminFormCopyQuery, useSaveFormCopy } from "@/features/form-copy/queries";
import { adminFormsStateQuery, useSetMembershipFormOpen } from "@/features/forms-state/queries";

const errorMessage = (error: unknown) =>
  (error as { message?: string } | null)?.message || "Something went wrong. Please try again.";

/** Inline `--hood` for a neighborhood color, consumed via `bg-(--hood)`. */
const hoodStyle = (color: string) => ({ "--hood": color }) as React.CSSProperties;

const meta = "text-[13px]/[1.5] text-app-muted";
const pad = "px-5 sm:px-7";
/** A card's filters: on phones each line of them reaches both edges instead of ending where its words do. */
const filterRow = "flex flex-wrap gap-x-4 gap-y-4 py-4 max-sm:gap-x-2.5 max-sm:gap-y-3 max-sm:*:grow";
/** A row's show/hide panels side by side on phones; an open one takes the whole line. Their own labels stay on one line. */
const sideBySide = "flex flex-wrap gap-2 *:grow [&>details[open]]:basis-full max-sm:gap-1 max-sm:*:min-w-0 max-sm:[&>details>summary]:gap-1 max-sm:[&>details>summary]:px-2 max-sm:[&>details>summary]:text-[13px] max-sm:[&>details>summary]:whitespace-nowrap";
/** The small text buttons beside a note or a logged action. */
const textButton = cn("text-[13px] text-app-muted underline max-sm:min-h-11 max-sm:min-w-11 max-sm:text-left", ring);

// ---------- Shared states ----------

/** Loading or failed-before-any-data state; the rows once data is in. A failed refresh keeps the data and shows the error above it. */
type Loadable = { data: unknown; isError: boolean; refetch: () => unknown };

function QueryGate({ query, what, children }: { query: Loadable; what: string; children: React.ReactNode }) {
  const retry = () => void query.refetch();
  if (query.data === undefined) {
    return query.isError
      ? <InlineError message={`We couldn’t load ${what} right now.`} onRetry={retry} />
      : <p role="status" className={cn(pad, "py-4 text-sm text-app-muted")}>Loading {what}…</p>;
  }
  return (
    <>
      {query.isError && <InlineError message={`We couldn’t load the latest ${what} right now.`} onRetry={retry} />}
      {children}
    </>
  );
}

/** Names come from the members list; say so (with Retry) when it fails, rather than guessing. */
function NamesError({ members }: { members: Loadable }) {
  return members.isError ? <InlineError message="We couldn’t load member names right now." onRetry={() => void members.refetch()} /> : null;
}

function MutationError({ mutation }: { mutation: { isError: boolean; error: unknown } }) {
  return mutation.isError ? <p role="alert" className="text-sm text-danger">{errorMessage(mutation.error)}</p> : null;
}

/** What a row needs to make a decision: the card owns the request and shows what came of it. */
type Decide<R extends Review = Review> = { pending: boolean; decide: (name: string, review: R) => void };

/**
 * A card's decisions (audit A-12). The request and its outcome live in the card, not the row: a decided row often
 * leaves the list (a status filter, the next page), and "approved, but the email was not sent" must not leave with
 * it. One decision at a time; the outcome stays until the next decision or Dismiss.
 */
function useDecisions<R extends Review>(mutation: UseMutationResult<Decision, Error, R>): Decide<R> & { outcome: React.ReactNode } {
  const [name, setName] = React.useState<string | null>(null);
  return {
    pending: mutation.isPending,
    decide: (subject, review) => { setName(subject); mutation.mutate(review); },
    outcome: name !== null && (mutation.isSuccess || mutation.isError)
      ? <DecisionOutcome key={mutation.submittedAt} name={name} decision={mutation.data} error={mutation.error} onDismiss={() => setName(null)} />
      : null,
  };
}

/** The outcome line: what the decision did, as an alert when the person still hasn't been told or it was refused. */
function DecisionOutcome({ name, decision, error, onDismiss }: { name: string; decision: Decision | undefined; error: unknown; onDismiss: () => void }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const line = React.useRef<HTMLParagraphElement>(null);
  // The button that was pressed may be gone with its row, so the answer is brought into view, and takes the focus
  // the pressed button lost (ADM-6), never focus she has since put somewhere else.
  React.useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "nearest" });
    const lost = !document.activeElement || document.activeElement === document.body;
    if (lost) line.current?.focus({ preventScroll: true });
  }, []);
  const said = decision ? decisionText(name, decision) : { text: `${name}: ${errorMessage(error)}`, ok: false };
  return (
    <div ref={ref} className={cn(pad, "flex scroll-mt-28 flex-wrap items-center gap-2.5 border-b border-app-rule py-3.5")}>
      <p ref={line} tabIndex={-1} role={said.ok ? "status" : "alert"} className={cn("min-w-0 flex-1 basis-64 text-sm", ring, said.ok ? "text-ink" : "text-danger")}>{said.text}</p>
      <button type="button" className={secondaryButton} aria-label="Dismiss this message" onClick={onDismiss}>Dismiss</button>
    </div>
  );
}

/** A person's decision emails, read from the outbox (task M-7b): each welcome and decline email's delivery state. */
type PersonMails = { name: string; welcome: { applicationId: string; mail: MailState } | null; decline: MailState | null; resendable?: boolean };

const MAIL_WORDS: Record<MailState["state"], string> = { waiting: "waiting to send", sent: "sent", failed: "failed, so this person hasn’t been told" };

/** One line per decision email, with Send it again on a welcome that failed (audit A-12). */
function DecisionMails({ name, welcome, decline, resendable = true }: PersonMails) {
  const resend = useResendWelcome();
  if (!welcome && !decline) return null;
  const line = (label: string, mail: MailState) => (
    <p role={mail.state === "failed" ? "alert" : undefined} className={cn("text-sm", mail.state === "failed" ? "text-danger" : meta)}>
      {label}: {MAIL_WORDS[mail.state]}{mail.state === "waiting" ? "" : ` · ${formatDate(mail.at)}`}
    </p>
  );
  return (
    <div className="flex flex-col gap-1.5">
      {welcome && (
        <div className="flex flex-wrap items-center gap-2.5">
          {line("Welcome email", welcome.mail)}
          {welcome.mail.state === "failed" && resendable && (
            <button type="button" className={secondaryButton} disabled={resend.isPending} aria-label={`Send the welcome email to ${name} again`}
              onClick={() => resend.mutate(welcome.applicationId)}>
              Send it again
            </button>
          )}
          {resend.data && !resend.data.queued && <p role="alert" className="text-sm text-danger">{resendText(name, resend.data)}</p>}
        </div>
      )}
      {decline && line("Decline email", decline)}
    </div>
  );
}

/** Without the delivery states a row would look as if no email was ever queued: say they didn't load instead. */
function MailsError({ query }: { query: { isError: boolean; refetch: () => unknown } }) {
  return query.isError ? <InlineError message="We couldn’t load the decision emails’ delivery states right now." onRetry={() => void query.refetch()} /> : null;
}

/** A person's welcome and decline mails from the topics they were written under (welcome by application, decline by application or member). */
function mailsFor(mails: Record<string, MailState> | undefined, name: string, applicationIds: (string | null | undefined)[], memberId?: string): PersonMails {
  const ids = applicationIds.filter((id): id is string => !!id);
  const welcomeId = ids.find((id) => mails?.[`welcome:${id}`]);
  const decline = ids.map((id) => mails?.[`decline:application:${id}`]).find(Boolean) ?? (memberId ? mails?.[`decline:member:${memberId}`] : undefined);
  return { name, welcome: welcomeId ? { applicationId: welcomeId, mail: mails![`welcome:${welcomeId}`]! } : null, decline: decline ?? null };
}

/** Waiting on an admin (pending, requested) in sun; approved/confirmed in mint; an open form in blue gel, an always-on one in green gel; declined in danger. */
/** Not a status on file (it stays `pending`): the chip an application closed as a duplicate wears instead. */
const CLOSED_AS_DUPLICATE = "closed_as_duplicate";
const STATUS_TONE: Record<string, ChipTone> = { pending: "pending", requested: "pending", approved: "ok", confirmed: "ok", open: "gel", always_on: "gel-green", declined: "no" };
function StatusChip({ status }: { status: string }) {
  return <Chip tone={STATUS_TONE[status] ?? "muted"}>{humanizeKey(status)}</Chip>;
}

/** A form's status (open, always on, closed, no page): one pill shape for all of them (ADM-18). */
const FORM_TONE: Record<string, ChipTone> = { open: "gel", always_on: "gel-green" };
function FormStatusChip({ status }: { status: string }) {
  return <Chip tone={FORM_TONE[status] ?? "gel-off"}>{humanizeKey(status)}</Chip>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className={cn(pad, "py-4 text-[15px] text-app-muted")}>{children}</p>;
}

/**
 * Confirm copy for a decision (CRM-071). Undo-decline names the restore; everything else is "Label name?", and an
 * approval that writes a welcome says where it goes (ADM-7), as Decline's dialog shows its email.
 */
function decisionConfirm(label: string, status: string, subject: string, welcomeTo?: string | null): string {
  if (status === "pending") return `Undo decline for ${subject}? She’ll go back to pending.`;
  if (status === "approved" && welcomeTo) return `${label} ${subject}? We’ll email the welcome to ${welcomeTo}.`;
  return `${label} ${subject}?`;
}

/**
 * Buttons for every outcome except the current one; confirm first (CRM-071); disabled while a change is in flight.
 * With `declineTo` (a person, not a booking), Decline opens the dialog that shows the email and makes sending it a choice.
 */
function Decisions<S extends string>({ current, options, subject, pending, onDecide, declineTo, welcomeTo, children }: {
  current: string; options: { status: S; label: string }[]; subject: string; pending: boolean;
  onDecide: (status: S, sendDeclineEmail?: boolean) => void; declineTo?: { name: string; email: string | null };
  /** Where Approve's welcome is written: the application it is decided on. */
  welcomeTo?: string | null;
  /** More buttons for the same row, after the decisions. */
  children?: React.ReactNode;
}) {
  const [declining, setDeclining] = React.useState<S | null>(null);
  return (
    <div className="flex flex-wrap gap-2.5">
      {options.filter((o) => o.status !== current).map((o, i) => (
        <button
          key={o.status}
          type="button"
          // Decline is never the filled button, even alone where Approve just was.
          className={i === 0 && o.status !== "declined" ? primaryButton : secondaryButton}
          aria-label={`${o.label} ${subject}`}
          disabled={pending}
          onClick={() => {
            if (declineTo && o.status === "declined") setDeclining(o.status);
            else void askConfirm(decisionConfirm(o.label, o.status, subject, welcomeTo), o.status === "pending" ? "Undo decline" : o.label, o.status === "declined").then((yes) => { if (yes) onDecide(o.status); });
          }}
        >
          {o.label}
        </button>
      ))}
      {children}
      {declining && declineTo && (
        <DeclineDialog
          subject={subject} name={declineTo.name} email={declineTo.email} onClose={() => setDeclining(null)}
          onDecline={(sendEmail) => { setDeclining(null); onDecide(declining, sendEmail); }}
        />
      )}
    </div>
  );
}

/** A row in a card: name (h3) and details on the left, status on the right, then the rest. */
function Item({ headingId, title, status, details, children }: {
  headingId: string; title: string; status: string; details: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <article aria-labelledby={headingId} className={cn(pad, "flex flex-col gap-3.5 py-5")}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 id={headingId} className="text-base font-medium break-words text-ink">{title}</h3>
          {details}
        </div>
        <StatusChip status={status} />
      </div>
      {children}
    </article>
  );
}

/** A sunken show/hide panel (native <details>): Message, Answers, Notes, Details. */
function Disclosure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-md bg-app-sunken">
      <summary className={cn("flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-md px-3.5 text-sm font-medium text-ink [&::-webkit-details-marker]:hidden", ring)}>
        <Icon name="chevron-down" className="size-3.25 -rotate-90 text-app-muted transition-transform group-open:rotate-0 motion-reduce:transition-none" />
        {label}
      </summary>
      {children}
    </details>
  );
}

type Option = { value: string; label: string };
const STATUS_FILTER: Option[] = [
  { value: "", label: "Any status" }, { value: "pending", label: "Pending" }, { value: "approved", label: "Approved" }, { value: "declined", label: "Declined" },
];
const DUPLICATES = "duplicate";
const CLOSED = "closed";
/** Pending means waiting on a decision: an application closed as a duplicate is listed under its own choice. */
const APPLICATION_FILTER: Option[] = [...STATUS_FILTER, { value: DUPLICATES, label: "Possible duplicates" }, { value: CLOSED, label: "Closed as duplicate" }];
const applicationMatches = (a: AdminApplication, filter: string) =>
  !filter || (filter === DUPLICATES ? a.duplicate !== null : filter === CLOSED ? !!a.closed_as : a.status === filter && !a.closed_as);
/** Inbox triage (CRM-063): Needs attention = status new; Archived lists what archive already wrote. No Spam view. */
const INBOX_FILTER: Option[] = [
  { value: "new", label: "Needs attention" },
  { value: "archived", label: "Archived" },
];

const NO_CON = "none";
/** The constellation filter: each of the five with how many of `cons` (one per row) fall in it, then the rows in none. */
function constellationOptions(cons: (ConId | undefined)[]): Option[] {
  const count = (id?: ConId) => cons.filter((c) => c === id).length;
  return [{ value: "", label: "Every constellation" }, ...CONSTELLATIONS.map((c) => ({ value: c.id, label: `${c.name} (${count(c.id)})` })),
    { value: NO_CON, label: `No constellation (${count(undefined)})` }];
}
const conMatches = (con: ConId | undefined, filter: string) => !filter || (filter === NO_CON ? !con : con === filter);

const NO_PLAN = "none";
/** The plan filter (Tiers spec §7 step 2): Member and Business with how many applied for each, then those from before plans. */
function planOptions(apps: AdminApplication[]): Option[] {
  const count = (id?: string) => apps.filter((a) => (isAppliedPlan(a.answers.plan) ? a.answers.plan : undefined) === id).length;
  return [{ value: "", label: "Any plan" }, ...PLANS.filter((p) => isAppliedPlan(p.id)).map((p) => ({ value: p.id, label: `${p.name} (${count(p.id)})` })),
    { value: NO_PLAN, label: `No plan given (${count(undefined)})` }];
}
const planMatches = (a: AdminApplication, filter: string) =>
  !filter || (filter === NO_PLAN ? !isAppliedPlan(a.answers.plan) : a.answers.plan === filter);

/** A card's filter (CRM-062): narrows its rows together with the page's search box. */
export function FilterSelect({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: Option[]; onChange: (value: string) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={meta}>{label}</label>
      <SelectControl id={id} value={value} onValueChange={onChange} className={fieldClass}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </SelectControl>
    </div>
  );
}

/** A section page's search box (CRM-041): filters its card as she types. `label` names what it searches. */
export function AdminSearch({ value, onChange, label = "Search", hint = "Name, email or business" }: { value: string; onChange: (value: string) => void; label?: string; hint?: string }) {
  return (
    <div role="search" className="flex flex-col gap-1.5">
      <label htmlFor="admin-search" className="text-sm font-medium text-ink">{label}</label>
      <input id="admin-search" type="search" value={value} onChange={(e) => onChange(e.currentTarget.value)} autoComplete="off"
        aria-describedby="admin-search-hint" className={cn(fieldClass, "max-w-120")} />
      <p id="admin-search-hint" className="twc-hint">{hint}</p>
    </div>
  );
}

/** "3 of 12 shown" while a search or filter hides some rows. */
const shownOf = (shown: number, total: number) => (shown < total ? `${shown} of ${total} shown · ` : "");

/** Downloads the card's rows as CSV (admins only, checked on the server). */
function CsvButton({ kind }: { kind: "applications" | "members" }) {
  const csv = useDownloadCsv();
  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" className={cn(secondaryButton, "shrink-0")} disabled={csv.isPending} onClick={() => csv.mutate(kind)}>
        Download CSV<span className="sr-only"> of {kind}</span>
      </button>
      <MutationError mutation={csv} />
    </div>
  );
}

/**
 * State that outlives a row being drawn again: All members draws each member as a table row or a stacked row (78rem),
 * and crossing it remounts the rows, so a typed note or a link shown once is kept here, by member, while the card is
 * open. Outside the card (Applications) it is plain state.
 */
const KeptState = React.createContext<Map<string, unknown> | null>(null);
function useKept<T>(key: string, initial: T): [T, (next: T) => void] {
  const kept = React.useContext(KeptState);
  const [value, setValue] = React.useState<T>(() => (kept?.has(key) ? kept.get(key) as T : initial));
  const set = React.useCallback((next: T) => { kept?.set(key, next); setValue(next); }, [kept, key]);
  return [value, set];
}

/** Private admin notes (0006) on one application or member: oldest first, add one, delete one. No editing. */
function Notes({ subject, name, notes }: { subject: { applicationId: string } | { memberId: string }; name: string; notes: AdminNote[] }) {
  const add = useAddNote();
  const remove = useDeleteNote();
  const id = `note-${"applicationId" in subject ? subject.applicationId : subject.memberId}`;
  const [body, setBody] = useKept(id, "");
  const field = React.useRef<HTMLTextAreaElement>(null);
  // Add note is disabled while it saves and again once the field is empty, so focus goes back to the field (ADM-6).
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    add.mutate({ ...subject, body } as NoteInput, { onSuccess: () => setBody(""), onSettled: () => {
      const at = document.activeElement;
      if (!at || at === document.body || at === field.current?.form?.querySelector("button[type=submit]")) field.current?.focus();
    } });
  };
  return (
    <Disclosure label={`Notes (${notes.length})`}>
      <div className="flex flex-col gap-3 border-t border-app-rule px-3.5 py-3.5">
        {notes.map((n) => (
          <div key={n.id} className="flex flex-col gap-1">
            <p className="text-sm break-words whitespace-pre-line text-ink">{n.body}</p>
            <div className="flex flex-wrap items-center gap-2.5">
              <p className={meta}>{n.author_name ?? "An admin"} · {formatDate(n.created_at)}</p>
              <button type="button" className={textButton} disabled={remove.isPending}
                aria-label={`Delete this note on ${name}`} onClick={() => { void askConfirm("Delete this note?", "Delete note", true).then((yes) => { if (yes) remove.mutate(n.id); }); }}>
                Delete
              </button>
            </div>
          </div>
        ))}
        <form onSubmit={submit} className="flex flex-col gap-2">
          <label htmlFor={id} className={meta}>Add a note about {name} (only admins see it)</label>
          <textarea ref={field} id={id} rows={2} maxLength={5000} value={body} onChange={(e) => setBody(e.currentTarget.value)} className={fieldClass} />
          <div><button type="submit" className={secondaryButton} disabled={add.isPending || !body.trim()}>Add note</button></div>
        </form>
        <MutationError mutation={add} />
        <MutationError mutation={remove} />
      </div>
    </Disclosure>
  );
}

const notesFor = (notes: AdminNote[] | undefined, key: "application_id" | "member_id", id: string) => (notes ?? []).filter((n) => n[key] === id);
const actionsFor = (actions: LoggedAction[] | undefined, key: "application_id" | "member_id", id: string) => (actions ?? []).filter((a) => a[key] === id);

/** Logged actions (0009 / CRM-057): list, add, edit, soft-remove and restore on one application or member. */
function LoggedActions({ subject, name, actions }: {
  subject: { applicationId: string } | { memberId: string }; name: string; actions: LoggedAction[];
}) {
  const add = useAddLoggedAction();
  const edit = useEditLoggedAction();
  const remove = useRemoveLoggedAction();
  const restore = useRestoreLoggedAction();
  const [kind, setKind] = React.useState<LoggedActionKind>("call");
  const [actionDate, setActionDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = React.useState("");
  const [editing, setEditing] = React.useState<string | null>(null);
  const [editKind, setEditKind] = React.useState<LoggedActionKind>("call");
  const [editDate, setEditDate] = React.useState("");
  const [editNote, setEditNote] = React.useState("");
  const formId = `logged-${"applicationId" in subject ? subject.applicationId : subject.memberId}`;
  const active = actions.filter((a) => !a.removed_at).length;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (kind === "other" && !note.trim()) return;
    add.mutate({ ...subject, kind, actionDate, note } as LoggedActionInput, {
      onSuccess: () => { setNote(""); setKind("call"); },
    });
  };
  const startEdit = (a: LoggedAction) => {
    setEditing(a.id);
    setEditKind(a.kind);
    setEditDate(a.action_date);
    setEditNote(a.note);
    edit.reset();
  };
  return (
    <Disclosure label={`Logged actions (${active})`}>
      <div className="flex flex-col gap-3 border-t border-app-rule px-3.5 py-3.5">
        {actions.map((a) => (
          <div key={a.id} className={cn("flex flex-col gap-1", a.removed_at && "opacity-60")}>
            {editing === a.id ? (
              <form className="flex flex-col gap-2" onSubmit={(e) => {
                e.preventDefault();
                edit.mutate({ id: a.id, kind: editKind, actionDate: editDate, note: editNote }, { onSuccess: () => setEditing(null) });
              }}>
                <label htmlFor={`${formId}-edit-kind-${a.id}`} className={meta}>Type</label>
                <SelectControl id={`${formId}-edit-kind-${a.id}`} value={editKind} onValueChange={(next) => setEditKind(next as LoggedActionKind)} className={fieldClass}>
                  {LOGGED_ACTION_KINDS.map((k) => <option key={k} value={k}>{LOGGED_ACTION_LABELS[k]}</option>)}
                </SelectControl>
                <label htmlFor={`${formId}-edit-date-${a.id}`} className={meta}>Date</label>
                <input id={`${formId}-edit-date-${a.id}`} type="date" required value={editDate} onChange={(e) => setEditDate(e.currentTarget.value)} className={fieldClass} />
                <label htmlFor={`${formId}-edit-note-${a.id}`} className={meta}>Note{editKind === "other" ? " (required)" : ""}</label>
                <textarea id={`${formId}-edit-note-${a.id}`} rows={2} maxLength={1000} value={editNote} onChange={(e) => setEditNote(e.currentTarget.value)} className={fieldClass} />
                <div className="flex flex-wrap gap-2">
                  <button type="submit" className={secondaryButton} disabled={edit.isPending || (editKind === "other" && !editNote.trim())}>Save</button>
                  <button type="button" className={secondaryButton} onClick={() => setEditing(null)}>Cancel</button>
                </div>
                <MutationError mutation={edit} />
              </form>
            ) : (
              <>
                <p className="text-sm break-words text-ink">
                  <span className="font-medium">{LOGGED_ACTION_LABELS[a.kind]}</span>
                  {" · "}{a.action_date}
                  {a.note ? ` — ${a.note}` : ""}
                  {a.removed_at ? " (removed)" : ""}
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <p className={meta}>{a.author_name ?? "An admin"} · logged {formatDate(a.created_at)}</p>
                  {!a.removed_at && (
                    // Together: on a phone a long name sends both to the next line, never Remove alone.
                    <div className="flex gap-2.5">
                      <button type="button" className={textButton} disabled={edit.isPending}
                        aria-label={`Edit this ${LOGGED_ACTION_LABELS[a.kind]} for ${name}`} onClick={() => startEdit(a)}>
                        Edit
                      </button>
                      <button type="button" className={textButton} disabled={remove.isPending}
                        aria-label={`Remove this ${LOGGED_ACTION_LABELS[a.kind]} for ${name}`}
                        onClick={() => { void askConfirm("Remove this logged action?", "Remove", true).then((yes) => { if (yes) remove.mutate(a.id); }); }}>
                        Remove
                      </button>
                    </div>
                  )}
                  {a.removed_at && (
                    <button type="button" className={textButton} disabled={restore.isPending}
                      aria-label={`Restore this ${LOGGED_ACTION_LABELS[a.kind]} for ${name}`} onClick={() => restore.mutate(a.id)}>
                      Restore
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        ))}
        <form onSubmit={submit} className="flex flex-col gap-2">
          <p className={meta}>Log something done outside the app about {name}</p>
          <label htmlFor={`${formId}-kind`} className={meta}>Type</label>
          <SelectControl id={`${formId}-kind`} value={kind} onValueChange={(next) => setKind(next as LoggedActionKind)} className={fieldClass}>
            {LOGGED_ACTION_KINDS.map((k) => <option key={k} value={k}>{LOGGED_ACTION_LABELS[k]}</option>)}
          </SelectControl>
          <label htmlFor={`${formId}-date`} className={meta}>Date</label>
          <input id={`${formId}-date`} type="date" required value={actionDate} onChange={(e) => setActionDate(e.currentTarget.value)} className={fieldClass} />
          <label htmlFor={`${formId}-note`} className={meta}>Note{kind === "other" ? " (required)" : ""}</label>
          <textarea id={`${formId}-note`} rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.currentTarget.value)} className={fieldClass} />
          <div><button type="submit" className={secondaryButton} disabled={add.isPending || (kind === "other" && !note.trim())}>Log action</button></div>
        </form>
        <MutationError mutation={add} />
        <MutationError mutation={remove} />
        <MutationError mutation={restore} />
      </div>
    </Disclosure>
  );
}

// ---------- Inbox ----------

export function InboxPanel({ query = "" }: { query?: string }) {
  const inbox = useQuery(adminInboxQuery);
  const [status, setStatus] = React.useState<"new" | "archived">("new");
  const loaded = inbox.data ?? [];
  const inView = loaded.filter((m) => m.status === status);
  const list = inView.filter((m) => matchesSearch(query, [m.name, m.email, m.business]));
  const waiting = loaded.filter((m) => m.status === "new").length;
  const archived = loaded.filter((m) => m.status === "archived").length;
  const subtitle = inbox.data
    ? `${shownOf(list.length, inView.length)}${status === "new" ? `${waiting} waiting` : `${archived} archived`} · messages, partnership inquiries and event requests`
    : "Messages, partnership inquiries and event requests";
  return (
    <Card id="inbox" title="Inbox" subtitle={subtitle}>
      <QueryGate query={inbox} what="messages">
        <div className={cn(pad, "py-4")}>
          <FilterSelect id="inbox-status" label="View" value={status} options={INBOX_FILTER}
            onChange={(v) => setStatus(v === "archived" ? "archived" : "new")} />
        </div>
        {list.length === 0
          ? <Empty>{inView.length ? "No messages match." : status === "new" ? "Nothing waiting." : "Nothing archived."}</Empty>
          : list.map((m) => <InboxRow key={m.id} message={m} />)}
      </QueryGate>
    </Card>
  );
}

function InboxRow({ message: m }: { message: InboxMessage }) {
  const archive = useArchiveMessage();
  const remove = useRemoveMessage();
  const mailOn = useMailOn();
  const about = m.kind === "contact" ? m.topic
    : m.kind === "partnership" ? [`Partnership: ${interestOf(m.message) ?? humanizeKey(m.collaboration_type ?? "other")}`, m.business].filter(Boolean).join(" · ")
    : [m.kind === "event_host" ? `Would host: ${m.event_type}` : `Event idea: ${m.event_type}`, m.business, m.constellation].filter(Boolean).join(" · ");
  return (
    <Item
      headingId={`message-${m.id}`} title={m.name} status={m.kind}
      details={<p className={cn(meta, "break-words")}>
        <MailTo email={m.email} /> · {about} · <span className="whitespace-nowrap">Received {formatDate(m.created_at)}</span>
        {m.replied_at && <> · Replied {formatDate(m.replied_at)}{m.replied_by ? ` by ${m.replied_by}` : ""}</>}
      </p>}
    >
      <Disclosure label="Message">
        <p className="border-t border-app-rule px-3.5 py-3.5 text-sm break-words whitespace-pre-line text-ink">{inboxText(m)}</p>
      </Disclosure>
      {mailOn && (
        <Disclosure label="Reply by email">
          <InboxReply id={m.id} name={m.name} email={m.email} />
        </Disclosure>
      )}
      <MutationError mutation={archive} />
      <MutationError mutation={remove} />
      <div className="flex flex-wrap gap-2">
        {m.status === "new" && (
          <button type="button" className={secondaryButton} aria-label={`Archive the message from ${m.name}`} disabled={archive.isPending || remove.isPending}
            onClick={() => archive.mutate(m.id)}>
            Archive
          </button>
        )}
        <button type="button" className={dangerButton} aria-label={`Delete the message from ${m.name}`} disabled={archive.isPending || remove.isPending}
          onClick={() => void askConfirm(`Delete the message from ${m.name} for good? It can’t be restored.`, "Delete message", true)
            .then((yes) => { if (yes) remove.mutate(m.id); })}>
          Delete
        </button>
      </div>
    </Item>
  );
}

/** Approve / Decline always; Undo decline only when she is declined (CRM-069 / CRM-071 / CRM-174). */
function reviewOptions(current: string) {
  const options: { status: "pending" | "approved" | "declined"; label: string }[] = [
    { status: "approved", label: "Approve" },
    { status: "declined", label: "Decline" },
  ];
  if (current === "declined") options.push({ status: "pending", label: "Undo decline" });
  return options;
}

// ---------- Applications ----------

export function ApplicationsPanel({ query = "" }: { query?: string }) {
  const apps = useQuery(adminApplicationsQuery);
  const mails = useQuery(decisionMailsQuery);
  const members = useQuery(adminMembersQuery);
  const notes = useQuery(adminNotesQuery);
  const logged = useQuery(adminLoggedActionsQuery);
  const [status, setStatus] = React.useState("");
  const [con, setCon] = React.useState("");
  const [plan, setPlan] = React.useState("");
  const all = apps.data ?? [];
  const conFor = (a: AdminApplication) => conOfApplication(a.answers.area, a.neighborhood);
  const list = all.filter((a) => applicationMatches(a, status) && conMatches(conFor(a), con) && planMatches(a, plan)
    && matchesSearch(query, [a.full_name, a.email, typeof a.answers.business === "string" ? a.answers.business : null]));
  const pending = all.filter(isWaiting).length;
  const duplicates = all.filter((a) => a.duplicate).length;
  const page = usePage(list);
  const decisions = useDecisions(useReviewApplication());
  return (
    <Card id="applications" title="Applications" action={<CsvButton kind="applications" />}
      subtitle={apps.data ? `${shownOf(list.length, all.length)}${pending} pending${duplicates ? ` · ${duplicates} possible ${duplicates === 1 ? "duplicate" : "duplicates"}` : ""} · ${all.length} in total` : "Who has asked to join"}>
      {decisions.outcome}
      <QueryGate query={apps} what="applications">
        <div className={cn(pad, filterRow)}>
          <FilterSelect id="applications-status" label="Status" value={status} options={APPLICATION_FILTER} onChange={setStatus} />
          <FilterSelect id="applications-constellation" label="Constellation" value={con} options={constellationOptions(all.map(conFor))} onChange={setCon} />
          <FilterSelect id="applications-plan" label="Plan" value={plan} options={planOptions(all)} onChange={setPlan} />
        </div>
        <NamesError members={members} />
        {notes.isError && <InlineError message="We couldn’t load notes right now." onRetry={() => void notes.refetch()} />}
        {logged.isError && <InlineError message="We couldn’t load logged actions right now." onRetry={() => void logged.refetch()} />}
        <MailsError query={mails} />
        {list.length === 0
          ? <Empty>{all.length ? "No applications match." : "No applications yet."}</Empty>
          : page.rows.map((app) => (
            <ApplicationRow key={app.id} app={app} members={members.data ?? []} notes={notesFor(notes.data, "application_id", app.id)}
              actions={actionsFor(logged.data, "application_id", app.id)} decisions={decisions} mails={mailsFor(mails.data, app.full_name, [app.id])} />
          ))}
        {page.more}
      </QueryGate>
    </Card>
  );
}

function ApplicationRow({ app, members, notes, actions, decisions, mails }: {
  app: AdminApplication; members: AdminMember[]; notes: AdminNote[]; actions: LoggedAction[]; decisions: Decide; mails: PersonMails;
}) {
  const by = reviewerName(app.reviewed_by, members);
  const closedBy = reviewerName(app.closed_by, members);
  const answers = formatAnswers(app.answers);
  return (
    <Item
      headingId={`application-${app.id}`} title={app.full_name} status={app.closed_as ? CLOSED_AS_DUPLICATE : app.status}
      details={<>
        <p className={cn(meta, "break-words")}><MailTo email={app.email} /> · {app.neighborhood || "No neighborhood given"} · <span className="whitespace-nowrap">Submitted {formatDate(app.created_at)}</span></p>
        <p className={meta}>{applicationOrigin(app.answers)} · {planName(app.answers.plan) ? `Plan: ${planName(app.answers.plan)}` : "No plan given"} · {app.user_id ? "Linked to an account" : "No account yet"}{app.card && ` · ${app.card === "saved" ? "Card saved" : app.card === "reconfirm" ? "Card saved, waiting for her to confirm her new price" : "No card"}`}</p>
      </>}
    >
      {app.duplicate && (
        <div className="flex flex-wrap items-center gap-2.5">
          <Chip tone="pending">Possible duplicate</Chip>
          <p className={meta}>{DUPLICATE_TEXT[app.duplicate]}. Check before approving.</p>
        </div>
      )}
      {app.status !== "pending" && (
        <p className={meta}>{humanizeKey(app.status)} {formatDate(app.reviewed_at)}{by && ` by ${by}`}</p>
      )}
      <DecisionMails {...mails} />
      {app.closed_as && (
        <p className={meta}>Closed as a duplicate {formatDate(app.closed_at)}{closedBy && ` by ${closedBy}`}. It takes no decision while it is closed.</p>
      )}
      <div className={cn(sideBySide, "sm:contents")}>
        {answers.length > 0 && (
          <Disclosure label={`Answers (${answers.length})`}>
            <AnswerList entries={answers} />
          </Disclosure>
        )}
        <Notes subject={{ applicationId: app.id }} name={app.full_name} notes={notes} />
        <LoggedActions subject={{ applicationId: app.id }} name={app.full_name} actions={actions} />
      </div>
      {app.closed_as ? (
        <div>
          <button type="button" className={secondaryButton} aria-label={`Reopen ${app.full_name}’s application`} disabled={decisions.pending}
            onClick={() => void askConfirm(`Reopen ${app.full_name}’s application? It goes back to the pending list and waits on a decision. No email is sent.`, "Reopen")
              .then((yes) => { if (yes) decisions.decide(app.full_name, { id: app.id, closed: false }); })}>
            Reopen
          </button>
        </div>
      ) : (
        <Decisions
          current={app.status}
          options={reviewOptions(app.status)}
          subject={app.full_name}
          pending={decisions.pending}
          declineTo={{ name: app.full_name, email: app.email }}
          welcomeTo={app.email}
          onDecide={(status, sendDeclineEmail) => decisions.decide(app.full_name, { id: app.id, status, sendDeclineEmail })}
        >
          {/* Only where the server would agree it is one: the flag and closeAsDuplicate read the same facts. */}
          {app.duplicate && (
            <button type="button" className={secondaryButton} aria-label={`Close ${app.full_name}’s application as a duplicate`} disabled={decisions.pending}
              onClick={() => void askConfirm(`Close ${app.full_name}’s application as a duplicate? It stays on file and leaves the pending list. No email is sent.`, "Close as duplicate")
                .then((yes) => { if (yes) decisions.decide(app.full_name, { id: app.id, closed: true }); })}>
              Close as duplicate
            </button>
          )}
        </Decisions>
      )}
      <RemoveApplication id={app.id} name={app.full_name} claimable={app.status === "approved" && !app.user_id} busy={decisions.pending} />
    </Item>
  );
}

/** `busy`: a decision on this card is in flight, so removal waits for it. */
function RemoveApplication({ id, name, claimable, busy }: { id: string; name: string; claimable: boolean; busy: boolean }) {
  const remove = useRemoveApplication();
  const lose = claimable ? " It is approved and not yet claimed, so signing up with its address will no longer let her in." : "";
  return (
    <div className="flex flex-col items-start gap-2">
      <button type="button" className={rowDanger} disabled={busy || remove.isPending} aria-label={`Remove ${name}’s application`}
        onClick={() => void askConfirm(`Remove ${name}’s application for good? Its answers, notes, logged actions and decision email history are deleted, and a decision email still waiting to be sent is cancelled; her account and membership don’t change.${lose} This can’t be undone.`, "Remove application", true)
          .then((yes) => { if (yes) remove.mutate(id); })}>
        Remove application
      </button>
      <MutationError mutation={remove} />
    </div>
  );
}

/** An answer that is an email address, and not a link to a page with an @handle in it (a Spotlight video's). */
const isAddress = (answer: string) => isEmail(answer) && !/[/:]/.test(answer);

function AnswerList({ entries }: { entries: AnswerEntry[] }) {
  return (
    <dl className="grid gap-x-8 gap-y-3 border-t border-app-rule px-3.5 py-3.5 wrap-anywhere max-md:grid-cols-[minmax(0,1fr)] max-md:[&>dd]:-mt-2.5 md:grid-cols-[minmax(10rem,0.4fr)_1fr]">
      {entries.map((e) => (
        <React.Fragment key={e.key}>
          <dt className="text-[13px] text-app-muted">{e.label}</dt>
          <dd className="text-sm break-words text-ink">
            {Array.isArray(e.value)
              ? <ul className="list-disc pl-5">{e.value.map((v, i) => <li key={i}>{v}</li>)}</ul>
              : isAddress(e.value.trim()) ? <MailTo email={e.value.trim()} /> : e.value}
          </dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

// ---------- Members ----------

const cell = "py-4 pr-5 first:pl-5 last:pr-5 sm:first:pl-7 sm:last:pr-7";
/** Table header cells: the kit's eyebrow. */
const headCell = cn(cell, "twc-eyebrow py-3.5 whitespace-nowrap");

const NOT_SIGNED_UP = "not_signed_up";
const MEMBER_FILTER: Option[] = [...STATUS_FILTER, { value: NOT_SIGNED_UP, label: "Not signed up yet" }];

export function MembersPanel({ query = "" }: { query?: string }) {
  const members = useQuery(adminMembersQuery);
  const imported = useQuery(adminImportedMembersQuery);
  const links = useQuery(reviewLinkStatesQuery);
  const spotlightLinks = useQuery(spotlightLinkStatesQuery);
  const notes = useQuery(adminNotesQuery);
  const logged = useQuery(adminLoggedActionsQuery);
  const apps = useQuery(adminApplicationsQuery);
  const mails = useQuery(decisionMailsQuery);
  const reviews = useQuery(memberReviewHistoryQuery);
  const [status, setStatus] = React.useState("");
  const [hood, setHood] = React.useState("");
  const [con, setCon] = React.useState("");
  const decisions = useDecisions(useSetMemberStatus());
  const waiting = imported.data ?? [];
  const all = [...(members.data ?? []), ...waiting.map((m) => ({ ...m, status: NOT_SIGNED_UP } as const))]
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
  const appFor = React.useMemo(() => newestByUser(apps.data ?? []), [apps.data]);
  const openAppFor = React.useMemo(() => newestByUser(apps.data ?? [], { open: true }), [apps.data]);
  // Every application of hers, newest first: a welcome written to an older one (approved from its own row) is hers too.
  const appIdsFor = React.useMemo(() => {
    const out = new Map<string, string[]>();
    for (const a of [...(apps.data ?? [])].sort((x, y) => y.created_at.localeCompare(x.created_at))) {
      if (a.user_id) out.set(a.user_id, [...(out.get(a.user_id) ?? []), a.id]);
    }
    return out;
  }, [apps.data]);
  // Her neighborhood's constellation, else the area on her newest application (a profile can be approved with none).
  const memberCon = (m: { id: string; neighborhood: string | null }) =>
    (m.neighborhood ? conOf(m.neighborhood) : undefined) ?? conOfApplication(appFor.get(m.id)?.answers.area, undefined);
  // The neighborhoods members actually have, so the filter never offers an empty choice.
  const hoods = [...new Set(all.map((m) => m.neighborhood).filter((n): n is string => !!n))].sort((a, b) => a.localeCompare(b));
  const list = all.filter((m) => (!status || m.status === status)
    && (!hood || (hood === NO_HOOD ? !m.neighborhood : m.neighborhood === hood))
    && conMatches(memberCon(m), con)
    && matchesSearch(query, [m.full_name, m.email, "applicationEmail" in m ? m.applicationEmail : null, m.business]));
  const page = usePage(list);
  const narrow = useNarrow();
  const [kept] = React.useState(() => new Map<string, unknown>());
  const rows = page.rows.map((m) => (m.status === NOT_SIGNED_UP ? <ImportedRow key={m.id} member={m} narrow={narrow} /> : (
    <MemberRow key={m.id} narrow={narrow} member={m} link={links.data?.[m.id] ?? null} spotlight={spotlightLinks.data?.[m.id] ?? null}
      notes={notesFor(notes.data, "member_id", m.id)} actions={actionsFor(logged.data, "member_id", m.id)} app={appFor.get(m.id) ?? null} decideOn={openAppFor.get(m.id) ?? null} decisions={decisions}
      mails={{ ...mailsFor(mails.data, m.full_name || "Unnamed member", appIdsFor.get(m.id) ?? [], m.id), resendable: m.status === "approved" }}
      reviews={reviews.isSuccess ? reviews.data?.[m.id] ?? [] : null} />
  )));
  return (
    <>
    <Card id="members" title="All members" action={<CsvButton kind="members" />}
      subtitle={members.data ? `${shownOf(list.length, all.length)}${members.data.length} profiles${waiting.length ? ` · ${waiting.length} not signed up yet` : ""} · approve or decline directly` : "Every member profile"}>
      {decisions.outcome}
      <QueryGate query={members} what="members">
        <div className={cn(pad, filterRow)}>
          <FilterSelect id="members-status" label="Status" value={status} options={MEMBER_FILTER} onChange={setStatus} />
          <FilterSelect id="members-constellation" label="Constellation" value={con} onChange={setCon}
            options={constellationOptions(all.map(memberCon))} />
          <FilterSelect id="members-hood" label="Neighborhood" value={hood} onChange={setHood}
            options={[{ value: "", label: "Any neighborhood" }, ...hoods.map((n) => ({ value: n, label: n })), { value: NO_HOOD, label: "No neighborhood" }]} />
        </div>
        {imported.isError && <InlineError message="We couldn’t load members who haven’t signed up yet." onRetry={() => void imported.refetch()} />}
        {links.isError && <InlineError message="We couldn’t load review links right now." onRetry={() => void links.refetch()} />}
        {spotlightLinks.isError && <InlineError message="We couldn’t load Spotlight links right now." onRetry={() => void spotlightLinks.refetch()} />}
        {notes.isError && <InlineError message="We couldn’t load notes right now." onRetry={() => void notes.refetch()} />}
        {logged.isError && <InlineError message="We couldn’t load logged actions right now." onRetry={() => void logged.refetch()} />}
        <MailsError query={mails} />
        {apps.isError && <InlineError message="We couldn’t load applications right now." onRetry={() => void apps.refetch()} />}
        {reviews.isError && <InlineError message="We couldn’t load member reviews right now." onRetry={() => void reviews.refetch()} />}
        <KeptState.Provider value={kept}>
        {list.length === 0 ? <Empty>{all.length ? "No members match." : "No member profiles yet."}</Empty> : narrow ? (
          <ul role="list" aria-label="Members">{rows}</ul>
        ) : (
          // `relative` contains the sr-only (absolute) caption and header, or they escape the scroll clip and widen the page.
          <div role="region" aria-label="Members" tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-app-accent">
            <table className="w-full text-left text-[15px]">
              <caption className="sr-only">Every member profile</caption>
              <thead>
                <tr className="border-b border-app-rule">
                  {["Name", "Status", "Neighborhood", "Listed", "Catalogue", "Email"].map((h) => <th key={h} scope="col" className={headCell}>{h}</th>)}
                  <th scope="col" className={headCell}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              {rows}
            </table>
          </div>
        )}
        </KeptState.Provider>
        {page.more}
      </QueryGate>
    </Card>
    <Registered2026Card query={query} />
    </>
  );
}

// Long words (an address) break inside the row instead of pushing it past the page.
const stackedRow = "flex flex-col items-start gap-2.5 border-b border-app-rule px-4 py-4 wrap-anywhere last:border-0 *:max-w-full";
const catalogueText = (n: number | null) => (n === null ? "—" : `Nº\u00a0${String(n).padStart(3, "0")}`);

/**
 * One member: a table row from 78rem, a stacked row below it (her actions at its start), the way the events lists switch (ADM-1). Details and Notes (`more`) open across the whole width, under
 * her row, never inside the actions cell.
 */
function MemberEntry({ narrow, name, status, neighborhood, listed, catalogue, email, actions, more }: {
  narrow: boolean; name: string; status: React.ReactNode; neighborhood: string | null; listed: boolean; catalogue: number | null;
  email: React.ReactNode; actions: React.ReactNode; more?: React.ReactNode;
}) {
  // Open, a disclosure takes the whole line, and the other one goes under it.
  const disclosures = more && <div className={cn(sideBySide, "*:flex-1 sm:*:min-w-60")}>{more}</div>;
  if (narrow) {
    return (
      <li className={stackedRow}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h3 className="text-base font-medium text-ink">{name}</h3>
          {status}
        </div>
        <p className={meta}>{neighborhood ?? "No neighborhood"} · {listed ? "Listed in the directory" : "Not listed"} · {catalogueText(catalogue)}</p>
        <div className="text-[15px] break-all max-sm:-my-2.5 max-sm:[&_a]:inline-block max-sm:[&_a]:py-2.75">{email}</div>
        {actions}
        {disclosures && <div className="self-stretch">{disclosures}</div>}
      </li>
    );
  }
  return (
    <tbody className="border-b border-app-rule last:border-0">
      <tr className="align-top">
        <th scope="row" className={cn(cell, "min-w-40 font-medium text-ink")}>{name}</th>
        <td className={cell}>{status}</td>
        <td className={cell}>{neighborhood ?? "—"}</td>
        <td className={cell}>{listed ? "Yes" : "No"}</td>
        <td className={cn(cell, "twc-index whitespace-nowrap")}>{catalogueText(catalogue)}</td>
        <td className={cn(cell, "min-w-44 break-all")}>{email}</td>
        <td className={cell}>{actions}</td>
      </tr>
      {disclosures && <tr><td colSpan={7} className={cn(pad, "pb-4")}>{disclosures}</td></tr>}
    </tbody>
  );
}

/** No account yet, so nothing to approve, edit or link: signing up with this email claims the record (0004). */
function ImportedRow({ member, narrow }: { member: ImportedMember; narrow: boolean }) {
  return (
    <MemberEntry
      narrow={narrow} name={member.full_name || "Unnamed member"} status={<Chip>Not signed up yet</Chip>} neighborhood={member.neighborhood ?? null}
      listed={false} catalogue={null} email={<MailTo email={member.email} />}
      actions={(
        <div>
          <p className={meta}>Approved automatically when they sign up with this email.</p>
          <RemoveImported id={member.id} name={member.full_name || "Unnamed member"} photo={!!member.avatar_path} />
        </div>
      )}
    />
  );
}

/** Removing an imported record nobody has claimed (audit A-28): confirmed, then it and its imported Spotlight answers go. */
function RemoveImported({ id, name, photo }: { id: string; name: string; photo: boolean }) {
  const remove = useRemoveImportedMember();
  return (
    <div className="mt-2 flex flex-col gap-2 max-sm:mt-0">
      <div>
        <button type="button" className={rowDanger} disabled={remove.isPending} aria-label={`Remove ${name}’s imported record`}
          onClick={() => void askConfirm(`Remove ${name}’s imported record for good? It and the Spotlight answers and old-site applications imported with it are deleted, with any notes and logged actions on those applications, so signing up with this email is no longer decided by the import.${photo ? " The photo waiting for her goes too." : ""}`, "Remove record", true)
            .then((yes) => { if (yes) remove.mutate(id); })}>
          Remove
        </button>
      </div>
      <MutationError mutation={remove} />
    </div>
  );
}

/** `app` is her newest application on file (her Details); `decideOn`, the newest open one, which a decision on her writes to. */
function MemberRow({ narrow, member, link, spotlight, notes, actions, app, decideOn, decisions, reviews, mails }: {
  narrow: boolean; member: AdminMember; link: LinkState | null; spotlight: LinkState | null; notes: AdminNote[]; actions: LoggedAction[];
  app: AdminApplication | null; decideOn: AdminApplication | null; decisions: Decide<MemberReview>; reviews: PastReview[] | null; mails: PersonMails;
}) {
  const name = member.full_name || "Unnamed member";
  return (
    <MemberEntry
      narrow={narrow} name={name} status={<StatusChip status={member.status} />} neighborhood={member.neighborhood ?? null}
      listed={member.directory_visible} catalogue={member.catalogue_number}
      email={<>
        {member.email ? <MailTo email={member.email} /> : "—"}
        {member.applicationEmail && <span className={cn("block", meta)}>Applied as <MailTo email={member.applicationEmail} /></span>}
      </>}
      actions={(
        // Stacked, her buttons share one wrapping line; a link still open takes its own, with its date and Revoke.
        <div className={narrow ? "flex flex-wrap items-center gap-2 *:max-w-full max-sm:[&_button]:px-3" : "flex flex-col items-start gap-2"}>
          <Decisions
            current={member.status}
            options={reviewOptions(member.status)}
            subject={name}
            pending={decisions.pending}
            declineTo={{ name: decideOn?.full_name ?? member.full_name, email: decideOn?.email ?? member.email ?? null }}
            welcomeTo={decideOn?.email}
            onDecide={(status, sendDeclineEmail) => decisions.decide(name, { id: member.id, status, sendDeclineEmail })}
          />
          {!narrow && <DecisionMails {...mails} />}
          {member.status === "approved" && <ReviewLink narrow={narrow} memberId={member.id} name={name} link={link} />}
          {member.status === "approved" && <ReviewLink narrow={narrow} purpose="spotlight" memberId={member.id} name={name} link={spotlight} />}
          {narrow && <div className="basis-full empty:hidden"><DecisionMails {...mails} /></div>}
        </div>
      )}
      more={<>
        <MemberDetails member={member} name={name} app={app} actions={actions} reviews={reviews} />
        <Notes subject={{ memberId: member.id }} name={name} notes={notes} />
      </>}
    />
  );
}

const NO_HOOD = " none"; // names are saved trimmed, so this is never one

/**
 * CRM-060 in the row: her neighborhood (CRM-059 — an admin's correction changes the profile, never the answer she
 * gave), logged actions (CRM-057), her member reviews, handled ones included (audit A-29), and her newest
 * application's answers, without leaving the card.
 */
function MemberDetails({ member, name, app, actions, reviews }: {
  member: AdminMember; name: string; app: AdminApplication | null; actions: LoggedAction[]; reviews: PastReview[] | null;
}) {
  const save = useSetMemberNeighborhood();
  const { data: hoodList = [] } = useNeighborhoods();
  const [hood, setHood] = React.useState(member.neighborhood ?? "");
  // The picker follows the stored value: a change saved elsewhere shows here instead of an old copy that Save would put back.
  React.useEffect(() => { setHood(member.neighborhood ?? ""); }, [member.neighborhood]);
  const answers = app ? formatAnswers(app.answers) : [];
  const id = `hood-${member.id}`;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    save.mutate({ id: member.id, neighborhood: hood || null });
  };
  return (
    <Disclosure label="Details">
      <ul aria-label={`Summary for ${name}`} className="flex flex-wrap gap-2 border-t border-app-rule px-3.5 py-3.5">
        <li><Chip>{newsletterLabel(member.newsletter)}</Chip></li>
        <li><Chip>{member.applications === 1 ? "1 application" : `${member.applications} applications`}</Chip></li>
        <li><Chip>{member.member_since ? `Member since ${formatDate(member.member_since)}` : "Not a member yet"}</Chip></li>
      </ul>
      <form onSubmit={submit} className="flex flex-col gap-2 border-t border-app-rule px-3.5 py-3.5">
        <label htmlFor={id} className={meta}>Neighborhood for {name}</label>
        <div className="flex flex-wrap gap-2">
          <SelectControl id={id} value={hood} onValueChange={(next) => { save.reset(); setHood(next); }} className={cn(fieldClass, "min-w-40 flex-1")}>
            <option value="">No neighborhood</option>
            {pickerNames(hoodList, member.neighborhood ?? []).map((n) => <option key={n} value={n}>{n}</option>)}
          </SelectControl>
          <button type="submit" className={secondaryButton} disabled={save.isPending || hood === (member.neighborhood ?? "")}>Save</button>
        </div>
        {save.isSuccess && <p role="status" className={meta}>Saved</p>}
        <MutationError mutation={save} />
      </form>
      <p className={cn(meta, "border-t border-app-rule px-3.5 py-3.5")}>
        {member.avatar_path ? "Has a photo. " : member.waiting_photos.length ? "A photo is waiting for her. " : "No photo yet. "}<Link to="/admin/$section" params={{ section: "photos" }} className={cn(linkClass, "inline-flex min-h-11 items-center")}>Photos</Link>
      </p>
      <MemberTier member={member} name={name} />
      <MemberStanding id={member.id} name={name} />
      {!member.admin && member.status === "approved" && <ArticleLimitLift memberId={member.id} name={name} className="border-t border-app-rule px-3.5 py-3.5" />}
      <div className="border-t border-app-rule px-3.5 py-3.5">
        <LoggedActions subject={{ memberId: member.id }} name={name} actions={actions} />
      </div>
      <PastReviews name={name} reviews={reviews} />
      <p className={cn(meta, "border-t border-app-rule px-3.5 py-3.5")}>
        {app
          ? `Applied ${formatDate(app.created_at)} · ${humanizeKey(app.status)} · ${applicationOrigin(app.answers)}${app.neighborhood ? ` · Neighborhood given: ${app.neighborhood}` : ""}`
          : "No application linked to this account."}
      </p>
      {answers.length > 0 && <AnswerList entries={answers} />}
      {!member.admin && <RemoveMember id={member.id} name={name} />}
    </Disclosure>
  );
}

/** Her tier and the Founding and Ambassador flags (0042, ruling 6): admins only, each change logged. */
function MemberTier({ member, name }: { member: AdminMember; name: string }) {
  const save = useSetMemberTier();
  const id = React.useId();
  // Picked, then saved with its own button, as her neighborhood is (ADM-14): a slip on the list changes nothing she gets.
  const [tier, setTier] = React.useState<Tier>(member.tier);
  React.useEffect(() => { setTier(member.tier); }, [member.tier]);
  const set = (input: { tier?: Tier; founding?: boolean; ambassador?: boolean }) => { save.reset(); save.mutate({ id: member.id, ...input }); };
  return (
    <div className="flex flex-col gap-2 border-t border-app-rule px-3.5 py-3.5">
      <form onSubmit={(e) => { e.preventDefault(); set({ tier }); }} className="flex flex-col gap-2">
        <label htmlFor={id} className={meta}>Tier for {name}</label>
        <div className="flex flex-wrap gap-2">
          <SelectControl id={id} value={tier} disabled={save.isPending} onValueChange={(next) => { save.reset(); setTier(next as Tier); }} className={cn(fieldClass, "min-w-40 flex-1")}>
            {TIERS.map((t) => <option key={t} value={t}>{TIER_LABELS[t]}</option>)}
          </SelectControl>
          <button type="submit" className={secondaryButton} disabled={save.isPending || tier === member.tier}>Save tier</button>
        </div>
      </form>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        <label className="air-pick flex items-center gap-2"><input type="checkbox" checked={member.founding} disabled={save.isPending} onChange={(e) => set({ founding: e.currentTarget.checked })} />Founding member</label>
        <label className="air-pick flex items-center gap-2"><input type="checkbox" checked={member.ambassador} disabled={save.isPending} onChange={(e) => set({ ambassador: e.currentTarget.checked })} />Ambassador</label>
      </div>
      {save.isSuccess && <p role="status" className={meta}>Saved</p>}
      <MutationError mutation={save} />
      <AwardedBadges id={member.id} name={name} awarded={member.awarded ?? []} />
    </div>
  );
}

/**
 * The badges an admin awards (Lexicon §7, SYE-87): Collaborator, Host and Wellness Champion, whose facts the app doesn't
 * record. Each tick is saved and logged on its own.
 */
function AwardedBadges({ id, name, awarded }: { id: string; name: string; awarded: readonly AwardedBadge[] }) {
  const save = useSetAwardedBadge();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className={meta}>Badges awarded to {name}</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {AWARDED.map((badge) => (
          <label key={badge} className="air-pick flex items-center gap-2" title={BADGES[badge].rule}>
            <input
              type="checkbox" checked={awarded.includes(badge)} disabled={save.isPending}
              onChange={(e) => { save.reset(); save.mutate({ id, badge, awarded: e.currentTarget.checked }); }}
            />
            {BADGES[badge].label}
          </label>
        ))}
      </div>
      <MutationError mutation={save} />
    </fieldset>
  );
}

const TIER_LABELS: Record<Tier, string> = { guest: "Guest", member: "Member", business: "Business", nonprofit: "Nonprofit" };

const COHORT_LABELS: Record<Cohort, string> = {
  nb50: "North Brooklyn Founding 50", wq12: "First 12 Western Queens", registered_2026: "Registered by 31 December 2026",
};
/** When she registered, from what is stored: her account and her first application, each only when before the cutoff. */
const registeredText = (r: BillingStanding["registeredBy2026"]) =>
  [r.account && `Account made ${formatDate(r.account)}`, r.application && `First application ${formatDate(r.application)}`].filter(Boolean).join(" · ")
  || "No account or application from before 1 January 2027";

/**
 * Her billing standing (payments design B7, SYE-63): who sets her tier, her founding cohort and her nonprofit
 * verification. Stored facts only; each change is the server's to check against plans.ts and to log.
 */
function MemberStanding({ id, name }: { id: string; name: string }) {
  const standings = useQuery(adminStandingsQuery);
  const save = useSetStanding();
  const cohortId = React.useId();
  const s = standings.data?.[id];
  const [cohort, setCohort] = React.useState<string | null>(null);
  if (!s) return standings.isError ? <InlineError message="We couldn’t load her billing standing right now." onRetry={() => void standings.refetch()} /> : null;
  const picked = cohort ?? s.cohort ?? "";
  const change = (c: StandingChange) => { save.reset(); save.mutate(c, { onSuccess: () => setCohort(null) }); };
  if (!s.confirmed) {
    return (
      <section aria-label={`Billing standing for ${name}`} className="border-t border-app-rule px-3.5 py-3.5">
        <p className={meta}>Her account isn’t confirmed yet, so her tier source, cohort and nonprofit status can’t be set.</p>
      </section>
    );
  }
  return (
    <section aria-label={`Billing standing for ${name}`} className="flex flex-col gap-3 border-t border-app-rule px-3.5 py-3.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <p>Tier set by: <b>{s.tierSource === "admin" ? "an admin" : "her payment"}</b>{s.syncPending && " · a sync from Stripe is queued; her tier changes when it lands"}</p>
        {s.price && <p>Subscription: <b>{formatPrice(s.price)}</b> · {s.price.status.replace("_", " ")}</p>}
        <button type="button" className={secondaryButton} disabled={save.isPending}
          onClick={() => {
            if (s.tierSource === "payment") return change({ id, source: "admin" });
            void askConfirm(`Hand ${name}’s tier back to payment? It then follows her subscription; with no live subscription she becomes a Guest.`, "Hand back")
              .then((yes) => { if (yes) change({ id, source: "payment" }); });
          }}>
          {s.tierSource === "admin" ? "Hand tier back to payment" : "Set tier by admin"}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <p>Nonprofit status: <b>{s.nonprofitVerifiedAt ? `verified ${formatDate(s.nonprofitVerifiedAt)}` : "not verified"}</b></p>
        <button type="button" className={secondaryButton} disabled={save.isPending}
          onClick={() => change({ id, verified: !s.nonprofitVerifiedAt })}>
          {s.nonprofitVerifiedAt ? "Clear verification" : "Mark nonprofit verified"}
        </button>
      </div>
      <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); change({ id, cohort: picked || null }); }}>
        <label htmlFor={cohortId} className={meta}>Founding cohort for {name}</label>
        <div className="flex flex-wrap gap-2">
          <SelectControl id={cohortId} value={picked} disabled={save.isPending} onValueChange={(next) => { save.reset(); setCohort(next); }} className={cn(fieldClass, "min-w-0 flex-[1_1_12rem]")}>
            <option value="">No cohort</option>
            {COHORTS.map((c) => <option key={c} value={c}>{COHORT_LABELS[c]}</option>)}
          </SelectControl>
          <button type="submit" className={secondaryButton} disabled={save.isPending || picked === (s.cohort ?? "")}>Save cohort</button>
        </div>
        <p className={meta}>{registeredText(s.registeredBy2026)}</p>
      </form>
      {save.isSuccess && <p role="status" className={meta}>Saved</p>}
      <MutationError mutation={save} />
      {s.payments && <MemberPayments id={id} name={name} s={s} />}
    </section>
  );
}

const TIER_NAMES: Record<string, string> = { guest: "Guest", member: "Member", business: "Business", nonprofit: "Nonprofit" };
const SUB_STATUS: Record<string, string> = {
  starting: "starting", trialing: "in its free period", active: "active", past_due: "payment overdue", paused: "paused", incomplete: "first payment pending",
};
const planLabel = (key: PlanKey) => {
  const p = BILLING_PLANS[key];
  return `${key.startsWith("founder_") ? "Founder " : ""}${TIER_NAMES[p.tier]} ${p.period === "year" ? "yearly" : "monthly"}`;
};
const dollars = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
const onDay = (ms: number) => formatDate(new Date(ms).toISOString());

/**
 * Her subscription and the admin's payment actions (payments design B7, SYE-75), shown only while payments are on: a
 * refund of a yearly payment inside its 14 days, cancelling it now for the Code of Conduct (no refund), and the Business
 * trial month. Each asks first; the server checks every rule again and logs it.
 */
function MemberPayments({ id, name, s }: { id: string; name: string; s: BillingStanding }) {
  const act = usePaymentAction();
  const [attended, setAttended] = React.useState(false);
  const sub = s.subscription;
  const run = (action: PaymentAction, question: string, label: string, danger = false) => {
    void askConfirm(question, label, danger).then((yes) => {
      if (!yes) return;
      act.reset();
      act.mutate(action, { onSuccess: () => setAttended(false) });
    });
  };
  const back = (to: string) => (to === "payment" ? "her tier follows her payment again" : `she goes back to ${TIER_NAMES[to] ?? to}`);
  return (
    <section aria-label={`Payments for ${name}`} className="flex flex-col gap-3 border-t border-app-rule pt-3 text-sm">
      <p>
        Subscription: <b>{sub ? `${planLabel(sub.plan)}, ${SUB_STATUS[sub.status] ?? sub.status}` : "none live"}</b>
        {sub?.paidAt != null && sub.paidCents != null && ` · paid ${dollars(sub.paidCents)} on ${onDay(sub.paidAt)}`}
        {sub?.cancelAt != null ? ` · ends ${onDay(sub.cancelAt)}` : sub?.periodEnd != null && ` · renews ${onDay(sub.periodEnd)}`}
      </p>
      {sub?.refundPending && <p className={meta}>A refund is under way; her subscription ends once it has gone through.</p>}
      {sub?.cancelPending && <p className={meta}>Her subscription is being cancelled now.</p>}
      {sub?.refundableUntil != null && sub.paidCents != null && (
        <div className="flex flex-col gap-2">
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={attended} disabled={act.isPending} onChange={(e) => setAttended(e.currentTarget.checked)} className="mt-1" />
            <span>She has attended an included event since paying: refund her anyway, as an exception (it is logged)</span>
          </label>
          <div>
            <button type="button" className={secondaryButton} disabled={act.isPending}
              onClick={() => run({ action: "refund", id, confirm: true, attended },
                `Refund ${name}’s ${dollars(sub.paidCents!)} and end her subscription now? Her yearly payment is refunded in full and she becomes a Guest unless an admin sets her tier.`, "Refund")}>
              Refund {dollars(sub.paidCents)} · until {onDay(sub.refundableUntil)}
            </button>
          </div>
        </div>
      )}
      {sub && !sub.cancelPending && !sub.refundPending && (
        <div>
          <button type="button" className={dangerButton} disabled={act.isPending}
            onClick={() => run({ action: "cancel-now", id, confirm: true },
              `Cancel ${name}’s subscription now for breaking the Code of Conduct? It ends today with no refund. Her membership stays as it is until you decide on it.`, "Cancel now", true)}>
            Cancel now (Code of Conduct)
          </button>
        </div>
      )}
      {s.trial ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p>Business trial month until <b>{formatDate(s.trial.until)}</b>; then {back(s.trial.returnTo)}.</p>
          <button type="button" className={secondaryButton} disabled={act.isPending}
            onClick={() => run({ action: "end-trial", id }, `End ${name}’s Business trial month now? Then ${back(s.trial!.returnTo)}.`, "End trial")}>
            End trial now
          </button>
        </div>
      ) : s.tier !== "business" && (
        <div>
          <button type="button" className={secondaryButton} disabled={act.isPending}
            onClick={() => run({ action: "trial", id, confirm: true },
              `Give ${name} a free month of Business? She has Business from today for one month, with no charge; then ${back(s.tierSource === "payment" ? "payment" : s.tier)}.`, "Give the month")}>
            Give a free month of Business
          </button>
        </div>
      )}
      {act.isSuccess && <p role="status" className={meta}>Done</p>}
      <MutationError mutation={act} />
    </section>
  );
}

/** The registered-by-2026 list (design, "$100 first year"): approved members who registered before the cutoff. */
function Registered2026Card({ query = "" }: { query?: string }) {
  const list = useQuery(adminRegistered2026Query);
  const save = useSetStanding();
  const rows = (list.data ?? []).filter((r) => matchesSearch(query, [r.name, r.email, r.business]));
  const narrow = useNarrow();
  const page = usePage(rows);
  const addButton = (r: (typeof rows)[number]) => !r.cohort && (
    <button type="button" className={secondaryButton} disabled={save.isPending}
      onClick={() => { save.reset(); save.mutate({ id: r.id, cohort: "registered_2026" }); }}>
      Add to registered by 2026<span className="sr-only">: {r.name}</span>
    </button>
  );
  return (
    <Card id="registered-2026" title="Registered by 31 December 2026"
      subtitle={list.data ? `${rows.length} approved members with an account or application from before 1 January 2027` : "Approved members who registered in 2026"}>
      <QueryGate query={list} what="the registered-by-2026 list">
        <MutationError mutation={save} />
        {rows.length === 0 ? <Empty>No approved member registered before 1 January 2027.</Empty> : narrow ? (
          <ul role="list" aria-label="Registered by 2026">{page.rows.map((r) => (
            <li key={r.id} className={stackedRow}>
              <div className="flex flex-col gap-0.5">
                <h3 className="text-base font-medium text-ink">{r.name || "Unnamed member"}</h3>
                <p className={meta}>{registeredText(r)}{r.cohort && ` · ${COHORT_LABELS[r.cohort]}`}</p>
              </div>
              {addButton(r)}
            </li>
          ))}</ul>
        ) : (
          <div role="region" aria-label="Registered by 2026" tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-app-accent">
            <table className="w-full min-w-[44rem] text-left text-[15px]">
              <caption className="sr-only">Approved members who registered before 1 January 2027</caption>
              <thead>
                <tr className="border-b border-app-rule">
                  {["Name", "Registered", "Cohort"].map((h) => <th key={h} scope="col" className={headCell}>{h}</th>)}
                  <th scope="col" className={headCell}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id} className="border-b border-app-rule last:border-b-0">
                  <th scope="row" className={cn(cell, "font-medium")}>{r.name || "Unnamed member"}</th>
                  <td className={cell}>{registeredText(r)}</td>
                  <td className={cell}>{r.cohort ? COHORT_LABELS[r.cohort] : "None"}</td>
                  <td className={cell}>{addButton(r)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {narrow && page.more}
      </QueryGate>
    </Card>
  );
}

/** Removing her for good (audit A-28): confirmed, then everything the club keeps about her goes, as when she deletes her own account. */
function RemoveMember({ id, name }: { id: string; name: string }) {
  const remove = useRemoveMember();
  return (
    <div className="flex flex-col gap-2 border-t border-app-rule px-3.5 py-3.5">
      <div>
        <button type="button" className={dangerButton} disabled={remove.isPending}
          onClick={() => void askConfirm(`Remove ${name} for good? Her account, profile, applications, notes, messages and form answers are deleted, she is signed out, her upcoming RSVPs become “can’t go” and she is taken off the newsletter. This can’t be undone.`, "Remove member", true)
            .then((yes) => { if (yes) remove.mutate(id); })}>
          Remove member
        </button>
      </div>
      <MutationError mutation={remove} />
    </div>
  );
}

/** Her reviews, waiting and handled: what she answered, the permissions she gave included, stays on her record (audit A-29). */
function PastReviews({ name, reviews }: { name: string; reviews: PastReview[] | null }) {
  return (
    <section aria-label={`Member reviews from ${name}`} className="flex flex-col gap-2 border-t border-app-rule px-3.5 py-3.5">
      <h3 className={meta}>Member reviews</h3>
      {/* null until the history has loaded: "none" is said only once it is known (a failed load has its own error above). */}
      {reviews === null ? null : reviews.length === 0 ? <p className={meta}>No review answered yet.</p> : (
        <ul className="flex flex-col gap-2">
          {reviews.map((r) => (
            <li key={r.id}>
              <details className="group rounded-md bg-app-sunken">
                <summary className={cn("flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-md px-3.5 text-sm font-medium text-ink [&::-webkit-details-marker]:hidden", ring)}>
                  <Icon name="chevron-down" className="size-3.25 -rotate-90 text-app-muted transition-transform group-open:rotate-0 motion-reduce:transition-none" />
                  {`Sent ${formatDate(r.created_at)} · ${r.status === "done" ? `Handled${r.handled_at ? ` ${formatDate(r.handled_at)}` : ""}` : "Waiting"}`}
                </summary>
                <AnswerList entries={reviewEntries(r.answers)} />
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- Newsletter subscribers (CRM-093) ----------

/** Read-only list of newsletter_subscribers; page search filters it. No Beehiiv write from here. */
export function NewsletterPanel({ query = "" }: { query?: string }) {
  const subs = useQuery(adminNewsletterQuery);
  const all = subs.data ?? [];
  const list = all.filter((s) => matchesSearch(query, [s.email, s.full_name, s.source]));
  return (
    <Card id="newsletter" title="Newsletter" subtitle={subs.data ? `${shownOf(list.length, all.length)}${all.length} sign-ups · website and imported Beehiiv list` : "Newsletter sign-ups"}>
      <QueryGate query={subs} what="newsletter subscribers">
        {list.length === 0
          ? <Empty>{all.length ? "No subscribers match." : "No newsletter sign-ups yet."}</Empty>
          : list.map((s) => (
            <article key={s.id} className={cn(pad, "border-b border-app-rule py-4 last:border-0")}>
              <h3 className="text-[15px] font-medium break-words text-ink">{s.email}</h3>
              <p className={cn(meta, "mt-1 break-words")}>
                {subscriberConsentLabel(s.consent)}
                {s.source ? ` · ${s.source === "beehiiv" ? "Beehiiv" : "Website"}` : ""}
                {" · "}{formatDate(s.subscribed_at)}
                {s.full_name ? ` · ${s.full_name}` : ""}
              </p>
            </article>
          ))}
      </QueryGate>
    </Card>
  );
}

// ---------- Admin activity (0007) ----------

/**
 * Everything recorded, newest first (SYE-68): admins' decisions, notes and neighborhood changes (admin_actions) and every
 * logAudit row (tier, cohort, removals, the site's own jobs), one sentence each, searched and paged on the server. The
 * search waits for a pause in typing and starts again from the first page.
 */
export function ActivityPanel({ query = "" }: { query?: string }) {
  const typed = query.trim().slice(0, 200);
  const [search, setSearch] = React.useState(typed);
  React.useEffect(() => {
    const t = setTimeout(() => setSearch(typed), 250);
    return () => clearTimeout(t);
  }, [typed]);
  const [paged, setPaged] = React.useState({ search, pages: 1 });
  const pages = paged.search === search ? paged.pages : 1;
  const activity = useQuery(adminActivityQuery(search, pages));
  const list = activity.data?.entries ?? [];
  const more = activity.data?.more ?? false;
  const atLimit = pages >= ACTIVITY_MAX_PAGES;
  const count = `${list.length}${more ? "+" : ""} recorded ${list.length === 1 && !more ? "action" : "actions"}`;
  return (
    <Card id="activity" title="Admin activity" subtitle={activity.data ? (search ? `${list.length}${more ? "+" : ""} matching` : count) : "Everything admins and the site have recorded"}>
      <QueryGate query={activity} what="admin activity">
        {list.length === 0 ? <Empty>{search ? "No recorded action matches." : "Nothing recorded yet."}</Empty> : (
          <ol className="flex flex-col">
            {list.map((a) => (
              <li key={a.key} className={cn(pad, "border-b border-app-rule py-3 text-sm break-words text-ink last:border-0")}>
                <span className="font-medium">{a.actor}</span> {a.text}
                <span className={meta}> · <time dateTime={a.at} className="whitespace-nowrap">{formatDateTime(a.at)}</time></span>
              </li>
            ))}
          </ol>
        )}
        {more && (
          <div className={cn(pad, "py-4")}>
            {atLimit
              ? <p className={meta}>The list stops at the newest {list.length}. Search to find an older one.</p>
              : <button type="button" className={secondaryButton} disabled={activity.isFetching} onClick={() => setPaged({ search, pages: pages + 1 })}>Show older activity</button>}
          </div>
        )}
      </QueryGate>
    </Card>
  );
}

const LINK_STATE: Record<LinkState["state"], (l: LinkState, kind: string) => string> = {
  active: (l, kind) => `${kind} open until ${formatDate(l.expires_at)}`,
  used: (l, kind) => `${kind} used ${formatDate(l.used_at)}`,
  expired: (l, kind) => `${kind} closed ${formatDate(l.expires_at)}`,
};
const LINK_WORDS: Record<Purpose, { kind: string; make: string; again: string; revoke: string }> = {
  review: { kind: "Review link", make: "Make review link", again: "New review link", revoke: "review link" },
  // CRM-083: the old CRM's "Invite to Spotlight".
  spotlight: { kind: "Spotlight link", make: "Invite to Spotlight", again: "New Spotlight link", revoke: "Spotlight link" },
};

/**
 * A personal review or Spotlight link (CRM-082–089, CRM-083): its state, Make / Revoke, and the new URL shown once
 * to copy into the admin's own message. Only its hash is stored, so a lost URL means making a new one (which closes the old).
 */
function ReviewLink({ narrow, memberId, name, link, purpose = "review" }: { narrow: boolean; memberId: string; name: string; link: LinkState | null; purpose?: Purpose }) {
  const mint = useMintReviewLink(purpose);
  const revoke = useRevokeReviewLink(purpose);
  const words = LINK_WORDS[purpose];
  const inputId = `${purpose}-link-${memberId}`;
  const [copied, setCopied] = React.useState(false);
  // Shown once: kept by member and purpose, so a row drawn again (a resize across 78rem) still shows it.
  const [kept, setShown] = useKept<typeof mint.data | null>(inputId, null);
  // Only while it is still her live link: one revoked or replaced since (Eve, another tab) is never offered again.
  const shown = kept && (kept === mint.data || (link?.state === "active" && link.expires_at === kept.expires_at)) ? kept : null;
  const busy = mint.isPending || revoke.isPending;
  // Its name starts with the words it shows, so a voice command naming the button finds it (WCAG 2.5.3).
  const makeWords = link?.state === "active" ? words.again : words.make;
  const copy = (url: string) => navigator.clipboard?.writeText(url).then(() => setCopied(true), () => setCopied(false));
  // In a stacked row a lone Make button joins the line of her other buttons, and what came of an old link goes under them.
  const alone = narrow && link?.state !== "active" && !shown && !mint.isError && !revoke.isError;
  return (
    <div className={alone ? "contents" : cn("flex flex-col gap-2", narrow ? "basis-full" : "border-t border-app-rule pt-2")}>
      {link && <p className={cn(meta, alone && "order-last basis-full")}>{LINK_STATE[link.state](link, words.kind)}</p>}
      <div className="flex flex-wrap gap-2.5">
        <button type="button" className={secondaryButton} aria-label={`${makeWords} for ${name}`} disabled={busy}
          onClick={() => { setCopied(false); setShown(null); revoke.reset(); void mint.mutateAsync(memberId).then(setShown, () => undefined); }}>
          {makeWords}
        </button>
        {link?.state === "active" && (
          <button type="button" className={secondaryButton} aria-label={`Revoke the ${words.revoke} for ${name}`} disabled={busy}
            onClick={() => { mint.reset(); setShown(null); revoke.mutate(memberId); }}>
            Revoke
          </button>
        )}
      </div>
      <MutationError mutation={mint} />
      <MutationError mutation={revoke} />
      {shown && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={inputId} className={meta}>Shown once — copy it into your own message to {name}. Opens one time, until {formatDate(shown.expires_at)}.</label>
          <div className="flex gap-2">
            <input id={inputId} readOnly value={shown.url} className={cn(fieldClass, "min-w-0 flex-1")} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className={secondaryButton} onClick={() => copy(shown.url)}>Copy</button>
          </div>
          {copied && <p role="status" className={meta}>Copied</p>}
        </div>
      )}
    </div>
  );
}

// ---------- Member reviews ----------

export function MemberReviewsPanel() {
  const reviews = useQuery(adminReviewsQuery);
  const list = reviews.data ?? [];
  return (
    <Card id="reviews" title="Member reviews" subtitle={reviews.data ? `${list.length} waiting · answers from personal review links` : "Answers from personal review links"}>
      <QueryGate query={reviews} what="member reviews">
        {list.length === 0 ? <Empty>Nothing waiting.</Empty> : list.map((r) => <ReviewRow key={r.id} review={r} />)}
      </QueryGate>
    </Card>
  );
}

/** Nothing here changes her profile: a person applies corrections and removals by hand (OPS-020, OPS-089). */
function ReviewRow({ review: r }: { review: AdminReview }) {
  const done = useMarkReviewDone();
  const name = r.full_name || "Unnamed member";
  const entries = reviewEntries(r.answers);
  const email = typeof r.answers.email === "string" ? r.answers.email : "";
  return (
    <Item
      headingId={`review-${r.id}`} title={name} status={String(r.answers.membership ?? "review")}
      details={<p className={cn(meta, "break-words")}>{email && <><MailTo email={email} /> · </>}Sent {formatDate(r.created_at)}</p>}
    >
      <details className="group rounded-md bg-app-sunken">
        <summary className={cn("flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-md px-3.5 text-sm font-medium text-ink [&::-webkit-details-marker]:hidden", ring)}>
          <Icon name="chevron-down" className="size-3.25 -rotate-90 text-app-muted transition-transform group-open:rotate-0 motion-reduce:transition-none" />
          Answers ({entries.length})
        </summary>
        <AnswerList entries={entries} />
      </details>
      <MutationError mutation={done} />
      <div>
        <button type="button" className={secondaryButton} aria-label={`Mark the review from ${name} as handled`} disabled={done.isPending}
          onClick={() => done.mutate(r.id)}>
          Mark handled
        </button>
      </div>
    </Item>
  );
}

// ---------- Spotlight answers ----------

/** CRM-037 / CRM-097: every Weekly Spotlight answer, sent through a link or imported from the old sheet. Nothing is published from here. */
export function SpotlightPanel() {
  const spotlights = useQuery(adminSpotlightsQuery);
  const list = spotlights.data ?? [];
  return (
    <Card id="spotlight" title="Spotlight answers" subtitle={spotlights.data ? `${list.length} answers · from personal Spotlight links and the old sheet` : "Answers from personal Spotlight links"}>
      <QueryGate query={spotlights} what="Spotlight answers">
        {list.length === 0 ? <Empty>No Spotlight answers yet.</Empty> : list.map((s) => <SpotlightRow key={s.id} spotlight={s} />)}
      </QueryGate>
    </Card>
  );
}

function SpotlightRow({ spotlight: s }: { spotlight: AdminSpotlight }) {
  const entries = spotlightEntries(s.answers);
  const about = [s.business, s.neighborhood].filter(Boolean).join(" · ");
  return (
    <Item
      headingId={`spotlight-${s.id}`} title={s.full_name} status={s.imported ? "imported" : "sent"}
      details={<p className={cn(meta, "break-words")}>{s.email && <><MailTo email={s.email} /> · </>}{about && `${about} · `}{s.imported ? "Added" : "Sent"} {formatDate(s.created_at)}</p>}
    >
      <details className="group rounded-md bg-app-sunken">
        <summary className={cn("flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-md px-3.5 text-sm font-medium text-ink [&::-webkit-details-marker]:hidden", ring)}>
          <Icon name="chevron-down" className="size-3.25 -rotate-90 text-app-muted transition-transform group-open:rotate-0 motion-reduce:transition-none" />
          Answers ({entries.length})
        </summary>
        <AnswerList entries={entries} />
      </details>
    </Item>
  );
}

// ---------- Forms: the list, and each form's own edit page ----------

const formPath = (slug: string) => `/f/${slug}`;

/** Copies a site link, then says so (or shows the link to copy by hand). */
function CopyLink({ path }: { path: string }) {
  const [state, setState] = React.useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).href);
      setState("copied");
    } catch {
      setState("failed");
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2.5 max-sm:contents">
      <button type="button" className={secondaryButton} onClick={() => void copy()}><Icon name="copy" className="size-4" />Copy link</button>
      <span role="status" className="text-[13px] text-app-muted max-sm:col-span-full max-sm:text-right">{state === "copied" ? "Copied" : state === "failed" ? `Couldn’t copy. The link is ${path}` : ""}</span>
    </span>
  );
}

/** A public page link that opens in a new tab, so the admin page stays put. */
function PublicLink({ href }: { href: string }) {
  return (
    <a className={cn(linkClass, "inline-flex min-h-11 items-center gap-1.5")} href={href} target="_blank" rel="noreferrer">
      {href}<Icon name="external-link" className="size-3.5" /><span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/** A page's link with its Copy button: on phones the button is always at the row's end and a long address wraps beside it. */
function LinkRow({ href }: { href: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 wrap-anywhere max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-3 max-sm:gap-y-0">
      <PublicLink href={href} /><CopyLink path={href} />
    </div>
  );
}

/**
 * The one open/closed control for a form, and its closed message. Closing asks first. Each form has exactly one of
 * these, so nothing else on the page can reopen a form behind it.
 */
function OpenSwitch({ idPrefix, name, open, savedMessage, hint, busy, error, onSet }: {
  idPrefix: string; name: string; open: boolean; savedMessage: string; hint: string; busy: boolean; error: React.ReactNode;
  onSet: (open: boolean, message: string) => void;
}) {
  const [message, setMessage] = React.useState(savedMessage);
  React.useEffect(() => { setMessage(savedMessage); }, [savedMessage]);
  const toggle = async (next: boolean) => {
    if (!next && !(await askConfirm(`Close “${name}”? Visitors will see the closed message instead of the form.`, "Close form"))) return;
    onSet(next, message);
  };
  return (
    <>
      <Toggle label="Open for answers" checked={open} disabled={busy} onCheckedChange={(on) => { void toggle(on); }}
        description={open ? "Visitors can fill it in now. Switch off to close it." : "Closed. Visitors see the closed message below."} />
      <div className={cn(pad, "flex flex-col gap-3 py-5")}>
        <Field id={`${idPrefix}-closed`} label="Closed message" hint={hint}>
          <GrowText oneLine id={`${idPrefix}-closed`} value={message} maxLength={1000} disabled={busy} aria-describedby={`${idPrefix}-closed-hint`}
            onText={setMessage} className={growField} />
        </Field>
        {message !== savedMessage && (
          <div className="flex flex-wrap gap-2.5">
            <button type="button" className={secondaryButton} disabled={busy} onClick={() => onSet(open, message)}>Save closed message</button>
            <button type="button" className={secondaryButton} disabled={busy} onClick={() => setMessage(savedMessage)}>Undo</button>
          </div>
        )}
        {error}
      </div>
    </>
  );
}

/**
 * A box in a 1px ink frame (the canvas's working-view cards) with a foot under a hairline: a form's answer count, a
 * tile's context. `row` puts the foot beside the main part from sm; otherwise it sits underneath. `label` makes it a
 * named region.
 */
function Ticket({ label, row, stub, className, children }: { label?: string; row?: boolean; stub: React.ReactNode; className?: string; children: React.ReactNode }) {
  const Tag = label ? "section" : "div";
  return (
    <Tag aria-label={label} className={cn("relative flex flex-col bg-app shadow-[inset_0_0_0_1px_var(--color-ink)]", row && "sm:flex-row", className)}>
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-5 sm:p-6">{children}</div>
      <div className={cn("flex shrink-0 flex-col justify-center border-t border-ink px-5 py-4 sm:px-6", row && "sm:w-56 sm:border-t-0 sm:border-l sm:py-6")}>
        {stub}
      </div>
    </Tag>
  );
}

/**
 * One form as a ticket. The whole card opens its edit page (the heading's link stretches over it); `onDuplicate` and
 * `onDelete` add copy and trash buttons raised above that link.
 */
function FormCard({ id, title, status, where, note, stub, onDuplicate, onDelete, deleting }: { id: string; title: string; status: string; where?: string; note?: string; stub: React.ReactNode; onDuplicate?: () => void; onDelete?: () => void; deleting?: boolean }) {
  const headingId = `form-card-${id}`;
  return (
    <article aria-labelledby={headingId}
      className="group relative transition-shadow duration-150 hover:shadow-[6px_6px_0_var(--color-ink)] has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-app-accent motion-reduce:transition-none">
      <Ticket className="h-full"
        stub={(
          <div className="flex items-center justify-between gap-3 text-[13px] text-app-muted">
            <span className="min-w-0">{stub}</span>
            <Icon name="arrow-right" className="size-4 text-ink transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none" />
          </div>
        )}>
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <h3 id={headingId} className="min-w-0 font-display text-[22px]/[1.2] break-words text-ink">
            <Link to="/admin/forms/$formId" params={{ formId: id }} className="outline-none after:absolute after:inset-0 after:content-['']">{title}</Link>
          </h3>
          {/* On phones its own row, whatever the title's length: the status, then 44px buttons at the card's edge. */}
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 max-sm:-mr-3.5 max-sm:min-h-11 max-sm:w-[calc(100%+0.875rem)] max-sm:gap-0">
            <FormStatusChip status={status} />
            <span aria-hidden className="grow sm:hidden" />
            {onDuplicate && (
              <button type="button" aria-label={`Duplicate ${title}`} title="Duplicate" onClick={onDuplicate}
                className={cn("relative z-10 grid size-8 max-sm:size-11 place-items-center rounded-full text-app-muted transition-colors after:absolute after:-inset-x-[3px] after:-inset-y-1.5 after:content-[''] max-sm:after:inset-0 hover:bg-app-sunken hover:text-ink", ring)}>
                <Icon name="copy" className="size-4" />
              </button>
            )}
            {onDelete && (
              <button type="button" aria-label={`Delete ${title}`} title="Delete" disabled={deleting} onClick={onDelete}
                className={cn("relative z-10 grid size-8 max-sm:size-11 place-items-center rounded-full text-app-muted transition-colors after:absolute after:-inset-x-[3px] after:-inset-y-1.5 after:content-[''] max-sm:after:inset-0 hover:bg-app-sunken hover:text-ink disabled:opacity-50", ring)}>
                <Icon name="trash" className="size-4" />
              </button>
            )}
          </div>
        </div>
        {where && <p className="twc-index wrap-anywhere">{where}</p>}
        {note && <p className={meta}>{note}</p>}
      </Ticket>
    </article>
  );
}

const cardGrid = "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3";
/** Built-in forms with a page to edit; the newsletter has none, so it is a note under them. */
const LISTED_BUILT_IN = BUILT_IN.filter((kind) => kind !== "newsletter");

function SectionHead({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 border-t border-ink pt-3.5">
      <h2 id={id} className="font-display text-[30px]/[1] text-ink lg:text-[36px]">{title}</h2>
      <p className="text-sm text-app-muted">{children}</p>
    </div>
  );
}

/** Your own /f/… forms first (the ones you change), then the site's built-in forms. */
export function FormsListPanel() {
  const states = useQuery(adminFormsStateQuery);
  const forms = useQuery(adminFormResponsesQuery);
  // false: folded; true: a new form; a source: a copy of it.
  const [adding, setAdding] = React.useState<boolean | FormSource>(false);
  const remove = useDeleteAdminForm();
  const tile = React.useRef<HTMLButtonElement>(null);
  const confirmDelete = async (f: AdminForm) => {
    const answers = f.total === 0 ? "" : ` Its ${f.total === 1 ? "answer goes" : `${f.total} answers go`} with it; download the CSV first if you want to keep them.`;
    if (await askConfirm(`Delete “${f.name}” for good?${answers} Its /f/${f.slug} link will stop working.`, "Delete form", true)) { remove.mutate(f.id); tile.current?.focus(); }
  };
  const custom = forms.data ?? [];
  const open = (kind: "application" | "review") => (states.data?.find((s) => s.kind === kind)?.open === false ? "closed" : "open");
  const status: Record<BuiltIn, string> = { application: open("application"), review: open("review"), contact: "always_on", partnership: "always_on", newsletter: "no_page" };
  const total = custom.reduce((n, f) => n + f.total, 0);
  const close = () => { setAdding(false); tile.current?.focus(); };
  return (
    <div id="forms" className="flex scroll-mt-28 flex-col gap-12">
      <section aria-labelledby="forms-yours" className="flex flex-col gap-4">
        <SectionHead id="forms-yours" title="Your forms">
          {forms.data && custom.length > 0
            ? `${custom.length === 1 ? "1 form" : `${custom.length} forms`} at /f/…, ${total === 1 ? "1 answer" : `${total} answers`} in all.`
            : "Forms you make, each at its own /f/… link: RSVPs, sign-ups, surveys."}
        </SectionHead>
        <QueryGate query={forms} what="your forms">
          <div className={cardGrid}>
            {custom.map((f) => (
              <FormCard key={f.id} id={f.id} title={f.name} status={f.state} where={formPath(f.slug)}
                onDuplicate={() => setAdding(f)} onDelete={() => confirmDelete(f)} deleting={remove.isPending}
                stub={<><span className="font-display text-lg/none text-ink tabular-nums">{f.total}</span> {f.total === 1 ? "answer" : "answers"}{f.newest_at ? ` · newest ${formatDate(f.newest_at)}` : ""}</>} />
            ))}
            <button ref={tile} type="button" aria-expanded={adding === true} aria-controls="forms-new" onClick={() => (adding ? close() : setAdding(true))}
              className={cn("group flex min-h-40 text-ink", ring)}>
              <span className="flex flex-1 flex-col items-center justify-center gap-3 border-[1.5px] border-dashed border-ink p-5 transition-colors duration-150 group-hover:bg-air-sky group-aria-expanded:bg-air-sky motion-reduce:transition-none">
                <span aria-hidden className="grid size-11 place-items-center rounded-full bg-ink text-app transition-transform duration-150 ease-snap group-hover:scale-105 motion-reduce:transition-none"><Icon name="plus" className="size-5" /></span>
                <span className="font-display text-[22px]/[1.2]">New form</span>
              </span>
            </button>
          </div>
          <MutationError mutation={remove} />
          {adding && <NewFormPanel key={adding === true ? "new" : adding.name} from={adding === true ? undefined : adding} onClose={close} />}
        </QueryGate>
      </section>
      <section aria-labelledby="forms-built-in" className="flex flex-col gap-4">
        <SectionHead id="forms-built-in" title="Built-in forms">The site’s own forms. Change their wording, or open and close the two that can close.</SectionHead>
        <div className={cardGrid}>
          {LISTED_BUILT_IN.map((kind) => {
            const info = BUILT_IN_INFO[kind];
            return <FormCard key={kind} id={kind} title={info.title} status={status[kind]} where={info.href}
              onDuplicate={isCopyForm(kind) ? () => setAdding({ name: info.title, ...BUILT_IN_COPIES[kind] }) : undefined}
              note={status[kind] === "always_on" ? undefined : info.note} stub={<>Answers in {info.answers[0]}</>} />;
          })}
        </div>
        <p className={meta}>
          Newsletter sign-ups come from the letter’s form, on the home page among others, and from the membership application. See them in{" "}
          <a className={linkClass} href={BUILT_IN_INFO.newsletter.answers[1]}>{BUILT_IN_INFO.newsletter.answers[0]}</a>.
        </p>
      </section>
    </div>
  );
}

/** A link name from a form name: what checkQuestions' slug rules accept (a–z, 0–9, single hyphens, ≤ 40). */
const slugFrom = (name: string) =>
  name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "");

/** What a copy is made from: a custom form, or a built-in form's template (`built-in-copies.ts`). */
type FormSource = Pick<AdminForm, "name" | "intro" | "thanks" | "questions"> & Partial<Pick<AdminForm, "closed_message" | "one_per_email" | "max_responses" | "confirm">>;

/**
 * Name and web address only; the form is made closed with name + email questions, then opens on its Questions tab.
 * With `from`, it is a copy of that form: its words, questions and settings, but closed, unscheduled and with no answers.
 */
function NewFormPanel({ from, onClose }: { from?: FormSource; onClose: () => void }) {
  const save = useCreateAdminForm();
  const navigate = useNavigate();
  const [name, setName] = React.useState(from ? `${from.name} (copy)`.slice(0, 80) : "");
  const [slug, setSlug] = React.useState<string | null>(null);
  const address = slug ?? slugFrom(name);
  const first = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { first.current?.focus(); }, []);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    // ponytail: the schedule isn't copied — an old form's dates are usually past; set new ones in Settings.
    const body = from
      ? { intro: from.intro, thanks: from.thanks, closed_message: from.closed_message ?? "", one_per_email: from.one_per_email ?? false,
          max_responses: from.max_responses ?? null, confirm: from.confirm ?? false, questions: from.questions }
      : { intro: "", thanks: "", closed_message: "", one_per_email: false, questions: starterQuestions() };
    save.mutate(
      { ...body, name: name.trim(), slug: address, open: false },
      { onSuccess: ({ id }) => { onClose(); void navigate({ to: "/admin/forms/$formId", params: { formId: id }, search: { tab: "questions" } }); } },
    );
  };
  return (
    <form id="forms-new" aria-label={from ? `Duplicate ${from.name}` : "New form"} onSubmit={submit} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
      className="flex flex-col gap-5 rounded-md bg-app p-5 shadow-[inset_0_0_0_1px_var(--color-app-line)] sm:p-7">
      <h3 className="font-display text-[26px]/[1.2] text-ink">{from ? `Duplicate “${from.name}”` : "New form"}</h3>
      <div className="grid gap-5 md:grid-cols-2">
        <Field id="form-new-name" label="Name">
          <input ref={first} id="form-new-name" required maxLength={80} value={name} disabled={save.isPending} placeholder="Supper club RSVP"
            onChange={(e) => setName(e.currentTarget.value)} className={fieldClass} />
        </Field>
        <Field id="form-new-slug" label="Web address" hint={`The form’s link: /f/${address || "…"}`}>
          <input id="form-new-slug" required maxLength={40} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={address} disabled={save.isPending}
            aria-describedby="form-new-slug-hint" onChange={(e) => setSlug(e.currentTarget.value)} className={fieldClass} />
        </Field>
      </div>
      <p className={meta}>{from
        ? "It copies the words, questions and settings — not the answers, schedule, consent statements or newsletter sign-up — and starts closed until you open it in Settings."
        : "It starts closed with two questions, your name and email, so nobody sees it until you open it in Settings."}</p>
      <MutationError mutation={save} />
      <div className="flex flex-wrap gap-2.5">
        <button type="submit" className={primaryButton} disabled={save.isPending}>{from ? "Duplicate form" : "Create form"}</button>
        <button type="button" className={secondaryButton} disabled={save.isPending} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

/** An edit page's way back to the list. */
export function BackToForms() {
  return (
    <Link to="/admin/forms" className={cn("inline-flex min-h-11 w-fit items-center gap-1.5 rounded-sm text-sm text-app-muted underline-offset-4 hover:text-ink hover:underline", ring)}>
      <Icon name="arrow-left" className="size-4" />Back to forms
    </Link>
  );
}

function NotFound() {
  return <Card id="form" title="Form not found"><Empty>There is no form with this address. It may have been renamed or removed.</Empty></Card>;
}

/** A form's state in a sentence, next to its chip. */
const STATUS_LINE: Record<string, string> = {
  open: "Visitors can fill it in now.", closed: "Visitors see your closed message.",
  scheduled: "Not open yet: visitors see when it opens.", ended: "Its closing time has passed: visitors see your closed message.",
  full: "It has all the answers its limit allows: visitors see your closed message.",
  always_on: "Always on; it can’t be closed.", no_page: "No public page yet.",
};

/** The edit page for a built-in form: where it lives, open/close (join and review), and its wording. */
export function BuiltInFormPanel({ kind }: { kind: BuiltIn }) {
  const info = BUILT_IN_INFO[kind];
  const states = useQuery(adminFormsStateQuery);
  const setOpen = useSetMembershipFormOpen();
  const state = states.data?.find((s) => s.kind === kind);
  const closable = kind === "application" || kind === "review";
  const status = closable ? (state?.open === false ? "closed" : "open") : kind === "newsletter" ? "no_page" : "always_on";
  return (
    <>
      <Ticket row label="Summary" stub={(
        <div className="flex flex-col gap-1.5">
          <p className="twc-eyebrow">Answers go to</p>
          <a className={cn(linkClass, "twc-hit w-fit font-display text-[22px]/[1.2] font-normal")} href={info.answers[1]}>{info.answers[0]}</a>
        </div>
      )}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <FormStatusChip status={status} />
          <p className="min-w-0 text-[15px] text-ink max-sm:flex-1">{STATUS_LINE[status]}</p>
        </div>
        {info.href
          ? <LinkRow href={info.href} />
          : <p className={meta}>{info.note}</p>}
      </Ticket>
      {closable && (
        <Card id="status" title="Open or closed" subtitle="When it’s closed, visitors see your closed message instead of the form.">
          <QueryGate query={states} what="the open/closed switch">
            {state
              ? <OpenSwitch idPrefix={`membership-${kind}`} name={info.title} open={state.open} savedMessage={state.message} busy={setOpen.isPending}
                  hint="Shown on the public page while it’s closed (up to 1,000 characters). Blank uses the default."
                  error={<MutationError mutation={setOpen} />} onSet={(open, message) => setOpen.mutate({ kind, open, message })} />
              : <Empty>No switch found for this form.</Empty>}
          </QueryGate>
        </Card>
      )}
      {kind === "application" && <AreasCard />}
      {isCopyForm(kind)
        ? <WordingPanel form={kind} />
        : <Card id="wording" title="Wording"><Empty>This form has no public page yet, so there is no wording to edit.</Empty></Card>}
    </>
  );
}

/** The join form's areas: a link each, with the question that link shows. "All" lists them side by side. */
function AreasCard() {
  const [picked, setPicked] = React.useState("all");
  const copy = useQuery(adminFormCopyQuery("application"));
  const shown = AREAS.filter((a) => picked === "all" || a.id === picked);
  return (
    <Card id="areas" title="Areas" subtitle="One shared form. Plain /join asks people to choose an area first; each link below skips that step and asks about its own area. Applicants type their neighborhood.">
      <div className={cn(pad, "flex flex-col gap-3 py-4")}>
        <div role="group" aria-label="Area" className="flex flex-wrap gap-2">
          {[{ id: "all", name: "All" }, ...AREAS].map((a) => (
            <button key={a.id} type="button" aria-pressed={picked === a.id} onClick={() => setPicked(a.id)} className={cn("air-filter", ring)}>{a.name}</button>
          ))}
        </div>
        <p className={meta}>{picked === "all" ? "Everything else on this form is shared by every area." : "What people see when they open this area’s link."}</p>
      </div>
      {shown.map((a) => (
        <section key={a.id} aria-labelledby={`area-${a.id}`} className={cn(pad, "flex flex-col gap-3 py-5")}>
          <h3 id={`area-${a.id}`} className="font-display text-[22px]/[1.2] text-ink">{a.name}</h3>
          <LinkRow href={a.href} />
          <p className="text-[15px] text-ink">{copy.data?.[a.connection] ?? a.connection}</p>
        </section>
      ))}
    </Card>
  );
}

/** Every editable text of a built-in form, grouped as on the page. Blank restores the original. */
function WordingPanel({ form }: { form: CopyForm }) {
  const current = useQuery(adminFormCopyQuery(form));
  const save = useSaveFormCopy();
  return (
    <Card id="wording" title="Wording" subtitle="Change what visitors read. Clear a box to restore the original. Consent statements, answer choices and notices stay as written.">
      <QueryGate query={current} what="the wording">
        {/* One draft per form: moving to another built-in form's page starts clean; a refetch of this form's wording does not. */}
        <WordingForm key={form} form={form} current={current.data ?? {}} save={save} />
      </QueryGate>
    </Card>
  );
}

function WordingForm({ form, current, save }: { form: CopyForm; current: Record<string, string>; save: ReturnType<typeof useSaveFormCopy> }) {
  const fields = COPY_FIELDS[form];
  const saved = (text: string) => current[text] ?? text;
  // Only the boxes this admin has changed. Every other box shows the saved wording and follows a refetch, and Save
  // sends only these, so a colleague's save neither drops this draft nor is put back by it.
  const [edits, setEdits] = React.useState<Record<string, string>>({});
  const draft = Object.fromEntries(fields.map((f) => [f.text, edits[f.text] ?? saved(f.text)]));
  const changes = Object.fromEntries(fields.filter((f) => draft[f.text] !== saved(f.text)).map((f) => [f.text, draft[f.text]]));
  const unsaved = Object.keys(changes).length;
  const edit = (text: string, value: string) => setEdits(({ [text]: _was, ...rest }) => (value === saved(text) ? rest : { ...rest, [text]: value }));
  // A box whose saved wording has caught up with its draft (a colleague saved the same words) is no longer a draft:
  // left in, it would hide a later change to that wording and then be saved over it.
  React.useEffect(() => {
    setEdits((now) => {
      const kept = Object.entries(now).filter(([text, value]) => value !== (current[text] ?? text));
      return kept.length === Object.keys(now).length ? now : Object.fromEntries(kept);
    });
  }, [current]);
  // Once stored, a box is no longer this admin's draft (typing done while the save was on its way stays one).
  const settle = (sent: Record<string, string>) => setEdits((now) => Object.fromEntries(Object.entries(now).filter(([text, value]) => sent[text] !== value)));
  const groups = [...new Set(fields.map((f) => f.group))];
  useUnsavedGuard(unsaved > 0, "this form’s wording");
  const bar = useFormBar(unsaved > 0 || save.isPending || save.isError, save.isSuccess);
  return (
    <form aria-label="Wording" className="flex flex-col" onSubmit={(e) => { e.preventDefault(); save.mutate({ form, values: changes }, { onSuccess: () => settle(changes) }); }}>
      {groups.map((group, gi) => {
        const inGroup = fields.filter((f) => f.group === group);
        const changed = inGroup.filter((f) => draft[f.text].trim() && draft[f.text] !== f.text).length;
        const headingId = `wording-${form}-group-${gi}`;
        return (
          <details key={group} open={gi === 0} className="group border-b border-app-rule">
            <summary className={cn("flex min-h-14 cursor-pointer list-none items-center gap-3 sm:px-7 [&::-webkit-details-marker]:hidden", ring)}>
              <Icon name="chevron-down" className="size-3.5 -rotate-90 text-app-muted transition-transform group-open:rotate-0 motion-reduce:transition-none" />
              <h3 id={headingId} className="text-base font-medium text-ink">{group}</h3>
              <span className="ml-auto flex items-center gap-3">
                {changed > 0 && <Chip tone="pending">{changed} changed</Chip>}
                <span className={cn(meta, "max-sm:hidden")}>{inGroup.length} {inGroup.length === 1 ? "text" : "texts"}</span>
              </span>
            </summary>
            <section aria-labelledby={headingId} className="flex flex-col gap-4 pb-6 sm:px-7">
              {inGroup.map((f) => {
                const id = `wording-${form}-field-${fields.indexOf(f)}`;
                const isChanged = !!draft[f.text].trim() && draft[f.text] !== f.text;
                const hint = [f.text.includes("{name}") ? "{name} becomes the member’s first name." : "", isChanged ? "Changed from the original." : ""].filter(Boolean).join(" ");
                const long = f.text.length > LONG_TEXT;
                return (
                  // The label is the original sentence: read it as a sentence, not as a small-caps field name.
                  <Field key={f.text} id={id} label={f.text} hint={hint || undefined} className="[&>label]:text-[13px] [&>label]:font-normal [&>label]:tracking-normal [&>label]:normal-case [&>label]:text-app-muted">
                    {/* A changed box wears a sun rule, so your own words stand out from the originals. */}
                    <GrowText oneLine={!long} id={id} value={draft[f.text]} maxLength={COPY_MAX} placeholder={f.text} onText={(value) => edit(f.text, value)}
                      className={cn(long ? cn(fieldClass, "resize-y") : growField, isChanged && "shadow-[inset_0_0_0_2px_var(--color-app-pending)]")} {...(hint ? { "aria-describedby": `${id}-hint` } : {})} />
                  </Field>
                );
              })}
            </section>
          </details>
        );
      })}
      <div {...bar} className="air-formbar flex flex-wrap items-center justify-between gap-3 bg-app px-5 py-3.5 sm:px-7 lg:shadow-[inset_0_1px_0_var(--color-app-line)]">
        {save.isError
          ? <MutationError mutation={save} />
          : <p role="status" className="text-sm text-app-muted">{unsaved ? `${unsaved} unsaved ${unsaved === 1 ? "change" : "changes"}` : save.isSuccess ? "Saved. The page now reads this way." : "No unsaved changes"}</p>}
        <div className="flex flex-wrap gap-2.5">
          {unsaved > 0 && <button type="button" className={secondaryButton} disabled={save.isPending}
            onClick={() => setEdits({})}>Discard changes</button>}
          <button type="submit" className={primaryButton} disabled={!unsaved || save.isPending}>Save wording</button>
        </div>
      </div>
    </form>
  );
}

const TAB_LABEL: Record<FormTab, string> = { answers: "Answers", questions: "Questions", settings: "Settings" };

function FormTabs({ current }: { current: FormTab }) {
  return (
    <TabsList aria-label="Form" className="flex w-fit max-sm:w-full gap-1 rounded-full bg-app p-1 shadow-[inset_0_0_0_1.5px_var(--color-ink)]">
      {FORM_TABS.map((tab) => (
        <TabsTab key={tab} value={tab} id={`form-tab-${tab}`}
          className={cn("min-h-11 rounded-full px-4.5 max-sm:flex-1 max-sm:px-2 text-[15px] transition-colors duration-150", tab === current ? "bg-ink text-app" : "text-ink hover:bg-app-sunken", ring)}>
          {TAB_LABEL[tab]}
        </TabsTab>
      ))}
    </TabsList>
  );
}

/** One of your own /f/… forms: Answers, Questions and Settings tabs. `tab` comes from the URL (`?tab=`). */
export function CustomFormPanel({ id, tab, onTab }: { id: string; tab: FormTab; onTab: (tab: FormTab) => void }) {
  const forms = useQuery(adminFormResponsesQuery);
  const form = forms.data?.find((f) => f.id === id);
  return (
    <QueryGate query={forms} what="this form">
      {/* One workspace per form: its drafts never follow the page to another form's address. */}
      {form ? <FormWorkspace key={form.id} form={form} tab={tab} onTab={onTab} /> : <NotFound />}
    </QueryGate>
  );
}

function FormWorkspace({ form: f, tab, onTab }: { form: AdminForm; tab: FormTab; onTab: (tab: FormTab) => void }) {
  const [current, setCurrent] = React.useState(tab);
  React.useEffect(() => { setCurrent(tab); }, [tab]);
  const select = (next: FormTab) => { setCurrent(next); onTab(next); };
  const status = f.state;
  // Every panel stays mounted (just hidden), so unsaved questions survive a look at the answers.
  const panel = (name: FormTab, children: React.ReactNode) => (
    <TabsPanel value={name} keepMounted id={`form-panel-${name}`} className="flex flex-col gap-6">{children}</TabsPanel>
  );
  return (
    <>
      <Ticket row label="Summary" stub={(
        <div className="flex items-baseline gap-2.5 max-sm:flex-wrap max-sm:gap-y-1 sm:flex-col sm:gap-1">
          <p className="font-display text-[44px]/[1] text-ink tabular-nums">{f.total}</p>
          <p className="twc-eyebrow">{f.total === 1 ? "answer" : "answers"}</p>
          {f.newest_at && <p className="twc-index ml-auto whitespace-nowrap max-[360px]:ml-0 max-[360px]:w-full sm:mt-1 sm:ml-0">newest {formatDate(f.newest_at)}</p>}
        </div>
      )}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 max-sm:-mb-3 max-sm:gap-y-0">
          <FormStatusChip status={status} />
          <p className="min-w-0 text-[15px] text-ink max-sm:flex-1">{STATUS_LINE[status]}</p>
          <span aria-hidden className="basis-full sm:hidden" />
          <button type="button" className={cn(linkClass, "inline-flex min-h-11 items-center")} onClick={() => select("settings")}>Change in Settings</button>
        </div>
        <LinkRow href={formPath(f.slug)} />
      </Ticket>
      <Tabs value={current} onValueChange={(next) => { if (next) select(next as FormTab); }} className="contents">
        <FormTabs current={current} />
        {panel("answers", <AnswersCard form={f} />)}
        {panel("questions", <QuestionsSheet form={f} />)}
        {panel("settings", <SettingsCards form={f} />)}
      </Tabs>
    </>
  );
}

const entryText = (e: AnswerEntry) => (Array.isArray(e.value) ? e.value.join(", ") : e.value).trim();

function AnswersCard({ form: f }: { form: AdminForm }) {
  const csv = useDownloadFormCsv();
  const [query, setQuery] = React.useState("");
  const rows = f.responses.filter((r) => matchesSearch(query, r.entries.map(entryText)));
  const searchId = `answers-search-${f.id}`;
  if (f.total === 0) {
    return (
      <Card id="answers" title="Answers">
        <div className={cn(pad, "flex flex-col gap-2 py-8")}>
          <p className="font-display text-[26px]/[1.1] font-extrabold [font-stretch:75%] text-ink">No answers yet</p>
          <p className="max-w-[60ch] text-[15px] text-ink">
            {f.state === "open" ? "Share the link above. Each answer lands here the moment it’s sent." : "Nobody can answer it right now. Check Settings, then share the link above."}
          </p>
        </div>
      </Card>
    );
  }
  return (
    <Card id="answers" title="Answers" subtitle="Newest first. Open one to read it in full."
      action={(
        <button type="button" className={secondaryButton} disabled={csv.isPending} onClick={() => csv.mutate(f.id)}>
          <Icon name="download" className="size-4" />Download CSV
        </button>
      )}>
      {/* A handful is quicker to scan than to search. */}
      {f.responses.length > 5 && (
        <div role="search" className={cn(pad, "flex flex-col gap-1.5 py-4")}>
          <label htmlFor={searchId} className="text-sm font-medium text-ink">Search answers</label>
          <input id={searchId} type="search" value={query} autoComplete="off" onChange={(e) => setQuery(e.currentTarget.value)} className={cn(fieldClass, "max-w-120")} />
        </div>
      )}
      {f.total > f.responses.length && <p className={cn(pad, meta, "py-3")}>Showing the newest {f.responses.length}. Download CSV for all {f.total}.</p>}
      {rows.length === 0
        ? <Empty>No answers match “{query}”.</Empty>
        : (
          <ul aria-label="Answers" className="divide-y divide-app-rule">
            {rows.map((r) => {
              const title = answerTitle(r.entries);
              const rest = r.entries.map(entryText).filter((text) => text && text !== title).join(" · ");
              return (
                <li key={r.id}>
                  <details className="group">
                    <summary className={cn("flex min-h-16 cursor-pointer list-none items-center gap-3.5 py-3 transition-colors duration-150 hover:bg-app-sunken sm:px-7 [&::-webkit-details-marker]:hidden", ring)}>
                      <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-app-sunken font-display text-sm text-ink group-hover:bg-app">
                        {title === NO_NAME ? "–" : initials(title)}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[15px] font-medium text-ink">{title}</span>
                        {rest && <span className="truncate text-[13px] text-app-muted group-open:hidden">{rest}</span>}
                      </span>
                      <span className="twc-index shrink-0 max-sm:hidden">{formatDate(r.created_at)}</span>
                      <Icon name="chevron-down" className="size-3.5 shrink-0 text-app-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                    </summary>
                    <div className="pb-4 max-sm:*:px-0 sm:pr-4 sm:pl-18">
                      <p className="twc-index pb-2 sm:hidden">{formatDate(r.created_at)}</p>
                      <AnswerList entries={r.entries} />
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      {csv.isError && <div className={cn(pad, "py-3")}><MutationError mutation={csv} /></div>}
    </Card>
  );
}

/** The Questions tab: the form on paper, every word edited in place (name, intro, questions, thank-you). */
/** The words the Questions sheet edits, and so the only fields its save sends. */
const SHEET_FIELDS = ["name", "intro", "thanks", "questions"] as const;

function QuestionsSheet({ form: f }: { form: AdminForm }) {
  const save = useSaveAdminForm();
  // The form the words on the sheet were written over. It follows every refetch while nothing is unsaved and stays
  // put while something is, so a save names the version its draft began from, never a newer one it hasn't seen.
  const [base, setBase] = React.useState(f);
  const [dirty, setDirty] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  React.useEffect(() => { if (!dirty) setBase(f); }, [f, dirty]);
  // Someone else's change to these same words has arrived under an unsaved draft: saving would undo it.
  const changed = dirty && !save.isPending && !untouched(base, f, SHEET_FIELDS);
  return (
    // A new version (a save here, or anyone's while the sheet was clean) starts the sheet again from what is stored.
    <QuestionsEditor key={base.version} idPrefix={`form-${f.id}`} busy={save.isPending} saved={saved}
      error={save.isError ? errorMessage(save.error) : null} changed={changed}
      initial={{ name: base.name, intro: base.intro, thanks: base.thanks, questions: draftFromQuestions(base.questions) }}
      onDirty={setDirty} onLoadLatest={() => { save.reset(); setBase(f); }}
      onSave={(draft) => save.mutate(
        { base, patch: { name: draft.name.trim(), intro: draft.intro, thanks: draft.thanks, questions: questionsFromDraft(draft.questions) } },
        { onSuccess: () => { save.reset(); setSaved(true); setDirty(false); } },
      )} />
  );
}

function SettingsCards({ form: f }: { form: AdminForm }) {
  const setOpen = useSetFormOpen();
  const save = useSaveAdminForm();
  const [slug, setSlug] = React.useState(f.slug);
  const [onePer, setOnePer] = React.useState(f.one_per_email);
  const [confirm, setConfirm] = React.useState(f.confirm);
  React.useEffect(() => { setSlug(f.slug); setOnePer(f.one_per_email); setConfirm(f.confirm); }, [f.slug, f.one_per_email, f.confirm]);
  const dirty = slug !== f.slug || onePer !== f.one_per_email || confirm !== f.confirm;
  const hasEmail = f.questions.some((q) => q.type === "email");
  const id = (field: string) => `form-${f.id}-${field}`;
  return (
    <>
      <Card id="status" title="Open or closed" subtitle="When it’s closed, visitors see your closed message instead of the questions.">
        <OpenSwitch idPrefix={`form-${f.id}`} name={f.name} open={f.open} savedMessage={f.closed_message} busy={setOpen.isPending}
          hint="Shown at the form’s link while it’s closed (up to 1,000 characters). Blank uses the default."
          error={<MutationError mutation={setOpen} />} onSet={(open, message) => setOpen.mutate({ id: f.id, open, message })} />
      </Card>
      <Card id="details" title="Link" subtitle="Where the form lives, and who can answer. Its name is on the Questions tab.">
        <form aria-label="Link" className="flex flex-col divide-y divide-app-rule"
          onSubmit={(e) => { e.preventDefault(); save.mutate({ base: f, patch: { slug: slug.trim(), one_per_email: onePer, confirm } }); }}>
          <div className={cn(pad, "py-5")}>
            <Field id={id("slug")} label="Web address" className="max-w-120"
              hint={`Link: /f/${slug || "…"}. Lowercase letters, numbers and hyphens.${slug !== f.slug ? ` The old link, /f/${f.slug}, will keep working.` : ""}`}>
              <input id={id("slug")} required maxLength={40} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={slug} disabled={save.isPending}
                aria-describedby={`${id("slug")}-hint`} onChange={(e) => setSlug(e.currentTarget.value)} className={fieldClass} />
            </Field>
          </div>
          <Toggle label="One answer per email" checked={onePer} disabled={save.isPending} onCheckedChange={(on) => setOnePer(on)}
            description="A second answer from the same email address is turned away, with a note saying why." />
          <Toggle label="Email a confirmation" checked={confirm} disabled={save.isPending} onCheckedChange={(on) => setConfirm(on)}
            description={hasEmail
              ? "Whoever answers gets a short “we got your answers” email naming this form. Their answers are never in it."
              : "Add an email question on the Questions tab first: the confirmation goes to that address."} />
          <div className={cn(pad, "flex flex-wrap items-center gap-3 py-4 lg:justify-end")}>
            {save.isError ? <MutationError mutation={save} /> : save.isSuccess && !dirty && <p role="status" className="text-sm text-app-muted">Saved.</p>}
            <button type="submit" className={primaryButton} disabled={!dirty || save.isPending}>Save link</button>
          </div>
        </form>
      </Card>
      <ScheduleCard form={f} />
    </>
  );
}

/** ISO UTC ⇄ the browser's `datetime-local` value (the admin's own clock). */
const toLocalInput = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : null);

/** When an open form takes answers, and how many. Only narrows the Open switch above; never opens a form. */
function ScheduleCard({ form: f }: { form: AdminForm }) {
  const save = useSaveAdminForm();
  const saved = { opens: toLocalInput(f.opens_at), closes: toLocalInput(f.closes_at), max: f.max_responses === null ? "" : String(f.max_responses) };
  const [draft, setDraft] = React.useState(saved);
  React.useEffect(() => { setDraft(saved); }, [f.opens_at, f.closes_at, f.max_responses]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = draft.opens !== saved.opens || draft.closes !== saved.closes || draft.max !== saved.max;
  const set = (key: keyof typeof draft) => (e: React.ChangeEvent<HTMLInputElement>) => { const value = e.currentTarget.value; setDraft((d) => ({ ...d, [key]: value })); };
  const id = (field: string) => `form-${f.id}-${field}`;
  return (
    <Card id="schedule" title="Schedule and limit" subtitle="Optional. While the form is open, these decide when it takes answers and how many. Leave blank for none.">
      <form aria-label="Schedule and limit" className="flex flex-col divide-y divide-app-rule"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ base: f, patch: { opens_at: fromLocalInput(draft.opens), closes_at: fromLocalInput(draft.closes), max_responses: draft.max ? Number(draft.max) : null } });
        }}>
        <div className={cn(pad, "grid gap-5 py-5 sm:grid-cols-2")}>
          <Field id={id("opens")} label="Opens" hint="Your computer’s time. Before this, visitors see when it opens.">
            <input id={id("opens")} type="datetime-local" value={draft.opens} disabled={save.isPending} aria-describedby={`${id("opens")}-hint`} onChange={set("opens")} className={fieldClass} />
          </Field>
          <Field id={id("closes")} label="Closes" hint="Your computer’s time. After this, visitors see your closed message.">
            <input id={id("closes")} type="datetime-local" value={draft.closes} min={draft.opens || undefined} disabled={save.isPending} aria-describedby={`${id("closes")}-hint`} onChange={set("closes")} className={fieldClass} />
          </Field>
          <Field id={id("max")} label="Answer limit" hint={`Stops taking answers at this many (it has ${f.total} now).`} className="sm:max-w-60">
            <input id={id("max")} type="number" inputMode="numeric" min={1} max={100000} step={1} value={draft.max} disabled={save.isPending} aria-describedby={`${id("max")}-hint`} onChange={set("max")} className={fieldClass} />
          </Field>
        </div>
        <div className={cn(pad, "flex flex-wrap items-center gap-3 py-4 lg:justify-end")}>
          {save.isError ? <MutationError mutation={save} /> : save.isSuccess && !dirty && <p role="status" className="text-sm text-app-muted">Saved.</p>}
          {dirty && <button type="button" className={secondaryButton} disabled={save.isPending} onClick={() => setDraft(saved)}>Undo</button>}
          <button type="submit" className={primaryButton} disabled={!dirty || save.isPending}>Save schedule</button>
        </div>
      </form>
    </Card>
  );
}

// ---------- Neighborhoods ----------

/** A logo picker that checks type and size on pick, before anything is sent. */
function useLogoPick() {
  const [logo, setLogo] = React.useState<File>();
  const [error, setError] = React.useState<string | null>(null);
  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (!file) return;
    setLogo(file);
    try {
      checkLogo(file);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return { logo, error, onChange, clearError: () => setError(null), reset: () => (setLogo(undefined), setError(null)) };
}

/** Label above, control, optional hint (the control's `aria-describedby` is `${id}-hint`). */
function Field({ id, label, hint, className, children }: { id: string; label: string; hint?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("twc-field", className)}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <p id={`${id}-hint`} className="twc-hint">{hint}</p>}
    </div>
  );
}

/** A file input dressed as a secondary button; the hint names the allowed files. */
function LogoPicker({ id, label, hint, pick }: { id: string; label: string; hint: string; pick: ReturnType<typeof useLogoPick> }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <label className={cn(secondaryButton, "cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-app-accent")}>
          <Icon name="image" className="size-3.75" />{label}
          <input id={id} type="file" accept="image/png,image/webp" aria-describedby={`${id}-hint`} className="sr-only" onChange={pick.onChange} />
        </label>
        <span id={`${id}-hint`} className="twc-hint">{hint}</span>
      </div>
      {pick.error
        ? <p role="alert" className="text-sm text-danger">{pick.error}</p>
        : pick.logo && <p className="text-xs text-app-muted">Selected: {pick.logo.name}</p>}
    </div>
  );
}

const colorField = cn(fieldClass, "h-13 cursor-pointer p-1.5");
/** A cream sub-panel inside a card: the add/edit forms. */
const subpanel = "m-3 flex flex-col gap-5 rounded-md bg-app-sunken p-5 sm:m-5";
/** On phones a neighborhood's head is all that shows until it is opened; its fields stay mounted, so closing it loses nothing. */
const foldBody = (open: boolean) => cn("flex flex-col gap-5", !open && "max-sm:hidden");

/** Phones only: opens and closes a neighborhood's fields. The whole head is its tap target. */
function FoldButton({ label, open, controls, onClick }: { label: string; open: boolean; controls: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} aria-expanded={open} aria-controls={controls} onClick={onClick}
      className={cn("-mr-3 grid size-11 shrink-0 place-items-center after:absolute after:inset-0 sm:hidden", ring)}>
      <Icon name="chevron-down" className={cn("size-4 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
    </button>
  );
}

export function NeighborhoodsPanel() {
  const hoods = useQuery(adminNeighborhoodsQuery);
  const list = hoods.data ?? [];
  const nextOrder = list.reduce((max, h) => Math.max(max, h.sort_order), 0) + 1;
  // The forms with edits nobody saved, by slug ("" is the new one): one guard for the page, so leaving asks once.
  const [unsaved, setUnsaved] = React.useState<readonly string[]>([]);
  const mark = React.useCallback((form: string, on: boolean) => setUnsaved((all) => (on === all.includes(form) ? all : on ? [...all, form] : all.filter((f) => f !== form))), []);
  useUnsavedGuard(unsaved.length > 0, "the neighborhoods");
  return (
    <Card id="neighborhoods" title="Neighborhoods" subtitle="Names, colors and logos across the Collective’s five constellations">
      <QueryGate query={hoods} what="neighborhoods">
        <AddNeighborhood nextOrder={nextOrder} onUnsaved={mark} />
        {[...CONSTELLATIONS.map((c) => ({ id: c.id, name: c.name })), { id: NO_CON, name: "Not in a constellation" }].map((g) => {
          const rows = list.filter((h) => (conOf(h.name) ?? NO_CON) === g.id);
          return rows.length > 0 && (
            <section key={g.id} aria-labelledby={`hoods-${g.id}`} className="flex flex-col">
              <h3 id={`hoods-${g.id}`} className={cn(pad, "pt-5 font-display text-[22px]/[1.2] text-ink max-sm:px-0 max-sm:pb-2")}>{g.name}</h3>
              {rows.map((h) => <NeighborhoodRow key={h.slug} hood={h} onUnsaved={mark} />)}
            </section>
          );
        })}
      </QueryGate>
    </Card>
  );
}

type OnUnsaved = (form: string, on: boolean) => void;
/** Tells the panel whether a form holds edits nobody saved, and takes it back when the form goes. */
function useUnsavedForm(form: string, unsaved: boolean, onUnsaved: OnUnsaved) {
  React.useEffect(() => {
    onUnsaved(form, unsaved);
    return () => onUnsaved(form, false);
  }, [form, unsaved, onUnsaved]);
}

const NEW_COLOR = "#2f9dff";

function AddNeighborhood({ nextOrder, onUnsaved }: { nextOrder: number; onUnsaved: OnUnsaved }) {
  const create = useCreateNeighborhood();
  const pick = useLogoPick();
  const [formKey, setFormKey] = React.useState(0);
  const [open, setOpen] = React.useState(false);
  const [typed, setTyped] = React.useState(false);
  useUnsavedForm("", typed || !!pick.logo, onUnsaved);
  const clear = () => { pick.reset(); setTyped(false); setFormKey((k) => k + 1); };

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    pick.clearError();
    create.mutate(
      {
        name: String(f.get("name") ?? ""), slug: String(f.get("slug") ?? "").trim(), color: String(f.get("color") ?? ""),
        sort_order: nextOrder, logo: pick.logo,
      },
      {
        onSuccess: clear,
        // The row exists; only its logo is missing. Clear the form so a resubmit can't hit "duplicate key".
        onError: (error) => { if (error instanceof LogoNotSavedError) clear(); },
      },
    );
  }

  const check = (e: React.FormEvent<HTMLFormElement>) => {
    const f = new FormData(e.currentTarget);
    setTyped(!!f.get("name") || !!f.get("slug") || f.get("color") !== NEW_COLOR);
  };

  return (
    <form key={formKey} onSubmit={submit} onChange={check} aria-label="Add a neighborhood" className={cn(subpanel, "max-sm:mx-0 max-sm:px-4", !open && "max-sm:py-2")}>
      <div className="relative flex items-center justify-between gap-3">
        <h3 className="font-display text-xl/[1.3] text-ink">Add a neighborhood</h3>
        <FoldButton label="Add a neighborhood" open={open} controls="hood-new" onClick={() => setOpen(!open)} />
      </div>
      <div id="hood-new" className={foldBody(open)}>
        <div className="grid gap-5 md:grid-cols-3">
          <Field id="hood-new-name" label="Name"><input id="hood-new-name" name="name" required maxLength={60} className={fieldClass} /></Field>
          <Field id="hood-new-slug" label="Slug" hint="Lowercase words joined by hyphens. Can’t be changed later.">
            <input id="hood-new-slug" name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="woodside" aria-describedby="hood-new-slug-hint" className={fieldClass} />
          </Field>
          <Field id="hood-new-color" label="Color"><input id="hood-new-color" type="color" name="color" defaultValue={NEW_COLOR} className={colorField} /></Field>
        </div>
        <LogoPicker id="hood-new-logo" label="Upload a logo" hint="Optional · PNG or WebP, up to 2 MB" pick={pick} />
        <MutationError mutation={create} />
        <div className="flex justify-end max-sm:justify-start"><button type="submit" className={primaryButton} disabled={create.isPending}>Add neighborhood <span aria-hidden className="twc-arrow">→</span></button></div>
      </div>
    </form>
  );
}

function NeighborhoodRow({ hood, onUnsaved }: { hood: AdminNeighborhood; onUnsaved: OnUnsaved }) {
  const update = useUpdateNeighborhood();
  const pick = useLogoPick();
  const id = (field: string) => `hood-${hood.slug}-${field}`;
  const logoSrc = toneFor(hood.name, [hood])?.logoSrc;
  const form = React.useRef<HTMLFormElement>(null);
  // Phones start with each one closed. Closed over edits nobody saved, the head says so.
  const [open, setOpen] = React.useState(false);
  // Her edits count only over the values they were typed over: when those change, the form starts again from the new ones.
  const saved = [hood.name, hood.color, hood.active, hood.sort_order, hood.logo_path].join("|");
  const [editedOver, setEditedOver] = React.useState<string | null>(null);
  const unsaved = editedOver === saved || !!pick.logo;
  useUnsavedForm(hood.slug, unsaved, onUnsaved);
  const check = (active?: boolean) => {
    const f = new FormData(form.current!);
    const edited = f.get("name") !== hood.name || f.get("color") !== hood.color.toLowerCase()
      || (active ?? f.get("active") === "on") !== hood.active || f.get("sort_order") !== String(hood.sort_order);
    setEditedOver(edited ? saved : null);
  };

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    pick.clearError();
    update.mutate(
      {
        slug: hood.slug, name: String(f.get("name") ?? ""), color: String(f.get("color") ?? ""),
        active: f.get("active") === "on", sort_order: Number(f.get("sort_order") ?? hood.sort_order),
        previousLogoPath: hood.logo_path, logo: pick.logo,
      },
      // Closed while it saved, a refusal opens it again: the reason is under its fields.
      { onSuccess: () => { pick.reset(); setEditedOver(null); }, onError: () => setOpen(true) },
    );
  }

  return (
    // Keyed by the saved values so the uncontrolled defaults follow the refetched row; the mutation (and any
    // warning it returned) lives outside the key and survives.
    <form
      key={saved}
      ref={form}
      onSubmit={submit}
      onChange={() => check()}
      aria-label={`Edit ${hood.name}`} className={cn(pad, "flex flex-col gap-5 py-5 max-sm:border-t max-sm:border-app-rule max-sm:px-0", !open && "max-sm:py-2")}>
      <div className="relative flex items-center gap-x-3.5 gap-y-2 sm:flex-wrap">
        <span aria-hidden className="grid size-7 shrink-0 place-items-center overflow-hidden rounded-full bg-(--hood)" style={hoodStyle(hood.color)}>
          {logoSrc && <img src={logoSrc} srcSet={constellationLogoSrcSet(logoSrc)} sizes="22px" alt="" className="size-5.5 object-contain" />}
        </span>
        {/* On phones the name sits over its order, so every head has one shape; the slug is in the fields. */}
        <div className="min-w-0 flex-1 sm:contents">
          <h4 className="min-w-0 font-display text-xl/[1.3] break-words text-ink">{hood.name}</h4>
          <span className="twc-index mr-auto"><span className="max-sm:hidden">{hood.slug} · </span>order {hood.sort_order}</span>
          {unsaved && !open && <p role="status" className={cn(meta, "sm:hidden")}>Not saved yet</p>}
        </div>
        <Chip tone={hood.active ? "ok" : "muted"}>{hood.active ? "Active" : "Inactive"}</Chip>
        <FoldButton label={`Edit ${hood.name}`} open={open} controls={id("fields")} onClick={() => setOpen(!open)} />
      </div>
      <div id={id("fields")} className={foldBody(open)}>
        <div className="grid grid-cols-2 gap-5 max-sm:gap-x-3 lg:grid-cols-4">
          <Field id={id("name")} label="Name" className="max-sm:col-span-2"><input id={id("name")} name="name" defaultValue={hood.name} required maxLength={60} className={fieldClass} /></Field>
          <Field id={id("slug")} label="Slug" hint="Fixed after creation." className="max-sm:col-span-2">
            <input id={id("slug")} value={hood.slug} readOnly aria-describedby={`${id("slug")}-hint`} className={cn(fieldClass, "bg-app-sunken text-app-muted")} />
          </Field>
          <Field id={id("color")} label="Color"><input id={id("color")} type="color" name="color" defaultValue={hood.color} className={colorField} /></Field>
          <Field id={id("sort")} label="Sort order"><input id={id("sort")} type="number" name="sort_order" step={1} defaultValue={hood.sort_order} required className={fieldClass} /></Field>
        </div>
        <div className="rounded-md shadow-[inset_0_0_0_1px_var(--color-app-line)]">
          <Toggle
            id={id("active")}
            name="active"
            defaultChecked={hood.active}
            onCheckedChange={check}
            label="Active"
            description="Inactive neighborhoods leave the pickers and filters; members who chose one keep it."
          />
        </div>
        <LogoPicker id={id("logo")} label="Upload a new logo" hint="PNG or WebP, up to 2 MB" pick={pick} />
        <MutationError mutation={update} />
        {update.data?.warning && <p role="alert" className="text-sm text-app-muted">{update.data.warning}</p>}
        <div className="flex justify-end max-sm:justify-start">
          <button type="submit" className={primaryButton} aria-label={`Save ${hood.name}`} disabled={update.isPending}>Save changes</button>
        </div>
      </div>
    </form>
  );
}

// ---------- Bookings ----------

const BOOKING_OPTIONS = [{ status: "confirmed" as const, label: "Confirm" }, { status: "declined" as const, label: "Decline" }];

export function BookingsPanel() {
  const bookings = useQuery(adminBookingsQuery);
  const members = useQuery(adminMembersQuery);
  const people = new Map((members.data ?? []).map((m) => [m.id, m]));
  const nameFor = (userId: string) =>
    people.get(userId)?.full_name || (members.data ? "Unknown member" : members.isError ? "Member name unavailable" : "Loading name…");
  const list = bookings.data ?? [];
  return (
    <Card id="bookings" title="Headshot bookings" subtitle="Confirm or decline requested sessions">
      <QueryGate query={bookings} what="headshot bookings">
        <NamesError members={members} />
        {list.length === 0
          ? <Empty>No headshot sessions requested yet.</Empty>
          : list.map((b) => <BookingRow key={b.id} booking={b} name={nameFor(b.user_id)} email={people.get(b.user_id)?.email ?? null} />)}
      </QueryGate>
    </Card>
  );
}

/** A request's payment, in words (SYE-86); null for one with none. */
const PAYMENT_WORDS: Record<string, string> = {
  seated: "Paid", refunding: "Refund under way", refunded: "Refunded", refund_failed: "Refund failed: press Refund session to try again",
};

function BookingRow({ booking, name, email }: { booking: AdminBooking; name: string; email: string | null }) {
  const setStatus = useSetBookingStatus();
  const refund = useRefundHeadshot();
  const [reason, setReason] = React.useState<string | null>(null);
  const refundable = booking.payment_status === "seated" || booking.payment_status === "refund_failed";
  const reasonId = `refund-reason-${booking.id}`;
  return (
    <Item
      headingId={`booking-${booking.id}`} title={name} status={booking.status}
      details={<>
        <p className={cn(meta, "break-words")}>{email && <><MailTo email={email} /> · </>}{formatDay(booking.preferred_date)} · {booking.preferred_time}</p>
        {booking.notes && <p className="mt-1 text-sm break-words text-ink">{booking.notes}</p>}
        {booking.payment_status && booking.payment_cents !== null && (
          <p className={meta}>{formatCents(booking.payment_cents)} · {PAYMENT_WORDS[booking.payment_status] ?? booking.payment_status}</p>
        )}
      </>}
    >
      <MutationError mutation={setStatus} />
      <MutationError mutation={refund} />
      {refundable && (reason === null ? (
        <button type="button" className={cn("air-link", ring)} onClick={() => setReason("")}>Refund session</button>
      ) : (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const why = reason.trim();
            if (!why) return document.getElementById(reasonId)?.focus();
            void askConfirm(`Refund ${name}’s ${formatCents(booking.payment_cents ?? 0)} in full and decline her request? Her email gives your reason.`, "Refund session", true)
              .then((yes) => { if (yes && booking.payment_id) refund.mutate({ id: booking.id, payment: booking.payment_id, reason: why }, { onSuccess: () => setReason(null) }); });
          }}
        >
          <label htmlFor={reasonId} className="text-sm text-ink">Reason (her email gives it)</label>
          <input id={reasonId} required maxLength={300} value={reason} className={fieldClass} onChange={(e) => setReason(e.currentTarget.value)} />
          <button type="submit" disabled={refund.isPending} className={cn("air-link", ring)}>{refund.isPending ? "Refunding…" : "Refund session"}</button>
          <button type="button" className={cn("air-link", ring)} onClick={() => setReason(null)}>Cancel</button>
        </form>
      ))}
      <Decisions
        current={booking.status}
        options={BOOKING_OPTIONS}
        subject={`${name}’s session`}
        pending={setStatus.isPending}
        onDecide={(status) => setStatus.mutate({ id: booking.id, status })}
      />
    </Item>
  );
}

// ---------- Home (/admin) ----------

type QueryState = { isError: boolean; isPending: boolean };
/** One thing on Home: its figure, a chip when something waits on you, and a line of context. */
type TileData = { figure: number | null; unit: string; waiting?: string | null; note?: string | null; query: QueryState };

/**
 * Each Home card is a canvas colour field (`twc-c-*`), ink text on every one: the field re-points muted text and links
 * at ink (twc-app.css), since muted misses AA on some of them. `bg-transparent` lets the field show through the box.
 */
const TILE_FIELD: Partial<Record<AdminSection, string>> = { inbox: "twc-c-lilac", applications: "twc-c-blush", reviews: "twc-c-lime", bookings: "twc-c-band-butter", zoom: "twc-c-sky" };

/** The whole tile is its section's link (the heading's link stretches over it), like the form cards. */
function OverviewTile({ section, tile }: { section: AdminSection; tile: TileData }) {
  const item = sectionItem(section);
  const headingId = `overview-${section}`;
  const linkCls = "outline-none after:absolute after:inset-0 after:content-['']";
  const note = tile.query.isError ? "Couldn’t load this. Open it to try again." : tile.note;
  return (
    <article aria-labelledby={headingId}
      className={cn("group relative transition-shadow duration-150 hover:shadow-[6px_6px_0_var(--color-ink)] has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-app-accent motion-reduce:transition-none", TILE_FIELD[section] ?? "twc-c-lilac")}>
      <Ticket className="h-full bg-transparent"
        stub={(
          <div className="flex items-center justify-between gap-3 text-[13px] text-app-muted">
            <span className="min-w-0">{note || "Open"}</span>
            <Icon name="arrow-right" className="size-4 shrink-0 text-ink transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none" />
          </div>
        )}>
        <div className="flex items-start justify-between gap-3">
          <h3 id={headingId} className="flex min-w-0 items-center gap-2 font-display text-[22px]/[1.2] text-ink">
            <Icon name={item.icon} className="size-4.5 shrink-0 text-app-muted" />
            <Link to="/admin/$section" params={{ section }} className={linkCls}>{item.label}</Link>
          </h3>
          {tile.waiting && <Chip tone="pending">{tile.waiting}</Chip>}
        </div>
        <p className="flex items-baseline gap-2">
          <span className="font-display text-[56px]/[0.9] text-ink tabular-nums">{tile.figure ?? "–"}</span>
          <span className="twc-eyebrow">{tile.unit}</span>
        </p>
      </Ticket>
    </article>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const listOf = (items: string[], word: string) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} ${word} ${items.at(-1)}` : items[0] ?? "");

/** /admin: only what needs a decision, a card each; the rest is one line. A list that failed to load gets a card too. */
export function AdminOverview() {
  const { inbox, applications: apps, reviews, bookings, zoom, counts: n } = useWaiting();
  const duplicates = apps.data?.filter((a) => a.duplicate).length ?? 0;
  const waiting: [AdminSection, TileData][] = [
    ["inbox", { figure: n.inbox ?? null, unit: "new", waiting: "to answer", note: "Messages, partnership inquiries and event requests", query: inbox }],
    ["applications", { figure: n.applications ?? null, unit: "pending", waiting: "to review",
      note: apps.data && `${apps.data.length} in all${duplicates ? ` · ${plural(duplicates, "possible duplicate")}` : ""}`, query: apps }],
    ["reviews", { figure: n.reviews ?? null, unit: "to read", waiting: "to apply", note: "Members’ answers to their review links", query: reviews }],
    ["bookings", { figure: n.bookings ?? null, unit: "requested", waiting: "to confirm",
      note: bookings.data && `${bookings.data.filter((b) => b.status === "confirmed").length} confirmed`, query: bookings }],
    ["zoom", { figure: n.zoom ?? null, unit: "requested", waiting: "to confirm", note: "Members asking to host a Zoom", query: zoom }],
  ];
  const shown = waiting.filter(([, t]) => t.figure || t.query.isError);
  const clear = waiting.filter(([, t]) => t.figure === 0).map(([s]) => sectionItem(s).label);

  const counts = ([[n.inbox, "message"], [n.applications, "application"], [n.reviews, "member review"], [n.bookings, "headshot request"], [n.zoom, "Zoom host request"]] as const)
    .filter(([c]) => c);
  const loaded = waiting.every(([, t]) => !t.query.isPending);
  const failed = waiting.some(([, t]) => t.query.isError);
  const list = listOf(counts.map(([c, what]) => plural(c!, what)), "and");
  // "1 message is waiting", but "2 messages are" and "1 message and 1 application are".
  const verb = counts.length === 1 && counts[0]![0] === 1 ? "is" : "are";
  const summary = !loaded ? "Checking what’s waiting…"
    : counts.length ? `${list} ${verb} waiting on you.`
    : failed ? "Some of this couldn’t load, so there may be more waiting."
    : "Nothing is waiting on you.";

  return (
    <section aria-labelledby="overview-waiting" className="flex flex-col gap-4">
      <SectionHead id="overview-waiting" title="Waiting on you"><span role="status">{summary}</span></SectionHead>
      {/* Two by two when they pair up, so one card is never left alone on a row. */}
      <div className={cn("grid grid-cols-1 gap-4", shown.length % 2 === 0 && "sm:grid-cols-2")}>
        {shown.map(([section, tile]) => <OverviewTile key={section} section={section} tile={tile} />)}
      </div>
      {shown.length > 0 && clear.length > 0 && <p className={meta}>Nothing new in {listOf(clear, "or")}.</p>}
    </section>
  );
}
