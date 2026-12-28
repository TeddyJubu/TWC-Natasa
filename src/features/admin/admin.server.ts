// Server-only: /admin. Every function starts with requireAdmin (the old is_admin() policies).
import type { Ctx } from "@/server/context.server";
import { welcomeEmailPaused } from "@/server/config";
import { tx, type DB } from "@/server/db";
import { AccessError, hasAdminRole, requireAdmin } from "@/server/guard";
import { logAudit } from "@/server/audit-log";
import { conName } from "@/features/directory/constellations";
import { conOf } from "@/features/directory/people";
import { checkImage, removeMedia, writeMedia } from "@/server/media";
import { bad, isObject, oneOf, str, type Json } from "@/server/validate";
import { HttpError, checkSize, fileBytes, readForm, respond } from "@/server/request";
import { confirmable, paymentKept } from "@/features/headshot/headshot.server";
import { toProfile, type MembershipStatus, type Profile } from "@/features/members/members.server";
import type { InboxKind } from "@/features/contact/inbox-kinds";
import type { Booking } from "@/features/events/events.server";
import { neighborhoodRows, type NeighborhoodRow } from "@/features/neighborhoods/neighborhoods.server";
import { mediaUrl } from "@/server/media";
import {
  attachEmails, duplicatesOf, isCalendarDate, LOGGED_ACTION_KINDS, sortApplications, toCsv, validateNeighborhood,
  type ActionKind, type Duplicate, type LoggedActionKind,
} from "./format";
import { queueApprovalEmail, type ApprovalEmailResult } from "./approval-email.server";
import { retireContradicted } from "./mail-topics";
import { draftIds, isDraft } from "@/features/members/draft-accounts";
import { prefillProfileFromApplication } from "@/features/members/prefill-from-application";
import { accountFor, claimForAccount } from "@/features/members/claim";
import { isAppliedPlan, planName } from "@/features/membership/plans";
import { savedCards } from "@/features/billing/setup.server";
import { approvalOffer } from "@/features/billing/price.server";
import { waitingForTerms } from "@/features/billing/reconfirm.server";
import { paymentsEnabled } from "@/server/stripe.server";
import { gmailOn } from "@/server/gmail";
import { billingDecision } from "@/features/billing/start.server";
import { APPROVED_SUBJECT, startRuns } from "@/features/automations/engine.server";
import { awardedByMember } from "@/features/badges/badges.server";
import type { AwardedBadge } from "@/features/badges/rules";
import { tellHeadshotDecided } from "@/features/notifications/tell.server";


export type AdminApplication = {
  id: string; user_id: string | null; email: string; full_name: string; neighborhood: string; answers: { [key: string]: Json };
  status: MembershipStatus; created_at: string; reviewed_at: string | null; reviewed_by: string | null;
  /** Closed as a duplicate (0028): still `pending`, out of the list that waits on a decision, and takes none. */
  closed_as: "duplicate" | null; closed_at: string | null; closed_by: string | null;
  /** The portrait waiting on it for her account (0080). */
  photo_path: string | null;
  /** A portrait for her waits here (/admin/photos): approved, with no account or imported record under its address, or one is waiting already. One per address. */
  awaits_account: boolean;
  /** CRM-072/073: set on a pending application that isn't closed (see duplicatesOf). */
  duplicate: Duplicate | null;
  /**
   * Membership payments (slice B3): a paid plan's card, saved at step 5 or not; null while payments are off or for no
   * plan. `reconfirm`: saved, and her start waits for her to confirm the price she now qualifies for (reconfirm.server).
   */
  card: "saved" | "reconfirm" | "none" | null;
  /** What approving her starts, where a saved card isn't charged its list price then ("Free until January 1, 2028, then $85 a year"). */
  card_offer?: string;
  /** Not linked, but her address already has an account (she applied signed out). */
  has_account?: true;
  /** Her address has a draft account she hasn't accepted yet (draft-accounts.ts). */
  has_draft?: true;
};
/**
 * `email`: her account's address, the one she signs in with (audit A-27); `applicationEmail`: her newest linked
 * application's, only when it is another address; `newsletter`: the `newsletter_subscribers` row for her account (else
 * application) email, null when she isn't on it; `applications`: how many applications are linked to her account or
 * sent from her account email (CRM-038).
 */
export type AdminMember = Profile & {
  email: string | null; applicationEmail: string | null; newsletter: { consent: 0 | 1 | null } | null; applications: number;
  /** She holds the admin role, so she can't be removed until it is taken away. */
  admin: boolean;
  /** An account the club made for her that she hasn't accepted yet (draft-accounts.ts): nothing to decide on, and never listed. */
  draft?: true;
  /** The badges an admin has awarded her (Collaborator, Host, Wellness Champion; SYE-87). */
  awarded: AwardedBadge[];
  /** Portraits an admin put on her imported record or application (its id) before she had this account, until she says whether they are her (0074, 0080). */
  waiting_photos: ({ imported: string; path: string } | { application: string; path: string })[];
};
/** An old-site member (legacy_members, 0004) with no account here yet: read-only until she signs up. */
/** `avatar_path`: the portrait waiting for her account (0074), named as a member's own is. */
export type ImportedMember = { id: string; email: string; full_name: string; business: string; neighborhood: string | null; member_since: string | null; avatar_path: string | null };
export type AdminNeighborhood = NeighborhoodRow & { logoUrl: string | null };
/** A request with its payment's state (SYE-86): null when it has none. */
export type AdminBooking = Booking & { payment_status: string | null; payment_cents: number | null; /** Already given back, in Stripe’s dashboard. */ payment_refunded_cents: number | null };
/** Someone who saved a seat: admin-only (the email especially). */
const STATUSES = ["pending", "approved", "declined"] as const;

/** The 404 for a write whose id matches no row: without it the write would report success and change nothing. */
export const noSuch = (what: string) => new AccessError(`We couldn’t find that ${what}. It may have been removed; reload the page.`, 404);

