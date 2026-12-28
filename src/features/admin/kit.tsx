// What the admin cards share: a row and its status, a card's decisions and what came of them, notes, logged actions,
// answers, filters and the search box. Built from the component library (src/ui/); data and rules live in ./queries,
// ./mutations and ./format.
import * as React from "react";
import { askConfirm } from "@/app/layout/confirm";
import { MailTo } from "@/app/layout/app-ui";
import { cn } from "@/index";
import {
  Button, Chip, DialogPresence, Disclosure, Empty as EmptySlot, Field, FormAlert, Icon, LoadError, SearchField, Select, Textarea,
  TextButton, Input, type ChipTone,
} from "@/ui";
import { isEmail } from "@/features/cal/types";
import { localDateISO } from "@/features/events/format";
import { useAddLoggedAction, useAddNote, useDeleteNote, useDownloadCsv, useEditLoggedAction, useRemoveLoggedAction, useResendWelcome, useRestoreLoggedAction, type LoggedActionInput, type NoteInput, type Review } from "./mutations";
import type { AdminNote, LoggedAction, MailState } from "./queries";
import { resendText, type Decision, type DecisionText } from "./decision";
import { DeclineDialog } from "./DeclineDialog";
import { errorMessage, meta, pad, part, saidOf, useKept, type Option, type PersonMails } from "./kit-shared";
import { useWelcomePaused } from "./waiting";
import { formatDate, humanizeKey, LOGGED_ACTION_KINDS, LOGGED_ACTION_LABELS, type AnswerEntry, type LoggedActionKind } from "./format";


// ---------- Shared states ----------

type Loadable = { data: unknown; isError: boolean; error?: unknown; refetch: () => unknown };

/** Names come from the members list; say so (with Try again) when it fails, rather than guessing. */
export function NamesError({ members }: { members: Loadable }) {
  return members.isError ? <LoadError message="We couldn’t load member names right now." error={members.error} onRetry={() => members.refetch()} /> : null;
}

/** What a change refused, in one line where it was asked: announced once, its words in wine. */
export function MutationError({ mutation, className }: { mutation: { isError: boolean; error: unknown }; className?: string }) {
  return mutation.isError ? <FormAlert className={className}>{errorMessage(mutation.error)}</FormAlert> : null;
}

/** A card's list with nothing in it, or nothing that matches. */
export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="py-4"><EmptySlot icon={null}>{children}</EmptySlot></div>;
}

/** Waiting on an admin (pending, requested) in sun; approved/confirmed in mint; an open form in blue gel, an always-on one in green gel; declined in danger. */
const STATUS_TONE: Record<string, ChipTone> = { pending: "pending", requested: "pending", approved: "ok", confirmed: "ok", open: "open", always_on: "always", declined: "no" };
export function StatusChip({ status }: { status: string }) {
  return <Chip tone={STATUS_TONE[status] ?? "muted"}>{humanizeKey(status)}</Chip>;
}

/** A form's status (open, always on, closed, no page): one pill shape for all of them (ADM-18). */
const FORM_TONE: Record<string, ChipTone> = { open: "open", always_on: "always" };
export function FormStatusChip({ status }: { status: string }) {
  return <Chip look="tag" tone={FORM_TONE[status]}>{humanizeKey(status)}</Chip>;
}

