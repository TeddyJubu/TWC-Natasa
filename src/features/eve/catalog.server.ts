// Everything Eve can do: each entry calls the same domain function the admin pages call, so requireAdmin and every
// validation rule still apply. A "read" answers Eve directly. A "write" only ever becomes a proposal the admin confirms.
import type { Ctx } from "@/server/context.server";
import * as admin from "@/features/admin/admin.server";
import { inboxForEve } from "@/features/contact/inbox-kinds";
import * as cal from "@/features/cal/cal.server";
import { formatCents, ticketsOnSale } from "@/features/cal/types";
import { feed, deletePost, deleteReply } from "@/features/feed/feed.server";
import { adminFormCopy, saveFormCopy } from "@/features/form-copy/copy.server";
import { COPY_FIELDS, type CopyForm } from "@/features/form-copy/manifest";
import { adminFormsState, setMembershipFormOpen } from "@/features/forms-state/forms-state.server";
import { adminFormResponses, deleteAdminForm, saveAdminForm, setFormOpen } from "@/features/forms/forms.server";
import { adminReviews, markReviewDone, mintReviewLink, revokeReviewLink } from "@/features/member-links/member-links.server";
import { adminSpotlights } from "@/features/member-links/spotlight.server";
import { declineAndEmail, type DeclineEmailResult } from "@/features/admin/decline-email.server";
import { approveAndWelcome, type ApproveAndWelcomeResult } from "@/features/admin/approve-welcome.server";
import type { ApprovalEmailResult } from "@/features/admin/approval-email.server";
import { decisionText, resendText } from "@/features/admin/decision";
import { QUESTION_TYPES } from "@/features/forms/schema";
import { AccessError, requireAdmin } from "@/server/guard";
import { adminActivity } from "@/features/admin/activity.server";
import { adminStandings } from "@/features/admin/standing.server";
import { allowance as articleAllowance, memberArticles, readArticle } from "@/features/articles/articles.server";
import { adminMemberBadges, starsOfTheMonth } from "@/features/badges/badges.server";
import { AWARDED, BADGES, CONNECTOR_REFERRALS, STORYTELLER_ARTICLES } from "@/features/badges/rules";
import { guestbook } from "@/features/guestbook/guestbook.server";
import { lexiconProfile } from "@/features/lexicon/lexicon.server";
import { marketTab } from "@/features/market/market.server";
import { BENEFITS, FEATURES, LIMITS, MARKET_ITEMS, PLANS, PRICE } from "@/features/membership/plans";
import { EVENTS, FOUNDING, INCLUDES, PAYMENT } from "@/features/membership/tiers-spec";
import { adminWeeks } from "@/features/weekly/weekly.server";
import { entitlementsOf } from "@/server/entitlements";
import { paymentsEnabled } from "@/server/stripe.server";
import { memberSlug } from "@/features/members/map";
import { isObject, str } from "@/server/validate";
import { appointmentCard, cancelCard, changeCard, CARDS, keepOnline, type CardSpec } from "./cards.server";
import { batchOperation } from "./batch.server";
import { read, readWhole, write, type EveOperation, type Outcome } from "./define.server";
import { AUTOMATION_OPS } from "./ops/automations.server";
import { COMMUNITY_OPS } from "./ops/community.server";
import { DOWNLOAD_OPS } from "./ops/downloads.server";
import { EVENT_OPS } from "./ops/events.server";
import { FLYER_OPS } from "./ops/flyer.server";
import { FORM_OPS } from "./ops/forms.server";
import { MAIL_OPS } from "./ops/mail.server";
import { MEMBER_OPS } from "./ops/members.server";
import { PAYMENT_OPS } from "./ops/payments.server";
import { PEOPLE_OPS } from "./ops/people.server";
import { SITE_OPS } from "./ops/site.server";
import { todayBrief } from "@/features/eve/today.server";
import { UPLOAD_OPS } from "./ops/uploads.server";

export type { EveOperation, Outcome } from "./define.server";

/** `save_form` only creates: an `id` names an existing form, and a change to one is `update_form`'s, with its version. */
function newFormOnly(input: unknown): void {
  if (isObject(input) && input.id !== undefined && input.id !== null && input.id !== "") {
    throw new AccessError("save_form makes a new form. To change an existing one, use update_form with only the fields that change.", 400);
  }
}

