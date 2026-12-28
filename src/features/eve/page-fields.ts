// What each admin page sends for the change an Eve write makes, so coverage.test.ts can fail on a field the page has and
// Eve's card doesn't take. Types only from the app: `fields<T>()` must name every field of T and no other, so a field
// added to a page's function fails `bun run typecheck` here until it is named, and then the test until Eve takes it.
import type { OptionalFetcher } from "@tanstack/react-start";
import type * as admin from "@/features/admin/fns";
import type { sendApprovalEmailFn } from "@/features/admin/approval-email";
import type * as automations from "@/features/automations/fns";
import type * as badges from "@/features/badges/fns";
import type * as cal from "@/features/cal/fns";
import type { EventAccess, EventInput, EventTypeInput, OutsideRsvp, RsvpInput } from "@/features/cal/types";
import type * as feed from "@/features/feed/fns";
import type * as formCopy from "@/features/form-copy/fns";
import type * as forms from "@/features/forms/fns";
import type { CreateFormInput, UpdateFormInput } from "@/features/forms/patch";
import type * as formsState from "@/features/forms-state/fns";
import type * as intros from "@/features/introductions/fns";
import type * as guests from "@/features/guest-invites/fns";
import type * as highlights from "@/features/highlights/fns";
import type * as mail from "@/features/mail/fns";
import type * as market from "@/features/market/fns";
import type * as links from "@/features/member-links/fns";
import type * as tickets from "@/features/tickets/fns";
import type * as weekly from "@/features/weekly/fns";
import type { SetWeeklyInput } from "@/features/weekly/weekly";
import type * as zoom from "@/features/zoom/fns";

/** Every field of a type, of each member of a union. */
type Keys<T> = T extends unknown ? keyof T & string : never;
/** What a server function's handler is given: its validator's answer, since `pass<T>` takes anything and names T only there. */
type Sent<F> = F extends OptionalFetcher<infer _M, infer V, infer _R> ? (V extends (input: never) => infer D ? D : never) : never;
/** A type with no fields to read (`never`, `unknown`, any object) is refused, or it would accept any list. */
type Named<K extends string> = [K] extends [never] ? "no fields to read" : string extends K ? "no fields to read" : Record<K, true>;
const fields = <T>(named: Named<Keys<T>>): string[] => Object.keys(named);
const under = (parent: string, nested: string[]) => nested.map((field) => `${parent}.${field}`);

const EVENT = [
  ...under("event", fields<EventInput>({
    title: true, slug: true, description: true, category: true, coverImageUrl: true, startTime: true, endTime: true, timeZone: true, location: true,
    capacity: true, visibility: true, showAttendees: true, rsvp: true, mode: true, joinDetails: true, access: true,
  })),
  ...under("event.rsvp", fields<OutsideRsvp>({ place: true, url: true, lumaId: true })),
  ...under("event.access", fields<EventAccess>({ kind: true, memberPrice: true, guestPrice: true, atDoor: true, memberCents: true, guestCents: true, online: true })),
];
const SAVE_EVENT = [...fields<Sent<typeof cal.saveCalEventFn>>({ uid: true, version: true, event: true, business: true }), ...EVENT];
const PAYMENT = fields<Sent<typeof admin.paymentActionFn>>({ action: true, id: true, confirm: true, attended: true });
const LINK = fields<Sent<typeof links.mintReviewLinkFn>>({ member_id: true, purpose: true });