/** A row in a card: name (h3) and details on the left, status on the right, then the rest. */
export function Item({ headingId, title, status, details, children }: {
  headingId: string; title: string; status: string; details: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <article aria-labelledby={headingId} className={cn(pad, "flex flex-col gap-3.5 py-5")}>
      {/* The words give way to the chip, so a long details line keeps it top right like every other row; only where the
          words would be narrower than 18rem (a phone) does the chip go under them. */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-[1_1_18rem] flex-col gap-0.5">
          <h3 id={headingId} tabIndex={-1} className="outline-none text-base font-medium break-words text-ink">{title}</h3>
          {details}
        </div>
        <StatusChip status={status} />
      </div>
      {children}
    </article>
  );
}

/**
 * A box in a 1px ink frame (the canvas's working-view cards) with a foot under a hairline: a form's answer count, a
 * tile's context. `row` puts the foot beside the main part from sm; otherwise it sits underneath. `label` makes it a
 * named region.
 */
export function Ticket({ label, row, stub, className, children }: { label?: string; row?: boolean; stub: React.ReactNode; className?: string; children: React.ReactNode }) {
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

/** A group's head over its cards: a serif title on an ink rule, and a line. */
export function SectionHead({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 border-t border-ink pt-3.5">
      <h2 id={id} className="font-display text-[30px]/[1] text-ink lg:text-[36px]">{title}</h2>
      <p className="text-sm text-app-muted">{children}</p>
    </div>
  );
}


// ---------- Decisions ----------

/** What a row needs to make a decision: the card owns the request and shows what came of it. */
export type Decide<R extends Review = Review> = { pending: boolean; decide: (name: string, review: R) => void };


/** The outcome line: what the decision did, as an alert when the person still hasn't been told or it was refused. */
export function DecisionOutcome({ name, decision, error, onDismiss }: { name: string; decision: Decision | undefined; error: unknown; onDismiss: () => void }) {
  return <OutcomeLine {...saidOf(name, decision, error)} onDismiss={onDismiss} />;
}

/** What came of a decision, in one line that stays until it is dismissed. */
export function OutcomeLine({ text, ok, onDismiss, className }: DecisionText & { onDismiss: () => void; className?: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const line = React.useRef<HTMLParagraphElement>(null);
  // The button that was pressed may be gone with its row, so the answer is brought into view, and takes the focus
  // the pressed button lost (ADM-6), never focus she has since put somewhere else.
  React.useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "nearest" });
    const lost = !document.activeElement || document.activeElement === document.body;
    if (lost) line.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={ref} className={cn(pad, "flex scroll-mt-28 flex-wrap items-center gap-2.5 border-b border-app-rule py-3.5", className)}>
      <Icon name={ok ? "check" : "circle-alert"} className={cn("size-4 shrink-0", ok ? "text-ink" : "text-danger")} />
      <p ref={line} tabIndex={-1} role={ok ? "status" : "alert"} className={cn("min-w-0 flex-1 basis-64 rounded-sm text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-accent", ok ? "text-ink" : "text-danger")}>{text}</p>
      <Button variant="outline" size="compact" aria-label="Dismiss this message" onClick={onDismiss}>Dismiss</Button>
    </div>
  );
}

/** A person's decision emails, read from the outbox (task M-7b): each welcome and decline email's delivery state. */

const MAIL_WORDS: Record<MailState["state"], string> = {
  waiting: "waiting to send", sent: "sent", failed: "failed, so this person hasn’t been told",
  refused: "not sent: this address bounced before, so the mail service won’t send to it. Check the address with this person",
};
const unsent = (state: MailState["state"]) => state === "failed" || state === "refused";

/** One line per decision email, with Send it again on a welcome that failed (audit A-12). */
export function DecisionMails({ name, welcome, decline, resendable = true }: PersonMails) {
  const resend = useResendWelcome();
  if (!welcome && !decline) return null;
  const line = (label: string, mail: MailState) => (
    <p role={unsent(mail.state) ? "alert" : undefined} className={cn("text-sm", unsent(mail.state) ? "text-danger" : meta)}>
      {label}: {MAIL_WORDS[mail.state]}{mail.state === "waiting" ? "" : ` · ${formatDate(mail.at)}`}
    </p>
  );
  return (
    <div className="flex flex-col gap-1.5">
      {welcome && (
        <div className="flex flex-wrap items-center gap-2.5">
          {line("Welcome email", welcome.mail)}
          {unsent(welcome.mail.state) && resendable && (
            <Button variant="outline" size="compact" busy={resend.isPending} busyLabel="Sending…" aria-label={`Send the welcome email to ${name} again`}
              onClick={() => resend.mutate(welcome.applicationId)}>
              Send it again
            </Button>
          )}
          {resend.data && !resend.data.queued && <FormAlert>{resendText(name, resend.data)}</FormAlert>}
        </div>
      )}
      {decline && line("Decline email", decline)}
    </div>
  );
}

