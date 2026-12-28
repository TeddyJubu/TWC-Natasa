// What the admin cards share that isn't drawn: class strings, filters, matching and kept state. The pieces they draw are in ./kit.
import * as React from "react";
import { CONSTELLATIONS, type ConId } from "@/features/directory/constellations";
import { conOf, conOfApplication } from "@/features/directory/people";
import { errorMessage } from "@/features/account/helpers";
import { formatCents } from "@/features/cal/types";
import { interestOf } from "@/features/contact/schema";
import { isAppliedPlan, planName } from "@/features/membership/plans";
import { decisionText, type Decision, type DecisionText } from "./decision";
import { applicationOrigin, formatAnswers, humanizeKey } from "./format";
import type { AdminApplication, AdminBooking, AdminNote, InboxMessage, LoggedAction, MailState } from "./queries";

export type PersonMails = { name: string; welcome: { applicationId: string; mail: MailState } | null; decline: MailState | null; resendable?: boolean };

export { errorMessage };

/** What a decision on an application or a member did, or why it was refused. */
export const saidOf = (name: string, decision: Decision | undefined, error: unknown): DecisionText =>
  decision ? decisionText(name, decision) : { text: `${name}: ${errorMessage(error)}`, ok: false };

/** What an application says beside its answers: where it came from, the plan, the account and the card. */
export const applicationFacts = (app: AdminApplication): string[] => [
  applicationOrigin(app.answers),
  planName(app.answers.plan) ? `Plan: ${planName(app.answers.plan)}` : "No plan given",
  app.user_id ? "Linked to an account" : app.has_account ? "Has an account, not linked yet" : app.has_draft ? "Draft account, not accepted yet" : "No account yet",
  ...(app.card ? [app.card === "saved" ? "Card saved" : app.card === "reconfirm" ? "Card saved, waiting for her to confirm her new price" : "No card"] : []),
];

/** Her answers, without the plan where `applicationFacts` already names it. */
export const applicationAnswers = (app: AdminApplication) =>
  formatAnswers(app.answers).filter((a) => a.key !== "plan" || !planName(app.answers.plan));

/** What an inbox message is about, in one line. */
export const inboxAbout = (m: InboxMessage): string | null => m.kind === "contact" ? m.topic
  : m.kind === "partnership" ? [`Partnership: ${interestOf(m.message) ?? humanizeKey(m.collaboration_type ?? "other")}`, m.business].filter(Boolean).join(" · ")
  : [m.kind === "event_host" ? `Would host: ${m.event_type}` : `Event idea: ${m.event_type}`, m.business, m.constellation].filter(Boolean).join(" · ");

/** A headshot request's payment, in words (SYE-86). */
const PAYMENT_WORDS: Record<string, string> = {
  seated: "Paid", refunding: "Refund under way", refunded: "Refunded", refund_failed: "Refund failed: press Refund session to try again",
};
/** What was already given back in part in Stripe's dashboard, 0 once it is all refunded. */
export const partRefunded = (b: AdminBooking) => (b.payment_status !== "refunded" && b.payment_refunded_cents ? b.payment_refunded_cents : 0);
/** "$75 · Paid", "$75 · Paid, $5 refunded already"; null for a request with no payment. */
export const paymentText = (b: AdminBooking): string | null =>
  b.payment_status && b.payment_cents !== null ? `${formatCents(b.payment_cents)} · ${PAYMENT_WORDS[b.payment_status] ?? b.payment_status}${partRefunded(b) ? `, ${formatCents(partRefunded(b))} refunded already` : ""}` : null;

export const meta = "text-[13px]/[1.5] text-app-muted";
export const pad = "px-5 sm:px-7";
/** A card's filters: on phones each line of them reaches both edges instead of ending where its words do. */
export const filterRow = "flex flex-wrap gap-x-4 gap-y-4 py-4 max-sm:gap-x-2.5 max-sm:gap-y-3 max-sm:*:grow";
/** A row's show/hide panels side by side on phones; an open one takes the whole line. Their own labels stay on one line. */
export const sideBySide = "flex flex-wrap gap-2 *:grow [&>details[open]]:basis-full max-sm:gap-1 max-sm:*:min-w-0 max-sm:[&>details>summary]:gap-1 max-sm:[&>details>summary]:px-2 max-sm:[&>details>summary]:text-[13px] max-sm:[&>details>summary]:whitespace-nowrap";
/** A hairline between the parts of an opened row. */
export const part = "border-t border-app-rule px-3.5 py-3.5";

/** "3 of 12 shown" while a search or filter hides some rows. */
export const shownOf = (shown: number, total: number) => (shown < total ? `${shown} of ${total} shown · ` : "");

/** A person's welcome and decline mails from the topics they were written under (welcome by application, decline by application or member). */
export function mailsFor(mails: Record<string, MailState> | undefined, name: string, applicationIds: (string | null | undefined)[], memberId?: string): PersonMails {
  const ids = applicationIds.filter((id): id is string => !!id);
  const welcomeId = ids.find((id) => mails?.[`welcome:${id}`]);
  const decline = ids.map((id) => mails?.[`decline:application:${id}`]).find(Boolean) ?? (memberId ? mails?.[`decline:member:${memberId}`] : undefined);
  return { name, welcome: welcomeId ? { applicationId: welcomeId, mail: mails![`welcome:${welcomeId}`]! } : null, decline: decline ?? null };
}