/** Each write operation's page fields, nested ones dotted as a card's keys are. One line per write. */
export const PAGE_FIELDS: Record<string, string[]> = {
  review_application: fields<Sent<typeof admin.reviewApplicationFn>>({ id: true, status: true, was: true }),
  set_member_status: fields<Sent<typeof admin.setMemberStatusFn>>({ id: true, status: true, was: true }),
  decline_and_email: fields<Sent<typeof admin.declineAndEmailFn>>({ kind: true, id: true, was: true }),
  send_approval_email: fields<Sent<typeof sendApprovalEmailFn>>({ applicationId: true }),
  set_member_neighborhood: fields<Sent<typeof admin.setMemberNeighborhoodFn>>({ id: true, neighborhood: true }),
  add_note: fields<Sent<typeof admin.addNoteFn>>({ applicationId: true, memberId: true, body: true }),
  delete_note: fields<Sent<typeof admin.deleteNoteFn>>({ id: true }),
  add_logged_action: fields<Sent<typeof admin.addLoggedActionFn>>({ applicationId: true, memberId: true, kind: true, actionDate: true, note: true }),
  edit_logged_action: fields<Sent<typeof admin.editLoggedActionFn>>({ id: true, kind: true, actionDate: true, note: true }),
  remove_logged_action: fields<Sent<typeof admin.removeLoggedActionFn>>({ id: true }),
  restore_logged_action: fields<Sent<typeof admin.restoreLoggedActionFn>>({ id: true }),
  mint_personal_link: LINK,
  revoke_personal_link: LINK,
  mark_review_done: fields<Sent<typeof links.markReviewDoneFn>>({ id: true }),
  archive_message: fields<Sent<typeof admin.archiveMessageFn>>({ id: true }),
  create_neighborhood: fields<Sent<typeof admin.createNeighborhoodFn>>({ slug: true, name: true, color: true, sort_order: true }),
  update_neighborhood: fields<Sent<typeof admin.updateNeighborhoodFn>>({ slug: true, name: true, color: true, sort_order: true, active: true }),
  create_event: SAVE_EVENT,
  update_event: SAVE_EVENT,
  cancel_event: fields<Sent<typeof cal.cancelCalEventFn>>({ uid: true, note: true, business: true }),
  add_event_rsvp: [
    ...fields<Sent<typeof cal.addCalRsvpFn>>({ uid: true, rsvp: true, waitlisted: true, over: true, business: true }),
    ...under("rsvp", fields<RsvpInput>({ name: true, email: true, status: true, plusOnes: true, note: true, rsvpUid: true })),
  ],
  save_appointment_type: [
    ...fields<Sent<typeof cal.saveCalEventTypeFn>>({ eventType: true, business: true }),
    ...under("eventType", fields<EventTypeInput>({ id: true, title: true, slug: true, description: true, lengthInMinutes: true, seatsPerSlot: true, showAttendeeInfo: true, showAvailabilityCount: true })),
  ],
  set_headshot_request: fields<Sent<typeof admin.setBookingStatusFn>>({ id: true, status: true, was: true, date: true, time: true }),
  save_form: fields<Omit<CreateFormInput, "id">>({
    name: true, slug: true, intro: true, thanks: true, closed_message: true, open: true, one_per_email: true, opens_at: true, closes_at: true, max_responses: true, confirm: true, questions: true,
  }),
  update_form: fields<UpdateFormInput>({
    id: true, expected_version: true, name: true, slug: true, intro: true, thanks: true, closed_message: true, open: true, one_per_email: true, opens_at: true, closes_at: true, max_responses: true, confirm: true, questions: true,
  }),
  set_form_open: fields<Sent<typeof forms.setFormOpenFn>>({ id: true, open: true, message: true }),
  delete_form: fields<Sent<typeof forms.deleteAdminFormFn>>({ id: true }),
  set_membership_form_open: fields<Sent<typeof formsState.setMembershipFormOpenFn>>({ kind: true, open: true, message: true }),
  save_form_wording: fields<Sent<typeof formCopy.saveFormCopyFn>>({ form: true, values: true }),
  delete_post: fields<Sent<typeof feed.deletePostFn>>({ id: true }),
  delete_reply: fields<Sent<typeof feed.deleteReplyFn>>({ id: true }),
  close_application_as_duplicate: fields<Sent<typeof admin.closeAsDuplicateFn>>({ id: true, closed: true }),
  remove_application: fields<Sent<typeof admin.removeApplicationFn>>({ id: true, confirm: true }),
  remove_imported_member: fields<Sent<typeof admin.removeImportedMemberFn>>({ id: true, confirm: true }),
  remove_member_photo: fields<Sent<typeof admin.removeMemberPhotoFn>>({ member: true, imported: true, application: true, confirm: true }),
  set_member_photo: ["member", "imported", "application"],
  set_neighborhood_logo: ["slug"],
  set_event_cover: ["uid", "version", "business", "event.coverImageUrl"],
  // A flyer's draft is the editor's new event, field by field, with the keys flat: the flyer and the admin's answers fill the facts.
  create_event_from_flyer: fields<EventInput>({
    title: true, slug: true, description: true, category: true, coverImageUrl: true, startTime: true, endTime: true, timeZone: true, location: true,
    capacity: true, visibility: true, showAttendees: true, rsvp: true, mode: true, joinDetails: true, access: true,
  }),
  remove_member: fields<Sent<typeof admin.removeMemberFn>>({ id: true, confirm: true }),
  remove_message: fields<Sent<typeof admin.removeMessageFn>>({ id: true, confirm: true }),
  set_founding_cohort: fields<Sent<typeof admin.setFoundingCohortFn>>({ id: true, cohort: true, was: true }),
  set_nonprofit_verified: fields<Sent<typeof admin.setNonprofitVerifiedFn>>({ id: true, verified: true }),
  set_tier_source: fields<Sent<typeof admin.setTierSourceFn>>({ id: true, source: true }),
  refund_membership_payment: PAYMENT,
  cancel_membership_now: PAYMENT.filter((field) => field !== "attended"),
  give_business_trial: PAYMENT.filter((field) => field !== "attended"),
  end_business_trial: PAYMENT.filter((field) => field !== "attended"),
  set_awarded_badge: fields<Sent<typeof badges.setAwardedBadgeFn>>({ id: true, badge: true, awarded: true }),
  set_star_of_the_month: fields<Sent<typeof badges.setStarOfTheMonthFn>>({ month: true, id: true }),
  pick_monday_highlight: fields<Sent<typeof highlights.pickHighlightFn>>({ week: true, member: true, was: true }),
  clear_monday_highlight: fields<Sent<typeof highlights.clearHighlightFn>>({ week: true, member: true }),
  remove_market_item: fields<Sent<typeof market.removeMarketItemFn>>({ id: true, confirm: true }),
  set_weekly_question: fields<SetWeeklyInput>({ week: true, question: true, tab: true, choices: true, was: true }),
  remove_weekly_question: fields<Sent<typeof weekly.removeWeeklyQuestionFn>>({ week: true, confirm: true, answers: true }),
  remove_weekly_answer: fields<Sent<typeof weekly.removeWeeklyAnswerFn>>({ week: true, slug: true, confirm: true }),
  set_zoom_host: fields<Sent<typeof zoom.decideZoomHostFn>>({ id: true, was: true, status: true, date: true, time: true, wasDate: true, wasTime: true }),
  set_guest_waiver: fields<Sent<typeof guests.setGuestWaiverFn>>({ body: true, was: true }),
  refund_ticket: fields<Sent<typeof tickets.adminRefundTicketFn>>({ ticket: true, why: true }),
  refund_headshot: fields<Sent<typeof admin.refundHeadshotFn>>({ id: true, payment: true, reason: true, confirm: true }),
  change_mail: fields<Sent<typeof mail.changeMailFn>>({ id: true, action: true, thread: true }),
  reply_mail: fields<Sent<typeof mail.replyMailFn>>({ id: true, text: true, all: true }),
  compose_mail: fields<Sent<typeof mail.composeMailFn>>({ from: true, to: true, cc: true, subject: true, text: true }),
  forward_mail: fields<Sent<typeof mail.forwardMailFn>>({ id: true, to: true, cc: true, text: true }),
  reply_to_inbox_message: fields<Sent<typeof mail.replyToInboxFn>>({ id: true, text: true }),
  create_automation: fields<Sent<typeof automations.createAutomationFn>>({ name: true, graph: true }),
  update_automation: fields<Sent<typeof automations.saveAutomationFn>>({ id: true, name: true, graph: true, version: true, was: true }),
  duplicate_automation: fields<Sent<typeof automations.duplicateAutomationFn>>({ id: true }),
  delete_automation: fields<Sent<typeof automations.deleteAutomationFn>>({ id: true }),
  update_automation_step: fields<Sent<typeof automations.saveAutomationFn>>({ id: true, name: true, graph: true, version: true, was: true }),
  switch_automation_off: fields<Sent<typeof automations.setAutomationStatusFn>>({ id: true, on: true, version: true }),
  stop_automation_run: fields<Sent<typeof automations.stopRunFn>>({ runId: true }),
  introduce_members: fields<Omit<Sent<typeof intros.introduceFn>, "attempt">>({ a: true, b: true, note: true }),
  email_personal_link: LINK,
  // These pages' functions take any object (`Record<string, unknown>`), so the types can't name their fields: listed by hand.
  set_member_tier: ["id", "tier", "founding", "ambassador"],
  lift_article_limit: ["memberId"],
  remove_article: ["id"],
  remove_guestbook_note: ["id"],
  // The page's Duplicate fills its editor (eventCopy, copyOf) and saves through create_event's and save_form's functions;
  // these are what the Duplicate itself is given.
  duplicate_event: ["uid", "date", "business"],
  copy_built_in_form: ["form", "name", "slug"],
};