/** `create_event` only creates: a `uid` names an existing event, and a copy made in its place would be a second event. */
function newEventOnly(input: unknown): void {
  if (isObject(input) && input.uid !== undefined && input.uid !== null && input.uid !== "") {
    throw new AccessError("create_event makes a new event. To change an existing one, use update_event with only the fields that change.", 400);
  }
}

const STATUS = `"pending" | "approved" | "declined"`;
const BUSINESS = `business?: string`;
const LOGGED = `kind: "headshot_invite" | "headshot_booked" | "headshot_done" | "email_sent" | "call" | "meeting" | "other", actionDate: "YYYY-MM-DD", note?: string`;
const EVENT_FIELDS = `title, slug, description, category, coverImageUrl, startTime: ISO, endTime: ISO, timeZone: IANA, mode: "in_person" | "online" | "hybrid" (how people come: say it whenever the place changes), location: the address, shown to everyone (none for online; never a link), joinDetails: the call's link or dial-in (online or hybrid; send mode with it, or it is dropped; only members, admins and guests who answer get it), capacity: number|null, visibility: "draft" | "link" | "members" | "public", showAttendees: boolean, rsvp: null | { place: "partiful" | "luma", url: "https://…", lumaId: "evt-…"|null }, access: null | { kind: "members" | "guests" | "ticketed", memberPrice: string|null, guestPrice: string|null, atDoor?: true, online?: boolean } (Who it’s for; prices exactly as the admin words them, such as "$30"; a ticketed event needs one price or both; atDoor: true means paid in person at the door, so members and guests still RSVP here; online: true sells tickets on the site (left out of a change, it stays as stored; false stops it), each price an amount of at least $0.50, only while payments are on, and never together with atDoor; ticketed with neither means "Tickets open soon" and nobody RSVPs; members-only and ticketed need the club's own calendar)`;
const EVENT = `{ title, slug?, description, category, coverImageUrl, startTime: ISO, endTime: ISO, timeZone: IANA, mode: "in_person" | "online" | "hybrid" (how people come: say it whenever the place changes), location: the address, shown to everyone (none for online; never a link), joinDetails: the call's link or dial-in (online or hybrid; send mode with it, or it is dropped; only members, admins and guests who answer get it), capacity: number|null, visibility: "draft" | "link" | "members" | "public", showAttendees: boolean, rsvp?: null | { place: "partiful" | "luma", url: "https://…", lumaId: "evt-…"|null } (null or left out = on this site), access?: null | { kind: "members" | "guests" | "ticketed", memberPrice: string|null, guestPrice: string|null, atDoor?: true, online?: boolean } (Who it’s for; prices exactly as the admin words them, such as "$30"; a ticketed event needs one price or both; atDoor: true means paid in person at the door, so members and guests still RSVP here; online: true sells tickets on the site, each price an amount of at least $0.50, only while payments are on, and never together with atDoor; ticketed with neither means "Tickets open soon" and nobody RSVPs; members-only and ticketed need the club's own calendar) }`;
const SCHEDULE = `opens_at and closes_at are "YYYY-MM-DDTHH:MM" on New York's clock, as the admin says them: never convert them`;
const QUESTION = `{ key: lower_snake, type: ${QUESTION_TYPES.map((type) => `"${type}"`).join(" | ")}, label, required?, help?, choices?: [{ value: lower_snake, label }] (dropdown, radio and checkboxes need choices) }`;

/** The plans as /membership states them (plans.ts): prices, what each tier includes, and its counted allowances. */
function plans(c: Ctx) {
  requireAdmin(c.db, c.actor);
  return {
    plans: PLANS, prices: PRICE, benefitsOfTier: BENEFITS, marketItemsByTier: MARKET_ITEMS,
    features: Object.entries(FEATURES).map(([id, f]) => ({ id, label: f.label, from: f.from })), limits: LIMITS,
    // /membership's own tables and lists, word for word: what each tier includes (Guest, Member, Business), events
    // (Members, Guests), founding terms and payment rules.
    includes: INCLUDES.map(([what, guest, member, business]) => ({ what, guest, member, business })),
    events: EVENTS.map(([event, members, guests]) => ({ event, members, guests })),
    founding: FOUNDING, paymentRules: PAYMENT,
  };
}

/** One member's stored standing (tier, who sets it, cohort, nonprofit check, subscription), what her tier gives her and this month's articles. */
function memberStanding(c: Ctx, input: unknown) {
  const id = isObject(input) && typeof input.id === "string" ? input.id : "";
  const standing = adminStandings(c)[id];
  if (!standing) throw new AccessError("That member wasn’t found.", 404);
  const entitlements = entitlementsOf(c.db, id);
  return { id, standing, entitlements, articlesThisMonth: articleAllowance(c.db, { id, email: "" }, undefined, entitlements.limits.articlesPerMonth) };
}