/** The Applications card's "Possible duplicate" flags; closeAsDuplicate closes exactly what they flag. */
function flagDuplicates<A extends Parameters<typeof duplicatesOf>[0][number]>(db: Ctx["db"], rows: A[]) {
  // Approved members by account, plus imported members who haven't signed up yet (legacy_members, 0004).
  const memberEmails = new Set((db.prepare(
    `select lower(u.email) as email from profiles p join "user" u on u.id = p.id where p.status = 'approved'
     union select email from legacy_members where user_id is null`,
  ).all() as { email: string }[]).map((r) => r.email));
  const memberIds = new Set((db.prepare("select id from profiles where status = 'approved'").all() as { id: string }[]).map((r) => r.id));
  return duplicatesOf(rows, memberEmails, memberIds);
}

export function adminApplications({ db, actor }: Ctx): AdminApplication[] {
  requireAdmin(db, actor);
  const rows = db.prepare("select * from applications").all() as (Omit<AdminApplication, "answers" | "duplicate" | "card" | "card_offer" | "has_account" | "has_draft" | "awaits_account"> & { answers: string; idempotency_key?: string | null })[];
  const duplicates = flagDuplicates(db, rows);
  const saved = paymentsEnabled() ? savedCards(db) : null;
  const waiting = saved ? waitingForTerms(db) : null;
  const addresses = (sql: string) => new Set((db.prepare(sql).all() as { email: string }[]).map((r) => r.email));
  const accounts = addresses(`select lower(trim(email)) as email from "user"`);
  const draft = draftIds(db);
  const drafts = new Set((db.prepare(`select id, lower(trim(email)) as email from "user"`).all() as { id: string; email: string }[]).filter((u) => draft.has(u.id)).map((u) => u.email));
  const imported = addresses("select lower(trim(email)) as email from legacy_members");
  const address = (row: { email: string }) => row.email.trim().toLowerCase();
  // One application per address: the one her photo already waits on, else the newest.
  const awaiting = new Map<string, string>();
  for (const row of rows.filter((r) => !r.user_id && !accounts.has(address(r)) && (r.photo_path || (r.status === "approved" && !imported.has(address(r)))))
    .sort((a, b) => Number(!b.photo_path) - Number(!a.photo_path) || a.created_at.localeCompare(b.created_at))) awaiting.set(address(row), row.id);
  // The applicant's idempotency key (0033) is hers to replay a send with; it never leaves the server.
  return sortApplications(rows.map(({ idempotency_key: _key, ...row }) => {
    const answers = JSON.parse(row.answers) as { [key: string]: Json };
    const card = saved && isAppliedPlan(answers.plan) ? (waiting?.has(row.id) ? "reconfirm" : saved.has(row.id) ? "saved" : "none") : null;
    const offer = card === "saved" && row.status !== "approved" ? approvalOffer(db, row.id) : null;
    return { ...row, answers, duplicate: duplicates.get(row.id) ?? null, card, ...(offer ? { card_offer: offer } : {}), ...(!row.user_id && accounts.has(address(row)) ? drafts.has(address(row)) ? { has_draft: true as const } : { has_account: true as const } : {}), awaits_account: awaiting.get(address(row)) === row.id };
  }));
}

/** Every profile, with her account's email (and her linked application's when it differs) and her summary. Sorted by name. */
export function adminMembers({ db, actor }: Ctx): AdminMember[] {
  requireAdmin(db, actor);
  const profiles = (db.prepare("select * from profiles").all() as Parameters<typeof toProfile>[0][]).map(toProfile);
  const emails = db.prepare("select user_id, email from applications order by created_at desc").all() as { user_id: string | null; email: string }[];
  const accounts = new Map((db.prepare(`select id, email from "user"`).all() as { id: string; email: string }[]).map((u) => [u.id, u.email]));
  const newsletter = new Map((db.prepare("select email, consent from newsletter_subscribers").all() as { email: string; consent: 0 | 1 | null }[])
    .map((n) => [n.email, { consent: n.consent }]));
  const admins = new Set((db.prepare("select user_id from user_roles where role = 'admin'").all() as { user_id: string }[]).map((r) => r.user_id));
  const awarded = awardedByMember(db);
  const drafts = draftIds(db);
  // As she will be asked about them once her address is confirmed: by the account the row is linked to, else its address.
  const photos = db.prepare(`select 'imported' as kind, legacy_id as id, photo_path as path, user_id, lower(trim(email)) as email from legacy_members where photo_path is not null
    union all select 'application', id, photo_path, user_id, lower(trim(email)) from applications where photo_path is not null order by kind desc, id`)
    .all() as { kind: "imported" | "application"; id: string; path: string; user_id: string | null; email: string }[];
  return attachEmails(profiles, emails).map(({ email: applied, ...m }) => {
    const signsInWith = accounts.get(m.id);
    const account = signsInWith?.toLowerCase();
    // ponytail: one pass over every application per member (~250 × ~130); index by email if the lists grow.
    const applications = emails.filter((a) => a.user_id === m.id || (account !== undefined && a.email.toLowerCase() === account)).length;
    const applicationEmail = applied && applied.toLowerCase() !== account ? applied : null;
    return {
      ...m, email: signsInWith ?? applied, applicationEmail: signsInWith ? applicationEmail : null,
      newsletter: newsletter.get(account ?? "") ?? newsletter.get(applied?.toLowerCase() ?? "") ?? null, applications, admin: admins.has(m.id), ...(drafts.has(m.id) ? { draft: true as const } : {}),
      awarded: awarded[m.id] ?? [],
      waiting_photos: photos.filter((p) => (p.user_id ? p.user_id === m.id : p.email === account)).map(({ kind, id, path }) => (kind === "imported" ? { imported: id, path } : { application: id, path })),
    };
  }).sort((a, b) => a.full_name.localeCompare(b.full_name));
}

