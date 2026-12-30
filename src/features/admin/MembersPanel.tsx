// /admin/members: every member profile and every imported member not signed up yet. Approve or decline directly, open
// her Details (neighborhood, tier, billing, logged actions, reviews, application), add notes, make review and Spotlight
// links; then the registered-by-2026 list.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { askConfirm } from "@/app/layout/confirm";
import { Card, MailTo } from "@/app/layout/app-ui";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { useNarrow } from "@/app/layout/narrow";
import { Refusal } from "@/app/refusal";
import { cn } from "@/index";
import { Button, Checkbox, Chip, CopyButton, Disclosure, DoneNote, Field, Input, LoadError, QueryGate, Select, Table, TextLink } from "@/ui";
import { useNeighborhoods } from "@/features/neighborhoods/queries";
import { pickerNames } from "@/features/neighborhoods/options";
import { COHORTS, PLANS as BILLING_PLANS, type Cohort, type PlanKey } from "@/features/billing/plans";
import { formatPrice } from "@/features/billing/price";
import { useSetMemberTier } from "@/features/lexicon/queries";
import { TIERS, type Tier } from "@/features/lexicon/prompts";
import { useSetAwardedBadge } from "@/features/badges/queries";
import { AWARDED, BADGES, type AwardedBadge } from "@/features/badges/rules";
import { ArticleLimitLift } from "@/features/articles/ArticleLimitLift";
import {
  memberReviewHistoryQuery, reviewLinkStatesQuery, spotlightLinkStatesQuery, useMintReviewLink, useRevokeReviewLink, type LinkState, type PastReview, type Purpose,
} from "@/features/member-links/queries";
import { reviewEntries } from "@/features/member-links/schema";
import {
  adminApplicationsQuery, adminImportedMembersQuery, adminLoggedActionsQuery, adminMembersQuery, adminNotesQuery, adminRegistered2026Query, adminStandingsQuery,
  decisionMailsQuery, type AdminApplication, type AdminMember, type AdminNote, type BillingStanding, type ImportedMember, type LoggedAction,
} from "./queries";
import {
  usePaymentAction, useRemoveImportedMember, useRemoveMember, useSetMemberNeighborhood, useSetMemberStatus, useSetStanding, type MemberReview, type StandingChange,
} from "./mutations";
import type { PaymentAction } from "./fns";
import { usePage } from "./use-page";
import { applicationOrigin, formatAnswers, formatDate, humanizeKey, matchesSearch, newestByUser, newsletterLabel } from "./format";
import { AnswerList, CsvButton, DecisionMails, Decisions, Empty, FilterSelect, LoggedActions, MailsError, MutationError, Notes, StatusChip, type Decide } from "./kit";
import { actionsFor, conMatches, conOfMember, constellationOptions, filterRow, KeptState, mailsFor, meta, notesFor, pad, part, reviewOptions, RowGone, shownOf, sideBySide, STATUS_FILTER, useKept, type Option, type PersonMails } from "./kit-shared";
import { useDecisions } from "./use-decisions";
import { useNarrowerThan } from "./use-room";

const TIER_LABELS: Record<Tier, string> = { guest: "Guest", member: "Member", business: "Business", nonprofit: "Nonprofit" };
const NOT_SIGNED_UP = "not_signed_up";
const DRAFT = "draft";
const MEMBER_FILTER: Option[] = [...STATUS_FILTER, { value: DRAFT, label: "Draft account" }, { value: NOT_SIGNED_UP, label: "Not signed up yet" }];
/** The plan in effect, so approved members only: a pending profile's stored tier is the default, not a plan she has. */
const PLAN_FILTER: Option[] = [{ value: "", label: "Any plan" }, ...TIERS.map((t) => ({ value: t, label: TIER_LABELS[t] }))];
const NO_HOOD = " none"; // names are saved trimmed, so this is never one
/** The card width the members table needs for its seven columns at their narrowest (measured: 927px). The admin page's
 *  reading width holds 936px at most, so the table shows on a wide window and stacked rows on anything narrower. */