/** The fields Eve doesn't send, each with why: `<operation>.<field>`, or `*.<field>` for every operation that has it. */
export const FIELD_REASONS: Record<string, string> = {
  "*.confirm": "The page's own “are you sure”: the operation adds it once the admin has confirmed the card.",
  "*.was": "The status the page was showing: Eve's card is read again at Confirm and refused if it changed.",
  "*.action": "Which payment action it is: each one is an operation of its own.",
  "*.event.access.memberCents": "Worked out by the app from memberPrice, never sent.",
  "*.event.access.guestCents": "Worked out by the app from guestPrice, never sent.",
  "create_event.uid": "A new event has no uid; update_event takes it.",
  "create_event.version": "A new event has no version; update_event takes it.",
  "add_event_rsvp.rsvp.rsvpUid": "Cal's own id for an answer; the admin's RSVP is found by its email, and this is ignored.",
  "add_event_rsvp.over": "The waitlist card's own answer to “this event is full”; it goes only with waitlisted.",
  "add_event_rsvp.waitlisted": "The waitlist card's own check that she still waits; Eve adds whoever the admin names.",
  "update_form.open": "Opening and closing a form is set_form_open, with its own card.",
  "update_automation_step.name": "One step's settings change here; the name is update_automation's, with the whole graph.",
  "update_automation_step.graph": "The step's settings go in as `config`, put into the stored graph read again at Confirm.",
  "switch_automation_off.on": "This one only switches off: switching an automation on is the owner's open decision.",
  "switch_automation_off.version": "The card reads the automation again at Confirm and refuses one that changed.",
  "remove_weekly_question.answers": "How many answers the page was showing: Eve's card counts them, and is read again at Confirm.",
  ...Object.fromEntries(["title", "startTime", "endTime", "timeZone", "location", "mode", "joinDetails", "coverImageUrl"].map((field) => [
    `create_event_from_flyer.${field}`, "A fact of the flyer: the app takes it from its own reading, or from what the admin told Eve (answers), and never from a field the model retypes.",
  ])),
  "create_event_from_flyer.visibility": "A flyer only ever makes a draft: nobody else sees the event, and nobody is emailed, until the admin publishes it herself.",
  ...Object.fromEntries(["slug", "capacity", "showAttendees", "rsvp"].map((field) => [
    `create_event_from_flyer.${field}`, "Not on a flyer: the draft takes the editor's own starting value, and update_event changes it after the admin has looked.",
  ])),
  "set_event_cover.event.coverImageUrl": "The cover is the picture attached in the chat: Eve sends the upload's opaque id, and the server stores it and saves its URL.",
};

// ===== PENDING: the gaps found on 2026-12-20, being closed on other branches. =====
// When the branches are joined, delete each line whose operation now takes its field (the test names them), until the
// list is empty. Add nothing here: a new gap gets its field in the operation, or a reason above.
export const FIELDS_PENDING: string[] = [];