/** Unclaimed imports, minus any email that already has an account (unverified ones too): those are in adminMembers. */
export function adminImportedMembers({ db, actor }: Ctx): ImportedMember[] {
  requireAdmin(db, actor);
  return db.prepare(
    `select l.legacy_id as id, l.email, l.full_name, l.business, l.member_since, l.photo_path as avatar_path,
       nullif(trim(json_extract(l.data, '$.neighborhood_city')), '') as neighborhood
     from legacy_members l
     where l.user_id is null and not exists (select 1 from "user" u where lower(u.email) = l.email)
     order by l.full_name`,
  ).all() as ImportedMember[];
}

/** All neighborhoods, inactive ones included. A per-fetch ?v= stops the browser reusing a replaced logo. */
export function adminNeighborhoods(c: Ctx): AdminNeighborhood[] {
  requireAdmin(c.db, c.actor);
  const version = Date.now();
  return neighborhoodRows(c).map((row) => ({ ...row, logoUrl: row.logo_path ? `${mediaUrl("neighborhood-logos", row.logo_path)}?v=${version}` : null }));
}

/** What waits on an admin, by section: the sidebar's badges, counted here instead of from four whole lists (audit A-44). */
/** `mail`: admin Mail (Nataša's Gmail) is set up: the Inbox area's Mail tab and Reply by email show only then.
 *  `welcomePaused`: approving sends no welcome email for now (welcomeEmailPaused), so Approve's question says so. */
export type AdminCounts = { inbox: number; applications: number; reviews: number; bookings: number; zoom: number; mail: boolean; welcomePaused: boolean };

/** The same rules as the lists' filters: a new message, a pending application not closed as a duplicate (`isWaiting`),
 *  a new member review, a requested booking, a request to host a Zoom. */
export function adminCounts({ db, actor }: Ctx): AdminCounts {
  requireAdmin(db, actor);
  const counts = db.prepare(`select
    (select count(*) from inbox_messages where status = 'new') as inbox,
    (select count(*) from applications where status = 'pending' and closed_as is null) as applications,
    (select count(*) from member_reviews r join profiles p on p.id = r.member_id where r.status = 'new') as reviews,
    (select count(*) from headshot_bookings where status = 'requested') as bookings,
    (select count(*) from zoom_hosts where status = 'requested') as zoom`).get() as Omit<AdminCounts, "mail" | "welcomePaused">;
  return { ...counts, mail: gmailOn(), welcomePaused: welcomeEmailPaused() };
}

export function adminBookings({ db, actor }: Ctx): AdminBooking[] {
  requireAdmin(db, actor);
  return db.prepare(`select b.*, t.status as payment_status, t.cents as payment_cents, t.refunded_cents as payment_refunded_cents from headshot_bookings b
    left join event_tickets t on t.id = b.payment_id order by b.preferred_date`).all() as AdminBooking[];
}

/** Appends to admin_actions (0007) inside the caller's transaction, so a change and its record land together. */
function logAction(db: Ctx["db"], actorId: string, action: ActionKind, subject: { application_id: string } | { member_id: string }, detail = ""): void {
  db.prepare("insert into admin_actions (actor_id, action, application_id, member_id, detail) values (?, ?, ?, ?, ?)")
    .run(actorId, action, "application_id" in subject ? subject.application_id : null, "member_id" in subject ? subject.member_id : null, detail);
}

/** The 409 for a decision on a draft account: its owner alone switches it on. */
export const STILL_A_DRAFT = "This account is still a draft. It becomes active when its owner accepts it; until then you can only remove it.";

/** The 409 for approving an application that comes from someone who is already an approved member. */
export const ALREADY_A_MEMBER = "She is already an approved member, so this application can’t be approved: it would send her a second welcome email. No decision was recorded.";
/** The 409 for declining an application whose account is an approved member's. */
/** The 409 for any decision on an application that is closed as a duplicate. */
export const CLOSED_APPLICATION = "This application is closed as a duplicate, so it takes no decision. Reopen it first. No decision was recorded.";
/** The 409s for closing an application that isn't pending, or that nothing else on file duplicates. */
export const ONLY_PENDING_CLOSES = "Only a pending application can be closed as a duplicate. Nothing was changed.";
export const NOT_A_DUPLICATE = "No other application and no member has this email, so this application isn’t a duplicate. Nothing was changed.";
export const DECLINE_THE_MEMBER = "She is an approved member, and declining an application never ends a membership. No decision was recorded. To end her membership, decline her in All members.";

/** The code of the 409 for a decision made on a status that has moved on. */
export const DECIDED_MEANWHILE = "DECIDED_MEANWHILE";
/**
 * Refuses a decision made on something that has moved on: `was` is the status the admin was looking at, and if it is
 * not the one on file, someone has decided since, so hers would undo work she hasn't seen (and email the person twice,
 * with two answers). It names who did, `by`, when an admin did: a sign-up's claim decides too, and is nobody. A caller
 * with no page in front of it leaves `was` out, and decides on what is on file.
 */
function refuseIfDecided(db: DB, me: string, what: "application" | "membership", was: unknown, on: string, by: string | null | undefined): void {
  if (was === undefined || oneOf(was, STATUSES, "was") === on) return;
  const now = oneOf(on, STATUSES, "status");
  const did = { approved: `already approved this ${what}`, declined: `already declined this ${what}`, pending: `put this ${what} back to pending` }[now];
  const name = by && (db.prepare("select full_name from profiles where id = ?").get(by) as { full_name: string | null } | undefined)?.full_name?.trim();
  const said = by === me ? `You have ${did}` : name ? `${name} has ${did}` : `This ${what} is now ${now}`;
  throw new AccessError(`${said}, so this decision wasn’t saved.`, 409, DECIDED_MEANWHILE);
}