const TABLE_ROOM = 928;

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
  const [plan, setPlan] = React.useState("");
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
  const memberCon = (m: { id: string; neighborhood: string | null }) => conOfMember(m.neighborhood, appFor.get(m.id)?.answers.area);
  // The neighborhoods members actually have, so the filter never offers an empty choice.
  const hoods = [...new Set(all.map((m) => m.neighborhood).filter((n): n is string => !!n))].sort((a, b) => a.localeCompare(b));
  const list = all.filter((m) => (!status || ("draft" in m && m.draft ? DRAFT : m.status) === status)
    && (!plan || (m.status === "approved" && m.tier === plan))
    && (!hood || (hood === NO_HOOD ? !m.neighborhood : m.neighborhood === hood))
    && conMatches(memberCon(m), con)
    && matchesSearch(query, [m.full_name, m.email, "applicationEmail" in m ? m.applicationEmail : null, m.business]));
  const page = usePage(list);
  // A removed member takes the button with her row: focus goes to the page.
  const land = useFocusLanding();
  const gone = () => land(() => document.getElementById("main"));
  const [room, narrow] = useNarrowerThan<HTMLDivElement>(TABLE_ROOM);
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
      <QueryGate query={members} what="members" rows={6}>
        <div ref={room} className={cn(pad, filterRow)}>
          <FilterSelect id="members-status" label="Status" value={status} options={MEMBER_FILTER} onChange={setStatus} />
          <FilterSelect id="members-plan" label="Plan" value={plan} options={PLAN_FILTER} onChange={setPlan} />
          <FilterSelect id="members-constellation" label="Constellation" value={con} onChange={setCon}
            options={constellationOptions(all.map(memberCon))} />
          <FilterSelect id="members-hood" label="Neighborhood" value={hood} onChange={setHood}
            options={[{ value: "", label: "Any neighborhood" }, ...hoods.map((n) => ({ value: n, label: n })), { value: NO_HOOD, label: "No neighborhood" }]} />
        </div>
        {imported.isError && <LoadError message="We couldn’t load members who haven’t signed up yet." error={imported.error} onRetry={() => imported.refetch()} />}
        {links.isError && <LoadError message="We couldn’t load review links right now." error={links.error} onRetry={() => links.refetch()} />}
        {spotlightLinks.isError && <LoadError message="We couldn’t load Spotlight links right now." error={spotlightLinks.error} onRetry={() => spotlightLinks.refetch()} />}
        {notes.isError && <LoadError message="We couldn’t load notes right now." error={notes.error} onRetry={() => notes.refetch()} />}
        {logged.isError && <LoadError message="We couldn’t load logged actions right now." error={logged.error} onRetry={() => logged.refetch()} />}
        <MailsError query={mails} />
        {apps.isError && <LoadError message="We couldn’t load applications right now." error={apps.error} onRetry={() => apps.refetch()} />}
        {reviews.isError && <LoadError message="We couldn’t load member reviews right now." error={reviews.error} onRetry={() => reviews.refetch()} />}
        <KeptState.Provider value={kept}><RowGone value={gone}>
        {list.length === 0 ? <Empty>{all.length ? "No members match." : "No member profiles yet."}</Empty> : narrow ? (
          <ul role="list" aria-label="Members">{rows}</ul>
        ) : (
          <Table label="Members" caption="Every member profile" columns={["Name", "Status", "Neighborhood", "Listed", "Catalogue", "Email", { head: "Actions", hidden: true }]}>
            {rows}
          </Table>
        )}
        </RowGone></KeptState.Provider>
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
    <tbody>
      <tr>
        <th scope="row" className="min-w-36">{name}</th>
        <td>{status}</td>
        <td>{neighborhood ?? "—"}</td>
        <td>{listed ? "Yes" : "No"}</td>
        <td className="twc-index whitespace-nowrap">{catalogueText(catalogue)}</td>
        <td className="min-w-44 break-all">{email}</td>
        <td>{actions}</td>
      </tr>
      {disclosures && <tr data-more><td colSpan={7}>{disclosures}</td></tr>}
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
  const gone = React.useContext(RowGone);
  return (
    <div className="mt-2 flex flex-col gap-2 max-sm:mt-0">
      <div>
        <Button variant="danger-quiet" size="compact" busy={remove.isPending} aria-label={`Remove ${name}’s imported record`}
          onClick={() => void askConfirm(`Remove ${name}’s imported record for good? It and the Spotlight answers and old-site applications imported with it are deleted, with any notes and logged actions on those applications, so signing up with this email is no longer decided by the import.${photo ? " The photo waiting for her goes too." : ""}`, "Remove record", true)
            .then((yes) => { if (yes) remove.mutateAsync(id).then(() => gone(id), () => undefined); })}>
          Remove
        </Button>
      </div>
      <MutationError mutation={remove} />
    </div>
  );
}

