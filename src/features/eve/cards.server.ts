// Server-only: what each of Eve's changes says on its confirm card. Every card is read from the database or the
// calendar by the stored operation and input, never from the model's words: who or what it acts on, what is stored now
// and what it becomes, and whom it emails (audit A-11). A describe() mirrors its domain function's reading of the
// input, so the card names the row the change would really land on; it throws what that function would throw for a
// target that isn't there, and such a change gets no card.
import type { Ctx } from "@/server/context.server";
import { welcomeEmailPaused } from "@/server/config";
import type { DB } from "@/server/db";
import { AccessError } from "@/server/guard";
import { tx } from "@/server/db";
import { uploadedCoverPath } from "@/server/covers";
import { bad, isObject } from "@/server/validate";
import { LOGGED_ACTION_KINDS, validateNeighborhood } from "@/features/admin/format";
import * as admin from "@/features/admin/admin.server";
import { queueApprovalEmail } from "@/features/admin/approval-email.server";
import { approveNow, type ApproveAndWelcomeResult } from "@/features/admin/approve-welcome.server";
import { declineNow } from "@/features/admin/decline-email.server";
import { reviewOptions } from "@/features/admin/kit-shared";
import { welcomeTopic } from "@/features/admin/mail-topics";
import { inboxForEve, inboxText, type EventFacts } from "@/features/contact/inbox-kinds";
import { accountFor } from "@/features/members/claim";
import * as cal from "@/features/cal/cal.server";
import { cleanNote } from "@/features/cal/event-mail.server";
import { eventAccess } from "@/features/cal/event-settings.server";
import { formatDay, formatRange, formatTime, zoneLabel } from "@/features/cal/time";
import { checkEvent, checkRsvp, EVENT_ACCESS_LABEL, formatCents, RSVP_PLACE_NAME, type CheckResult, type EventAccess, type EventMode, type EventVisibility, type RsvpStatus } from "@/features/cal/types";
import { COPY_FIELDS, isCopyForm, type CopyForm } from "@/features/form-copy/manifest";
import { saveAdminForm, scheduleTime } from "@/features/forms/forms.server";
import { checkQuestions, choicesOf, type Question } from "@/features/forms/schema";
import { decide, newNotificationsOn, reaches } from "@/server/notify";
import { paymentsEnabled } from "@/server/stripe.server";
import { effectsOf, mailRows, waitingMail, type Effects } from "./decision-facts.server";

/**
 * One value on a card. `before` is what is stored now; without it the value is new. `beforeImage` and `afterImage` are
 * the pictures those words stand for, as /media/ paths on this site: drawn for the admin only (`safeImage`).
 */
export type CardRow = { label: string; before?: string; after: string; beforeImage?: string; afterImage?: string };
/** One record in a batch card: its name and its own rows, read by the batched operation's own describe. */
export type EveBatchItem = { target: string; rows: CardRow[]; notes?: string[] };
export type EveCard = {
  /** Who or what the change acts on; null for something new. */
  target: string | null;
  rows: CardRow[];
  /** Whom it emails, in words; "" when it is known to email nobody; null when the card can't say (the operation's own warning then stands). */
  emails: string | null;
  notes: string[];
  /** The club's own record it changes (a form, an event, a neighborhood…), named for the audit row; never set for a person. */
  about?: string;
  /**
   * Set only by a card whose rows are the whole of what its write changes, when none of them moves: confirming would do
   * nothing, so the chat offers only Dismiss (ADM-17). Any other card keeps Confirm, whatever its rows say.
   */
  nothing?: true;
  /** A reply's text that the admin may take over into the Mail page's own composer to edit there, instead of confirming. */
  composer?: { id: string; text: string };
  /** A batch card's records, each listed by name with its own rows; `target` then names the whole batch and `rows` is empty. */
  batch?: EveBatchItem[];
  /** A picture the admin compares the rows with (an event flyer): a `/media/` path that passes `safeImage`, and its alt text. */
  picture?: { src: string; alt: string };
};
type In = Record<string, unknown>;
export type Describe = (c: Ctx, input: In) => EveCard | Promise<EveCard>;
export type CardSpec = {
  /** Every key the operation takes, nested ones dotted ("rsvp.email"). Anything else is refused. */
  keys: readonly string[];
  describe: Describe;
  /** A rule on the input that holds at Confirm too, for a change stored before the rule. */
  check?: (input: unknown) => void;
  /**
   * The write is synchronous and touches only the database, so before its card is made it is run in a transaction
   * that is rolled back: whatever the write itself refuses gets no card, with no second copy of its rules here. Never
   * for a write that emails, calls the calendar or removes a file. A write that does more than that (an approval also
   * emails the welcome) can name instead the synchronous database step it starts with, which is rehearsed alone.
   */
  rehearse?: true | ((c: Ctx, input: In) => unknown);
  /**
   * Opts this quiet change into one batch card for many records (batch.server.ts). Never set on a write that emails,
   * notifies, moves money or is destructive: those stay one per card.
   */
  batch?: true;
};

/** Refuses a key the operation doesn't take, so nothing rides along on a card that doesn't show it. */
export function refuseOtherKeys(input: unknown, keys: readonly string[], prefix = ""): void {
  if (!isObject(input)) return;
  for (const [key, value] of Object.entries(input)) {
    const path = prefix + key;
    const nested = keys.some((k) => k.startsWith(`${path}.`));
    if (!nested && !keys.includes(path)) throw new AccessError(`This change doesn’t take “${path}”.`, 400);
    if (nested && isObject(value)) refuseOtherKeys(value, keys, `${path}.`);
  }
}

const card = (target: string | null, rows: CardRow[], more: { emails?: string | null; notes?: (string | false | null | undefined | 0)[]; about?: string; nothing?: boolean; composer?: { id: string; text: string }; batch?: EveBatchItem[]; picture?: { src: string; alt: string } } = {}): EveCard =>
  ({ target, rows, emails: more.emails ?? null, notes: (more.notes ?? []).filter((n): n is string => !!n), ...(more.about ? { about: more.about } : {}), ...(more.nothing ? { nothing: true as const } : {}), ...(more.composer ? { composer: more.composer } : {}), ...(more.batch ? { batch: more.batch } : {}), ...(more.picture ? { picture: more.picture } : {}) });
/** Rows that are a write's whole change and none of which moves (`nothing`). */
const unmoved = (rows: CardRow[]) => rows.every((r) => r.before !== undefined && r.before === r.after);
const missing = (what: string) => new AccessError(`That ${what} wasn’t found.`, 404);
const idOf = (value: unknown, what: string): string => {
  if (typeof value !== "string" || !value || value.length > 64) throw bad(what);
  return value;
};
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const yesNo = (on: boolean) => (on ? "Yes" : "No");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const day = (iso: string) => iso.slice(0, 10);
const ok = <T,>(result: CheckResult<T>): T => {
  if (!result.ok) throw new AccessError(Object.values(result.errors)[0] ?? "Some details aren’t valid.", 400);
  return result.value;
};
const who = (name: string | null | undefined, email: string | null | undefined) => [name?.trim() || "No name", email ? `<${email}>` : ""].filter(Boolean).join(" ");
const NO_EMAIL = "No email is sent by this change.";
const WELCOME_PAUSED = "The welcome email is paused, so none is sent.";
const STATUSES = ["pending", "approved", "declined"];
const statusOf = (value: unknown): string => {
  if (typeof value !== "string" || !STATUSES.includes(value)) throw bad("status");
  return value;
};

/** The page offers pending only as "Undo decline" (reviewOptions), so a card never takes anyone else back to it. */
function refusePending(now: string, status: string): void {
  if (status === "pending" && now !== status && !reviewOptions(now).some((o) => o.status === status)) {
    throw new AccessError("Only a declined application or member can go back to pending. To end an approved membership, decline her.", 409);
  }
}
/** The topic of the welcome an approval queued: none while it is paused, or with no application to write to. */
const welcomeOf = ({ applicationId, welcome }: ApproveAndWelcomeResult) => (applicationId && welcome.queued ? welcomeTopic(applicationId) : null);
/** Everyone a decision emails: the reader of its own email, and her price to confirm when her start is held. */
const emailsOf = (mine: string | false | null | undefined, { reconfirm }: Effects) =>
  [mine, reconfirm && `${reconfirm}: a link to confirm her new price before anything is charged`].filter(Boolean).join("; and ");