/** Without the delivery states a row would look as if no email was ever queued: say they didn't load instead. */
export function MailsError({ query }: { query: { isError: boolean; error?: unknown; refetch: () => unknown } }) {
  return query.isError ? <LoadError message="We couldn’t load the decision emails’ delivery states right now." error={query.error} onRetry={() => query.refetch()} /> : null;
}


/**
 * Confirm copy for a decision (CRM-071). Undo-decline names the restore; everything else is "Label name?", and an
 * approval that writes a welcome says where it goes (ADM-7), as Decline's dialog shows its email, or that the welcome
 * is paused and nobody is emailed.
 */
function decisionConfirm(label: string, status: string, subject: string, welcomeTo: string | null | undefined, welcomePaused: boolean, approveNote?: string): string {
  const also = approveNote ? ` ${approveNote}` : "";
  if (status === "pending") return `Undo decline for ${subject}? She’ll go back to pending.`;
  if (status === "approved" && welcomeTo && welcomePaused) return `${label} ${subject}? The welcome email is paused, so none is sent.${also}`;
  if (status === "approved" && welcomeTo) return `${label} ${subject}? We’ll email the welcome to ${welcomeTo}.${also}`;
  return `${label} ${subject}?${status === "approved" ? also : ""}`;
}


/**
 * Buttons for every outcome except the current one; confirm first (CRM-071); disabled while a change is in flight.
 * With `declineTo` (a person, not a booking), Decline opens the dialog that shows the email and makes sending it a choice.
 */
export function Decisions<S extends string, C extends string>({ current, options, subject, pending, onDecide, declineTo, welcomeTo, approveNote, children }: {
  current: C; options: { status: S; label: string }[]; subject: string; pending: boolean;
  /** `was` is `current` as it stood when she pressed, however long the question stayed open: what she decided on. */
  onDecide: (status: S, was: C, sendDeclineEmail?: boolean) => void; declineTo?: { name: string; email: string | null; memberId?: string };
  /** Where Approve's welcome is written: the application it is decided on. */
  welcomeTo?: string | null;
  /** What else Approve does, said in its question. */
  approveNote?: string;
  /** More buttons for the same row, after the decisions. */
  children?: React.ReactNode;
}) {
  const welcomePaused = useWelcomePaused();
  const [declining, setDeclining] = React.useState<{ status: S; was: C } | null>(null);
  // The one pressed shows the work; the others wait with it.
  const [pressed, setPressed] = React.useState<S | null>(null);
  return (
    <div className="flex flex-wrap gap-2.5">
      {options.filter((o) => (o.status as string) !== current).map((o, i) => (
        <Button
          key={o.status}
          // Decline is never the filled button, even alone where Approve just was.
          variant={i === 0 && o.status !== "declined" ? "primary" : "outline"} size="compact"
          aria-label={`${o.label} ${subject}`}
          disabled={pending && pressed !== o.status}
          busy={pending && pressed === o.status}
          onClick={() => {
            if (declineTo && o.status === "declined") setDeclining({ status: o.status, was: current });
            else void askConfirm(decisionConfirm(o.label, o.status, subject, welcomeTo, welcomePaused, approveNote), o.status === "pending" ? "Undo decline" : o.label, o.status === "declined").then((yes) => { if (yes) { setPressed(o.status); onDecide(o.status, current); } });
          }}
        >
          {o.label}
        </Button>
      ))}
      {children}
      {declineTo && (
        <DialogPresence when={declining}>
          {({ status, was }) => (
            <DeclineDialog
              subject={subject} name={declineTo.name} email={declineTo.email} memberId={declineTo.memberId} onClose={() => setDeclining(null)}
              onDecline={(sendEmail) => { setDeclining(null); setPressed(status); onDecide(status, was, sendEmail); }}
            />
          )}
        </DialogPresence>
      )}
    </div>
  );
}