/** `app` is her newest application on file (her Details); `decideOn`, the newest open one, which a decision on her writes to. */
export function MemberRow({ narrow, member, link, spotlight, notes, actions, app, decideOn, decisions, reviews, mails }: {
  narrow: boolean; member: AdminMember; link: LinkState | null; spotlight: LinkState | null; notes: AdminNote[]; actions: LoggedAction[];
  app: AdminApplication | null; decideOn: AdminApplication | null; decisions: Decide<MemberReview>; reviews: PastReview[] | null; mails: PersonMails;
}) {
  const name = member.full_name || "Unnamed member";
  return (
    <MemberEntry
      narrow={narrow} name={name} status={member.draft ? <Chip>Draft account</Chip> : <StatusChip status={member.status} />} neighborhood={member.neighborhood ?? null}
      listed={member.directory_visible} catalogue={member.catalogue_number}
      email={<>
        {member.email ? <MailTo email={member.email} /> : "—"}
        {member.applicationEmail && <span className={cn("block", meta)}>Applied as <MailTo email={member.applicationEmail} /></span>}
      </>}
      actions={(
        // Stacked, her buttons share one wrapping line; a link still open takes its own, with its date and Revoke.
        <div className={narrow ? "flex flex-wrap items-center gap-2 *:max-w-full max-sm:[&_button]:px-3" : "flex flex-col items-start gap-2"}>
          {member.draft ? <p className={meta}>Private until its owner accepts it by signing in.</p> : <Decisions
            current={member.status}
            options={reviewOptions(member.status)}
            subject={name}
            pending={decisions.pending}
            declineTo={{ name: decideOn?.full_name ?? member.full_name, email: decideOn?.email ?? member.email ?? null, ...(member.status === "approved" && { memberId: member.id }) }}
            welcomeTo={decideOn?.email}
            onDecide={(status, was, sendDeclineEmail) => decisions.decide(name, { id: member.id, status, was, sendDeclineEmail })}
          />}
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

/** A picker with its own Save beside it: a slip on the list changes nothing until it is saved (ADM-14). */
function PickAndSave({ id, label, value, saved, busy, onChange, onSave, save, children }: {
  id: string; label: string; value: string; saved: string; busy: boolean; onChange: (value: string) => void; onSave: () => void; save: string; children: React.ReactNode;
}) {
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!busy) onSave(); }} className="flex flex-wrap items-end gap-2">
      <Field id={id} label={label} className="min-w-40 flex-[1_1_12rem]">
        <Select value={value} disabled={busy} onValueChange={onChange}>{children}</Select>
      </Field>
      <Button type="submit" variant="outline" size="compact" busy={busy} disabled={value === saved}>{save}</Button>
    </form>
  );
}

/**
 * CRM-060 in the row: her neighborhood (CRM-059 — an admin's correction changes the profile, never the answer she
 * gave), logged actions (CRM-057), her member reviews, handled ones included (audit A-29), and her newest
 * application's answers, without leaving the card.
 */