/** The badge rules as the app computes them, and the ones only an admin awards because nothing records their facts. */
function badgeRules(c: Ctx) {
  requireAdmin(c.db, c.actor);
  return { badges: BADGES, connectorIntroductions: CONNECTOR_REFERRALS, storytellerArticles: STORYTELLER_ARTICLES, awardedByAdmin: AWARDED };
}

/** Her member page's slug, from the id list_members gives: one without a catalogue number has no page. */
function pageOf(c: Ctx, i: unknown): string {
  requireAdmin(c.db, c.actor);
  const id = isObject(i) && typeof i.id === "string" ? i.id : "";
  const row = c.db.prepare("select full_name, catalogue_number from profiles where id = ?").get(id) as { full_name: string; catalogue_number: number | null } | undefined;
  if (!row) throw new AccessError("That member wasn’t found.", 404);
  const slug = memberSlug({ name: row.full_name, catalogueNumber: row.catalogue_number ?? undefined });
  if (!slug) throw new AccessError("She has no member page yet: she has no catalogue number.", 409);
  return slug;
}
/** A member page's tab as an admin sees it on the site; `shown: false` when the site shows it to nobody but her (unlisted, her tier has no such tab, or nothing in it). */
const onPage = <T>(run: (c: Ctx, slug: string) => T) => (c: Ctx, i: unknown) => run(c, pageOf(c, i)) ?? { shown: false };

type Kind = "application" | "member";
/** An approval through approveAndWelcome (the welcome goes with it); any other status through the plain status write. */
function decide(c: Ctx, kind: Kind, input: unknown): unknown {
  const i = isObject(input) ? input : {};
  if (i.status === "approved") return approveAndWelcome(c, { kind, id: i.id });
  // Any other status: what it was before, so the outcome says what really moved.
  const before = typeof i.id === "string" ? statusOf(c, kind, i.id) : null;
  if (kind === "application") admin.reviewApplication(c, i);
  else admin.setMemberStatus(c, i);
  return { before };
}
const statusOf = (c: Ctx, kind: Kind, id: string) =>
  (c.db.prepare(kind === "application" ? "select status from applications where id = ?" : "select status from profiles where id = ?").get(id) as { status: string } | undefined)?.status ?? null;