// ---------- Filters and search ----------


/** A card's filter (CRM-062): narrows its rows together with the page's search box. */
export function FilterSelect({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: Option[]; onChange: (value: string) => void }) {
  return (
    <Field id={id} label={label}>
      <Select value={value} onValueChange={onChange}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </Select>
    </Field>
  );
}

/** A section page's search box (CRM-041): filters its card as she types. `label` names what it searches. */
export function AdminSearch({ value, onChange, label = "Search", hint = "Name, email or business", id = "admin-search" }: { value: string; onChange: (value: string) => void; label?: string; hint?: string; id?: string }) {
  return (
    <div role="search">
      <Field id={id} label={label} hint={hint} className="max-w-120">
        {(control) => <SearchField {...control} value={value} onValue={onChange} />}
      </Field>
    </div>
  );
}

/** Downloads the card's rows as CSV (admins only, checked on the server). */
export function CsvButton({ kind }: { kind: "applications" | "members" }) {
  const csv = useDownloadCsv();
  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="outline" size="compact" className="shrink-0" busy={csv.isPending} onClick={() => csv.mutate(kind)}>
        <Icon name="download" />Download CSV<span className="sr-only"> of {kind}</span>
      </Button>
      <MutationError mutation={csv} />
    </div>
  );
}

// ---------- What a row keeps, notes and logged actions ----------


/** Private admin notes (0006) on one application or member: oldest first, add one, delete one. No editing. */
export function Notes({ subject, name, notes }: { subject: { applicationId: string } | { memberId: string }; name: string; notes: AdminNote[] }) {
  const add = useAddNote();
  const remove = useDeleteNote();
  const id = `note-${"applicationId" in subject ? subject.applicationId : subject.memberId}`;
  const [body, setBody] = useKept(id, "");
  // Kept with the draft: a row drawn again while the note saves stays busy, and its field empties when the save is done.
  const [saving, setSaving] = useKept(`${id}-saving`, false);
  const field = React.useRef<HTMLTextAreaElement>(null);
  // Add note is disabled again once the field is empty, so focus goes back to the field (ADM-6).
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim() || add.isPending || saving) return;
    setSaving(true);
    // The promise, not mutate's callbacks: those are dropped when the row is drawn again before the save settles.
    void add.mutateAsync({ ...subject, body } as NoteInput).then(() => setBody(""), () => undefined).finally(() => {
      setSaving(false);
      const at = document.activeElement;
      if (!at || at === document.body || at === field.current?.form?.querySelector("button[type=submit]")) field.current?.focus();
    });
  };
  return (
    <Disclosure label={`Notes (${notes.length})`}>
      <div className={cn(part, "flex flex-col gap-3")}>
        {notes.map((n) => (
          <div key={n.id} className="flex flex-col gap-1">
            <p className="text-sm break-words whitespace-pre-line text-ink">{n.body}</p>
            <div className={cn(meta, "flex flex-wrap items-center gap-2.5")}>
              <p>{n.author_name ?? "An admin"} · {formatDate(n.created_at)}</p>
              <TextButton disabled={remove.isPending}
                aria-label={`Delete this note on ${name}`} onClick={() => { void askConfirm("Delete this note?", "Delete note", true).then((yes) => { if (yes) remove.mutate(n.id); }); }}>
                Delete
              </TextButton>
            </div>
          </div>
        ))}
        <form onSubmit={submit} className="flex flex-col gap-2">
          <Field id={id} label={`Add a note about ${name} (only admins see it)`}>
            <Textarea ref={field} rows={2} maxLength={5000} value={body} onChange={(e) => setBody(e.currentTarget.value)} />
          </Field>
          <div><Button type="submit" variant="outline" size="compact" busy={add.isPending || saving} disabled={!body.trim()}>Add note</Button></div>
        </form>
        <MutationError mutation={add} />
        <MutationError mutation={remove} />
      </div>
    </Disclosure>
  );
}