export function MemberDetails({ member, name, app, actions, reviews }: {
  member: AdminMember; name: string; app: AdminApplication | null; actions: LoggedAction[]; reviews: PastReview[] | null;
}) {
  const save = useSetMemberNeighborhood();
  const { data: hoodList = [] } = useNeighborhoods();
  const [hood, setHood] = React.useState(member.neighborhood ?? "");
  // The picker follows the stored value: a change saved elsewhere shows here instead of an old copy that Save would put back.
  React.useEffect(() => { setHood(member.neighborhood ?? ""); }, [member.neighborhood]);
  const answers = app ? formatAnswers(app.answers) : [];
  return (
    <Disclosure label="Details">
      <ul aria-label={`Summary for ${name}`} className={cn(part, "flex flex-wrap gap-2")}>
        <li><Chip>{newsletterLabel(member.newsletter)}</Chip></li>
        <li><Chip>{member.applications === 1 ? "1 application" : `${member.applications} applications`}</Chip></li>
        <li><Chip>{member.member_since ? `Member since ${formatDate(member.member_since)}` : "Not a member yet"}</Chip></li>
      </ul>
      <div className={cn(part, "flex flex-col gap-2")}>
        <PickAndSave id={`hood-${member.id}`} label={`Neighborhood for ${name}`} value={hood} saved={member.neighborhood ?? ""} busy={save.isPending}
          onChange={(next) => { save.reset(); setHood(next); }} onSave={() => save.mutate({ id: member.id, neighborhood: hood || null })} save="Save">
          <option value="">No neighborhood</option>
          {pickerNames(hoodList, member.neighborhood ?? []).map((n) => <option key={n} value={n}>{n}</option>)}
        </PickAndSave>
        <DoneNote show={save.isSuccess}>Saved</DoneNote>
        <MutationError mutation={save} />
      </div>
      <p className={cn(meta, part)}>
        {member.avatar_path ? "Has a photo. " : member.waiting_photos.length ? "A photo is waiting for her. " : "No photo yet. "}<TextLink to="/admin/$section" params={{ section: "photos" }} className="twc-hit">Photos</TextLink>
      </p>
      <MemberTier member={member} name={name} />
      <MemberStanding id={member.id} name={name} />
      {!member.admin && member.status === "approved" && <ArticleLimitLift memberId={member.id} name={name} className={part} />}
      <div className={part}>
        <LoggedActions subject={{ memberId: member.id }} name={name} actions={actions} />
      </div>
      <PastReviews name={name} reviews={reviews} />
      <p className={cn(meta, part)}>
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
    <div className={cn(part, "flex flex-col gap-3")}>
      <PickAndSave id={id} label={`Tier for ${name}`} value={tier} saved={member.tier} busy={save.isPending}
        onChange={(next) => { save.reset(); setTier(next as Tier); }} onSave={() => set({ tier })} save="Save tier">
        {TIERS.map((t) => <option key={t} value={t}>{TIER_LABELS[t]}</option>)}
      </PickAndSave>
      {/* Each tick saves on its own, as it is ticked (ADM-14). */}
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <Checkbox compact label="Founding member" checked={member.founding} disabled={save.isPending} onChange={(e) => set({ founding: e.currentTarget.checked })} />
        <Checkbox compact label="Ambassador" checked={member.ambassador} disabled={save.isPending} onChange={(e) => set({ ambassador: e.currentTarget.checked })} />
      </div>
      <DoneNote show={save.isSuccess}>Saved</DoneNote>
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
      <legend className={cn(meta, "mb-1")}>Badges awarded to {name}</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {AWARDED.map((badge) => (
          <Checkbox key={badge} compact title={BADGES[badge].rule} label={BADGES[badge].label}
            checked={awarded.includes(badge)} disabled={save.isPending}
            onChange={(e) => { save.reset(); save.mutate({ id, badge, awarded: e.currentTarget.checked }); }} />
        ))}
      </div>
      <MutationError mutation={save} />
    </fieldset>
  );
}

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
  // Which of her three changes is on its way, so that one shows the work.
  const [doing, setDoing] = React.useState<"source" | "verified" | "cohort" | null>(null);
  if (!s) return standings.isError ? <LoadError message="We couldn’t load her billing standing right now." error={standings.error} onRetry={() => standings.refetch()} /> : null;
  const picked = cohort ?? s.cohort ?? "";
  const change = (what: typeof doing, c: StandingChange) => { save.reset();
    setDoing(what);
    // Refused because another admin changed it first (409): her pick goes, so the picker shows what is stored now.
    save.mutate(c, { onSuccess: () => setCohort(null), onError: (error) => { if (error instanceof Refusal && error.status === 409) setCohort(null); } });
  };
  const busy = (what: typeof doing) => save.isPending && doing === what;
  if (!s.confirmed) {
    return (
      <section aria-label={`Billing standing for ${name}`} className={part}>
        <p className={meta}>Her account isn’t confirmed yet, so her tier source, cohort and nonprofit status can’t be set.</p>
      </section>
    );
  }
  return (
    <section aria-label={`Billing standing for ${name}`} className={cn(part, "flex flex-col gap-3")}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <p>Tier set by: <b>{s.tierSource === "admin" ? "an admin" : "her payment"}</b>{s.syncPending && " · a sync from Stripe is queued; her tier changes when it lands"}</p>
        {s.price && <p>Subscription: <b>{formatPrice(s.price)}</b> · {s.price.status.replace("_", " ")}</p>}
        <Button variant="outline" size="compact" busy={busy("source")} disabled={save.isPending && !busy("source")}
          onClick={() => {
            if (s.tierSource === "payment") return change("source", { id, source: "admin" });
            void askConfirm(`Hand ${name}’s tier back to payment? It then follows her subscription; with no live subscription she becomes a Guest.`, "Hand back")
              .then((yes) => { if (yes) change("source", { id, source: "payment" }); });
          }}>
          {s.tierSource === "admin" ? "Hand tier back to payment" : "Set tier by admin"}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <p>Nonprofit status: <b>{s.nonprofitVerifiedAt ? `verified ${formatDate(s.nonprofitVerifiedAt)}` : "not verified"}</b></p>
        <Button variant="outline" size="compact" busy={busy("verified")} disabled={save.isPending && !busy("verified")}
          onClick={() => change("verified", { id, verified: !s.nonprofitVerifiedAt })}>
          {s.nonprofitVerifiedAt ? "Clear verification" : "Mark nonprofit verified"}
        </Button>
      </div>
      <div className="flex flex-col gap-2">
        <PickAndSave id={cohortId} label={`Founding cohort for ${name}`} value={picked} saved={s.cohort ?? ""} busy={busy("cohort")}
          onChange={(next) => { save.reset(); setCohort(next); }} onSave={() => change("cohort", { id, cohort: picked || null, was: s.cohort })} save="Save cohort">
          <option value="">No cohort</option>
          {COHORTS.map((c) => <option key={c} value={c}>{COHORT_LABELS[c]}</option>)}
        </PickAndSave>
        <p className={meta}>{registeredText(s.registeredBy2026)}</p>
      </div>
      <DoneNote show={save.isSuccess}>Saved</DoneNote>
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
  // A refund or a cancel takes its button with it: focus goes to the line that says where her subscription stands.
  const land = useFocusLanding();
  const standingId = `standing-${id}`;
  const [attended, setAttended] = React.useState(false);
  const sub = s.subscription;
  const run = (action: PaymentAction, question: string, label: string, danger = false) => {
    void askConfirm(question, label, danger).then((yes) => {
      if (!yes) return;
      act.reset();
      land(() => document.getElementById(standingId));
      act.mutate(action, { onSuccess: () => setAttended(false) });
    });
  };
  const busy = (action: PaymentAction["action"]) => act.isPending && act.variables?.action === action;
  const back = (to: string) => (to === "payment" ? "her tier follows her payment again" : `she goes back to ${TIER_NAMES[to] ?? to}`);
  return (
    <section aria-label={`Payments for ${name}`} className="flex flex-col gap-3 border-t border-app-rule pt-3 text-sm">
      <p id={standingId} tabIndex={-1} className="outline-none">
        Subscription: <b>{sub ? `${planLabel(sub.plan)}, ${SUB_STATUS[sub.status] ?? sub.status}` : "none live"}</b>
        {sub?.paidAt != null && sub.paidCents != null && ` · paid ${dollars(sub.paidCents)} on ${onDay(sub.paidAt)}`}
        {sub?.cancelAt != null ? ` · ends ${onDay(sub.cancelAt)}` : sub?.periodEnd != null && sub.status !== "incomplete" && ` · renews ${onDay(sub.periodEnd)}`}
      </p>
      {s.ended && <p className={meta}>Her {dollars(s.ended.cents)}, paid on {onDay(s.ended.paidAt)}, wasn’t refunded here. If she should have it back, refund it in Stripe’s dashboard; the 14 days end {onDay(s.ended.until)}.</p>}
      {sub?.refundPending && <p className={meta}>A refund is under way; her subscription ends once it has gone through.</p>}
      {sub?.refundFailed && <p className={meta}>The last refund didn’t go through, and her subscription goes on. {sub.refundableUntil != null ? "Look at the payment in Stripe’s dashboard, then try again." : "Its 14 days are over, so if she should have it back, refund it in Stripe’s dashboard."}</p>}
      {sub?.refundMade && <p className={meta}>The money has gone back to her, but Stripe didn’t end her subscription. {sub.refundableUntil != null ? "Refund again to end it (nothing is refunded twice), or end it" : "End it"} in Stripe’s dashboard.</p>}
      {sub?.cancelPending && <p className={meta}>Her subscription is being cancelled now.</p>}
      {sub?.refundableUntil != null && sub.paidCents != null && (
        <div className="flex flex-col gap-2">
          <Checkbox compact checked={attended} disabled={act.isPending} onChange={(e) => setAttended(e.currentTarget.checked)}
            label="She has attended an included event since paying: refund her anyway, as an exception (it is logged)" />
          <div>
            <Button variant="outline" size="compact" busy={busy("refund")} disabled={act.isPending && !busy("refund")}
              onClick={() => run({ action: "refund", id, confirm: true, attended },
                `Refund ${name}’s ${dollars(sub.paidCents!)} and end her subscription now? Her yearly payment is refunded in full, less anything Stripe’s dashboard already gave back, and she becomes a Guest unless an admin sets her tier.${sub.upgradedSince ? " What she paid since to move to Business isn’t refunded." : ""}`, "Refund")}>
              Refund {dollars(sub.paidCents)} · until {onDay(sub.refundableUntil)}
            </Button>
          </div>
        </div>
      )}
      {sub && !sub.cancelPending && !sub.refundPending && (
        <div>
          <Button variant="danger" size="compact" busy={busy("cancel-now")} disabled={act.isPending && !busy("cancel-now")}
            onClick={() => run({ action: "cancel-now", id, confirm: true },
              `Cancel ${name}’s subscription now for breaking the Code of Conduct? It ends today with no refund. Her membership stays as it is until you decide on it.`, "Cancel now", true)}>
            Cancel now (Code of Conduct)
          </Button>
        </div>
      )}
      {s.trial ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p>Business trial month until <b>{formatDate(s.trial.until)}</b>; then {back(s.trial.returnTo)}.</p>
          <Button variant="outline" size="compact" busy={busy("end-trial")} disabled={act.isPending && !busy("end-trial")}
            onClick={() => run({ action: "end-trial", id }, `End ${name}’s Business trial month now? Then ${back(s.trial!.returnTo)}.`, "End trial")}>
            End trial now
          </Button>
        </div>
      ) : s.tier !== "business" && (
        <div>
          <Button variant="outline" size="compact" busy={busy("trial")} disabled={act.isPending && !busy("trial")}
            onClick={() => run({ action: "trial", id, confirm: true },
              `Give ${name} a free month of Business? She has Business from today for one month, with no charge; then ${back(s.tierSource === "payment" ? "payment" : s.tier)}.`, "Give the month")}>
            Give a free month of Business
          </Button>
        </div>
      )}
      <DoneNote show={act.isSuccess}>Done</DoneNote>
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
  const addButton = (r: (typeof rows)[number]) => {
    const mine = save.isPending && save.variables && "cohort" in save.variables && save.variables.id === r.id;
    return !r.cohort && (
      <Button variant="outline" size="compact" busy={!!mine} disabled={save.isPending && !mine}
        onClick={() => { save.reset(); save.mutate({ id: r.id, cohort: "registered_2026", was: null }); }}>
        Add to registered by 2026<span className="sr-only">: {r.name}</span>
      </Button>
    );
  };
  return (
    <Card id="registered-2026" title="Registered by 31 December 2026"
      subtitle={list.data ? `${rows.length} approved member${rows.length === 1 ? "" : "s"} with an account or application from before 1 January 2027` : "Approved members who registered in 2026"}>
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
          <Table label="Registered by 2026" caption="Approved members who registered before 1 January 2027" minWidth="44rem" columns={["Name", "Registered", "Cohort", { head: "Actions", hidden: true }]}>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <th scope="row">{r.name || "Unnamed member"}</th>
                <td>{registeredText(r)}</td>
                <td>{r.cohort ? COHORT_LABELS[r.cohort] : "None"}</td>
                <td>{addButton(r)}</td>
              </tr>
            ))}</tbody>
          </Table>
        )}
        {narrow && page.more}
      </QueryGate>
    </Card>
  );
}