type Member = { name: string | null; email: string | null; status: string; neighborhood: string | null };
function memberRow(db: DB, id: string): Member {
  const row = db.prepare(`select p.full_name as name, u.email, p.status, p.neighborhood from profiles p left join "user" u on u.id = p.id where p.id = ?`).get(id) as Member | undefined;
  if (!row) throw missing("member");
  return row;
}
type Application = { name: string; email: string; status: string; user_id: string | null };
function applicationRow(db: DB, id: string): Application {
  const row = db.prepare("select full_name as name, email, status, user_id from applications where id = ?").get(id) as Application | undefined;
  if (!row) throw missing("application");
  return row;
}
// As setMemberStatus and declineAndEmail pick it: an application closed as a duplicate (0028) is never hers to decide.
const newestApplication = (db: DB, memberId: string) =>
  db.prepare("select id, full_name as name, email, status from applications where user_id = ? and closed_as is null order by created_at desc, id desc limit 1").get(memberId) as { id: string; name: string; email: string; status: string } | undefined;
/**
 * What prefillProfileFromApplication does once `approving` is approved, as a note: nothing for a profile that has had
 * its draft, otherwise her blank fields from her newest approved application, which need not be the one being
 * approved. The copy is private only while she isn't listed: a directory choice she saved while pending takes effect
 * with the approval, and members then see what was copied.
 */
function draftNote(db: DB, userId: string, approving: string, name: (source: "this" | "another") => string): string | null {
  const profile = db.prepare("select application_draft_at as at, directory_visible as listed from profiles where id = ?").get(userId) as { at: string | null; listed: number } | undefined;
  if (!profile || profile.at) return null;
  const source = db.prepare("select id from applications where user_id = ? and (status = 'approved' or id = ?) order by created_at desc, id desc limit 1").get(userId, approving) as { id: string } | undefined;
  if (!source) return null;
  const filled = `Her profile’s blank fields are filled from ${name(source.id === approving ? "this" : "another")}`;
  return profile.listed === 1 ? `${filled}. She chose to be listed in the directory, so members see them once she is approved.` : `${filled}, as a private draft.`;
}
/** What a decline acts on, as declineAndEmail reads it: an application, or a member. */
function declining(db: DB, i: In) {
  if (i.kind !== "application" && i.kind !== "member") throw bad("kind");
  const id = idOf(i.id, i.kind);
  if (i.kind === "application") {
    const subject = applicationRow(db, id);
    return { kind: i.kind, id, subject, label: applicationLabel(subject) };
  }
  const subject = memberRow(db, id);
  return { kind: i.kind, id, subject, label: memberLabel(subject) };
}
const memberLabel = (m: Member) => `Member: ${who(m.name, m.email)}`;
const applicationLabel = (a: Application) => `Application from ${who(a.name, a.email)}`;

/** `update_event` only changes: it names the event, the version it was read at, and at least one field. */
function existingEventOnly(input: unknown): void {
  if (!isObject(input) || typeof input.uid !== "string" || !input.uid) throw new AccessError("Name the event to change: send its uid.", 400);
  if (!Number.isInteger(input.version)) throw new AccessError("Say which version of the event you are changing: send version, as get_event gave it.", 400);
  if (!isObject(input.event) || Object.keys(input.event).length === 0) throw new AccessError("Say what changes: send event with only the fields to change.", 400);
}
const FORM_FIELDS = ["name", "slug", "intro", "thanks", "closed_message", "one_per_email", "opens_at", "closes_at", "max_responses", "confirm", "questions"] as const;
/** `update_form` only changes: it names the form and at least one field. The version is saveAdminForm's own check. */
function existingFormOnly(input: unknown): void {
  if (!isObject(input) || typeof input.id !== "string" || !input.id) throw new AccessError("Name the form to change: send its id.", 400);
  if (!FORM_FIELDS.some((field) => input[field] !== undefined)) throw new AccessError("Say what changes: send only the fields to change.", 400);
}

/**
 * The one application or member a new note or logged action goes on. Both at once is refused: the stored row takes
 * one (the application), and a card that named the other would have the admin confirm it for the wrong person.
 */
function oneSubjectOnly(input: unknown): void {
  if (isObject(input) && input.applicationId !== undefined && input.memberId !== undefined) throw new AccessError("Name an application or a member, not both.", 400);
}
function oneSubject(db: DB, input: In, what: string): string {
  oneSubjectOnly(input);
  return input.applicationId !== undefined
    ? applicationLabel(applicationRow(db, idOf(input.applicationId, what)))
    : memberLabel(memberRow(db, idOf(input.memberId, what)));
}
const storedSubject = (db: DB, row: { application_id: string | null; member_id: string | null }) =>
  row.application_id ? applicationLabel(applicationRow(db, row.application_id)) : memberLabel(memberRow(db, row.member_id ?? ""));