/** The type, date and note of a logged action, for adding one or changing one. */
function LoggedActionFields({ idPrefix, kind, date, note, onKind, onDate, onNote }: {
  idPrefix: string; kind: LoggedActionKind; date: string; note: string;
  onKind: (kind: LoggedActionKind) => void; onDate: (date: string) => void; onNote: (note: string) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field id={`${idPrefix}-kind`} label="Type">
        <Select value={kind} onValueChange={(next) => onKind(next as LoggedActionKind)}>
          {LOGGED_ACTION_KINDS.map((k) => <option key={k} value={k}>{LOGGED_ACTION_LABELS[k]}</option>)}
        </Select>
      </Field>
      <Field id={`${idPrefix}-date`} label="Date">
        <Input type="date" required value={date} onChange={(e) => onDate(e.currentTarget.value)} />
      </Field>
      <Field id={`${idPrefix}-note`} label={`Note${kind === "other" ? " (required)" : ""}`} className="sm:col-span-2">
        <Textarea rows={2} maxLength={1000} value={note} onChange={(e) => onNote(e.currentTarget.value)} />
      </Field>
    </div>
  );
}

/** Logged actions (0009 / CRM-057): list, add, edit, soft-remove and restore on one application or member. */
export function LoggedActions({ subject, name, actions }: {
  subject: { applicationId: string } | { memberId: string }; name: string; actions: LoggedAction[];
}) {
  const add = useAddLoggedAction();
  const edit = useEditLoggedAction();
  const remove = useRemoveLoggedAction();
  const restore = useRestoreLoggedAction();
  const formId = `logged-${"applicationId" in subject ? subject.applicationId : subject.memberId}`;
  // Kept by member: crossing All members' table/rows width redraws this, and an unsaved entry or edit must survive it.
  const today = () => localDateISO(); // her calendar's day, not UTC's: a New York evening is still today
  const [kind, setKind] = useKept<LoggedActionKind>(`${formId}-kind`, "call");
  const [actionDate, setActionDate] = useKept(`${formId}-date`, today());
  const [note, setNote] = useKept(`${formId}-note`, "");
  const [editing, setEditing] = useKept<string | null>(`${formId}-editing`, null);
  const [editKind, setEditKind] = useKept<LoggedActionKind>(`${formId}-edit-kind`, "call");
  const [editDate, setEditDate] = useKept(`${formId}-edit-date`, "");
  const [editNote, setEditNote] = useKept(`${formId}-edit-note`, "");
  // A save in flight is kept too, so a row drawn again meanwhile stays busy and is cleared or closed when it settles.
  const [adding, setAdding] = useKept(`${formId}-adding`, false);
  const [saving, setSaving] = useKept(`${formId}-saving`, false);
  const active = actions.filter((a) => !a.removed_at).length;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if ((kind === "other" && !note.trim()) || add.isPending || adding) return;
    setAdding(true);
    // The promise, not mutate's callbacks: those are dropped when the row is drawn again before the save settles. A
    // logged entry leaves a fresh form behind: today, a call, no note.
    void add.mutateAsync({ ...subject, kind, actionDate, note } as LoggedActionInput)
      .then(() => { setNote(""); setKind("call"); setActionDate(today()); }, () => undefined)
      .finally(() => setAdding(false));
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
      <div className={cn(part, "flex flex-col gap-3")}>
        {actions.map((a) => (
          <div key={a.id} className={cn("flex flex-col gap-1", a.removed_at && "opacity-60")}>
            {editing === a.id ? (
              <form className="flex flex-col gap-3" onSubmit={(e) => {
                e.preventDefault();
                if (edit.isPending || saving) return;
                setSaving(true);
                void edit.mutateAsync({ id: a.id, kind: editKind, actionDate: editDate, note: editNote })
                  .then(() => setEditing(null), () => undefined).finally(() => setSaving(false));
              }}>
                <LoggedActionFields idPrefix={`${formId}-edit-${a.id}`} kind={editKind} date={editDate} note={editNote} onKind={setEditKind} onDate={setEditDate} onNote={setEditNote} />
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" variant="outline" size="compact" busy={edit.isPending || saving} disabled={editKind === "other" && !editNote.trim()}>Save</Button>
                  <Button variant="outline" size="compact" onClick={() => setEditing(null)}>Cancel</Button>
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
                <div className={cn(meta, "flex flex-wrap items-center gap-2.5")}>
                  <p>{a.author_name ?? "An admin"} · logged {formatDate(a.created_at)}</p>
                  {!a.removed_at && (
                    // Together: on a phone a long name sends both to the next line, never Remove alone.
                    <div className="flex gap-4">
                      <TextButton disabled={edit.isPending || saving}
                        aria-label={`Edit this ${LOGGED_ACTION_LABELS[a.kind]} for ${name}`} onClick={() => startEdit(a)}>
                        Edit
                      </TextButton>
                      <TextButton disabled={remove.isPending}
                        aria-label={`Remove this ${LOGGED_ACTION_LABELS[a.kind]} for ${name}`}
                        onClick={() => { void askConfirm("Remove this logged action?", "Remove", true).then((yes) => { if (yes) remove.mutate(a.id); }); }}>
                        Remove
                      </TextButton>
                    </div>
                  )}
                  {a.removed_at && (
                    <TextButton disabled={restore.isPending}
                      aria-label={`Restore this ${LOGGED_ACTION_LABELS[a.kind]} for ${name}`} onClick={() => restore.mutate(a.id)}>
                      Restore
                    </TextButton>
                  )}
                </div>
              </>
            )}
          </div>
        ))}
        <form onSubmit={submit} className="flex flex-col gap-3">
          <p className={meta}>Log something done outside the app about {name}</p>
          <LoggedActionFields idPrefix={formId} kind={kind} date={actionDate} note={note} onKind={setKind} onDate={setActionDate} onNote={setNote} />
          <div><Button type="submit" variant="outline" size="compact" busy={add.isPending || adding} disabled={kind === "other" && !note.trim()}>Log action</Button></div>
        </form>
        <MutationError mutation={add} />
        <MutationError mutation={remove} />
        <MutationError mutation={restore} />
      </div>
    </Disclosure>
  );
}