/** Approve / Decline always; Undo decline only when she is declined (CRM-069 / CRM-071 / CRM-174). */
export function reviewOptions(current: string) {
  const options: { status: "pending" | "approved" | "declined"; label: string }[] = [
    { status: "approved", label: "Approve" },
    { status: "declined", label: "Decline" },
  ];
  if (current === "declined") options.push({ status: "pending", label: "Undo decline" });
  return options;
}

export type Option = { value: string; label: string };
export const STATUS_FILTER: Option[] = [
  { value: "", label: "Any status" }, { value: "pending", label: "Pending" }, { value: "approved", label: "Approved" }, { value: "declined", label: "Declined" },
];

export const NO_CON = "none";
/** The constellation filter: each of the five with how many of `cons` (one per row) fall in it, then the rows in none. */
export function constellationOptions(cons: (ConId | undefined)[]): Option[] {
  const count = (id?: ConId) => cons.filter((c) => c === id).length;
  return [{ value: "", label: "Every constellation" }, ...CONSTELLATIONS.map((c) => ({ value: c.id, label: `${c.name} (${count(c.id)})` })),
    { value: NO_CON, label: `No constellation (${count(undefined)})` }];
}
export const conMatches = (con: ConId | undefined, filter: string) => !filter || (filter === NO_CON ? !con : con === filter);
/** Her neighborhood's constellation, else the area on her newest application (a profile can be approved with none). */
export const conOfMember = (neighborhood: string | null, area: unknown): ConId | undefined => (neighborhood ? conOf(neighborhood) : undefined) ?? conOfApplication(area, undefined);

export const DUPLICATES = "duplicate";
export const CLOSED = "closed";
/** What the Status filter of Applications takes, on the page and from Eve. */
export const APPLICATION_STATUSES = ["pending", "approved", "declined", DUPLICATES, CLOSED] as const;
/** Pending means waiting on a decision: an application closed as a duplicate is listed under its own choice. */
export const applicationMatches = (a: Pick<AdminApplication, "status" | "duplicate" | "closed_as">, filter: string) =>
  !filter || (filter === DUPLICATES ? a.duplicate !== null : filter === CLOSED ? !!a.closed_as : a.status === filter && !a.closed_as);
export const NO_PLAN = "none";
export const planMatches = (a: Pick<AdminApplication, "answers">, filter: string) =>
  !filter || (filter === NO_PLAN ? !isAppliedPlan(a.answers.plan) : a.answers.plan === filter);

/**
 * State that outlives a row being drawn again: All members draws each member as a table row or a stacked row (78rem),
 * and crossing it remounts the rows, so a typed note or a link shown once is kept here, by member, while the card is
 * open. Outside the card (Applications) it is plain state.
 */
export const KeptState = React.createContext<Map<string, unknown> | null>(null);
/** Who shows each kept value now, so a value set by a row already gone (a save that settles after the redraw) reaches the
 *  row drawn in its place. */
const showing = new WeakMap<Map<string, unknown>, Map<string, Set<(value: unknown) => void>>>();
export function useKept<T>(key: string, initial: T): [T, (next: T) => void] {
  const kept = React.useContext(KeptState);
  const [value, setValue] = React.useState<T>(() => (kept?.has(key) ? kept.get(key) as T : initial));
  React.useEffect(() => {
    if (!kept) return;
    let byKey = showing.get(kept);
    if (!byKey) showing.set(kept, (byKey = new Map()));
    let rows = byKey.get(key);
    if (!rows) byKey.set(key, (rows = new Set()));
    const show = (next: unknown) => setValue(next as T);
    rows.add(show);
    if (kept.has(key)) setValue(kept.get(key) as T); // set between this row's first draw and now
    return () => { rows.delete(show); };
  }, [kept, key]);
  const set = React.useCallback((next: T) => {
    setValue(next);
    if (!kept) return;
    kept.set(key, next);
    showing.get(kept)?.get(key)?.forEach((show) => show(next));
  }, [kept, key]);
  return [value, set];
}

export const notesFor = (notes: AdminNote[] | undefined, key: "application_id" | "member_id", id: string) => (notes ?? []).filter((n) => n[key] === id);
export const actionsFor = (actions: LoggedAction[] | undefined, key: "application_id" | "member_id", id: string) => (actions ?? []).filter((a) => a[key] === id);

/** A form's public address. */
export const formPath = (slug: string) => `/f/${slug}`;

/** A card that lifts under the pointer (a hard ink shadow) and rings when its link has the keyboard. */
export const liftCard = "group relative transition-shadow duration-(--ui-dur-fast) hover:shadow-[6px_6px_0_var(--color-ink)] has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-app-accent motion-reduce:transition-none";

/**
 * Where focus lands once a row that removed itself has gone: the panel that stays holds the landing (`useFocusLanding`)
 * and says where; the row's own button calls it when the answer is in, after which the row is no longer drawn.
 */
export const RowGone = React.createContext<(id: string) => void>(() => {});