/**
 * Reviews an application (404 for an id that matches none): its status, this admin as reviewed_by (only a real
 * change writes it), and the linked profile. A decision never moves an approved profile (audit A-07): the profile takes it only while pending or
 * declined, and the two decisions that used to reach a member are refused and change nothing — declining an
 * application linked to an approved member (it ended her membership), and approving one that comes from an approved
 * member, by its account or its email (it sent a second welcome). Undo-decline (back to pending) of such an
 * application is allowed and leaves her approved. Ending a membership is setMemberStatus.
 * A decision made on a status that has moved on since the admin's page read it (`was`) is refused before any of that.
 * Approving is allowed for an admin whose profile her role approved: that is the decision her plan waits for.
 * An application with no account whose address is a verified account's is linked to it first (claimForAccount), so
 * approving it approves her, and the two refusals hold for an application she sent signed out.
 * Approving also prefills blank profile fields from that application (private draft; visibility stays off).
 * The applications_review trigger only timestamps the row (0031); the profile is set here, by the same rule.
 * While payments are on, the decision's billing goes in the same transaction (`billingDecision`, no network call):
 * approval queues her start (or holds her at guest until she saves a card); any other decision voids a queued start
 * and queues the cancellation of a live subscription.
 */
export function reviewApplication({ db, actor }: Ctx, input: unknown, then?: () => void): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("review");
  const id = str(input.id, "application", 64);
  const status = oneOf(input.status, STATUSES, "status");
  // An application sent signed out by someone who has a verified account is hers (audit A-08). She is given it
  // before the decision, in a transaction of its own: it is owed to her whatever this decision turns out to be, and a
  // refusal below then speaks of the member the admin finds when the page reloads.
  const unlinked = db.prepare("select email from applications where id = ? and user_id is null").get(id) as { email: string } | undefined;
  const owner = unlinked && accountFor(db, unlinked.email);
  if (owner) claimForAccount(db, owner);
  tx(db, () => {
    const app = db.prepare("select user_id, email, status, reviewed_by, closed_as from applications where id = ?").get(id) as
      | { user_id: string | null; email: string; status: string; reviewed_by: string | null; closed_as: string | null } | undefined;
    if (!app) throw noSuch("application");
    if (app.closed_as) throw new AccessError(CLOSED_APPLICATION, 409);
    refuseIfDecided(db, me.id, "application", input.was, app.status, app.reviewed_by);
    const approved = (where: string, value: string) =>
      !!db.prepare(`select 1 from profiles p join "user" u on u.id = p.id where p.status = 'approved' and ${where}`).get(value);
    const linkedMember = !!app.user_id && approved("p.id = ?", app.user_id);
    if (status === "declined" && linkedMember) throw new AccessError(DECLINE_THE_MEMBER, 409);
    // An admin approved by her role alone (admin-emails.ts) has had no decision and no welcome: her application still takes one.
    const byRole = linkedMember && hasAdminRole(db, app.user_id!) && !db.prepare("select 1 from applications where user_id = ? and status = 'approved' and closed_as is null").get(app.user_id);
    if (status === "approved" && !byRole && (linkedMember || approved("lower(u.email) = lower(?)", app.email))) throw new AccessError(ALREADY_A_MEMBER, 409);

    const changed = db.prepare("update applications set status = ?, reviewed_by = ? where id = ? and status is not ?").run(status, me.id, id, status).changes > 0;
    if (!changed) return;
    logAction(db, me.id, status, { application_id: id });
    retireContradicted(db, status, { applicationId: id, memberId: app.user_id });
    if (app.user_id) {
      const moved = db.prepare("update profiles set status = ? where id = ? and status is not ? and status is not 'approved'").run(status, app.user_id, status).changes > 0;
      if (status === "approved") prefillProfileFromApplication(db, app.user_id, { fromApproval: true });
      // Membership payments (slice B4): her start queued on approval, or her starts voided and subscription cancelled.
      billingDecision(db, app.user_id);
      // Email automations that start when a member is approved: only when this decision made her one (never throws).
      if (status === "approved" && moved) startRuns(db, "member.approved", { userId: app.user_id, subject: APPROVED_SUBJECT });
    }
    then?.();
  });
}

/**
 * Closes a pending application as a duplicate, or reopens it (`closed: false`). Closing is not a decision: the status
 * stays pending, her profile is untouched and no email follows; the application leaves the list that waits on a
 * decision and from then on takes none (reviewApplication refuses it, setMemberStatus passes it by). Only a real
 * duplicate closes: another application that is not itself closed, or an approved or imported member, has its
 * address or its account. Who closed it and when are kept on the row. Closing a closed one, or reopening an open one,
 * is the same end state and succeeds.
 */
export function closeAsDuplicate({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || typeof input.closed !== "boolean") throw bad("application");
  const id = str(input.id, "application", 64);
  const { closed } = input;
  tx(db, () => {
    const app = db.prepare("select user_id, email, status, closed_as from applications where id = ?").get(id) as
      | { user_id: string | null; email: string; status: string; closed_as: string | null } | undefined;
    if (!app) throw noSuch("application");
    if (!closed) {
      db.prepare("update applications set closed_as = null, closed_at = null, closed_by = null where id = ?").run(id);
      return;
    }
    if (app.closed_as) return;
    if (app.status !== "pending") throw new AccessError(ONLY_PENDING_CLOSES, 409);
    const rows = db.prepare("select id, email, user_id, status, closed_as from applications").all() as
      { id: string; email: string; user_id: string | null; status: "pending" | "approved" | "declined"; closed_as: string | null }[];
    if (!flagDuplicates(db, rows).has(id)) throw new AccessError(NOT_A_DUPLICATE, 409);
    db.prepare("update applications set closed_as = 'duplicate', closed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), closed_by = ? where id = ?").run(me.id, id);
  });
}

/** The admin whose decision, on her or on an application of hers, last gave her this status; none when no admin's did. */
const lastDecider = (db: DB, member: string, status: string) =>
  (db.prepare(`select actor_id from admin_actions where action = ? and (member_id = ? or application_id in (select id from applications where user_id = ?)) order by id desc limit 1`)
    .get(status, member, member) as { actor_id: string | null } | undefined)?.actor_id;

/**
 * Sets a profile's status directly. Approve, decline and undo-decline (back to pending) also give her newest
 * application the same decision (0004 / CRM-069), recorded as this admin. Approving prefills blank profile fields
 * from that application (private draft; visibility stays off). Undo-decline does not prefill.
 * It claims nothing: an application she sent signed out is linked at her next sign-in, or by deciding on it.
 * While payments are on, a changed status's billing goes in the same transaction (`billingDecision`): approval queues
 * her start; any other status voids a queued start and queues the cancellation of a live subscription.
 * Returns that newest application's id (null when she has none), for the welcome email.
 * A decision on a status that has moved on is refused, as reviewApplication's is (`refuseIfDecided`).
 */
