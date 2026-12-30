// Eve's People and Home operations beyond the catalogue's first ones (TWCN-20): each calls the admin page's own
// domain function, which starts with requireAdmin. A write carries its confirm card (`card`, cards.server.ts's shape).
import type { DB } from "@/server/db";
import { AccessError, hasAdminRole } from "@/server/guard";
import { paymentsEnabled } from "@/server/stripe.server";
import { bad, isObject, oneOf, str } from "@/server/validate";
import * as admin from "@/features/admin/admin.server";
import { adminHome } from "@/features/admin/home/home.server";
import { removeApplication } from "@/features/admin/remove-application.server";
import { IMPORT_CLAIMED, removeImportedMember } from "@/features/admin/remove-import.server";
import { ADMIN_NOT_REMOVED, removeMember } from "@/features/admin/remove.server";
import { removeMessage } from "@/features/admin/remove-message.server";
import { NO_PHOTO, photoTarget, removeMemberPhoto } from "@/features/admin/member-photo.server";
import { adminRegistered2026, boughtBy, setFoundingCohort, setNonprofitVerified, setTierSource, toChange } from "@/features/admin/standing.server";
import { formatCents } from "@/features/cal/types";
import { inboxForEve, inboxText, type EventFacts } from "@/features/contact/inbox-kinds";
import { setMemberTier } from "@/features/lexicon/lexicon.server";
import { closedMessage } from "@/features/forms-state/forms-state.server";
import { LINK_PLACEHOLDER } from "@/features/member-links/link-email";
import { LINK_TTL_DAYS, emailPersonalLink, linkEmail, memberReviewHistory, type Purpose } from "@/features/member-links/member-links.server";
import { TIERS, type Tier } from "@/features/lexicon/prompts";
import { COHORTS, COHORT_SEATS, isPlanKey, type Cohort } from "@/features/billing/plans";
import { LIVE, tierFor } from "@/features/billing/sync.server";
import { PURPOSE, card, day, idOf, linkFacts, memberLabel, memberRow, missing, plural, who, yesNo, type CardRow, type In } from "../cards.server";
import { mailRows, planName, subscriptionStays, tierName } from "../decision-facts.server";
import { read, write, type EveOperation } from "../define.server";
import { revision } from "./members.server";
import { PEOPLE_LISTS } from "./people-lists.server";

/** A stored portrait's address, for the card that takes it away (src/server/media.ts serves it to admins). */
const portrait = (path: string) => `/media/avatars/${path}`;
const COHORT_NAME: Record<Cohort, string> = { nb50: "North Brooklyn Founding 50", wq12: "First 12 Western Queens", registered_2026: "Registered by 31 December 2026" };
const cohortName = (cohort: Cohort | null) => (cohort ? COHORT_NAME[cohort] : "None");
const source = (s: string) => (s === "admin" ? "An admin" : "Her payment");
/** The page's own confirmation, added here: the model never sends `confirm` (no card takes it). */
export const confirmed = (i: unknown) => ({ ...(isObject(i) ? i : {}), confirm: true });

/**
 * What handing her tier back to payment does (standing.server.ts's handBack, read without writing): her tier from her
 * live subscription as last synced, a guest with none, and a sync from Stripe queued when that subscription is in Stripe.
 */
export function handBackFacts(db: DB, id: string, tier: string): { rows: CardRow[]; notes: string[] } {
  const live = db.prepare(`select stripe_subscription_id as sub, status, plan from subscriptions where user_id = ? and status in (${LIVE.map(() => "?").join(", ")}) order by id desc limit 1`)
    .get(id, ...LIVE) as { sub: string | null; status: string; plan: string } | undefined;
  const to = !live ? "guest" : live.sub && isPlanKey(live.plan) ? tierFor(live.status, live.plan) : null;
  return {
    rows: to !== null && to !== tier ? [{ label: "Tier", before: tierName(tier), after: tierName(to) }] : [],
    notes: [
      !live ? "She has no live subscription, so she becomes a Guest." : to === null ? `Her subscription is still starting, so her tier (${tierName(tier)} now) is set when it lands.` : to === tier ? `Her subscription gives ${tierName(to)}, the tier she has.` : "",
      live?.sub ? "A sync of her subscription from Stripe is queued; her tier changes again if Stripe’s has moved since the last one." : "",
    ].filter(Boolean),
  };
}

