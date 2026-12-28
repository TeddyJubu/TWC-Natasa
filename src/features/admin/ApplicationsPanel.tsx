// /admin/applications: everyone who has asked to join. Approve or decline, close a duplicate, add notes and logged
// actions, download the list.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { askConfirm } from "@/app/layout/confirm";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { Card, MailTo } from "@/app/layout/app-ui";
import { cn } from "@/index";
import { Button, Chip, Disclosure, LoadError, QueryGate } from "@/ui";
import { conOfApplication } from "@/features/directory/people";
import { PLANS, isAppliedPlan } from "@/features/membership/plans";
import { adminApplicationsQuery, adminLoggedActionsQuery, adminMembersQuery, adminNotesQuery, decisionMailsQuery, type AdminApplication, type AdminMember, type AdminNote, type LoggedAction } from "./queries";
import { useApproveAllPending, useRemoveApplication, useReviewApplication } from "./mutations";
import { usePage } from "./use-page";
import { DUPLICATE_TEXT, declinedSince, formatDate, humanizeKey, isWaiting, matchesSearch, reviewerName } from "./format";
import { AnswerList, CsvButton, DecisionMails, Decisions, Empty, FilterSelect, Item, LoggedActions, MailsError, MutationError, NamesError, Notes, type Decide } from "./kit";
import { actionsFor, applicationAnswers, applicationFacts, applicationMatches, CLOSED, conMatches, constellationOptions, DUPLICATES, filterRow, mailsFor, meta, NO_PLAN, notesFor, pad, planMatches, reviewOptions, RowGone, shownOf, sideBySide, STATUS_FILTER, type Option, type PersonMails } from "./kit-shared";
import { useDecisions } from "./use-decisions";

/** Not a status on file (it stays `pending`): the chip an application closed as a duplicate wears instead. */
const CLOSED_AS_DUPLICATE = "closed_as_duplicate";
const APPLICATION_FILTER: Option[] = [...STATUS_FILTER, { value: DUPLICATES, label: "Possible duplicates" }, { value: CLOSED, label: "Closed as duplicate" }];

/** The plan filter (Tiers spec §7 step 2): Member and Business with how many applied for each, then those from before plans. */
function planOptions(apps: AdminApplication[]): Option[] {
  const count = (id?: string) => apps.filter((a) => (isAppliedPlan(a.answers.plan) ? a.answers.plan : undefined) === id).length;
  return [{ value: "", label: "Any plan" }, ...PLANS.filter((p) => isAppliedPlan(p.id)).map((p) => ({ value: p.id, label: `${p.name} (${count(p.id)})` })),
    { value: NO_PLAN, label: `No plan given (${count(undefined)})` }];
}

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
  // A removed application takes its button with it: focus goes to the next one, else to the page.
  const land = useFocusLanding();
  const gone = (id: string) => {
    const next = list[list.findIndex((a) => a.id === id) + 1]?.id;
    land(() => (next && document.getElementById(`application-${next}`)) || document.getElementById("main"));
  };
  const decisions = useDecisions(useReviewApplication());
  const approveAll = useApproveAllPending();
  const forAll = all.filter((a) => isWaiting(a) && !declinedSince(a, all));
  const waiting = forAll.length;
  // People, not applications: someone who applied twice pays once.
  const payers = (account: boolean) => new Set(forAll.filter((a) => a.card === "saved" && !a.card_offer && hasAccount(a) === account).map((a) => a.user_id ?? a.email.trim().toLowerCase())).size;
  const cards = payers(true);
  const later = payers(false);
  return (
    <RowGone value={gone}><Card id="applications" title="Applications" action={<div className="flex flex-wrap items-start justify-end gap-2">
      {(waiting > 0 || approveAll.data) && (
        <div className="flex flex-col items-end gap-1">
          {waiting > 0 && <Button variant="outline" size="compact" busy={approveAll.isPending}
            onClick={() => void askConfirm(`Approve all ${waiting} waiting applications at once? Nobody gets a welcome email. Closed duplicates, and anyone declined since she applied, are left out.${cards ? ` ${cards} of them saved a card: ${cards === 1 ? "that membership payment starts" : "those membership payments start"} now.` : ""}${later ? ` ${later} ${cards ? "more " : ""}saved a card and ${later === 1 ? "has" : "have"} no account yet: ${later === 1 ? "that payment starts" : "those payments start"} once she has made and confirmed one.` : ""}`, "Approve all")
              .then((yes) => { if (yes) approveAll.mutate(); })}>
            Approve all waiting
          </Button>}
          <MutationError mutation={approveAll} />
          {approveAll.data && <p role="status" className="text-sm">Approved {approveAll.data.approved}{approveAll.data.skipped > 0 ? `, skipped ${approveAll.data.skipped} (already members, declined since they applied, or decided meanwhile)` : ""}. No welcome emails were queued.</p>}
        </div>
      )}
      <CsvButton kind="applications" />
    </div>}
      subtitle={apps.data ? `${shownOf(list.length, all.length)}${pending} pending${duplicates ? ` · ${duplicates} possible ${duplicates === 1 ? "duplicate" : "duplicates"}` : ""} · ${all.length} in total` : "Who has asked to join"}>
      {decisions.outcome}
      <QueryGate query={apps} what="applications" rows={4}>
        <div className={cn(pad, filterRow)}>
          <FilterSelect id="applications-status" label="Status" value={status} options={APPLICATION_FILTER} onChange={setStatus} />
          <FilterSelect id="applications-constellation" label="Constellation" value={con} options={constellationOptions(all.map(conFor))} onChange={setCon} />
          <FilterSelect id="applications-plan" label="Plan" value={plan} options={planOptions(all)} onChange={setPlan} />
        </div>
        <NamesError members={members} />
        {notes.isError && <LoadError message="We couldn’t load notes right now." error={notes.error} onRetry={() => notes.refetch()} />}
        {logged.isError && <LoadError message="We couldn’t load logged actions right now." error={logged.error} onRetry={() => logged.refetch()} />}
        <MailsError query={mails} />
        {list.length === 0
          ? <Empty>{all.length ? "No applications match." : "No applications yet."}</Empty>
          : page.rows.map((app) => (
            <ApplicationRow key={app.id} app={app} members={members.data ?? []} notes={notesFor(notes.data, "application_id", app.id)}
              actions={actionsFor(logged.data, "application_id", app.id)} decisions={decisions} mails={mailsFor(mails.data, app.full_name, [app.id])} />
          ))}
        {page.more}
      </QueryGate>
    </Card></RowGone>
  );
}