export function setMemberStatus({ db, actor }: Ctx, input: unknown, then?: (applicationId: string | null) => void): string | null {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("review");
  const id = str(input.id, "member", 64);
  const status = oneOf(input.status, STATUSES, "status");
  return tx(db, () => {
    // No claim here (audit A-08 is claimed before an application decision, at sign-in and after an import): a decision
    // on her acts on what the admin sees, so the status saved is the one she chose, the decline email goes where its
    // preview said, and an application the admin never looked at is never approved, or copied into her profile, by it.
    const before = db.prepare("select status from profiles where id = ?").get(id) as { status: string } | undefined;
    if (!before) throw noSuch("member");
    if (isDraft(db, id)) throw new AccessError(STILL_A_DRAFT, 409);
    refuseIfDecided(db, me.id, "membership", input.was, before.status, lastDecider(db, id, before.status));
    const changed = db.prepare("update profiles set status = ? where id = ? and status is not ?").run(status, id, status).changes > 0;
    if (changed) logAction(db, me.id, status, { member_id: id });
    // Her newest application that is not closed as a duplicate: a closed one takes no decision (0028).
    const app = db.prepare("select id from applications where user_id = ? and closed_as is null order by created_at desc, id desc limit 1").get(id) as { id: string } | undefined;
    if (changed && app) {
      db.prepare("update applications set status = ?, reviewed_by = ? where id = ? and status is not ?").run(status, me.id, app.id, status);
    }
    if (changed && status === "approved") prefillProfileFromApplication(db, id, { fromApproval: true });
    if (changed) billingDecision(db, id);
    // Email automations that start when a member is approved (never throws; undo-decline makes her pending, so starts none).
    if (changed && status === "approved") startRuns(db, "member.approved", { userId: id, subject: APPROVED_SUBJECT });
    if (changed) {
      // Every application of hers, not only the newest: an older one's welcome or decline must not arrive after this.
      retireContradicted(db, status, { memberId: id });
      for (const { id: applicationId } of db.prepare("select id from applications where user_id = ?").all(id) as { id: string }[]) {
        retireContradicted(db, status, { applicationId });
      }
      then?.(app?.id ?? null);
    }
    return app?.id ?? null;
  });
}

/**
 * CRM-059: an admin corrects a member's neighborhood — one on the list, or none (`null` / ""). Only the profile
 * changes; her application keeps the answer she gave.
 */