/** The name a decision is reported with, as the admin page reports it. */
function nameOf(c: Ctx, kind: Kind, id: unknown): string {
  const row = typeof id === "string"
    ? c.db.prepare(kind === "application" ? "select full_name as name from applications where id = ?" : "select full_name as name from profiles where id = ?").get(id) as { name: string | null } | undefined
    : undefined;
  return row?.name?.trim() || "this person";
}
/** The page's words for a decision, without its Resend button. */
const said = ({ text, ok }: Outcome): Outcome => ({ text, ok });
const emailOf = (result: DeclineEmailResult) => (result.queued ? "queued" : result.reason);
function decided(c: Ctx, kind: Kind, i: Record<string, unknown>, result: unknown): Outcome {
  const name = nameOf(c, kind, i.id);
  if (i.status === "approved") return said(decisionText(name, { did: "approved", ...(result as ApproveAndWelcomeResult) }));
  // Only the record that was named: an application's decision can leave her membership as it is (an approved member's).
  const subject = kind === "application" ? `The application from ${name}` : `${name}’s membership`;
  const before = isObject(result) ? result.before : null;
  if (before === i.status) return { text: `${subject} already was ${String(i.status)}, so nothing changed. No email was sent.`, ok: true };
  return { text: `${subject} is now ${String(i.status)}. No email was sent.`, ok: true };
}
/** An event change or cancel, with the number of guests its emails went out to (sent in the background). */
function emailed(did: string, result: unknown): Outcome {
  const n = isObject(result) && typeof result.notified === "number" ? result.notified : 0;
  return { text: `${did} ${n === 0 ? "No guest is emailed." : n === 1 ? "1 guest is being emailed." : `${n} guests are being emailed.`}`, ok: true };
}
const PAGE = 100;
/** A tab's every event, from the page's own read. */
async function allEvents(c: Ctx, input: unknown) {
  const asked = isObject(input) ? input : {};
  const first = await cal.adminEvents(c, { ...asked, skip: 0, take: PAGE });
  const events = [...first.events];
  while (events.length < first.total) {
    const { events: more } = await cal.adminEvents(c, { ...asked, skip: events.length, take: PAGE });
    if (!more.length) break;
    events.push(...more);
  }
  return { ...first, events };
}
/** At most this many pages of bookings in one read: each is a call to the calendar. */
const BOOKING_PAGES = 10;
async function allBookings(c: Ctx, input: unknown) {
  const asked = isObject(input) ? input : {};
  let skip = Number.isInteger(asked.skip) && (asked.skip as number) > 0 ? (asked.skip as number) : 0;
  const bookings: Awaited<ReturnType<typeof cal.adminBookings>>["bookings"] = [];
  for (let n = 0; n < BOOKING_PAGES; n++) {
    const page = await cal.adminBookings(c, { ...asked, skip, take: PAGE });
    bookings.push(...page.bookings);
    skip += page.bookings.length;
    if (!page.hasMore || !page.bookings.length) return { bookings };
  }
  return { bookings, nextSkip: skip };
}
/** The tickets a cancel queued for a refund, from what it returned. */
function refundsQueued(result: unknown): string {
  const r = isObject(result) && isObject(result.refunded) ? result.refunded as { tickets: number; cents: number } : null;
  return r ? ` ${r.tickets === 1 ? "1 ticket" : `${r.tickets} tickets`} paid online ${r.tickets === 1 ? "is" : "are"} queued for a full refund, ${formatCents(r.cents)} in all.` : "";
}
/** A write that changes no row is an error (audit A-12): deleteNote alone passes over a note that isn't there. */
function noteExists(c: Ctx, i: unknown) {
  const id = isObject(i) && typeof i.id === "string" ? i.id : "";
  if (!c.db.prepare("select 1 from admin_notes where id = ?").get(id)) throw new AccessError("That note wasn’t found.", 404);
}
function resent(name: string, result: ApprovalEmailResult): Outcome {
  if (result.queued) return { text: resendText(name, result), ok: true };
  return { text: `The welcome email to ${name} was not sent: the application isn’t approved.`, ok: false };
}