export function ApplicationRow({ app, members, notes, actions, decisions, mails }: {
  app: AdminApplication; members: AdminMember[]; notes: AdminNote[]; actions: LoggedAction[]; decisions: Decide; mails: PersonMails;
}) {
  const by = reviewerName(app.reviewed_by, members);
  const closedBy = reviewerName(app.closed_by, members);
  const answers = applicationAnswers(app);
  return (
    <Item
      headingId={`application-${app.id}`} title={app.full_name} status={app.closed_as ? CLOSED_AS_DUPLICATE : app.status}
      details={<>
        <p className={cn(meta, "break-words")}><MailTo email={app.email} /> · {app.neighborhood || "No neighborhood given"} · <span className="whitespace-nowrap">Submitted {formatDate(app.created_at)}</span></p>
        <p className={meta}>{applicationFacts(app).join(" · ")}</p>
      </>}
    >
      <DuplicateWarning app={app} />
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
          <Button variant="outline" size="compact" aria-label={`Reopen ${app.full_name}’s application`} disabled={decisions.pending}
            onClick={() => void askConfirm(`Reopen ${app.full_name}’s application? It goes back to the pending list and waits on a decision. No email is sent.`, "Reopen")
              .then((yes) => { if (yes) decisions.decide(app.full_name, { id: app.id, closed: false }); })}>
            Reopen
          </Button>
        </div>
      ) : (
        <ApplicationDecisions app={app} decisions={decisions} />
      )}
      <RemoveApplication id={app.id} name={app.full_name} claimable={app.status === "approved" && !app.user_id} busy={decisions.pending} />
    </Item>
  );
}

/** Why this may be someone already here, to check before approving. */
export function DuplicateWarning({ app }: { app: AdminApplication }) {
  return app.duplicate && (
    <div className="flex flex-wrap items-center gap-2.5">
      <Chip tone="pending">Possible duplicate</Chip>
      <p className={meta}>{DUPLICATE_TEXT[app.duplicate]}. Check before approving.</p>
    </div>
  );
}

/** An approval bills an account: with none yet, her start waits until she has made one and confirmed its address (`startIfOwed` at sign-in). */
const hasAccount = (app: AdminApplication) => !!app.user_id || !!app.has_account;
const cardNote = (app: AdminApplication) => {
  if (app.card !== "saved") return undefined;
  const when = hasAccount(app) ? "now" : "once she has made her account and confirmed it";
  return app.card_offer ? `Her card is saved, so her membership starts ${when}: ${app.card_offer}.` : `Her card is saved, so her membership payment starts ${when}.`;
};

/** Approve, Decline (and Undo decline), and Close as duplicate on one that may be: its row's, and Home's. */
export function ApplicationDecisions({ app, decisions }: { app: AdminApplication; decisions: Decide }) {
  return (
    <Decisions
      current={app.status}
      options={reviewOptions(app.status)}
      subject={app.full_name}
      pending={decisions.pending}
      declineTo={{ name: app.full_name, email: app.email }}
      welcomeTo={app.email}
      approveNote={cardNote(app)}
      onDecide={(status, was, sendDeclineEmail) => decisions.decide(app.full_name, { id: app.id, status, was, sendDeclineEmail })}
    >
      {/* Only where the server would agree it is one: the flag and closeAsDuplicate read the same facts. */}
      {app.duplicate && (
        <Button variant="outline" size="compact" aria-label={`Close ${app.full_name}’s application as a duplicate`} disabled={decisions.pending}
          onClick={() => void askConfirm(`Close ${app.full_name}’s application as a duplicate? It stays on file and leaves the pending list. No email is sent.`, "Close as duplicate")
            .then((yes) => { if (yes) decisions.decide(app.full_name, { id: app.id, closed: true }); })}>
          Close as duplicate
        </Button>
      )}
    </Decisions>
  );
}

/** `busy`: a decision on this card is in flight, so removal waits for it. */
function RemoveApplication({ id, name, claimable, busy }: { id: string; name: string; claimable: boolean; busy: boolean }) {
  const remove = useRemoveApplication();
  const gone = React.useContext(RowGone);
  const lose = claimable ? " It is approved and not yet claimed, so signing up with its address will no longer let her in." : "";
  return (
    <div className="flex flex-col items-start gap-2">
      <Button variant="danger-quiet" size="compact" disabled={busy} busy={remove.isPending} aria-label={`Remove ${name}’s application`}
        onClick={() => void askConfirm(`Remove ${name}’s application for good? Its answers, notes, logged actions and decision email history are deleted, and a decision email still waiting to be sent is cancelled; her account and membership don’t change.${lose} This can’t be undone.`, "Remove application", true)
          .then((yes) => { if (yes) remove.mutateAsync(id).then(() => gone(id), () => undefined); })}>
        Remove application
      </Button>
      <MutationError mutation={remove} />
    </div>
  );
}