export function setMemberNeighborhood({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("member");
  const id = str(input.id, "member", 64);
  const name = input.neighborhood === null ? null : str(input.neighborhood, "neighborhood", 200) || null;
  if (name && !db.prepare("select 1 from neighborhoods where name = ?").get(name)) throw bad("neighborhood");
  tx(db, () => {
    const before = db.prepare("select neighborhood from profiles where id = ?").get(id) as { neighborhood: string | null } | undefined;
    if (!before) throw bad("member");
    if (before.neighborhood === name) return;
    db.prepare("update profiles set neighborhood = ? where id = ?").run(name, id);
    logAction(db, me.id, "neighborhood", { member_id: id }, name ?? "");
  });
}

/** The welcome email for an approved application (after reviewApplication or setMemberStatus): queued, Send it again included. */
export async function approvalEmail({ db, actor }: Ctx, applicationId: string): Promise<ApprovalEmailResult> {
  requireAdmin(db, actor);
  return queueApprovalEmail(db, applicationId);
}

/** A decision email's delivery state, from its newest outbox row (task M-7b): rows go 30 days after they finish.
 *  `refused`: the mail service won't send to the address (it bounced before, or is on the suppression list). */
export type MailState = { state: "waiting" | "sent" | "failed" | "refused"; at: string };

/**
 * Each welcome (`welcome:<application id>`) and decline (`decline:<kind>:<id>`) email's delivery state, by topic:
 * the newest row under it. Capped counts as failed: it was never sent. Never an address or a body.
 */
export function decisionMails({ db, actor }: Ctx): Record<string, MailState> {
  requireAdmin(db, actor);
  const rows = db.prepare(`select o.topic, o.status, o.last_error, o.updated_at from outbox o
    where (o.topic like 'welcome:%' or o.topic like 'decline:%')
      and o.id = (select max(id) from outbox n where n.topic = o.topic)`).all() as { topic: string; status: string; last_error: string | null; updated_at: number }[];
  const state = ({ status, last_error }: { status: string; last_error: string | null }): MailState["state"] =>
    status === "sent" ? "sent" : status === "failed" && last_error === "suppressed" ? "refused" : status === "failed" || status === "capped" ? "failed" : "waiting";
  return Object.fromEntries(rows.map((r) => [r.topic, { state: state(r), at: new Date(r.updated_at).toISOString() }]));
}

export function setBookingStatus({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("booking");
  const status = oneOf(input.status, ["requested", "confirmed", "declined"] as const, "status");
  const id = str(input.id, "booking", 64);
  // A paid session is confirmed only while its payment stands (SYE-86); free, included and older requests as before.
  if (status === "confirmed" && !confirmable(db, id)) throw new HttpError("This request's payment isn't standing, so it can't be confirmed.", 409, "NOT_PAID");
  // The day and time she was looking at, when the page sends them: a request changed meanwhile is read again first.
  const seen = input.date === undefined ? null : { date: str(input.date, "date", 10), time: str(input.time, "time", 100) };
  // The status it was showing, likewise: another admin's answer is never turned over unseen (and she is told once).
  const shown = input.was === undefined ? null : oneOf(input.was, ["requested", "confirmed", "declined"] as const, "was");
  tx(db, () => {
    const booking = db.prepare("select user_id, status, preferred_date as date, preferred_time as time from headshot_bookings where id = ?").get(id) as { user_id: string; status: string; date: string; time: string } | undefined;
    if (booking && seen && (seen.date !== booking.date || seen.time !== booking.time)) throw new HttpError("This request has changed since you opened it. Reload the page.", 409, "STALE");
    if (booking && shown && shown !== booking.status) {
      throw new AccessError(`This request is now ${booking.status}, so this decision wasn’t saved.`, 409, DECIDED_MEANWHILE);
    }
    const was = booking?.status;
    if (db.prepare("update headshot_bookings set status = ? where id = ?").run(status, id).changes === 0) throw noSuch("headshot request");
    // The member hears of a decision (TWCN-19), once: a status saved again tells her nothing new.
    if (status !== "requested" && was !== status) tellHeadshotDecided(db, id, status, paymentKept(db, id));
    if (was !== status) logAudit(db, { actor: me.id, kind: "headshot.decided", subject: { type: "member", id: booking!.user_id }, detail: { booking: id, status } });
  });
}

/** The one check a created or updated neighborhood passes: a value that is sent must be one; only one left out is defaulted. */
function neighborhoodFields(input: unknown, withSlug: boolean) {
  if (!isObject(input)) throw bad("neighborhood");
  if (input.sort_order !== undefined && !Number.isInteger(input.sort_order)) throw bad("sort_order");
  if (input.active !== undefined && typeof input.active !== "boolean") throw bad("active");
  const fields = {
    name: str(input.name, "name", 200).trim(),
    color: str(input.color, "color", 7),
    slug: withSlug ? str(input.slug, "slug", 100) : undefined,
    sort_order: (input.sort_order as number | undefined) ?? 0,
    active: (input.active as boolean | undefined) ?? true,
  };
  const problem = validateNeighborhood(fields);
  if (problem) throw bad(`neighborhood: ${problem}`);
  return fields;
}

/** A name that differs from another's only in capitals is the same neighborhood: both would stand in every picker. */
function refuseSameName(db: Ctx["db"], name: string, slug: string) {
  if (db.prepare("select 1 from neighborhoods where lower(name) = lower(?) and slug <> ?").get(name, slug)) {
    throw new AccessError("That already exists.", 400, "DUPLICATE");
  }
}

export function createNeighborhood({ db, actor }: Ctx, input: unknown): void {
  requireAdmin(db, actor);
  const n = neighborhoodFields(input, true);
  refuseSameName(db, n.name, n.slug!);
  db.prepare("insert into neighborhoods (slug, name, color, sort_order, active) values (?, ?, ?, ?, ?)").run(n.slug!, n.name, n.color, n.sort_order, n.active ? 1 : 0);
}

/**
 * Never the slug (it's the key). A rename cascades to profiles and events through the foreign keys. What was sent is
 * laid over the stored row, so a field left out stays as stored instead of going to its default (audit A-03).
 */
export function updateNeighborhood({ db, actor }: Ctx, input: unknown): void {
  requireAdmin(db, actor);
  if (!isObject(input)) throw bad("neighborhood");
  const slug = str(input.slug, "slug", 100);
  const stored = db.prepare("select name, color, sort_order, active from neighborhoods where slug = ?").get(slug) as
    | { name: string; color: string; sort_order: number; active: number } | undefined;
  if (!stored) throw noSuch("neighborhood");
  const sent = Object.fromEntries(Object.entries(input).filter(([key, value]) => key !== "slug" && value !== undefined));
  const n = neighborhoodFields({ name: stored.name, color: stored.color, sort_order: stored.sort_order, active: stored.active === 1, ...sent }, false);
  // The map and the constellations know a neighborhood by its name, so a new one there would take it, its page's members
  // and what they may read out of theirs.
  const con = conOf(stored.name);
  if (con && conOf(n.name) !== con) {
    throw new AccessError(`“${stored.name}” is on the constellation map under that name. Renamed, it and its members would drop out of ${conName(con)}, so the name wasn’t changed.`, 409, "ON_THE_MAP");
  }
  refuseSameName(db, n.name, slug);
  const saved = db.prepare("update neighborhoods set name = ?, color = ?, sort_order = ?, active = ? where slug = ?").run(n.name, n.color, n.sort_order, n.active ? 1 : 0, slug);
  if (saved.changes === 0) throw noSuch("neighborhood");
}

/**
 * Stores `<slug>.<ext>` (replacing a same-name logo), points the row at it and removes an old logo saved under
 * another extension. Called once the row itself is saved, so a failure here never loses it.
 */
export function saveNeighborhoodLogo({ db, actor }: Ctx, slug: string, bytes: Uint8Array): string {
  requireAdmin(db, actor);
  const row = db.prepare("select logo_path from neighborhoods where slug = ?").get(slug) as { logo_path: string | null } | undefined;
  if (!row) throw bad("neighborhood");
  const name = `${slug}.${checkImage(bytes)}`;
  writeMedia("neighborhood-logos", name, bytes);
  db.prepare("update neighborhoods set logo_path = ? where slug = ?").run(name, slug);
  if (row.logo_path && row.logo_path !== name) removeMedia("neighborhood-logos", row.logo_path);
  return name;
}

/** POST /api/neighborhood-logos (FormData `slug`, `file`): size and admin are checked before the body is read. */
export function neighborhoodLogoRequest(c: Ctx, request: Request): Promise<Response> {
  return respond(async () => {
    checkSize(request, 6 * 1024 * 1024);
    requireAdmin(c.db, c.actor);
    const form = await readForm(request);
    const bytes = await fileBytes(form);
    if (form.get("eve") === "1") {
      const { stageUpload } = await import("@/features/eve/uploads.server");
      return stageUpload(c, "neighborhood-logo", bytes);
    }
    return saveNeighborhoodLogo(c, str(form.get("slug"), "neighborhood", 100), bytes);
  });
}

// ---------- Inbox (migrations 0002 and 0076): /contact messages, /partnerships inquiries, event ideas and offers to host ----------

/** `replied_at`/`replied_by`: the newest Reply by email (an `inbox.replied` audit row) and the admin who sent it. */
export type InboxMessage = {
  id: string; kind: InboxKind; name: string; email: string; topic: string | null; business: string | null;
  collaboration_type: string | null; constellation: string | null; event_type: string | null; place: string | null; guests: string | null; message: string; status: "new" | "archived"; created_at: string;
  replied_at: string | null; replied_by: string | null;
};

/** Every message (new and archived), newest first. The Inbox card filters to Needs attention or Archived. */
export function adminInbox({ db, actor }: Ctx): InboxMessage[] {
  requireAdmin(db, actor);
  return db.prepare(`select m.*, r.at as replied_at, u.name as replied_by from inbox_messages m
    left join (select subject_id, max(id) as id from audit_log where kind = 'inbox.replied' and subject_type = 'inbox_message' group by subject_id) last
      on last.subject_id = m.id
    left join audit_log r on r.id = last.id
    left join "user" u on u.id = r.actor_id
    order by m.created_at desc, m.rowid desc`).all() as InboxMessage[];
}

/** Marks a message archived (CRM-091). No restore yet — the Archived filter is read-only. */
export function archiveMessage({ db, actor }: Ctx, input: unknown): void {
  requireAdmin(db, actor);
  if (!isObject(input)) throw bad("message");
  if (db.prepare("update inbox_messages set status = 'archived' where id = ?").run(str(input.id, "message", 64)).changes === 0) throw noSuch("message");
}

// ---------- Notes (migration 0006, CRM-055) ----------

export type AdminNote = {
  id: string; application_id: string | null; member_id: string | null; author_name: string | null; body: string; created_at: string;
};

/** Every note, oldest first; the page groups them by application or member. */
export function adminNotes({ db, actor }: Ctx): AdminNote[] {
  requireAdmin(db, actor);
  return db.prepare(
    `select n.id, n.application_id, n.member_id, nullif(trim(coalesce(p.full_name, u.name, '')), '') as author_name, n.body, n.created_at
     from admin_notes n left join "user" u on u.id = n.author_id left join profiles p on p.id = n.author_id order by n.created_at, n.rowid`,
  ).all() as AdminNote[];
}

/** `{ applicationId | memberId, body }`: 1–5,000 characters after trimming, on a row that exists. Returns the new note's id. */
export function addNote({ db, actor }: Ctx, input: unknown): string {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("note");
  const body = str(input.body, "note", 5000).trim();
  if (!body) throw bad("note");
  const [column, table] = input.applicationId !== undefined ? ["application_id", "applications"] : ["member_id", "profiles"];
  const subject = str(input.applicationId ?? input.memberId, "note", 64);
  if (!db.prepare(`select 1 from ${table} where id = ?`).get(subject)) throw bad("note");
  return tx(db, () => {
    const id = (db.prepare(`insert into admin_notes (${column}, author_id, body) values (?, ?, ?) returning id`).get(subject, me.id, body) as { id: string }).id;
    logAction(db, me.id, "note_added", column === "application_id" ? { application_id: subject } : { member_id: subject });
    return id;
  });
}

export function deleteNote({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("note");
  const id = str(input.id, "note", 64);
  tx(db, () => {
    const note = db.prepare("delete from admin_notes where id = ? returning application_id, member_id").get(id) as { application_id: string | null; member_id: string | null } | undefined;
    if (note) logAction(db, me.id, "note_deleted", note.application_id ? { application_id: note.application_id } : { member_id: note.member_id! });
  });
}

// ---------- Admin activity (migration 0007): append-only, newest first ----------

export type AdminAction = {
  id: number; action: ActionKind; application_id: string | null; member_id: string | null; detail: string; created_at: string;
  actor_name: string | null; subject_name: string | null;
};

// ponytail: newest 100 only; add paging (or a date filter) when admins need older history on screen.
export function adminActions({ db, actor }: Ctx): AdminAction[] {
  requireAdmin(db, actor);
  return db.prepare(
    `select a.id, a.action, a.application_id, a.member_id, a.detail, a.created_at,
       coalesce(nullif(trim(ap.full_name), ''), nullif(trim(au.name), '')) as actor_name,
       case when a.application_id is not null then app.full_name
            when mu.id is not null then coalesce(nullif(trim(mp.full_name), ''), nullif(trim(mu.name), ''), 'Unnamed member') end as subject_name
     from admin_actions a
     left join "user" au on au.id = a.actor_id left join profiles ap on ap.id = a.actor_id
     left join applications app on app.id = a.application_id
     left join "user" mu on mu.id = a.member_id left join profiles mp on mp.id = a.member_id
     order by a.id desc limit 100`,
  ).all() as AdminAction[];
}

// ---------- CSV export (CRM-186): the columns /admin shows, plus every answer as JSON (OPS-037's payload_json) ----------

export type CsvExport = { filename: string; csv: string };
const yesNo = (b: boolean) => (b ? "Yes" : "No");

export function adminCsv(c: Ctx, input: unknown): CsvExport {
  const kind = oneOf(isObject(input) ? input.kind : undefined, ["applications", "members"] as const, "export");
  const filename = `twc-${kind}-${new Date().toISOString().slice(0, 10)}.csv`;
  if (kind === "applications") {
    const rows = adminApplications(c).map((a) => [
      a.created_at, a.full_name, a.email, a.neighborhood, typeof a.answers.business === "string" ? a.answers.business : "",
      planName(a.answers.plan) ?? "", a.closed_as ? "closed as duplicate" : a.status, a.reviewed_at, yesNo(a.user_id !== null), JSON.stringify(a.answers),
    ]);
    return { filename, csv: toCsv(["Submitted (UTC)", "Name", "Email", "Neighborhood", "Business", "Plan", "Status", "Reviewed (UTC)", "Account", "Answers (JSON)"], rows) };
  }
  const rows = [
    ...adminMembers(c).map((m) => [
      m.full_name, m.draft ? "draft" : m.status, yesNo(m.directory_visible), m.catalogue_number, m.email, m.applicationEmail, m.business, m.neighborhood, m.member_since,
    ]),
    ...adminImportedMembers(c).map((m) => [m.full_name, "not signed up yet", "No", null, m.email, null, m.business, m.neighborhood, m.member_since]),
  ];
  // Email is the account's, the address she signs in with (audit A-27); Application email only when hers differs.
  return { filename, csv: toCsv(["Name", "Status", "Listed", "Catalogue", "Email", "Application email", "Business", "Neighborhood", "Member since"], rows) };
}

// ---------- Logged actions (migration 0009, CRM-057 / CRM-058): outside-the-app work, not admin_actions ----------

export type LoggedAction = {
  id: string; application_id: string | null; member_id: string | null; kind: LoggedActionKind; action_date: string;
  note: string; removed_at: string | null; author_name: string | null; created_at: string; updated_at: string;
};

type ActionFields = { kind: LoggedActionKind; action_date: string; note: string };

function parseLoggedFields(input: Record<string, unknown>): ActionFields {
  const kind = oneOf(input.kind, LOGGED_ACTION_KINDS, "action");
  const action_date = str(input.actionDate ?? input.action_date, "date", 10);
  if (!isCalendarDate(action_date)) throw bad("date");
  const note = str(input.note ?? "", "note", 1000).trim();
  if (kind === "other" && !note) throw bad("note");
  return { kind, action_date, note };
}

function appendLoggedEvent(db: Ctx["db"], actionId: string, actorId: string, event: "created" | "edited" | "removed" | "restored", fields: ActionFields): void {
  db.prepare("insert into logged_action_events (action_id, actor_id, event, kind, action_date, note) values (?, ?, ?, ?, ?, ?)")
    .run(actionId, actorId, event, fields.kind, fields.action_date, fields.note);
}

/** Every logged action (including soft-removed), newest action_date first; the page groups by subject. */
export function adminLoggedActions({ db, actor }: Ctx): LoggedAction[] {
  requireAdmin(db, actor);
  return db.prepare(
    `select a.id, a.application_id, a.member_id, a.kind, a.action_date, a.note, a.removed_at, a.created_at, a.updated_at,
       nullif(trim(coalesce(p.full_name, u.name, '')), '') as author_name
     from logged_actions a left join "user" u on u.id = a.author_id left join profiles p on p.id = a.author_id
     order by a.action_date desc, a.created_at desc, a.rowid desc`,
  ).all() as LoggedAction[];
}

/** `{ applicationId | memberId, kind, actionDate, note? }` on a row that exists. Returns the new id. */
export function addLoggedAction({ db, actor }: Ctx, input: unknown): string {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("action");
  const fields = parseLoggedFields(input);
  const [column, table] = input.applicationId !== undefined ? ["application_id", "applications"] : ["member_id", "profiles"];
  const subject = str(input.applicationId ?? input.memberId, "action", 64);
  if (!db.prepare(`select 1 from ${table} where id = ?`).get(subject)) throw bad("action");
  return tx(db, () => {
    const id = (db.prepare(`insert into logged_actions (${column}, author_id, kind, action_date, note) values (?, ?, ?, ?, ?) returning id`)
      .get(subject, me.id, fields.kind, fields.action_date, fields.note) as { id: string }).id;
    appendLoggedEvent(db, id, me.id, "created", fields);
    return id;
  });
}

/** Edit kind / date / note. "Nothing changed" and edits on a removed row are 409. */
export function editLoggedAction({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("action");
  const id = str(input.id, "action", 64);
  const fields = parseLoggedFields(input);
  tx(db, () => {
    const row = db.prepare("select kind, action_date, note, removed_at from logged_actions where id = ?").get(id) as
      | { kind: LoggedActionKind; action_date: string; note: string; removed_at: string | null } | undefined;
    if (!row) throw bad("action");
    if (row.removed_at) throw new AccessError("Already removed.", 409);
    if (row.kind === fields.kind && row.action_date === fields.action_date && row.note === fields.note) {
      throw new AccessError("Nothing changed.", 409);
    }
    db.prepare("update logged_actions set kind = ?, action_date = ?, note = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ?")
      .run(fields.kind, fields.action_date, fields.note, id);
    appendLoggedEvent(db, id, me.id, "edited", fields);
  });
}

/** Soft-remove (sets removed_at). Already removed → 409. */
export function removeLoggedAction({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("action");
  const id = str(input.id, "action", 64);
  tx(db, () => {
    const row = db.prepare("select kind, action_date, note, removed_at from logged_actions where id = ?").get(id) as
      | { kind: LoggedActionKind; action_date: string; note: string; removed_at: string | null } | undefined;
    if (!row) throw bad("action");
    if (row.removed_at) throw new AccessError("Already removed.", 409);
    db.prepare("update logged_actions set removed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ?").run(id);
    appendLoggedEvent(db, id, me.id, "removed", { kind: row.kind, action_date: row.action_date, note: row.note });
  });
}

/** Clear removed_at. Already active → 409. */
export function restoreLoggedAction({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("action");
  const id = str(input.id, "action", 64);
  tx(db, () => {
    const row = db.prepare("select kind, action_date, note, removed_at from logged_actions where id = ?").get(id) as
      | { kind: LoggedActionKind; action_date: string; note: string; removed_at: string | null } | undefined;
    if (!row) throw bad("action");
    if (!row.removed_at) throw new AccessError("Nothing changed.", 409);
    db.prepare("update logged_actions set removed_at = null, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ?").run(id);
    appendLoggedEvent(db, id, me.id, "restored", { kind: row.kind, action_date: row.action_date, note: row.note });
  });
}

// ---------- Newsletter subscribers (CRM-093): read-only list for /admin ----------

export type NewsletterSubscriber = {
  id: string; email: string; full_name: string; source: "beehiiv" | "website"; consent: 0 | 1 | null; subscribed_at: string;
};

/** Newest first. No Beehiiv write from this card. */
export function adminNewsletterSubscribers({ db, actor }: Ctx): NewsletterSubscriber[] {
  requireAdmin(db, actor);
  return db.prepare(
    "select id, email, full_name, source, consent, subscribed_at from newsletter_subscribers order by subscribed_at desc, rowid desc",
  ).all() as NewsletterSubscriber[];
}