const OPERATIONS: Record<string, EveOperation> = {
  // People
  list_imported_members: read("people", "List imported members who have not signed up", "{}", (c) => admin.adminImportedMembers(c)),
  list_notes: read("people", "List private admin notes", "{}", (c) => admin.adminNotes(c)),
  list_logged_actions: read("people", "List logged actions (calls, meetings, headshots)", "{}", (c) => admin.adminLoggedActions(c)),
  // Admin activity (SYE-68): the decisions and logged actions and every audit_log row, as /admin's Activity shows them.
  list_admin_activity: read("people", "List the admin activity log, newest first", `{ query?: string, pages?: 1-20 }`, (c, i) => adminActivity(c, i)),
  list_newsletter_subscribers: read("people", "List newsletter subscribers", "{}", (c) => admin.adminNewsletterSubscribers(c)),
  list_member_reviews: read("people", "List member review answers", "{}", (c) => adminReviews(c)),
  list_spotlight_answers: read("people", "List Spotlight answers", "{}", (c) => adminSpotlights(c)),
  // Approving is the page's own command (M-4): the approval and the welcome email in one call, so only the owner's pause (welcomeEmailPaused) skips it.
  review_application: write("people", "Set an application's status", `{ id, status: ${STATUS} } (approving sends the welcome email, unless the owner has it paused: the card and the outcome say)`,
    (c, i) => decide(c, "application", i), { notifies: true, outcome: (c, i, result) => decided(c, "application", i, result) }),
  set_member_status: write("people", "Set a member's status", `{ id, status: ${STATUS} } (approving sends the welcome email, unless the owner has it paused: the card and the outcome say)`,
    (c, i) => decide(c, "member", i), { notifies: true, outcome: (c, i, result) => decided(c, "member", i, result) }),
  decline_and_email: write("people", "Decline and send the decline email", `{ kind: "application" | "member", id }`, (c, i) => declineAndEmail(c, i as Parameters<typeof declineAndEmail>[1]),
    { notifies: true, outcome: (c, i, result) => said(decisionText(nameOf(c, i.kind === "member" ? "member" : "application", i.id), { did: "declined", email: emailOf(result as DeclineEmailResult) })) }),
  send_approval_email: write("people", "Send the approval welcome email", `{ applicationId }`, (c, i) => admin.approvalEmail(c, str(isObject(i) ? i.applicationId : undefined, "application", 64)),
    { notifies: true, outcome: (c, i, result) => resent(nameOf(c, "application", i.applicationId), result as ApprovalEmailResult) }),
  set_member_neighborhood: write("people", "Set a member's neighborhood", `{ id, neighborhood: string|null }`, (c, i) => admin.setMemberNeighborhood(c, i),
    { undo: (c, i) => {
      const was = c.db.prepare("select neighborhood from profiles where id = ?").get(String(i.id)) as { neighborhood: string | null } | undefined;
      return was && (was.neighborhood ?? null) !== (i.neighborhood || null) ? { operation: "set_member_neighborhood", input: { id: i.id, neighborhood: was.neighborhood ?? null } } : null;
    } }),
  add_note: write("people", "Add a private note", `{ applicationId, body } or { memberId, body }`, (c, i) => admin.addNote(c, i)),
  delete_note: write("people", "Delete a private note", `{ id }`, (c, i) => { noteExists(c, i); return admin.deleteNote(c, i); }, { destructive: true }),
  add_logged_action: write("people", "Log an action", `{ applicationId or memberId, ${LOGGED} }`, (c, i) => admin.addLoggedAction(c, i)),
  edit_logged_action: write("people", "Edit a logged action", `{ id, ${LOGGED} }`, (c, i) => admin.editLoggedAction(c, i)),
  remove_logged_action: write("people", "Remove a logged action", `{ id }`, (c, i) => admin.removeLoggedAction(c, i),
    { undo: (_c, i) => ({ operation: "restore_logged_action", input: { id: i.id } }) }),
  restore_logged_action: write("people", "Restore a logged action", `{ id }`, (c, i) => admin.restoreLoggedAction(c, i),
    { undo: (_c, i) => ({ operation: "remove_logged_action", input: { id: i.id } }) }),
  mint_personal_link: write("people", "Create a personal review or Spotlight link", `{ member_id, purpose?: "review" | "spotlight" }`, (c, i) => mintReviewLink(c, i), { revealResult: true }),
  revoke_personal_link: write("people", "Revoke a personal link", `{ member_id, purpose?: "review" | "spotlight" }`, (c, i) => {
    if (revokeReviewLink(c, i) === 0) throw new AccessError("She has no unused link of this kind, so nothing changed.", 409);
  }),
  mark_review_done: write("people", "Mark a member review as applied", `{ id }`, (c, i) => markReviewDone(c, i)),

  // Membership: plans, standing and what each tier gives (plans.ts, entitlements.ts, standing.server.ts)
  get_plans: read("membership", "Show the membership plans, prices and what each tier includes", "{}", (c) => plans(c)),
  get_member_standing: read("membership", "Show one member's tier, cohort, nonprofit check and what her tier gives her", `{ id }: standing (tier, tierSource, cohort, nonprofitVerifiedAt, confirmed, syncPending, registeredBy2026, subscription, price, trial), entitlements and articlesThisMonth`, (c, i) => memberStanding(c, i)),

  // Member pages (the Lexicon, its tabs, badges, articles)
  get_member_profile: read("members", "Read a member's Lexicon profile page", `{ id }`, onPage(lexiconProfile)),
  get_member_guestbook: read("members", "Read a member's Guestbook", `{ id }`, onPage(guestbook)),
  get_member_market: read("members", "Read a member's market listings", `{ id }`, onPage(marketTab)),
  // Only from a page the site shows an admin: an unlisted member's articles are on no page of hers.
  list_member_articles: read("members", "List a member's published articles", `{ id }`, (c, i) => {
    const slug = pageOf(c, i);
    return lexiconProfile(c, slug) ? memberArticles(c, { slug }) : { shown: false };
  }),
  get_article: read("members", "Read one article", `{ slug } (the article's own slug, as list_member_articles gives it)`, (c, i) => {
    requireAdmin(c.db, c.actor);
    return readArticle(c, isObject(i) ? i.slug : undefined) ?? { shown: false };
  }),
  get_member_badges: read("members", "Show a member's badges, introductions made and published articles", `{ id }`, (c, i) => adminMemberBadges(c, i)),
  get_badge_rules: read("members", "Show how each badge is earned", "{}", (c) => badgeRules(c)),
  list_stars_of_the_month: read("members", "List the Stars of the Month", "{}", (c) => starsOfTheMonth(c)),
  list_weekly_questions: read("members", "List the weekly Lexicon questions and how many answered", "{}", (c) => adminWeeks(c)),

  // Today: what waits on the admin, what is coming up in the next seven New York days, and what went wrong.
  get_today_brief: read("today", "Show today's brief: what waits on the admin (the applications, messages, reviews, headshot and Zoom requests behind Home's counts, longest first), the events in the next 7 New York days with how many are going, and what went wrong (emails that failed, billing jobs that gave up, members past due)", "{}", (c) => todayBrief(c)),

  // Inbox
  list_inbox: read("inbox", "List inbox messages", "{}", (c) => admin.adminInbox(c).map(inboxForEve)),
  archive_message: write("inbox", "Archive an inbox message", `{ id }`, (c, i) => admin.archiveMessage(c, i)),

  // Neighborhoods
  list_neighborhoods: read("neighborhoods", "List neighborhoods", "{}", (c) => admin.adminNeighborhoods(c)),
  create_neighborhood: write("neighborhoods", "Create a neighborhood", `{ slug, name, color, sort_order: number }`, (c, i) => admin.createNeighborhood(c, i)),
  update_neighborhood: write("neighborhoods", "Update a neighborhood", `{ slug, name?, color?, sort_order?: number, active?: boolean } (send only what changes: a field left out stays as it is)`, (c, i) => admin.updateNeighborhood(c, i)),

  // Events and appointments (Cal)
  list_calendars: read("events", "List connected calendars", "{}", (c) => cal.adminBusinesses(c)),
  // Whole lists, every page of them: the read's own query and offset (shapeRead) then search all of it, never one page.
  list_events: read("events", "List events", `{ tab?: "upcoming" | "past", ${BUSINESS} } (one tab at a time, the whole of it: search it with query and page with offset)`, allEvents),
  get_event: read("events", "Get one event", `{ uid, ${BUSINESS} } (ticketsOnSale: whether its page sells tickets right now)`, async (c, i) => {
    const event = await cal.adminEvent(c, i);
    // As its page offers them (onSaleHere): the switch, while payments are on, and never beside an outside RSVP link.
    return { ...event, ticketsOnSale: ticketsOnSale(event.access) && paymentsEnabled() && !event.rsvp };
  }),
  list_event_rsvps: read("events", "List an event's RSVPs", `{ uid, ${BUSINESS} }`, (c, i) => cal.adminRsvps(c, i)),
  list_bookings: read("events", "List appointment bookings", `{ status?: "upcoming" | "past" | "cancelled" | "unconfirmed", skip?, ${BUSINESS} } (one status at a time, upcoming when left out: search it with query and page with offset; nextSkip, when there is one, is the skip that reads the rest of a very long list)`, allBookings),
  list_appointment_types: read("events", "List appointment types", `{ ${BUSINESS} }`, (c, i) => cal.adminEventTypes(c, i)),
  list_headshot_requests: read("events", "List headshot requests", "{}", (c) => {
    // Named as the Bookings page names them, from the members' list.
    const people = new Map(admin.adminMembers(c).map((m) => [m.id, m]));
    return admin.adminBookings(c).map((b) => ({ ...b, name: people.get(b.user_id)?.full_name || "Unknown member", email: people.get(b.user_id)?.email ?? null }));
  }),
  // Two operations, so neither can do the other's work: create_event never takes a uid, and update_event is a patch
  // (only the fields sent change, a field left out stays as stored) made on the version it names (audit A-03).
  create_event: write("events", "Create an event", `{ event: ${EVENT}, ${BUSINESS} } (new events only: update_event changes an existing one)`, (c, i) => { newEventOnly(i); return cal.saveAdminEvent(c, isObject(i) ? { ...i, uid: undefined } : i); }, { check: newEventOnly }),
  update_event: write("events", "Change an event", `{ uid, version, event: { only the fields that change, from: ${EVENT_FIELDS} }, ${BUSINESS} } (version: the event's version as get_event or list_events gave it; a field left out stays as it is, and null clears description, category, coverImageUrl, location or capacity; a new time, place or joining details emails everyone on the event)`,
    (c, i, agreed) => cal.saveAdminEvent(c, isObject(i) ? keepOnline(c.db, i) : i, agreed && ((about) => agreed(() => changeCard(isObject(i) ? i : {}, about)))), { notifies: true, outcome: (_c, _i, result) => emailed("Changed the event.", result) }),
  cancel_event: write("events", "Cancel an event", `{ uid, note?: string, ${BUSINESS} } (note: the admin’s own words for everyone it emails, up to 1,000 characters, sent exactly as written: only words she gave or agreed to; every ticket paid online is refunded in full)`, (c, i, agreed) => cal.cancelAdminEvent(c, i, agreed && ((about) => agreed(() => cancelCard(isObject(i) ? i : {}, about)))), { notifies: true, destructive: true, outcome: (_c, _i, result) => emailed(`Cancelled the event.${refundsQueued(result)}`, result) }),
  add_event_rsvp: write("events", "Add or change someone's RSVP", `{ uid, rsvp: { name, email, status: "GOING" | "MAYBE" | "NOT_GOING", plusOnes?, note? }, ${BUSINESS} }`, (c, i) => cal.addAdminRsvp(c, i), { notifies: true }),
  save_appointment_type: write("events", "Create or update an appointment type", `{ eventType: { id?, title?, slug?, description?, lengthInMinutes?, seatsPerSlot?, showAttendeeInfo?, showAvailabilityCount? }, ${BUSINESS} } (without an id it creates one, and title and lengthInMinutes are required; with an id, send only what changes: a field left out stays as it is; seatsPerSlot null turns group seats off)`, (c, i, agreed) => cal.saveEventType(c, i, agreed && ((about) => agreed(() => appointmentCard(isObject(i) ? i : {}, about))))),
  set_headshot_request: write("events", "Confirm or decline a headshot request", `{ id, status: "confirmed" | "declined", date, time } (date and time: her preferred_date and preferred_time as you read them, so a request she has changed since is refused; declining refunds nothing: refund_headshot refunds a paid session and declines it)`, (c, i) => admin.setBookingStatus(c, i), { notifies: true }),

  // Forms
  // Counts only: a busy form's answers are list_form_responses', its words and questions get_form's.
  list_forms: read("forms", "List custom forms with their settings and how many answers each has", "{}", (c) =>
    adminFormResponses(c).map(({ responses: _answers, questions, intro: _intro, thanks: _thanks, ...form }) => ({ ...form, questionCount: questions.length }))),
  // A form's definition without its answers: what update_form needs, however many answers the form has, and whole, since
  // the questions it sends replace the list.
  get_form: readWhole("forms", "Get one custom form's settings, every question and version", "{ id } (opens_at and closes_at are in UTC)", (c, i) => {
    const id = isObject(i) ? i.id : undefined;
    const form = adminFormResponses(c).find((f) => f.id === id);
    if (!form) throw new AccessError("That form wasn’t found.", 404);
    const { responses: _answers, ...definition } = form;
    return definition;
  }),
  list_membership_form_state: read("forms", "Show whether Join and Review are open", "{}", (c) => adminFormsState(c)),
  // Every text the page's Wording editor shows: `default` is save_form_wording's key, `current` what the page says now.
  get_form_wording: readWhole("forms", "Read every editable text of a built-in form", `{ form: "application" | "review" | "contact" | "partnership" }`, (c, i) => {
    const changed = adminFormCopy(c, i);
    return COPY_FIELDS[(isObject(i) ? i.form : i) as CopyForm].map((f) => ({ group: f.group, default: f.text, current: changed[f.text] ?? f.text }));
  }),
  // Two operations for the same reason: save_form never takes an id (a new form's missing fields take defaults), and
  // update_form is saveAdminForm's patch on a version: a field left out stays as stored, so a rename can't reopen a
  // closed form or clear its schedule (audit A-03). Opening and closing stay with set_form_open. A new form is closed
  // unless it is sent open, as the page's New form makes it, and its card says which.
  save_form: write("forms", "Create a custom form", `{ name, slug, intro?, thanks?, closed_message?, open?, one_per_email?, opens_at?, closes_at?, max_responses?, confirm?, questions: [${QUESTION}] } (it is made closed: send open: true only when the admin asked for it open; ${SCHEDULE}; new forms only: update_form changes an existing one; set_form_open opens or closes one)`,
    (c, i) => { newFormOnly(i); return saveAdminForm(c, isObject(i) ? { ...i, id: undefined, open: i.open === undefined ? false : i.open } : i); }, { check: newFormOnly }),
  update_form: write("forms", "Change a custom form", `{ id, expected_version, name?, slug?, intro?, thanks?, closed_message?, one_per_email?, opens_at?, closes_at?, max_responses?, confirm?, questions?: [${QUESTION}], remove_questions?: [key] } (expected_version: the form's version as get_form gave it; send only the fields that change, a field left out stays as it is; questions, when sent, replace the whole list, so send every question that should remain with its key and its choices' values unchanged (answers are stored under them), and a question left out is refused unless remove_questions names its key, which is only for one the admin asked to remove; ${SCHEDULE}; null clears opens_at, closes_at or max_responses; set_form_open opens or closes it)`,
    (c, i) => saveAdminForm(c, i)),
  set_form_open: write("forms", "Open or close a custom form", `{ id, open: boolean, message? }`, (c, i) => setFormOpen(c, i),
    { undo: (c, i) => {
      const was = c.db.prepare("select open, closed_message from custom_forms where id = ?").get(String(i.id)) as { open: number; closed_message: string } | undefined;
      if (!was || typeof i.open !== "boolean") return null;
      // What setFormOpen will store: an empty message on opening keeps the one saved; on closing it clears it.
      const sent = typeof i.message === "string" ? i.message.trim() : undefined;
      const message = sent !== undefined && (sent || !i.open) ? sent : was.closed_message;
      if (!!was.open === i.open && message === was.closed_message) return null;
      // Both put back exactly: reopening can't clear a message, so a form that was open with none gets no undo once one is set.
      if (was.open && !was.closed_message && message) return null;
      return { operation: "set_form_open", input: { id: i.id, open: !!was.open, message: was.closed_message } };
    } }),
  delete_form: write("forms", "Delete a custom form and all its answers", `{ id }`, (c, i) => deleteAdminForm(c, i), { destructive: true }),
  set_membership_form_open: write("forms", "Open or close Join or Review", `{ kind: "application" | "review", open: boolean, message? }`, (c, i) => setMembershipFormOpen(c, i)),
  save_form_wording: write("forms", "Change a built-in form's wording", `{ form, values: { "<default text>": "<new text>" } } (each key is a "default" from get_form_wording, word for word; "" puts the default back)`, (c, i) => saveFormCopy(c, i)),

  // Newsfeed
  read_feed: read("feed", "Read or search the members' newsfeed", `{ filter?: "all" | "hood" | "asks" | "gatherings", author?: the writer's name, words?: words in the post or its replies, from?: "YYYY-MM-DD", until?: "YYYY-MM-DD" (New York days, both included), cursor?: string|null } (these search the whole feed, while query searches only the page that came back; next is the cursor for older posts)`, (c, i) => feed(c, i, isObject(i) ? i : {})),
  delete_post: write("feed", "Delete a newsfeed post", `{ id }`, (c, i) => deletePost(c, i), { destructive: true }),
  delete_reply: write("feed", "Delete a newsfeed reply", `{ id }`, (c, i) => deleteReply(c, i), { destructive: true }),
};