/** Removing her for good (audit A-28): confirmed, then everything the club keeps about her goes, as when she deletes her own account. */
function RemoveMember({ id, name }: { id: string; name: string }) {
  const remove = useRemoveMember();
  const gone = React.useContext(RowGone);
  const s = useQuery(adminStandingsQuery).data?.[id];
  const paid = s?.payments && s.subscription
    ? ` Her paid membership ends now, with no refund${s.subscription.refundableUntil != null ? " (to give her payment back, use Refund first)" : ""}.` : "";
  const bought = [
    s?.bought?.tickets && `${s.bought.tickets === 1 ? "an event ticket" : `${s.bought.tickets} event tickets`} (${dollars(s.bought.ticketCents)})`,
    s?.bought?.headshotCents && `a headshot session (${dollars(s.bought.headshotCents)})`,
  ].filter(Boolean).join(" and ");
  const kept = bought ? ` She has also paid for ${bought}. Removing her refunds nothing, and her name leaves the payment: if ${s?.bought?.tickets ? "an event is still to come, or " : ""}she should have money back, refund it first.` : "";
  return (
    <div className={cn(part, "flex flex-col gap-2")}>
      <div>
        <Button variant="danger" size="compact" busy={remove.isPending}
          onClick={() => void askConfirm(`Remove ${name} for good? Her account, profile, applications, notes, messages and form answers are deleted, she is signed out, her upcoming RSVPs become “can’t go” and she is taken off the newsletter.${paid}${kept} This can’t be undone.`, "Remove member", true)
            .then((yes) => { if (yes) remove.mutateAsync(id).then(() => gone(id), () => undefined); })}>
          Remove member
        </Button>
      </div>
      <MutationError mutation={remove} />
    </div>
  );
}