// ---------- Answers ----------

/** An answer that is an email address, and not a link to a page with an @handle in it (a Spotlight video's). */
const isAddress = (answer: string) => isEmail(answer) && !/[/:]/.test(answer);

/** One answer as it is read: a list of the options she ticked, an address to write to, or her words. */
export const AnswerValue = ({ value }: { value: AnswerEntry["value"] }) =>
  Array.isArray(value) ? <ul className="list-disc pl-5">{value.map((v, i) => <li key={i}>{v}</li>)}</ul>
    : isAddress(value.trim()) ? <MailTo email={value.trim()} /> : value;

export function AnswerList({ entries }: { entries: AnswerEntry[] }) {
  return (
    <dl className={cn(part, "grid gap-x-8 gap-y-3 wrap-anywhere max-md:grid-cols-[minmax(0,1fr)] max-md:[&>dd]:-mt-2.5 md:grid-cols-[minmax(10rem,0.4fr)_1fr]")}>
      {entries.map((e) => (
        <React.Fragment key={e.key}>
          <dt className="text-[13px] text-app-muted">{e.label}</dt>
          <dd className="text-sm break-words whitespace-pre-line text-ink"><AnswerValue value={e.value} /></dd>
        </React.Fragment>
      ))}
    </dl>
  );
}