/** Every area's operations, one name each: a name used twice fails when the module loads. */
const AREAS: Record<string, EveOperation>[] = [OPERATIONS, PEOPLE_OPS, PAYMENT_OPS, MEMBER_OPS, EVENT_OPS, FORM_OPS, MAIL_OPS, AUTOMATION_OPS, COMMUNITY_OPS, SITE_OPS, DOWNLOAD_OPS, UPLOAD_OPS, FLYER_OPS];
const ALL: [string, EveOperation][] = AREAS.flatMap((area) => Object.entries(area));
for (const [name] of ALL) if (ALL.filter(([other]) => other === name).length > 1) throw new Error(`Eve's ${name} is defined twice.`);

/**
 * A write without a card can't be confirmed knowingly, so there is none: this fails when the module loads. Every
 * operation, read or write, checks the admin first, whatever its own domain function does next (TWCN-20): a read
 * that serves the site's member pages to an admin, or a check that reads a row before the page's function runs, never
 * answers anyone else.
 */
const MERGED: Record<string, EveOperation> = Object.fromEntries(ALL.map(([name, op]) => {
  const run: EveOperation["run"] = (c, input, agreed) => { requireAdmin(c.db, c.actor); return op.run(c, input, agreed); };
  if (op.kind === "read") return [name, { ...op, run }];
  const spec = op.card ?? (Object.hasOwn(CARDS, name) ? (CARDS as Record<string, CardSpec>)[name] : undefined);
  if (!spec) throw new Error(`Eve's ${name} has no confirm card.`);
  return [name, { ...op, ...spec, run }];
}));
const BATCH = batchOperation(MERGED);
export const EVE_OPERATIONS: Record<string, EveOperation> = {
  ...MERGED,
  batch_change: { ...BATCH, run: (c, input, agreed) => { requireAdmin(c.db, c.actor); return BATCH.run(c, input, agreed); } },
};