/** As standing.server.ts's memberId and toChange read her: a confirmed account only. */
export const standingOf = (db: DB, i: In): ReturnType<typeof toChange> => toChange(db, str(i.id, "member", 64));

type Application = { name: string; email: string; status: string; user_id: string | null; closed_as: string | null; created_at: string; photo_path: string | null };
function applicationOf(db: DB, id: string): Application {
  const row = db.prepare("select full_name as name, email, status, user_id, closed_as, created_at, photo_path from applications where id = ?").get(id) as Application | undefined;
  if (!row) throw missing("application");
  return row;
}
const count = (db: DB, sql: string, ...args: (string | null)[]) => (db.prepare(sql).get(...args) as { n: number }).n;

export const PEOPLE_OPS: Record<string, EveOperation> = {
  ...PEOPLE_LISTS,
  get_admin_counts: read("people", "Show what is waiting on the admin Home page (new messages, pending applications, reviews, headshot requests)", "{}", (c) => admin.adminCounts(c)),
  get_admin_home: read("people", "Show the club's figures from the admin Home page: members and growth by month, constellations, tiers, founding seats, payments, the last week in the community, and whether the email and automations run well", "{}", (c) => adminHome(c)),
  list_admin_decisions: read("people", "List the last 100 approvals, declines, notes and neighborhood changes", "{}", (c) => admin.adminActions(c)),
  list_decision_emails: read("people", "Show whether each welcome and decline email was sent, is waiting or failed", "{}", 
    // One row per email, so a search or a page reaches it (the page's own shape is a map by topic).
    (c) => Object.entries(admin.decisionMails(c)).map(([topic, mail]) => ({ topic, ...mail }))),
  list_member_review_history: read("people", "List every member review, past ones included, by member", "{}",
    // One row per review, so a search finds hers and the rest page (the page's own shape is a map by member).
    (c) => Object.entries(memberReviewHistory(c)).flatMap(([memberId, reviews]) => reviews.map((review) => ({ memberId, ...review })))),
  list_registered_2026: read("people", "List the approved members who registered by 2026, with their founding cohort", "{}", (c) => adminRegistered2026(c)),

  close_application_as_duplicate: write("people", "Close an application as a duplicate, or reopen it", "{ id, closed: boolean } (closed: true closes a pending application that another application or a member shares an email with; false reopens it)",
    (c, i) => admin.closeAsDuplicate(c, i), {
      card: {
        rehearse: true,
        batch: true,
        keys: ["id", "closed"],
        describe: ({ db }, i) => {
          if (typeof i.closed !== "boolean") throw bad("application");
          const a = applicationOf(db, idOf(i.id, "application"));
          const was = a.closed_as !== null;
          return card(`Application from ${who(a.name, a.email)}`, [
            { label: "Status", after: a.status },
            { label: "Closed as a duplicate", before: yesNo(was), after: yesNo(i.closed) },
          ], { notes: [
            was === i.closed ? (was ? "It is already closed: nothing changes." : "It isn’t closed: nothing changes.")
              : i.closed ? "It stays on file and leaves the pending list. No email is sent." : "It goes back to the pending list and waits on a decision. No email is sent.",
          ] });
        },
      },
      // Only a close is undone (reopening clears what it set); closing again after a reopen would record a new date and admin.
      undo: ({ db }, i) => {
        const was = db.prepare("select closed_as from applications where id = ?").get(String(i.id)) as { closed_as: string | null } | undefined;
        return was && was.closed_as === null && i.closed === true ? { operation: "close_application_as_duplicate", input: { id: i.id, closed: false } } : null;
      },
    }),

  remove_application: write("people", "Remove an application for good", "{ id }", (c, i) => removeApplication(c, confirmed(i)), {
    destructive: true,
    card: {
      rehearse: true,
      keys: ["id"],
      describe: ({ db }, i) => {
        const id = idOf(i.id, "application");
        const a = applicationOf(db, id);
        const notes = count(db, "select count(*) as n from admin_notes where application_id = ?", id);
        const actions = count(db, "select count(*) as n from logged_actions where application_id = ?", id);
        const mails = db.prepare("select status from outbox where topic in (?, ?)").all(`welcome:${id}`, `decline:application:${id}`) as { status: string }[];
        const waiting = mails.filter((m) => m.status === "pending" || m.status === "sending").length;
        const card_saved = count(db, "select count(*) as n from billing_setups where application_id = ? and saved_at is not null and superseded_at is null", id) > 0;
        return card(`Application from ${who(a.name, a.email)}`, [
          { label: "Application", before: `${a.status}${a.closed_as ? ", closed as a duplicate" : ""}, sent ${day(a.created_at)}`, after: "Removed, with its answers" },
          ...(notes ? [{ label: "Notes on it", before: String(notes), after: "Deleted" }] : []),
          ...(actions ? [{ label: "Logged actions on it", before: String(actions), after: "Deleted" }] : []),
          ...(a.photo_path ? [{ label: "Photo waiting for her", before: "Uploaded", after: "Deleted", beforeImage: portrait(a.photo_path) }] : []),
          ...(mails.length ? [{ label: "Decision emails", before: plural(mails.length, "email") + (waiting ? `, ${waiting} still waiting to be sent` : ""), after: waiting ? "Deleted; the waiting one is never sent" : "Deleted" }] : []),
        ], { notes: [
          "Its answers, notes, logged actions and decision email history are deleted, and a decision email still waiting to be sent is cancelled; her account and membership don’t change.",
          a.status === "approved" && !a.user_id && "It is approved and not yet claimed, so signing up with its address will no longer let her in.",
          card_saved && "The card saved with it at Join is let go.",
          "This can’t be undone.",
          a.photo_path && revision("photo", id, a.photo_path),
        ] });
      },
    },
  }),

  remove_imported_member: write("people", "Remove an imported member record nobody has claimed", "{ id } (the record's id from list_imported_members)", (c, i) => removeImportedMember(c, confirmed(i)), {
    destructive: true,
    card: {
      rehearse: true,
      keys: ["id"],
      describe: ({ db }, i) => {
        const id = str(i.id, "imported member", 128);
        const row = db.prepare(`select l.full_name as name, l.email, l.user_id, l.photo_path as photo, exists (select 1 from "user" u where lower(u.email) = l.email) as account
          from legacy_members l where l.legacy_id = ?`).get(id) as { name: string; email: string; user_id: string | null; photo: string | null; account: number } | undefined;
        if (!row) throw missing("imported member");
        if (row.user_id || row.account) throw new AccessError(IMPORT_CLAIMED, 409);
        const imported = `select id from applications where user_id is null and legacy_id is not null
          and (legacy_id = 'app-' || :id or lower(trim(email)) = (select email from legacy_members where legacy_id = :id))`;
        const n = (sql: string) => (db.prepare(sql).get({ id }) as { n: number }).n;
        // Every photo that goes, hers and those on the applications: another one since the card needs a new card.
        const photos = [row.photo, ...(db.prepare(`select photo_path as path from applications where photo_path is not null and id in (${imported}) order by id`).all({ id }) as { path: string }[]).map((r) => r.path)]
          .filter((path) => path !== null);
        const answers = n("select count(*) as n from spotlight_answers where legacy_member_id = :id");
        const applications = n(`select count(*) as n from (${imported})`);
        const notes = n(`select count(*) as n from admin_notes where application_id in (${imported})`);
        const actions = n(`select count(*) as n from logged_actions where application_id in (${imported})`);
        return card(`Imported member: ${who(row.name, row.email)}`, [
          { label: "Record", before: "Not signed up yet", after: "Removed" },
          ...photos.map((path) => ({ label: "Photo waiting for her", before: "Uploaded", after: "Deleted", beforeImage: portrait(path) })),
          ...([["Spotlight answers", answers], ["Old-site applications", applications], ["Notes on them", notes], ["Logged actions on them", actions]] as const)
            .filter(([, k]) => k > 0).map(([label, k]) => ({ label, before: String(k), after: "Deleted" })),
        ], { notes: [
          "It and the Spotlight answers and old-site applications imported with it are deleted, with any notes and logged actions on those applications, so signing up with this email is no longer decided by the import.",
          "This can’t be undone.",
          photos.length > 0 && revision("photo", id, photos.join(" ")),
        ] });
      },
    },
  }),

  // Adding one is a file from the admin's own device (EVE_EXCEPTIONS); taking one away needs none.
  remove_member_photo: write("people", "Remove a member's photo", "{ member } (her id from list_members) or { imported } (a record's id from list_imported_members, or from a member's waiting_photos: a photo waiting until she says it is her) or { application } (an approved application's id from list_applications, or from waiting_photos); has_photo there says whether there is one",
    (c, i) => removeMemberPhoto(c, confirmed(i)), {
      destructive: true,
      card: {
        keys: ["member", "imported", "application"],
        describe: ({ db }, i) => {
          const target = photoTarget(db, i);
          if (!target.photo) throw new AccessError(NO_PHOTO, 409);
          const waits = target.kind !== "member";
          const from = waits && db.prepare(target.kind === "imported" ? "select full_name as name, email from legacy_members where legacy_id = ?" : "select full_name as name, email from applications where id = ?")
            .get(target.id) as { name: string; email: string };
          return card(from ? `${target.kind === "imported" ? "Imported member:" : "Application from"} ${who(from.name, from.email)}` : memberLabel(memberRow(db, target.id)), [
            { label: "Photo", before: waits ? "Waiting for her to say it is her" : "On her profile", after: "Removed", beforeImage: portrait(target.photo) },
          ], { notes: [
            waits ? "The rest of her record stays as it is." : "Her initials show instead. Nothing else on her profile changes, and she can add a photo herself.",
            "The photo can’t be restored from here.",
            revision("photo", target.id, target.photo),
          ] });
        },
      },
    }),

  remove_member: write("people", "Remove a member for good", "{ id } (never an admin)", (c, i) => removeMember(c, confirmed(i)), {
    destructive: true,
    notifies: true,
    card: {
      keys: ["id"],
      describe: ({ db }, i) => {
        const id = idOf(i.id, "member");
        // As removeMember reads her: a profile with an account, never an admin's.
        const m = db.prepare(`select p.full_name as name, u.email, u.emailVerified as verified, p.status from profiles p join "user" u on u.id = p.id where p.id = ?`).get(id) as
          | { name: string | null; email: string; verified: number; status: string } | undefined;
        if (!m) throw missing("member");
        if (hasAdminRole(db, id)) throw new AccessError(ADMIN_NOT_REMOVED, 409);
        // An address never confirmed was never proved hers: then only what her account holds goes (erasePerson).
        const address = m.verified ? m.email.trim().toLowerCase() : null;
        const apps = "select id from applications where user_id = :id or lower(trim(email)) = :address";
        const n = (sql: string) => (db.prepare(sql).get({ ...(sql.includes(":id") && { id }), ...(sql.includes(":address") && { address }) }) as { n: number }).n;
        const applications = n(`select count(*) as n from (${apps})`);
        const notes = n(`select count(*) as n from admin_notes where member_id = :id or application_id in (${apps})`);
        const actions = n(`select count(*) as n from logged_actions where member_id = :id or application_id in (${apps})`);
        const messages = address ? n("select count(*) as n from inbox_messages where lower(trim(email)) = :address") : 0;
        const answers = address ? n(`select count(*) as n from custom_form_responses where lower(trim(email)) = :address
          or (coalesce(trim(email), '') = '' and exists (select 1 from json_tree(answers) where type = 'text' and lower(trim(value)) = :address))`) : 0;
        const newsletter = address ? n("select count(*) as n from newsletter_subscribers where lower(trim(email)) = :address") > 0 : false;
        const sub = db.prepare(`select plan, status from subscriptions where user_id = ? and status in (${LIVE.map(() => "?").join(", ")}) order by id desc limit 1`).get(id, ...LIVE) as
          { plan: string; status: string } | undefined;
        const bought = boughtBy(db, id);
        return card(memberLabel({ name: m.name, email: m.email, status: m.status, neighborhood: null }), [
          { label: "Membership", before: m.status, after: "Removed, with her account and profile" },
          ...([["Applications", applications], ["Notes and logged actions on her", notes + actions], ["Inbox messages from her", messages], ["Form answers", answers]] as const)
            .filter(([, k]) => k > 0).map(([label, k]) => ({ label, before: String(k), after: "Deleted" })),
          ...(newsletter ? [{ label: "Newsletter", before: "Subscribed", after: "Taken off" }] : []),
          // erasePerson queues the cancellation; the billing worker runs only while payments are on.
          ...(sub ? [{ label: "Subscription", before: `${planName(sub.plan)}, ${sub.status}`, after: paymentsEnabled()
            ? "Cancelled at Stripe now, with no refund"
            : "Cancellation queued, with no refund: payments are off, so Stripe isn’t told, and may go on charging her, until they are on again" }] : []),
          ...(bought?.tickets ? [{ label: "Event tickets she paid for", before: `${bought.tickets}, ${formatCents(bought.ticketCents)}`, after: "Not refunded: refund one for an event still to come first" }] : []),
          ...(bought?.headshotCents ? [{ label: "Headshot session she paid for", before: formatCents(bought.headshotCents), after: "Not refunded: refund it first if she should have it back" }] : []),
        ], { notes: [
          "Her account, profile, applications, notes, messages and form answers are deleted, she is signed out, her upcoming RSVPs become “can’t go” and she is taken off the newsletter. This can’t be undone.",
          address ? "She is signed out first, then her upcoming RSVPs in the calendar are changed; if the calendar can’t be reached, nothing else is removed and she can sign in again."
            : "Her address was never confirmed, so only what her account holds is removed: the calendar and everything kept under her address are left alone.",
          "Anything she adds before the removal finishes goes with it.",
          "This site sends her no email about it.",
        ] });
      },
    },
  }),

  email_personal_link: write("people", "Email a member her personal review or Spotlight link", `{ member_id, purpose?: "review" | "spotlight" } (the server makes the link and emails it to her; nobody here sees it)`,
    (c, i) => emailPersonalLink(c, i), {
      notifies: true,
      card: {
        rehearse: true,
        keys: ["member_id", "purpose"],
        describe: ({ db }, i) => {
          const { member, purpose, unused } = linkFacts(db, i);
          if (member.status !== "approved") throw new AccessError("Personal links are for approved members.", 400);
          return card(memberLabel(member), [{ label: "New link", after: PURPOSE[purpose] }, ...mailRows(linkEmail(db, String(i.member_id), purpose as Purpose, LINK_PLACEHOLDER))], { notes: [
            unused > 0 && "Her unused link of this kind stops working.",
            purpose === "review" && closedMessage(db, "review") !== null && "Member reviews are closed, so her link opens to the closed message until you open them.",
            `The link is only in her email: it isn’t shown here. It works once, within ${LINK_TTL_DAYS} days.`,
            "The email ends with her unsubscribe link for Community emails.",
          ] });
        },
      },
      outcome: ({ db }, i, result) => {
        const her = memberRow(db, String(i.member_id));
        return { ok: true, text: `The email with the link is queued to ${who(her.name, her.email)}. The link works once, until ${day((result as { expires_at: string }).expires_at)}.` };
      },
    }),

  remove_message: write("inbox", "Delete an inbox message for good", "{ id }", (c, i) => removeMessage(c, confirmed(i)), {
    destructive: true,
    card: {
      rehearse: true,
      keys: ["id"],
      describe: ({ db }, i) => {
        const message = db.prepare("select * from inbox_messages where id = ?").get(idOf(i.id, "message")) as
          | (EventFacts & { kind: string; topic: string | null; name: string; email: string; message: string; status: string; created_at: string }) | undefined;
        if (!message) throw missing("message");
        return card(`Message (${message.kind}) from ${who(message.name, message.email)}, ${day(message.created_at)}`, [
          { label: "Message", before: inboxText(inboxForEve(message)), after: "Deleted" }, { label: "Status", after: message.status },
        ], { notes: ["It can’t be restored."] });
      },
    },
  }),

  set_member_tier: write("people", "Set a member's tier, Founding member or Ambassador", `{ id, tier?: ${TIERS.map((t) => `"${t}"`).join(" | ")}, founding?: boolean, ambassador?: boolean } (send only what changes; setting tier takes it from her payment until set_tier_source hands it back)`,
    (c, i) => setMemberTier(c, i), {
      card: {
        rehearse: true,
        keys: ["id", "tier", "founding", "ambassador"],
        describe: ({ db }, i) => {
          if (typeof i.id !== "string") throw bad("member");
          if (i.tier !== undefined && !(TIERS as readonly unknown[]).includes(i.tier)) throw bad("tier");
          for (const flag of ["founding", "ambassador"] as const) if (i[flag] !== undefined && typeof i[flag] !== "boolean") throw bad(flag);
          const m = memberRow(db, i.id);
          const old = db.prepare("select tier, tier_source, founding, ambassador, business_trial_until from profiles where id = ?").get(i.id) as
            { tier: Tier; tier_source: string; founding: number; ambassador: number; business_trial_until: string | null };
          const rows: CardRow[] = [
            ...(i.tier !== undefined ? [{ label: "Tier", before: tierName(old.tier), after: tierName(i.tier as string) }] : []),
            // Setting a tier takes it off her payment even when the tier stays, so that is a change the card shows.
            ...(i.tier !== undefined && old.tier_source === "payment" ? [{ label: "Tier set by", before: "Her payment", after: "An admin" }] : []),
            ...(i.tier !== undefined ? subscriptionStays(db, i.id) : []),
            ...(typeof i.founding === "boolean" ? [{ label: "Founding member", before: yesNo(old.founding === 1), after: yesNo(i.founding) }] : []),
            ...(typeof i.ambassador === "boolean" ? [{ label: "Ambassador", before: yesNo(old.ambassador === 1), after: yesNo(i.ambassador) }] : []),
          ];
          return card(memberLabel(m), rows, { notes: [
            rows.every((r) => r.before === r.after) && "Nothing changes.",
            i.tier !== undefined && old.tier_source === "payment" && "Her tier is then set by an admin: it no longer follows her payment until an admin hands it back.",
            i.tier !== undefined && i.tier !== "business" && old.business_trial_until && `Her Business trial month runs until ${day(old.business_trial_until)}; when it ends, this tier stays.`,
          ] });
        },
      },
      undo: ({ db }, i) => {
        const old = db.prepare("select tier, tier_source, founding, ambassador from profiles where id = ?").get(String(i.id)) as
          { tier: Tier; tier_source: string; founding: number; ambassador: number } | undefined;
        // Setting a tier takes it from her payment, which this can't put back: hand it back with set_tier_source instead.
        if (!old || (i.tier !== undefined && old.tier_source === "payment")) return null;
        const back: Record<string, unknown> = {};
        if (i.tier !== undefined && i.tier !== old.tier) back.tier = old.tier;
        if (typeof i.founding === "boolean" && i.founding !== (old.founding === 1)) back.founding = old.founding === 1;
        if (typeof i.ambassador === "boolean" && i.ambassador !== (old.ambassador === 1)) back.ambassador = old.ambassador === 1;
        return Object.keys(back).length ? { operation: "set_member_tier", input: { id: i.id, ...back } } : null;
      },
    }),

  set_founding_cohort: write("people", "Set a member's founding cohort", `{ id, cohort: ${COHORTS.map((k) => `"${k}"`).join(" | ")} | null } (null takes her out of her cohort)`,
    (c, i) => setFoundingCohort(c, i), {
      card: {
        rehearse: true,
        batch: true,
        keys: ["id", "cohort"],
        describe: ({ db }, i) => {
          const s = standingOf(db, i);
          const cohort = i.cohort === null ? null : oneOf(i.cohort, COHORTS, "cohort");
          const m = memberRow(db, s.id);
          const seats = cohort === "nb50" || cohort === "wq12"
            ? `${count(db, "select count(*) as n from profiles where founding_cohort = ? and id <> ?", cohort, s.id)} of its ${COHORT_SEATS[cohort]} seats are taken by others.` : null;
          return card(memberLabel(m), [{ label: "Founding cohort", before: cohortName(s.founding_cohort), after: cohortName(cohort) }], {
            notes: [s.founding_cohort === cohort ? "She is already in it: nothing changes." : seats],
          });
        },
      },
      undo: ({ db }, i) => {
        const old = db.prepare("select founding_cohort from profiles where id = ?").get(String(i.id)) as { founding_cohort: Cohort | null } | undefined;
        return old && old.founding_cohort !== i.cohort ? { operation: "set_founding_cohort", input: { id: i.id, cohort: old.founding_cohort } } : null;
      },
    }),

  set_nonprofit_verified: write("people", "Mark a member's nonprofit status verified, or clear it", "{ id, verified: boolean }", (c, i) => setNonprofitVerified(c, i), {
    card: {
      rehearse: true,
      batch: true,
      keys: ["id", "verified"],
      describe: ({ db }, i) => {
        const s = standingOf(db, i);
        if (typeof i.verified !== "boolean") throw bad("verification");
        const was = s.nonprofit_verified_at;
        return card(memberLabel(memberRow(db, s.id)), [{ label: "Nonprofit status", before: was ? `Verified ${day(was)}` : "Not verified", after: i.verified ? (was ? `Verified ${day(was)}` : "Verified today") : "Not verified" }], {
          notes: [!!was === i.verified && "Nothing changes."],
        });
      },
    },
    // Only a new verification is undone (clearing it): verifying again after a clear would record today, not her date.
    undo: ({ db }, i) => {
      const old = db.prepare("select nonprofit_verified_at as at from profiles where id = ?").get(String(i.id)) as { at: string | null } | undefined;
      return old && !old.at && i.verified === true ? { operation: "set_nonprofit_verified", input: { id: i.id, verified: false } } : null;
    },
  }),

  set_tier_source: write("people", "Set who sets a member's tier: an admin or her payment", `{ id, source: "admin" | "payment" } (admin: her tier stays as it is; payment: it follows her subscription again, and with none live she becomes a Guest)`,
    (c, i) => setTierSource(c, i), {
      // Handing back queues a sync from Stripe.
      notifies: true,
      outcome: (_c, i, result) => {
        const s = isObject(result) ? result : {};
        const tier = typeof s.tier === "string" ? tierName(s.tier) : "unknown";
        return { text: i.source === "payment" ? `Her tier follows her payment again: she is ${tier} now${s.syncPending ? ", and a sync from Stripe is queued, so it may still change" : ""}.` : `Her tier is set by an admin now: she stays ${tier}.`, ok: true };
      },
      card: {
        keys: ["id", "source"],
        describe: ({ db }, i) => {
          const s = standingOf(db, i);
          const to = oneOf(i.source, ["admin", "payment"] as const, "tier source");
          const target = memberLabel(memberRow(db, s.id));
          const rows: CardRow[] = [{ label: "Tier set by", before: source(s.tier_source), after: source(to) }];
          if (s.tier_source === to) return card(target, rows, { emails: "", notes: ["Already set: nothing changes."] });
          if (to === "admin") return card(target, [...rows, { label: "Tier", after: tierName(s.tier) }, ...subscriptionStays(db, s.id)], { emails: "", notes: ["Her tier stays as it is: her payment and syncs from Stripe no longer change it until an admin hands it back."] });
          const back = handBackFacts(db, s.id, s.tier);
          return card(target, [...rows, ...back.rows, ...(s.business_trial_until ? [{ label: "Business trial month", before: `Until ${day(s.business_trial_until)}`, after: "Ended" }] : [])], {
            emails: "", notes: ["Her tier then follows her subscription; with no live subscription she becomes a Guest.", ...back.notes],
          });
        },
      },
      // Only setting it by an admin is undone (by handing it back, with its own card): handing it back moves her tier and
      // ends a trial month, which setting it by an admin again doesn't restore.
      undo: ({ db }, i) => {
        const old = db.prepare("select tier_source from profiles where id = ?").get(String(i.id)) as { tier_source: string } | undefined;
        return old && i.source === "admin" && old.tier_source === "payment" ? { operation: "set_tier_source", input: { id: i.id, source: "payment" } } : null;
      },
    }),
};

/** Admin actions this area has no operation for yet, by `<file>#<function>` (the coverage test reads it). */
export const PEOPLE_PENDING: Record<string, string> = {};