type Logged = { application_id: string | null; member_id: string | null; kind: string; action_date: string; note: string; removed_at: string | null };
function loggedRow(db: DB, id: unknown): Logged {
  const row = db.prepare("select application_id, member_id, kind, action_date, note, removed_at from logged_actions where id = ?").get(idOf(id, "action")) as Logged | undefined;
  if (!row) throw missing("logged action");
  return row;
}
const kindName = (kind: string) => kind.replace(/_/g, " ");
function loggedFields(input: In) {
  if (typeof input.kind !== "string" || !(LOGGED_ACTION_KINDS as readonly string[]).includes(input.kind)) throw bad("action");
  const date = text(input.actionDate ?? input.action_date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw bad("date");
  return { kind: input.kind, date, note: text(input.note) };
}
const loggedSummary = (row: Pick<Logged, "kind" | "action_date" | "note">) => `${kindName(row.kind)} on ${row.action_date}${row.note ? `: ${row.note}` : ""}`;

export const PURPOSE: Record<string, string> = { review: "Member review form", spotlight: "Weekly Spotlight form" };
export function linkFacts(db: DB, input: In) {
  const id = idOf(input.member_id, "member");
  const purpose = input.purpose === undefined ? "review" : String(input.purpose);
  if (!Object.hasOwn(PURPOSE, purpose)) throw bad("link");
  const unused = (db.prepare("select count(*) as n from member_links where member_id = ? and purpose = ? and used_at is null and expires_at > ?")
    .get(id, purpose, new Date().toISOString()) as { n: number }).n;
  return { member: memberRow(db, id), purpose, unused };
}

type Form = { name: string; slug: string; open: number; closed_message: string; answers: number };
function formRow(db: DB, id: unknown): Form {
  if (typeof id !== "string" || id.length !== 8) throw bad("form");
  const row = db.prepare("select name, slug, open, closed_message, (select count(*) from custom_form_responses r where r.form_id = f.id) as answers from custom_forms f where id = ?").get(id) as Form | undefined;
  if (!row) throw missing("form");
  return row;
}
type WholeForm = Form & { intro: string; thanks: string; one_per_email: number; opens_at: string | null; closes_at: string | null; max_responses: number | null; confirm: number; questions: string };
function wholeForm(db: DB, id: unknown): WholeForm {
  if (typeof id !== "string" || id.length !== 8) throw bad("form");
  const row = db.prepare("select f.*, (select count(*) from custom_form_responses r where r.form_id = f.id) as answers from custom_forms f where id = ?").get(id) as WholeForm | undefined;
  if (!row) throw missing("form");
  return row;
}
/** A form's opening or closing time on New York's clock, where the club is: "Sun, Mar 14, 2027 · 7:00 PM EDT (New York time)". */
const scheduled = (iso: string | null) => {
  if (!iso) return "No set time";
  const at = { iso, timeZone: "America/New_York", locale: "en-US" };
  return `${formatDay(at)} · ${formatTime(at)} ${zoneLabel(at)} (New York time)`;
};
/** A form's settings as a card shows them, by the input key that sets each. */
const FORM_ROWS: { key: (typeof FORM_FIELDS)[number]; label: string; value: (f: WholeForm) => string }[] = [
  { key: "name", label: "Name", value: (f) => f.name },
  { key: "slug", label: "Web address", value: (f) => `/f/${f.slug}` },
  { key: "intro", label: "Intro", value: (f) => f.intro || "None" },
  { key: "thanks", label: "Thank-you words", value: (f) => f.thanks || "None" },
  { key: "closed_message", label: "Closed message", value: (f) => f.closed_message || "The default words" },
  { key: "one_per_email", label: "One answer per email", value: (f) => yesNo(f.one_per_email === 1) },
  { key: "opens_at", label: "Opens", value: (f) => scheduled(f.opens_at) },
  { key: "closes_at", label: "Closes", value: (f) => scheduled(f.closes_at) },
  { key: "max_responses", label: "Answer limit", value: (f) => (f.max_responses === null ? "No limit" : String(f.max_responses)) },
  { key: "confirm", label: "Emails a confirmation", value: (f) => yesNo(f.confirm === 1) },
];
/** A question with what its answers are stored under: its key, and each choice's value. A change to either shows. */
const storedQuestionLine = (q: Question) => {
  const choices = choicesOf(q).map((choice) => (q.type === "yesno" ? choice.label : `${choice.label} [${choice.value}]`));
  return `${q.label} (${q.type}, ${q.required ? "required" : "optional"}; key ${q.key})${choices.length ? `: ${choices.join(" / ")}` : ""}`;
};
const questionLine = (q: Question) => {
  const choices = choicesOf(q).map((choice) => choice.label);
  return `${q.label} (${q.type}, ${q.required ? "required" : "optional"})${choices.length ? `: ${choices.join(" / ")}` : ""}`;
};
/** Whom a form's confirmation goes to: submitResponse writes to the address in its first email question, and to nobody without one. */
const confirmation = (questions: Question[]) => {
  const address = questions.find((q) => q.type === "email");
  return {
    emails: address ? `Everyone who ${address.required ? "answers it" : `gives an address in “${address.label}”`}: a confirmation that names the form` : null,
    note: !address && "It asks for a confirmation email but has no email question, so nobody is sent one.",
  };
};
const formLabel = (f: Form) => `Form: ${f.name} (/f/${f.slug}), ${plural(f.answers, "answer")}`;
/**
 * `questions` replaces the whole list, so one left out would go without a word: every question that goes is named in
 * `remove_questions`, and nothing else is. Read against the stored form once the save has accepted its version.
 */
function removedOnPurpose(was: Question[], now: Question[], named: unknown): Question[] {
  const kept = new Set(now.map((q) => q.key));
  const gone = was.filter((q) => !kept.has(q.key));
  const removing = named === undefined ? [] : named;
  if (!Array.isArray(removing) || !removing.every((key) => typeof key === "string")) throw bad("remove_questions");
  const unnamed = gone.filter((q) => !removing.includes(q.key));
  if (unnamed.length > 0) throw new AccessError(`This would drop ${unnamed.map((q) => `“${q.label}” (key ${q.key})`).join(", ")}. Send every question that stays, as get_form gives it, and name in remove_questions only the keys the admin asked to remove.`, 400);
  const staying = removing.filter((key) => !gone.some((q) => q.key === key));
  if (staying.length > 0) throw new AccessError(`remove_questions names ${staying.join(", ")}, which this change doesn’t remove. Send questions without it, or leave it out of remove_questions.`, 400);
  return gone;
}
const formAbout = (f: { name: string; slug: string }) => `Form: ${f.name} (/f/${f.slug})`;
/** A new form's card: everything it will be. `notes` says what its maker should know besides. */
function newFormCard(i: In, notes: string[] = []): EveCard {
  const questions = checkQuestions(i.questions);
  const said = (label: string, value: unknown): CardRow[] => (text(value) ? [{ label, after: text(value) }] : []);
  const limit = i.max_responses === undefined || i.max_responses === null || i.max_responses === "" ? "No limit" : String(i.max_responses);
  const confirm = i.confirm === true ? confirmation(questions) : null;
  return card(null, [
    { label: "Name", after: text(i.name) },
    { label: "Web address", after: `/f/${text(i.slug)}` },
    // As the operation makes it: closed, unless it is sent open.
    { label: "Open", after: yesNo(i.open === true) },
    { label: "One answer per email", after: yesNo(i.one_per_email === true) },
    { label: "Opens", after: scheduled(scheduleTime(i.opens_at, "opening time")) },
    { label: "Closes", after: scheduled(scheduleTime(i.closes_at, "closing time")) },
    { label: "Answer limit", after: limit },
    ...said("Intro", i.intro), ...said("Thank-you words", i.thanks), ...said("Closed message", i.closed_message),
    ...questions.flatMap((q: Question, n: number): CardRow[] => [
      { label: `Question ${n + 1}`, after: questionLine(q) },
      ...(q.help ? [{ label: `Question ${n + 1}, help`, after: q.help }] : []),
    ]),
  ], { emails: confirm?.emails ?? null, notes: [confirm?.note, ...notes], about: `Form: ${text(i.name)} (/f/${text(i.slug)})` });
}
/** Open or closed, and the closed words as setFormOpen and setMembershipFormOpen keep them: empty on opening keeps the last. */
function openRows(input: In, before: { open: boolean; message: string }): CardRow[] {
  if (input.open !== true && input.open !== false) throw bad("open");
  const next = input.message === undefined ? undefined : text(input.message);
  const message = next !== undefined && (next || !input.open) ? next : before.message;
  const words = (m: string) => m || "The default words";
  return [
    { label: "Open", before: yesNo(before.open), after: yesNo(input.open) },
    { label: "Closed message", before: words(before.message), after: words(message) },
  ];
}

const MODE: Record<EventMode, string> = { in_person: "In person", online: "Online", hybrid: "In person and online" };
const VISIBILITY: Record<EventVisibility, string> = { draft: "Only admins (a draft)", link: "Only people with its link", members: "Members only", public: "Everyone" };
const ANSWER: Record<RsvpStatus, string> = { GOING: "Going", MAYBE: "Maybe", NOT_GOING: "Can’t go" };
const business = (input: In): CardRow[] => (typeof input.business === "string" && input.business ? [{ label: "Calendar", after: input.business }] : []);
const eventLabel = (e: { title: string; startTime: string; endTime: string; timeZone: string; location: string | null }) =>
  `${e.title}, ${formatRange(e.startTime, e.endTime, e.timeZone)}${e.location ? `, ${e.location}` : ""}`;
const COPY_FORM: Record<CopyForm, string> = { application: "The Join form", review: "The member review form", contact: "The contact form", partnership: "The partnership form" };
const seats = (n: number | null) => (n === null ? "One booking per slot" : `${plural(n, "seat")} per slot`);
const row = (label: string, before: string | undefined | false | null, after: string): CardRow => ({ label, ...(typeof before === "string" ? { before } : {}), after });

/** Who an event is for, as the editor and the event page word it (SYE-54, SYE-69): prices as typed, never worked out. */
const accessText = ({ access: a, rsvp }: EventView): string => {
  if (!a) return "Not said";
  if (a.kind !== "ticketed") return EVENT_ACCESS_LABEL[a.kind];
  const prices = [a.memberPrice && `member price ${a.memberPrice}`, a.guestPrice && `guest price ${a.guestPrice}`].filter(Boolean).join(", ");
  // Paid at the door keeps the event's RSVPs where they are: an outside RSVP link stays the way in (RsvpPanel).
  const answers = rsvp ? `RSVPs on ${RSVP_PLACE_NAME[rsvp.place]}` : "members and guests RSVP here";
  // As the page offers them (onSaleHere): only while card payments are on, and never beside an outside RSVP link.
  const online = rsvp ? `not while RSVPs are on ${RSVP_PLACE_NAME[rsvp.place]}` : paymentsEnabled() ? "buying a ticket is the RSVP" : "once payments are on; until then tickets open soon";
  return `Ticketed${prices ? `: ${prices}` : ""}${a.atDoor ? `, paid at the door (${answers})` : a.online ? `, sold online (${online})` : " (tickets open soon: nobody RSVPs)"}`;
};

/**
 * Who it's for as update_event means it: `online` left out keeps what is stored, so a new price never stops online
 * sales unsaid. Only here, never in saveAdminEvent: the editor sends the whole answer, where a missing `online` is its
 * switch turned off. Paid at the door excludes selling online, so it clears it; so does any other kind of event.
 */
export function keepOnline(db: DB, input: In): In {
  const access = isObject(input.event) ? input.event.access : undefined;
  if (!isObject(access) || access.kind !== "ticketed" || access.online !== undefined || access.atDoor === true) return input;
  if (typeof input.uid !== "string" || !eventAccess(db).get(input.uid)?.online) return input;
  return { ...input, event: { ...(input.event as In), access: { ...access, online: true } } };
}

/** An event's fields as a card shows them, each with the input keys that set it. */
type EventView = Pick<cal.ChangePreview["after"], "title" | "startTime" | "endTime" | "timeZone" | "location" | "category" | "capacity" | "visibility" | "showAttendees" | "description" | "coverImageUrl" | "slug" | "rsvp"> & { access?: EventAccess | null; mode?: EventMode | null; joinDetails?: string | null; placeKept?: boolean };
const ticketed = (e: EventView) => e.access?.kind === "ticketed";
/** `onlyIfSet`: a new event's card leaves the row out when it isn't. `about`: a change's card too, unless it is so now or after. */
const EVENT_ROWS: { keys: string[]; label: string; value: (e: EventView) => string; onlyIfSet?: (e: EventView) => boolean; about?: (e: EventView) => boolean }[] = [
  { keys: ["title"], label: "Title", value: (e) => e.title },
  { keys: ["startTime", "endTime", "timeZone"], label: "When", value: (e) => `${formatRange(e.startTime, e.endTime, e.timeZone)} (${e.timeZone})` },
  { keys: ["location", "mode"], label: "Place", value: (e) => (e.mode && e.placeKept !== false ? `${MODE[e.mode]}${e.mode !== "online" && e.location ? `: ${e.location}` : ""}` : e.location ?? "None") },
  { keys: ["joinDetails", "mode"], label: "Joining details", value: (e) => (e.mode && e.mode !== "in_person" ? e.joinDetails ?? "None yet" : "None") },
  { keys: ["category"], label: "Category", value: (e) => e.category ?? "None" },
  { keys: ["capacity"], label: "Capacity", value: (e) => (e.capacity === null ? "Unlimited" : String(e.capacity)) },
  { keys: ["visibility"], label: "Who can see it", value: (e) => VISIBILITY[e.visibility] },
  { keys: ["slug"], label: "Web address", value: (e) => (e.slug ? `/events/${e.slug}` : "Made from the title") },
  { keys: ["rsvp"], label: "RSVPs", value: (e) => (e.rsvp ? `${RSVP_PLACE_NAME[e.rsvp.place]}: ${e.rsvp.url}${e.rsvp.lumaId ? ` (${e.rsvp.lumaId})` : ""}` : "On this site") },
  { keys: ["showAttendees"], label: "Shows who’s coming", value: (e) => yesNo(e.showAttendees) },
  { keys: ["access"], label: "Who it’s for", value: accessText },
  { keys: ["access"], label: "Sold online", value: (e) => yesNo(ticketed(e) && !!e.access?.online), onlyIfSet: ticketed, about: ticketed },
  { keys: ["description"], label: "Description", value: (e) => e.description ?? "None", onlyIfSet: (e) => !!e.description },
  { keys: ["coverImageUrl"], label: "Cover image", value: (e) => e.coverImageUrl ?? "None", onlyIfSet: (e) => !!e.coverImageUrl },
];
/** The cover row with its pictures: the one it has, and a new one only when it was uploaded here (another site's is never drawn). */
const withCover = (r: CardRow, next: Pick<EventView, "coverImageUrl">, before?: Pick<cal.ChangePreview["before"], "coverImageUrl" | "coverSrc">): CardRow => {
  if (r.label !== "Cover image") return r;
  const was = before?.coverSrc;
  const image = before && next.coverImageUrl === before.coverImageUrl ? was : uploadedCoverPath(next.coverImageUrl);
  return { ...r, ...(was ? { beforeImage: was } : {}), ...(image ? { afterImage: image } : {}) };
};
/** Every field a new event is made with, as its card shows them. */
export const newEventRows = (e: EventView): CardRow[] =>
  EVENT_ROWS.filter((r) => !r.onlyIfSet || r.onlyIfSet(e)).map((r) => withCover({ label: r.label, after: r.value(e) }, e));
const EVENT_KEYS = ["title", "slug", "description", "category", "coverImageUrl", "startTime", "endTime", "timeZone", "location", "mode", "joinDetails", "capacity", "visibility", "showAttendees", "rsvp", "rsvp.place", "rsvp.url", "rsvp.lumaId",
  "access", "access.kind", "access.memberPrice", "access.guestPrice", "access.atDoor", "access.online"].map((k) => `event.${k}`);
export const EVENT_MOVED_ON = "This event has changed since it was read, so this change would be refused. Read the event again (get_event) and make the change on the version it has now.";
const ONLY_LISTED = "Only what is listed changes: everything else stays as it is.";

/**
 * The card for a change to an event, from what saveAdminEvent would do: made for the list, and again from what the
 * save is about to do. Only the fields that were sent are rows, each with what the event holds now.
 */
export function changeCard(i: In, { before, after, current, emailed }: cal.ChangePreview): EveCard {
  if (!current) throw new AccessError(EVENT_MOVED_ON, 409);
  const sent = new Set(isObject(i.event) ? Object.keys(i.event) : []);
  // A web address or RSVP place that wasn't sent stays as stored: checkEvent leaves both out of what it returns.
  const next: EventView = { ...before, ...after, ...(after.mode ? { placeKept: true } : {}) };
  const moved = next.startTime !== before.startTime || next.endTime !== before.endTime || (next.location ?? "") !== (before.location ?? "")
    || (next.mode ?? null) !== (before.mode ?? null) || (next.joinDetails ?? "") !== (before.joinDetails ?? "");
  return card(eventLabel(before), [
    ...EVENT_ROWS.filter((r) => r.keys.some((key) => sent.has(key)) && (!r.about || r.about(before) || r.about(next))).map((r) => withCover(row(r.label, r.value(before), r.value(next)), next, before)),
    ...business(i),
  ], {
    about: `Event: ${before.title}`,
    emails: emailed ? `${plural(emailed, "person", "people")}: everyone Going or Maybe, and everyone on its waitlist, with the new time, place or joining details` : "",
    notes: [
      ONLY_LISTED,
      !moved ? (next.timeZone !== before.timeZone
        ? "It starts and ends at the same moment as now, shown in another time zone: no guest is emailed."
        : "Its time and place stay as they are: no guest is emailed.") : emailed === 0 && "No guest is emailed: it has ended or is cancelled, or nobody has answered or is waiting.",
      // saveAdminEvent asks alertOpenSpot after every change, whatever it changed.
      "If it then has a free place while people are waiting, the admins are emailed.",
    ],
  });
}

/** The appointment type card, from what saveEventType would write: made for the list, and again from what the save is about to do. */
export function appointmentCard(i: In, { now, type: t }: cal.EventTypeChange): EveCard {
  return card(now ? `Appointment type: ${now.title}` : null, [
    row("Title", now?.title, t.title),
    row("Web address", now && `/book/${now.slug}`, `/book/${t.slug}`),
    row("Description", now && (now.description || "None"), t.description || "None"),
    row("Length", now && `${now.lengthInMinutes} minutes`, `${t.lengthInMinutes} minutes`),
    row("Seats", now && seats(now.seatsPerSlot), seats(t.seatsPerSlot)),
    row("Shows who else booked", now && yesNo(now.showAttendeeInfo), yesNo(t.seatsPerSlot !== null && t.showAttendeeInfo)),
    row("Shows seats left", now && yesNo(now.showAvailabilityCount), yesNo(t.seatsPerSlot !== null && t.showAvailabilityCount)),
    ...business(i),
  ], { notes: [now && "A field that was left out stays as it is."], about: `Appointment type: ${now?.title ?? t.title}` });
}

/** The note's length on the page's own dialog: a longer one is refused, never cut short under the admin's name. */
const CANCEL_NOTE_MAX = 1000;
function cancelNote(input: unknown): void {
  if (!isObject(input) || input.note === undefined) return;
  if (typeof input.note !== "string") throw bad("note");
  if (input.note.trim().length > CANCEL_NOTE_MAX) throw new AccessError("Please keep the note under 1,000 characters.", 400);
}

/**
 * The cancel card, from what cancelling would do: made for the list, and again from what cancelAdminEvent is about to
 * do. An event already cancelled has none, as its page has no Cancel button then, unless its cancel stopped midway.
 */
export function cancelCard(i: In, { event, emailed, past, refunds }: cal.CancelPreview): EveCard {
  if (event.status === "CANCELLED" && !event.cancelUnfinished) throw new AccessError("This event is already cancelled.", 409);
  // As the mail will carry it, word for word.
  const note = cleanNote(i.note);
  const tickets = plural(refunds.tickets, "ticket");
  return card(eventLabel(event), [
    { label: "Status", before: event.cancelUnfinished ? "Cancelled, its people not told" : "Scheduled", after: "Cancelled" },
    ...(refunds.tickets ? [{ label: "Tickets paid online", after: tickets }, { label: "Refunded in full", after: formatCents(refunds.cents) }] : []),
    ...(note ? [{ label: "Note in the email", after: note }] : []),
    ...business(i),
  ], {
    about: `Event: ${event.title}`,
    emails: !emailed ? "" : `${plural(emailed, "person", "people")}: ${past ? "" : `everyone Going or Maybe, ${refunds.tickets ? "" : "and "}everyone on its waitlist`}${
      refunds.tickets ? `${past ? "" : ", and "}everyone with a ticket paid online, whose email says it is refunded` : ""}`,
    notes: [
      emailed === 0 && (past ? "It has ended: nobody is emailed." : "Nobody has answered or is waiting: nobody is emailed."),
      emailed === 0 && note && "So nobody reads the note.",
      refunds.tickets > 0 && `Stripe refunds ${refunds.tickets === 1 ? "the ticket" : "every one of them"}${paymentsEnabled() ? "" : " once payments are on again"}. A refund can’t be taken back.`,
      event.rsvp && `Guests on ${RSVP_PLACE_NAME[event.rsvp.place]} must be told there.`,
      "Its waitlist is cleared.",
    ],
  });
}

type HeadshotRequest = {
  user_id: string; preferred_date: string; preferred_time: string; status: string; payment_id: string | null; included_year: string | null;
  paid: string | null; cents: number | null; refunded: number | null;
};
/** What her session cost her, as its payment stands. */
function headshotPaid(r: HeadshotRequest): string {
  if (r.cents === null) return r.included_year ? "Nothing: it is included in her plan" : "Nothing on this site";
  const back = r.refunded ? ` (${formatCents(r.refunded)} of it already refunded)` : "";
  return `${formatCents(r.cents)}${r.paid === "refunding" ? ", a refund is under way" : r.paid === "refunded" ? ", refunded" : r.paid === "refund_failed" ? `, an earlier refund failed${back}` : back}`;
}
/** Who hears of a decision, as setBookingStatus tells her (tellHeadshotDecided): once, and by notify()'s own rules. */
function headshotTold(db: DB, r: HeadshotRequest, m: Member, status: string): { emails: string; note: string | null } {
  if (status === "requested" || r.status === status) return { emails: "", note: r.status === status ? "It already has this status: nothing changes and she isn’t told again." : "She isn’t told." };
  const notice = { kind: "headshot.decided" as const, to: m.email ?? "", userId: r.user_id };
  const email = decide(db, notice);
  const also = reaches(db, notice);
  const places = [also.bell && "on her bell", also.push && "on her devices"].filter(Boolean).join(" and ");
  if (email.send) return { emails: `${who(m.name, m.email)}: her headshot request is ${status}${email.summary ? `, in her ${email.summary} summary` : ""}`, note: places ? `It shows ${places} too.` : null };
  if (places) return { emails: "", note: `She isn’t emailed, by her own choice for Events, but it shows ${places}.` };
  return { emails: "", note: `She isn’t told${!newNotificationsOn() ? ": this site doesn’t send news of a headshot decision yet" : m.status !== "approved" ? ": she isn’t an approved member" : ", by her own choice for Events"}. Tell her yourself.` };
}

export const CARDS = {
  review_application: {
    // approveAndWelcome's own database step: nothing for an application already approved, else reviewApplication.
    rehearse: (c, i) => (i.status === "approved" && applicationRow(c.db, idOf(i.id, "application")).status === "approved" ? null : admin.reviewApplication(c, i)),
    keys: ["id", "status"],
    describe: (c, i) => {
      const { db } = c;
      const id = idOf(i.id, "application");
      const a = applicationRow(db, id);
      const status = statusOf(i.status);
      refusePending(a.status, status);
      // Sent signed out by a verified account, it is linked to that account first (claimForAccount), and her profile
      // can take the claim's outcome as well as this decision: what it becomes is read from the decision rolled back.
      const owner = a.status !== status ? a.user_id ?? accountFor(db, a.email) ?? null : null;
      const profile = owner ? memberRow(db, owner) : null;
      const effects = a.status !== status ? effectsOf(db, { owner, applicationId: id }, () => {
        if (status === "approved") return welcomeOf(approveNow(c, { kind: "application", id }));
        admin.reviewApplication(c, { id, status });
        return null;
      }) : null;
      const becomes = effects?.status;
      const moves = profile && becomes !== profile.status;
      // approveAndWelcome writes the welcome to this application's address only when this approval is new, and not while it is paused.
      const approves = a.status !== status && status === "approved";
      const welcome = approves && !welcomeEmailPaused();
      return card(applicationLabel(a), [
        { label: "Status", before: a.status, after: status },
        ...(profile && moves && becomes ? [{ label: `Her membership, ${who(profile.name, profile.email)}`, before: profile.status, after: becomes }] : []),
        ...(effects ? [...effects.rows, ...mailRows(effects.mail)] : []),
      ], { emails: effects ? emailsOf(welcome && `${who(a.name, a.email)}: the welcome email, with a link to create her account`, effects) : "", notes: [
        a.status === status ? "It already has this status: nothing changes." : !welcome && (approves ? WELCOME_PAUSED : NO_EMAIL),
        owner && !a.user_id && "It was sent signed out from her account’s address, so it is linked to her account first.",
        a.status !== status && status === "approved" && a.user_id && draftNote(db, a.user_id, id, (source) => (source === "this" ? "this application" : "her newest approved application, not this one")),
        ...(effects?.notes ?? []),
      ] });
    },
  },
  set_member_status: {
    // approveAndWelcome's own database step for a member is setMemberStatus, whatever the status.
    rehearse: (c, i) => admin.setMemberStatus(c, i),
    keys: ["id", "status"],
    describe: (c, i) => {
      const { db } = c;
      const id = idOf(i.id, "member");
      const m = memberRow(db, id);
      const status = statusOf(i.status);
      refusePending(m.status, status);
      const changed = m.status !== status;
      const newest = newestApplication(db, id);
      // approveAndWelcome writes the welcome to her newest application only when this approval is new, and not while it is paused.
      const approves = changed && status === "approved";
      const welcome = approves && !welcomeEmailPaused();
      const effects = changed ? effectsOf(db, { owner: id }, () => {
        if (approves) return welcomeOf(approveNow(c, { kind: "member", id }));
        admin.setMemberStatus(c, { id, status });
        return null;
      }) : null;
      return card(memberLabel(m), [
        { label: "Status", before: m.status, after: status },
        // setMemberStatus gives her newest application the same decision.
        ...(changed && newest ? [{ label: `Her newest application, from ${who(newest.name, newest.email)}`, before: newest.status, after: status }] : []),
        ...(effects ? [...effects.rows, ...mailRows(effects.mail)] : []),
      ], { emails: effects ? emailsOf(welcome && newest && `${who(newest.name, newest.email)}: the welcome email, with a link to create her account`, effects) : "", notes: [
        !changed ? "She already has this status: nothing changes." : !approves ? NO_EMAIL : !newest ? "She has no application on file that isn’t closed as a duplicate, so no welcome email is sent and she isn’t told." : !welcome && WELCOME_PAUSED,
        changed && status === "approved" && newest && draftNote(db, id, newest.id, () => "her newest application"),
        ...(effects?.notes ?? []),
      ] });
    },
  },
  decline_and_email: {
    // declineAndEmail's own step: a closed duplicate, or an application from someone who is already a member, gets no card.
    rehearse: (c, i) => { declining(c.db, i); return declineNow(c, i); },
    keys: ["kind", "id"],
    describe: (c, i) => {
      const { db } = c;
      const { kind, id, subject, label } = declining(db, i);
      const rows = [{ label: "Status", before: subject.status, after: "declined" }];
      if (subject.status === "declined") return card(label, rows, { emails: "", notes: ["Already declined: nothing changes and nobody is emailed."] });
      // For a member, setMemberStatus gives her newest application the same decision; for an application, its account's pending membership follows.
      const newest = kind === "member" ? newestApplication(db, id) : undefined;
      const owner = kind === "member" ? id : (subject as Application).user_id ?? accountFor(db, subject.email ?? "") ?? null;
      const profile = kind === "application" && owner ? memberRow(db, owner) : null;
      const effects = effectsOf(db, { owner, applicationId: kind === "application" ? id : undefined }, () => {
        const result = declineNow(c, { kind, id });
        return result.queued ? result.topic : null;
      });
      const to = newest ?? subject;
      return card(label, [
        ...rows,
        ...(newest ? [{ label: `Her newest application, from ${who(newest.name, newest.email)}`, before: newest.status, after: "declined" }] : []),
        ...(profile && effects.status && effects.status !== profile.status ? [{ label: `Her membership, ${who(profile.name, profile.email)}`, before: profile.status, after: effects.status }] : []),
        ...effects.rows, ...mailRows(effects.mail),
      ], {
        emails: effects.mail ? `${who(to.name, to.email)}: the decline email` : "",
        notes: [!effects.mail && "There is no address on file: she is declined without an email.", ...effects.notes],
      });
    },
  },
  send_approval_email: {
    keys: ["applicationId"],
    describe: ({ db }, i) => {
      const id = idOf(i.applicationId, "application");
      const a = applicationRow(db, id);
      // The page's own step, rolled back: what it queues, or the one already waiting to go, is the email shown.
      const waiting = waitingMail(db, welcomeTopic(id)) !== null;
      const mail = tx(db, () => (queueApprovalEmail(db, id).queued ? waitingMail(db, welcomeTopic(id)) : null), "rollback");
      return mail
        ? card(applicationLabel(a), mailRows(mail), { emails: `${who(a.name, a.email)}: the welcome email, with a link to create her account`, notes: [waiting && "It is already waiting to be sent: confirming adds no second one."] })
        : card(applicationLabel(a), [{ label: "Status", after: a.status }], { emails: "", notes: [a.status === "approved"
          ? "Her membership isn’t approved, so no email is sent." : "This application isn’t approved, so no email is sent."] });
    },
  },
  set_member_neighborhood: {
    rehearse: true,
    batch: true,
    keys: ["id", "neighborhood"],
    describe: ({ db }, i) => {
      const m = memberRow(db, idOf(i.id, "member"));
      if (i.neighborhood !== null && typeof i.neighborhood !== "string") throw bad("neighborhood");
      const name = i.neighborhood || null;
      if (name && !db.prepare("select 1 from neighborhoods where name = ?").get(name)) throw bad("neighborhood");
      return card(memberLabel(m), [{ label: "Neighborhood", before: m.neighborhood ?? "None", after: name ?? "None" }], { notes: ["Her application keeps the answer she gave."] });
    },
  },
  add_note: {
    rehearse: true,
    batch: true,
    keys: ["applicationId", "memberId", "body"],
    check: oneSubjectOnly,
    describe: ({ db }, i) => {
      const subject = oneSubject(db, i, "note");
      const body = text(i.body);
      if (!body || body.length > 5000) throw bad("note");
      return card(subject, [{ label: "Note", after: body }], { notes: ["Private: only admins see it."] });
    },
  },
  delete_note: {
    rehearse: true,
    keys: ["id"],
    describe: ({ db }, i) => {
      const note = db.prepare("select application_id, member_id, body, created_at from admin_notes where id = ?").get(idOf(i.id, "note")) as
        | { application_id: string | null; member_id: string | null; body: string; created_at: string } | undefined;
      if (!note) throw missing("note");
      return card(storedSubject(db, note), [{ label: "Note", before: note.body, after: "Deleted" }], { notes: [`Written on ${day(note.created_at)}.`] });
    },
  },
  add_logged_action: {
    rehearse: true,
    batch: true,
    keys: ["applicationId", "memberId", "kind", "actionDate", "action_date", "note"],
    check: oneSubjectOnly,
    describe: ({ db }, i) => {
      const subject = oneSubject(db, i, "action");
      const f = loggedFields(i);
      return card(subject, [{ label: "Action", after: kindName(f.kind) }, { label: "Date", after: f.date }, ...(f.note ? [{ label: "Note", after: f.note }] : [])]);
    },
  },
  edit_logged_action: {
    rehearse: true,
    batch: true,
    keys: ["id", "kind", "actionDate", "action_date", "note"],
    describe: ({ db }, i) => {
      const stored = loggedRow(db, i.id);
      if (stored.removed_at) throw new AccessError("Already removed.", 409);
      const f = loggedFields(i);
      return card(storedSubject(db, stored), [
        { label: "Action", before: kindName(stored.kind), after: kindName(f.kind) },
        { label: "Date", before: stored.action_date, after: f.date },
        { label: "Note", before: stored.note || "None", after: f.note || "None" },
      ]);
    },
  },
  remove_logged_action: {
    rehearse: true,
    batch: true,
    keys: ["id"],
    describe: ({ db }, i) => {
      const stored = loggedRow(db, i.id);
      if (stored.removed_at) throw new AccessError("Already removed.", 409);
      return card(storedSubject(db, stored), [{ label: "Logged action", before: loggedSummary(stored), after: "Removed" }], { notes: ["It can be restored."] });
    },
  },
  restore_logged_action: {
    rehearse: true,
    batch: true,
    keys: ["id"],
    describe: ({ db }, i) => {
      const stored = loggedRow(db, i.id);
      if (!stored.removed_at) throw new AccessError("Nothing changed.", 409);
      return card(storedSubject(db, stored), [{ label: "Logged action", before: "Removed", after: loggedSummary(stored) }]);
    },
  },
  mint_personal_link: {
    rehearse: true,
    keys: ["member_id", "purpose"],
    describe: ({ db }, i) => {
      const { member, purpose, unused } = linkFacts(db, i);
      if (member.status !== "approved") throw new AccessError("Personal links are for approved members.", 400);
      return card(memberLabel(member), [{ label: "New link", after: PURPOSE[purpose] }], { notes: [
        unused > 0 && "Her unused link of this kind stops working.",
        "The link is shown to you once. Nothing is emailed: you send it to her.",
      ] });
    },
  },
  revoke_personal_link: {
    rehearse: true,
    keys: ["member_id", "purpose"],
    describe: ({ db }, i) => {
      const { member, purpose, unused } = linkFacts(db, i);
      return card(memberLabel(member), [{ label: PURPOSE[purpose], before: unused ? plural(unused, "unused link") : "No unused link", after: "No unused link" }], {
        notes: [],
      });
    },
  },
  mark_review_done: {
    rehearse: true,
    batch: true,
    keys: ["id"],
    describe: ({ db }, i) => {
      const review = db.prepare("select member_id, status, created_at from member_reviews where id = ?").get(idOf(i.id, "review")) as { member_id: string; status: string; created_at: string } | undefined;
      if (!review) throw missing("review");
      return card(memberLabel(memberRow(db, review.member_id)), [{ label: `Review of ${day(review.created_at)}`, before: review.status, after: "done" }], { notes: ["Her profile isn’t changed by this."] });
    },
  },
  archive_message: {
    rehearse: true,
    batch: true,
    keys: ["id"],
    describe: ({ db }, i) => {
      const message = db.prepare("select * from inbox_messages where id = ?").get(idOf(i.id, "message")) as
        | (EventFacts & { kind: string; topic: string | null; name: string; email: string; message: string; status: string; created_at: string }) | undefined;
      if (!message) throw missing("message");
      return card(`Message (${message.kind}) from ${who(message.name, message.email)}, ${day(message.created_at)}`, [
        { label: "Status", before: message.status, after: "archived" }, { label: "Message", after: inboxText(inboxForEve(message)) },
      ]);
    },
  },
  create_neighborhood: {
    rehearse: true,
    keys: ["slug", "name", "color", "sort_order"],
    describe: (_c, i) => {
      const n = { name: text(i.name), color: String(i.color ?? ""), slug: String(i.slug ?? ""), sort_order: Number.isInteger(i.sort_order) ? (i.sort_order as number) : 0, active: true };
      const problem = validateNeighborhood(n);
      if (problem) throw bad(`neighborhood: ${problem}`);
      return card(null, [{ label: "Name", after: n.name }, { label: "Web address", after: `/neighborhoods/${n.slug}` }, { label: "Colour", after: n.color }, { label: "Order", after: String(n.sort_order) }], { about: `Neighborhood: ${n.name}` });
    },
  },
  update_neighborhood: {
    rehearse: true,
    batch: true,
    keys: ["slug", "name", "color", "sort_order", "active"],
    describe: ({ db }, i) => {
      const slug = String(i.slug ?? "");
      const stored = db.prepare("select name, color, sort_order, active from neighborhoods where slug = ?").get(slug) as { name: string; color: string; sort_order: number; active: number } | undefined;
      if (!stored) throw missing("neighborhood");
      // As updateNeighborhood reads it: what was sent laid over the stored row, so a field left out stays as stored.
      const n = {
        name: i.name === undefined ? stored.name : text(i.name), color: i.color === undefined ? stored.color : String(i.color), slug: undefined,
        sort_order: i.sort_order === undefined ? stored.sort_order : (i.sort_order as number),
        active: i.active === undefined ? stored.active === 1 : i.active === true,
      };
      const problem = validateNeighborhood(n);
      if (problem) throw bad(`neighborhood: ${problem}`);
      const members = (db.prepare("select count(*) as n from profiles where neighborhood = ?").get(stored.name) as { n: number }).n;
      return card(`Neighborhood: ${stored.name} (/neighborhoods/${slug})`, [
        { label: "Name", before: stored.name, after: n.name },
        { label: "Colour", before: stored.color, after: n.color },
        { label: "Order", before: String(stored.sort_order), after: String(n.sort_order) },
        { label: "Active", before: yesNo(stored.active === 1), after: yesNo(n.active) },
      ], { about: `Neighborhood: ${stored.name}`, notes: [stored.name !== n.name && members > 0 && `${plural(members, "member profile")} and the events filed under it follow the new name.`] });
    },
  },
  create_event: {
    keys: ["business", ...EVENT_KEYS],
    describe: async (_c, i) => {
      const e = ok(checkEvent((await cal.knownCategory(i)).event, true));
      return card(null, [...newEventRows(e), ...business(i)], { about: `Event: ${e.title}`, notes: ["A new event has no guests yet: nobody is emailed."] });
    },
  },
  update_event: {
    keys: ["uid", "version", "business", ...EVENT_KEYS],
    check: existingEventOnly,
    describe: async (c, i) => changeCard(i, await cal.changePreview(c, keepOnline(c.db, i))),
  },
  cancel_event: {
    keys: ["uid", "note", "business"],
    check: cancelNote,
    describe: async (c, i) => cancelCard(i, await cal.cancelPreview(c, i)),
  },
  add_event_rsvp: {
    keys: ["uid", "business", "rsvp.name", "rsvp.email", "rsvp.status", "rsvp.plusOnes", "rsvp.note"],
    describe: async (c, i) => {
      const r = ok(checkRsvp(i.rsvp));
      const lookup = { uid: i.uid, ...(i.business === undefined ? {} : { business: i.business }) };
      const event = await cal.adminEvent(c, lookup);
      // As addAdminRsvp refuses it: nobody joins a cancelled event.
      if (event.status === "CANCELLED" && r.status !== "NOT_GOING") throw new AccessError("This event has been cancelled, so nobody can be added to it.", 400);
      const mine = (await cal.adminRsvps(c, lookup)).find((x) => x.email.trim().toLowerCase() === r.email.trim().toLowerCase());
      // As confirmGuest decides: nothing goes out for a draft, or an event that is over or cancelled.
      const silent = event.rsvp ? "RSVPs aren’t taken here" : event.visibility === "draft" ? "It is a draft" : event.status !== "SCHEDULED" ? "It is cancelled" : cal.isPast(event) ? "It has ended" : null;
      const joins = r.status !== "NOT_GOING" && !!event.joinDetails?.trim();
      return card(eventLabel(event), [
        row("Guest", mine && mine.name.trim() !== r.name && who(mine.name, mine.email), who(r.name, r.email)),
        row("Answer", mine && ANSWER[mine.status], ANSWER[r.status]),
        row("Plus-ones", mine && String(mine.plusOnes), String(r.plusOnes ?? 0)),
        ...(mine?.note || r.note ? [row("Note", mine && (mine.note || "None"), r.note || "None")] : []),
        ...business(i),
      ], { about: `Event: ${event.title}`, emails: silent ? "" : `${who(r.name, r.email)}: her answer, the event’s details${joins ? ", how to join" : ""} and her link to change it`, notes: [
        silent && `${silent}: she isn’t emailed.`,
        mine ? "She has already answered: this replaces her whole answer, her note and plus-ones included." : "She hasn’t answered yet.",
        event.rsvp && `RSVPs for this event are on ${RSVP_PLACE_NAME[event.rsvp.place]}: this will be refused.`,
        r.status === "GOING" && "Going takes her off the waitlist.",
        "If this frees a place while people are waiting, the admins are emailed.",
      ] });
    },
  },
  save_appointment_type: {
    keys: ["business", ...["id", "title", "slug", "description", "lengthInMinutes", "seatsPerSlot", "showAttendeeInfo", "showAvailabilityCount"].map((k) => `eventType.${k}`)],
    // As saveEventType reads it: a change is laid over the stored type, so a field left out stays as stored.
    describe: async (c, i) => appointmentCard(i, await cal.eventTypeChange(c, i)),
  },
  set_headshot_request: {
    rehearse: true,
    keys: ["id", "status", "date", "time"],
    describe: ({ db }, i) => {
      const request = db.prepare(`select b.user_id, b.preferred_date, b.preferred_time, b.status, b.payment_id, b.included_year, t.status as paid, t.cents, t.refunded_cents as refunded
        from headshot_bookings b left join event_tickets t on t.id = b.payment_id where b.id = ?`).get(idOf(i.id, "booking")) as HeadshotRequest | undefined;
      if (!request) throw missing("headshot request");
      if (typeof i.status !== "string" || !["requested", "confirmed", "declined"].includes(i.status)) throw bad("status");
      const m = memberRow(db, request.user_id);
      const paid = headshotPaid(request);
      const told = headshotTold(db, request, m, i.status);
      return card(`Headshot request from ${who(m.name, m.email)}, ${request.preferred_date} ${request.preferred_time}`, [{ label: "Status", before: request.status, after: i.status }, { label: "She paid", before: paid, after: paid }], { emails: told.emails, notes: [
        told.note,
        i.status === "declined" && (request.paid === "seated" || request.paid === "refund_failed") && "Declining doesn’t refund it. To give the money back, refund the session instead (refund_headshot), which declines the request too.",
      ] });
    },
  },
  save_form: {
    rehearse: true,
    keys: ["name", "slug", "intro", "thanks", "closed_message", "open", "one_per_email", "opens_at", "closes_at", "max_responses", "confirm", "questions"],
    describe: (_c, i) => newFormCard(i),
  },
  update_form: {
    keys: ["id", "expected_version", ...FORM_FIELDS, "remove_questions"],
    check: existingFormOnly,
    describe: (c, i) => {
      const before = wholeForm(c.db, i.id);
      // The save itself, rolled back: the row it leaves is the card's "after", and a change it refuses (a version
      // that has moved on, a taken web address, a question it doesn't accept) gets no card.
      const after = tx(c.db, () => {
        saveAdminForm(c, i);
        return wholeForm(c.db, i.id);
      }, "rollback");
      const was = JSON.parse(before.questions) as Question[];
      const now = JSON.parse(after.questions) as Question[];
      const removed = removedOnPurpose(was, now, i.remove_questions);
      const confirm = after.confirm === 1 && (i.confirm !== undefined || i.questions !== undefined) ? confirmation(now) : null;
      return card(formLabel(before), [
        ...FORM_ROWS.filter((r) => i[r.key] !== undefined).map((r) => row(r.label, r.value(before), r.value(after))),
        ...(i.questions === undefined ? [] : Array.from({ length: Math.max(was.length, now.length) }, (_, n): CardRow[] => [
          row(`Question ${n + 1}`, was[n] ? storedQuestionLine(was[n]) : "None", now[n] ? storedQuestionLine(now[n]) : "Removed"),
          ...(was[n]?.help || now[n]?.help ? [row(`Question ${n + 1}, help`, was[n]?.help || "None", now[n]?.help || "None")] : []),
        ]).flat()),
      ], {
        about: formAbout(after),
        emails: confirm?.emails ?? null,
        notes: [
          ONLY_LISTED,
          after.slug !== before.slug && `Its old web address, /f/${before.slug}, forwards to the new one.`,
          removed.length > 0 && `Removes ${plural(removed.length, "question")}: ${removed.map((q) => `“${q.label}”`).join(", ")}.`,
          ...(i.questions === undefined || before.answers === 0 ? [] : (() => {
            // Answers are stored by question key and choice value: a key that no longer exists leaves its answers unlabelled, a removed choice keeps its label for them (store.ts).
            const gone = removed.map((q) => `“${q.label}” (key ${q.key})`);
            const values = new Map(now.map((q) => [q.key, new Set(choicesOf(q).map((choice) => choice.value))]));
            const lost = was.flatMap((q) => (values.has(q.key) ? choicesOf(q).filter((choice) => !values.get(q.key)!.has(choice.value)).map((choice) => `“${choice.label}” [${choice.value}] of “${q.label}”`) : []));
            return [
              `The ${plural(before.answers, "answer")} already given ${before.answers === 1 ? "is" : "are"} kept as stored.`,
              gone.length > 0 && `No question keeps ${gone.join(", ")}: answers to ${gone.length === 1 ? "it" : "them"} show only under the old key, outside the form’s columns.`,
              lost.length > 0 && `No choice keeps ${lost.join(", ")}: answers that picked ${lost.length === 1 ? "it" : "them"} still show its label.`,
            ];
          })()),
          confirm?.note,
        ],
      });
    },
  },
  set_form_open: {
    rehearse: true,
    batch: true,
    keys: ["id", "open", "message"],
    describe: ({ db }, i) => {
      const f = formRow(db, i.id);
      const rows = openRows(i, { open: f.open === 1, message: f.closed_message });
      return card(formLabel(f), rows, { about: formAbout(f), nothing: unmoved(rows) });
    },
  },
  delete_form: {
    rehearse: true,
    keys: ["id"],
    describe: ({ db }, i) => {
      const f = formRow(db, i.id);
      return card(formLabel(f), [{ label: "Form", before: f.name, after: "Deleted" }, { label: "Answers", before: String(f.answers), after: "Deleted" }], { about: formAbout(f), notes: ["Its old web addresses stop working too."] });
    },
  },
  set_membership_form_open: {
    rehearse: true,
    keys: ["kind", "open", "message"],
    describe: ({ db }, i) => {
      if (i.kind !== "application" && i.kind !== "review") throw bad("form");
      const state = db.prepare("select open, message from forms_state where kind = ?").get(i.kind) as { open: number; message: string } | undefined;
      // No row means open, with the default words.
      const name = i.kind === "application" ? "The Join form (/join)" : "The member review form (/review)";
      const rows = openRows(i, { open: state ? state.open === 1 : true, message: state?.message ?? "" });
      return card(name, rows, { about: name, nothing: unmoved(rows) });
    },
  },
  save_form_wording: {
    rehearse: true,
    keys: ["form", "values"],
    describe: ({ db }, i) => {
      if (!isCopyForm(i.form) || !isObject(i.values)) throw bad("wording");
      const form = i.form;
      const known = new Set(COPY_FIELDS[form].map((f) => f.text));
      const stored = new Map((db.prepare("select original, value from form_copy where form = ?").all(form) as { original: string; value: string }[]).map((r) => [r.original, r.value]));
      const DEFAULT = "The default words";
      return card(COPY_FORM[form], Object.entries(i.values).map(([original, value]): CardRow => {
        if (!known.has(original) || typeof value !== "string") throw bad("wording");
        const next = value.trim();
        return { label: original, before: stored.get(original) ?? DEFAULT, after: next && next !== original ? next : DEFAULT };
      }), { notes: ["Each row is named by the default text it replaces."], about: COPY_FORM[form] });
    },
  },
  delete_post: {
    keys: ["id"],
    describe: ({ db }, i) => {
      const post = db.prepare("select p.body, p.photos, p.created_at, p.article_id, a.full_name as name, (select count(*) from feed_replies r where r.post_id = p.id) as replies from feed_posts p left join profiles a on a.id = p.author_id where p.id = ?")
        .get(idOf(i.id, "post")) as { body: string; photos: string; created_at: string; article_id: string | null; name: string | null; replies: number } | undefined;
      if (!post) throw missing("post");
      if (post.article_id) throw new AccessError(`This post is an article’s and goes only with it. To take the article down, use remove_article with id “${post.article_id}”.`, 409);
      let photos = 0;
      try { photos = (JSON.parse(post.photos) as unknown[]).length; } catch { photos = 0; }
      return card(`Post by ${post.name?.trim() || "a member"}, ${day(post.created_at)}`, [{ label: "Post", before: post.body || "(photos only)", after: "Deleted" }], {
        notes: [(post.replies > 0 || photos > 0) && `Deleted with it: ${plural(post.replies, "reply", "replies")} and ${plural(photos, "photo")}.`],
      });
    },
  },
  delete_reply: {
    rehearse: true,
    keys: ["id"],
    describe: ({ db }, i) => {
      const reply = db.prepare("select r.body, r.created_at, a.full_name as name from feed_replies r left join profiles a on a.id = r.author_id where r.id = ?").get(idOf(i.id, "reply")) as
        | { body: string; created_at: string; name: string | null } | undefined;
      if (!reply) throw missing("reply");
      return card(`Reply by ${reply.name?.trim() || "a member"}, ${day(reply.created_at)}`, [{ label: "Reply", before: reply.body, after: "Deleted" }]);
    },
  },
} satisfies Record<string, CardSpec>;

/** The card helpers the area modules (ops/*.server.ts) build their own cards with, so every card reads the same way. */
export { card, newFormCard, missing, idOf, text, yesNo, plural, day, who, ok, business, eventLabel, NO_EMAIL, memberRow, applicationRow, memberLabel, applicationLabel };
export type { In, Member, Application };