/** Her reviews, waiting and handled: what she answered, the permissions she gave included, stays on her record (audit A-29). */
function PastReviews({ name, reviews }: { name: string; reviews: PastReview[] | null }) {
  return (
    <section aria-label={`Member reviews from ${name}`} className={cn(part, "flex flex-col gap-2")}>
      <h3 className={meta}>Member reviews</h3>
      {/* null until the history has loaded: "none" is said only once it is known (a failed load has its own error above). */}
      {reviews === null ? null : reviews.length === 0 ? <p className={meta}>No review answered yet.</p> : (
        <ul className="flex flex-col gap-2">
          {reviews.map((r) => (
            <li key={r.id}>
              <Disclosure label={`Sent ${formatDate(r.created_at)} · ${r.status === "done" ? `Handled${r.handled_at ? ` ${formatDate(r.handled_at)}` : ""}` : "Waiting"}`}>
                <AnswerList entries={reviewEntries(r.answers)} />
              </Disclosure>
            </li>
          ))}
        </ul>
      )}
    </section>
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
export function ReviewLink({ narrow, memberId, name, link, purpose = "review" }: { narrow: boolean; memberId: string; name: string; link: LinkState | null; purpose?: Purpose }) {
  const mint = useMintReviewLink(purpose);
  const revoke = useRevokeReviewLink(purpose);
  const words = LINK_WORDS[purpose];
  // Revoke goes with the link: focus moves to the button that makes another (MEM-1).
  const land = useFocusLanding();
  const buttons = React.useRef<HTMLDivElement>(null);
  const inputId = `${purpose}-link-${memberId}`;
  // Shown once: kept by member and purpose, so a row drawn again (a resize across 78rem) still shows it.
  const [kept, setShown] = useKept<typeof mint.data | null>(inputId, null);
  // Only while it is still her live link: one revoked or replaced since (Eve, another tab) is never offered again.
  const shown = kept && (kept === mint.data || (link?.state === "active" && link.expires_at === kept.expires_at)) ? kept : null;
  // Its name starts with the words it shows, so a voice command naming the button finds it (WCAG 2.5.3).
  const makeWords = link?.state === "active" ? words.again : words.make;
  // In a stacked row a lone Make button joins the line of her other buttons, and what came of an old link goes under them.
  const alone = narrow && link?.state !== "active" && !shown && !mint.isError && !revoke.isError;
  return (
    <div className={alone ? "contents" : cn("flex flex-col gap-2", narrow ? "basis-full" : "border-t border-app-rule pt-2")}>
      {link && <p className={cn(meta, alone && "order-last basis-full")}>{LINK_STATE[link.state](link, words.kind)}</p>}
      <div ref={buttons} className="flex flex-wrap gap-2.5">
        <Button variant="outline" size="compact" aria-label={`${makeWords} for ${name}`} busy={mint.isPending} disabled={revoke.isPending}
          onClick={() => { setShown(null); revoke.reset(); void mint.mutateAsync(memberId).then(setShown, () => undefined); }}>
          {makeWords}
        </Button>
        {link?.state === "active" && (
          <Button variant="outline" size="compact" aria-label={`Revoke the ${words.revoke} for ${name}`} busy={revoke.isPending} disabled={mint.isPending}
            onClick={() => { mint.reset(); setShown(null); land(() => buttons.current?.querySelector("button")); revoke.mutate(memberId); }}>
            Revoke
          </Button>
        )}
      </div>
      <MutationError mutation={mint} />
      <MutationError mutation={revoke} />
      {shown && (
        <Field id={inputId} label={`Shown once — copy it into your own message to ${name}. Opens one time, until ${formatDate(shown.expires_at)}.`}>
          {(control) => (
            <div className="flex gap-2">
              <Input {...control} readOnly value={shown.url} className="min-w-0 flex-1" onFocus={(e) => e.currentTarget.select()} />
              <CopyButton key={shown.url} value={shown.url}>Copy</CopyButton>
            </div>
          )}
        </Field>
      )}
    </div>
  );
}
