// One sample of every email the site sends, in the club's layout (TWCN-19): built by the senders' own text builders
// where they have one, so the preview (scripts/email-preview.ts) and the layout's tests (email-layout.test.ts) see the
// approved words as sent. A mail written inline in its sender is copied here as it is there and marked `copied`.
// Names, dates and links are samples. Needs APP_URL and BETTER_AUTH_SECRET (the one-click lines are signed).
import { EVE_DOWN_MAIL } from "@/features/eve/eve-alert.server";
import { KINDS, isRequired, type Group, type Kind } from "@/features/notifications/catalogue";
import {
  adminFormAnswerMail, adminGuestAcceptedMail, adminGuestRsvpMail, cardMissingMail, adminHeadshotMail, adminSummaryMail, guestAcceptedMail, guestbookApprovedMail, guestbookWaitingMail,
  headshotDecidedMail, mentionMail, messageMail, adminReportMail, newEventMail, newMemberMail, reminderMail, replyMail, summaryMail,
} from "@/features/notifications/texts";
import { DECLINE_SUBJECT, declineText } from "@/features/admin/decline-email";
import { cancelledMail, changedMail, rsvpMail, type EventFacts } from "@/features/cal/event-mail.server";
import { invitationEmail } from "@/features/guest-invites/guest-invites.server";
import { renewalEmail } from "@/features/billing/sweep.server";
import { donationThanksMail } from "@/features/donate/donate.server";
import { weeklyText } from "@/features/weekly/weekly-email.server";
import { automationEmail, tagValues } from "@/features/automations/engine.server";
import { contactEmail, eventConfirmation, eventRequestEmail, partnershipEmail } from "@/features/contact/contact.server";
import { confirmationEmail } from "@/features/forms/forms.server";
import { coffeeEmail } from "@/features/coffee/coffee.server";
import { adminZoomMail, adminZoomWithdrawnMail, zoomConfirmedMail, zoomDayMail, zoomDeclinedMail, zoomTakenBackMail } from "@/features/zoom/zoom-mail";
import { personalLinkMail } from "@/features/member-links/link-email";
import { introductionEmail } from "@/features/introductions/introductions.server";
import { verificationText, resetText } from "@/server/auth-texts";
import { confirmFooter } from "@/server/notify";
import { unsubscribeFooter, unsubscribeLine } from "@/server/unsubscribe";
import type { Email } from "@/server/email";
import type { Look } from "@/server/email-layout";
import type { Constellation } from "@/features/mail/senders";

export type Sample = { name: string; kind: Kind | null; mail: Email; copied?: true };

/**
 * What a person typed into a sample: a member's note or message, an admin's cancel note. Her words, not the club's, so the
 * test of the club's voice (`email-voice.test.ts`) leaves them out. Everything else in a sample is the club speaking.
 */
export const TYPED_WORDS = {
  coffee: "I loved your talk on Tuesday.", introduction: "You both run bakeries.", lead: "Do you cater events of 40?",
  contact: "Do you have room for one more at the market?", partnership: "We'd love to host a workshop.",
  proposal: "A pottery evening for beginners. I’d love to lead it.", host: "Tuesdays work best.", cancel: "The venue flooded. We're so sorry.",
} as const;

const ANA = "00000000-0000-4000-8000-0000000000a1";
const to = "ana@example.com";
const supper: EventFacts = { title: "Supper club", slug: "supper-club", startTime: "2026-12-15T00:00:00.000Z", endTime: "2026-12-15T02:00:00.000Z", timeZone: "America/New_York", location: "The Loft, 12 Main St" };
const zoom = { month: "2027-03", topic: "Pricing your work without apologizing", date: "2027-03-11", time: "18:30" };
const member = (full_name: string, n: number) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, email: `m${n}@example.com`, full_name, catalogue_number: 40 + n, neighborhood: "Astoria" });

/** An optional kind's mail as she gets it: its group's one-click lines under the text, as notify() adds them. */
const optional = (group: Group, text: string) => `${text.replace(/\s+$/, "")}\n\n${unsubscribeFooter(ANA, group)}`;

export function emailSamples(): Sample[] {
  const base = process.env.APP_URL!;
  const s = (name: string, kind: Kind | null, subject: string, text: string, look: Look = kind ? { kind } : {}, copied?: true): Sample =>
    ({ name, kind, mail: { to, subject, text, look }, ...(copied ? { copied } : {}) });
  const opt = (name: string, kind: Kind, m: { subject: string; text: string }, person?: string, constellation?: Constellation): Sample =>
    s(name, kind, m.subject, isRequired(kind) ? m.text : optional(KINDS[kind].group, m.text), { kind, ...(person ? { person } : {}), ...(constellation ? { constellation } : {}) });
  const reply = replyMail(base, "Ana", "Bea", false);
  const items = [reply, guestbookApprovedMail(base, "Ana", "Cora")];
  const coffee = coffeeEmail(member("Bea Ruiz", 2) as never, member("Ana Lima", 1) as never, TYPED_WORDS.coffee, true);
  const intro = introductionEmail("Cora Diaz", member("Ana Lima", 1) as never, member("Bea Ruiz", 2) as never, TYPED_WORDS.introduction);
  const invitation = invitationEmail("Ana Lima", "Gia Moss", { ...supper, uid: "e1" } as never, `${base}/guest#token=sample`);
  return [
    s("account.confirm_email", "account.confirm_email", "Confirm your email", verificationText(`${base}/confirm-email#token=sample`), { kind: "account.confirm_email", button: "Confirm your email" }),
    s("account.reset_password", "account.reset_password", "Reset your password", resetText(`${base}/reset-password?token=sample`), { kind: "account.reset_password", button: "Reset your password" }),
    s("application.received", "application.received", "We got your application", [
      "Hi Ana,", "", "Thank you for applying to The Women's Collective. We've received your application.", "", "What happens next:",
      "1. The collective reads every application and replies by email.",
      "2. Once you're approved, we send a welcome email, and your member card, events and the members' directory open to you.",
      "3. You can create your login now, with this email address:", `${base}/auth?mode=signup`, "", confirmFooter("membership application"),
    ].join("\n"), { kind: "application.received", button: "Create your login" }, true),
    s("decision.welcome", "decision.welcome", "Welcome to The Women’s Collective", `Dear Ana Lima,

Your application to The Women’s Collective has been approved. Welcome!

Sign in (or create your account with this email address) to set up your member card, see upcoming events and meet other members:
${base}/auth?mode=signup

Your account page opens with your welcome: five short prompts for your member card (under five minutes in total), up to two upcoming public events, if any, and how to show your card to other members when you’re ready.

We’re so glad you’re here.

The Women’s Collective
`, { kind: "decision.welcome", button: "Sign in" }, true),
    s("decision.decline", "decision.decline", DECLINE_SUBJECT, declineText("Ana Lima", `${base}/contact`)),
    s("payment.renewal", "payment.renewal", ...Object.values(renewalEmail("member_yearly", Date.UTC(2027, 0, 1), false, { cents: 24000, currency: "usd" })) as [string, string]),
    s("payment.failed", "payment.failed", "Your membership payment didn’t go through", [
      "We couldn’t take your membership payment. Stripe will try again over the next days; you keep your membership meanwhile.", "",
      "Sign in to see your membership and update your card:", `${base}/account`, "", "Questions? Write to info@thewomenscollective.club.",
    ].join("\n"), { kind: "payment.failed", button: "Update your card" }, true),
    s("ticket.confirmed", "ticket.confirmed", "Your ticket: Supper club", [
      "You're going to Supper club, Tue, Dec 15.", "Paid: $30.00, a member ticket. Stripe sends your receipt.", "",
      `Your RSVP is on your account: ${base}/account`, "", "Tickets aren't refunded when you can't go. If the event is cancelled, your ticket is refunded in full.",
      "Questions? Write to info@thewomenscollective.club.",
    ].join("\n"), undefined, true),
    s("event.rsvp_confirmation", "event.rsvp_confirmation", ...pick(rsvpMail(supper, { name: "Gia Moss", email: to }, "GOING", `${base}/rsvp#token=sample`))),
    opt("event.changed", "event.changed", changedMail(supper, { ...supper, startTime: "2026-12-16T00:00:00.000Z", endTime: "2026-12-16T02:00:00.000Z" }, { name: "Ana Lima", email: to })),
    opt("event.cancelled", "event.cancelled", cancelledMail(supper, { name: "Ana Lima", email: to }, TYPED_WORDS.cancel)),
    opt("event.reminder", "event.reminder", reminderMail(base, "Ana", { title: "Supper club", when: "Tue, Dec 15, 7:00 – 9:00 PM EST", where: "The Loft, 12 Main St", slug: "supper-club" })),
    opt("event.guest_accepted", "event.guest_accepted", guestAcceptedMail(base, "Ana", "Gia", "Supper club"), "Gia"),
    s("guest.invitation", "guest.invitation", invitation.subject, invitation.text, { kind: "guest.invitation", button: "Accept the invitation" }),
    opt("headshot.decided", "headshot.decided", headshotDecidedMail(base, "Ana", true)),
    s("zoom.decided", "zoom.decided", ...pick(zoomConfirmedMail(base, "Ana", zoom))),
    s("zoom.decided, its day", "zoom.decided", ...pick(zoomDayMail(base, "Ana", { ...zoom, date: "2027-03-18" }))),
    s("zoom.decided, declined", "zoom.decided", ...pick(zoomDeclinedMail(base, "Ana", zoom))),
    s("zoom.decided, taken back", "zoom.decided", ...pick(zoomTakenBackMail(base, "Ana", zoom))),
    s("admin.zoom_host", "admin.zoom_host", ...pick(adminZoomMail(base, "Ana Lima", zoom.month))),
    s("admin.zoom_withdrawn", "admin.zoom_withdrawn", ...pick(adminZoomWithdrawnMail(base, "Ana Lima", zoom))),
    opt("message.coffee", "message.coffee", coffee, "Bea Ruiz"),
    opt("message.introduction", "message.introduction", intro, "Bea Ruiz"),
    opt("message.lead", "message.lead", {
      subject: "A message from Bea Ruiz through your profile",
      text: ["Bea Ruiz, a member of the Collective, wrote to you through the lead form on your profile:", "", TYPED_WORDS.lead, "",
        `Her page: ${base}/members/bea-ruiz-42`, `All your messages: ${base}/account#leads`, "",
        "Replying to this email reaches the club, not her: write to her from her page or the directory."].join("\n"),
    }, "Bea Ruiz"),
    opt("message.received", "message.received", messageMail(base, "Ana", "Bea", "/messages"), "Bea"),
    opt("feed.reply", "feed.reply", reply, "Bea"),
    opt("feed.mention", "feed.mention", mentionMail(base, "Ana", "Bea", "/feed?post=p1"), "Bea"),
    opt("guestbook.waiting", "guestbook.waiting", guestbookWaitingMail(base, "Ana", "Bea"), "Bea"),
    opt("guestbook.approved", "guestbook.approved", guestbookApprovedMail(base, "Ana", "Cora"), "Cora"),
    opt("community.weekly_question", "community.weekly_question", { subject: "This week’s Lexicon question", text: weeklyText("Ana Lima", "What are you making this winter?", ["Bread", "Quilts", "Plans"]) }),
    // An admin's own words in an automation (/admin/automations), as the engine fills its tags; these are a sample.
    opt("automation.email", "automation.email", automationEmail({
      subject: "Welcome to the Collective, {{first_name}}",
      body: "Hi {{first_name}},\n\nYou’re in, and we’re so glad. Two things to do this week: add a portrait and say hello in the feed.\n\nYour account: {{account_link}}\n\nSee you soon,\nThe Women's Collective",
    }, tagValues("Ana Lima"))),
    opt("member.personal_link", "member.personal_link", personalLinkMail("review", "Ana", `${base}/review?t=sample`, 30)),
    opt("member.personal_link, Spotlight", "member.personal_link", personalLinkMail("spotlight", "Ana", `${base}/spotlight?t=sample`, 30)),
    // About her own constellation, so the banner is its (a Member's reading; a Business or Nonprofit member or an admin gets the club's, email-constellation.ts).
    opt("community.new_member", "community.new_member", newMemberMail(base, "Ana", "Fay New", "Western Queens"), "Fay New", "wq"),
    opt("community.new_event", "community.new_event", newEventMail(base, "Ana", { title: "Winter walk", when: "Sat, Jan 9, 10:00 AM", slug: "winter-walk" }, "Western Queens"), undefined, "wq"),
    s("summary.daily", null, ...pick(summaryMail(base, "Ana", "daily", items, [unsubscribeLine(ANA, "replies")]))),
    s("confirmation.contact", "confirmation.contact", "We got your message", ["Hi Ana,", "", "Thanks for writing to The Women's Collective. We've got your message and will reply when we can.", "", confirmFooter("contact form")].join("\n"), undefined, true),
    s("confirmation.form", "confirmation.form", ...pick(confirmationEmail({ to, name: "Ana Lima", form: "Winter market stalls" }))),
    s("admin.application", "admin.application", "New application: Ana Lima", [
      "Ana Lima has sent a membership application.", "", "Email: ana@example.com", "Constellation: North Brooklyn", "Neighborhood: Greenpoint",
      "Plan: Member", "Role: Baker", "Business: Lima Bakery", "Industry: Food and hospitality", "",
      `Read it in the Applications card: ${base}/admin/applications`,
    ].join("\n"), { kind: "admin.application", constellation: "nb" }, true),
    s("admin.contact", "admin.contact", ...pick(contactEmail({ name: "Ana Lima", email: to, message: TYPED_WORDS.contact, consent: true, topic: "A question about membership" } as never))),
    s("admin.partnership", "admin.partnership", ...pick(partnershipEmail({ name: "Ana Lima", email: to, message: TYPED_WORDS.partnership, consent: true, business: "Lima Bakery", interest: "Co-creating an event" } as never))),
    s("admin.headshot", "admin.headshot", ...pick(adminHeadshotMail(base, "Ana Lima"))),
    s("admin.guest_accepted", "admin.guest_accepted", ...pick(adminGuestAcceptedMail(base, "Ana Lima", "Supper club"))),
    s("admin.guest_rsvp", "admin.guest_rsvp", ...pick(adminGuestRsvpMail(base, "Gia Guest", "Supper club", "GOING", 1))),
    s("admin.card_missing", "admin.card_missing", ...pick(cardMissingMail(base, "Ana Lima", "Member", "January 4"))),
    s("admin.form_answer", "admin.form_answer", ...pick(adminFormAnswerMail(base, "Winter market stalls", "f1"))),
    s("admin.feed_report", "admin.feed_report", ...pick(adminReportMail(base, "/feed?post=p1"))),
    s("admin.system", "admin.system", "Admin Mail: Gmail is disconnected", "The site can no longer read the club’s mail in Gmail (the connection was removed, or the Google password changed). Any admin can connect it again on /admin → Inbox → Mail.", undefined, true),
    s("admin.eve_down", "admin.eve_down", EVE_DOWN_MAIL.subject, EVE_DOWN_MAIL.text, undefined, true),
    s("admin.summary", "admin.summary", ...pick(adminSummaryMail(base, { applications: 2, reviews: 1, inbox: 3, bookings: 0, zoom: 1, failedMail: 1, failedJobs: 0 }))),
    s("payment.reconfirm", "payment.reconfirm", "Please confirm your membership price", [
      "The price of your membership changed since you saved your card.", "",
      "We haven’t charged you, and your card stays saved. To go on at the new price, choose how to pay and save your card again here (the link works for 30 days):",
      `${base}/pay#t=sample`, "", "Questions? Write to info@thewomenscollective.club.",
    ].join("\n"), { kind: "payment.reconfirm", button: "Save your card" }, true),
    s("payment.cancel_confirmed", "payment.cancel_confirmed", "Your membership will end", [
      "You asked to end your membership. It stays active until January 1, 2027, and nothing more is charged.", "",
      `Changed your mind? Choose "Keep my membership" before then: ${base}/account/billing`,
    ].join("\n"), undefined, true),
    s("ticket.refunded", "ticket.refunded", "The event was cancelled: your ticket is refunded", [
      "The event you paid for was cancelled while your payment page was open, so we're refunding your $30.00 ticket in full.",
      "It reaches your card within 5–10 days.", "", "Questions? Write to info@thewomenscollective.club.",
    ].join("\n"), undefined, true),
    s("headshot.requested", "headshot.requested", "Your headshot request is in", [
      "We have your request for a headshot session on Saturday, January 9 (morning).", "Paid: $75.00. Stripe sends your receipt.", "",
      `We'll confirm the time on your account: ${base}/account#headshot`, "Changing the date keeps your payment.", "Questions? Write to info@thewomenscollective.club.",
    ].join("\n"), undefined, true),
    s("headshot.refunded", "headshot.refunded", "Your headshot payment is refunded", [
      "We refunded your $75.00 headshot payment in full.", "It reaches your card within 5–10 days.", "", "Questions? Write to info@thewomenscollective.club.",
    ].join("\n"), undefined, true),
    s("donation.thanks", "donation.thanks", ...pick(donationThanksMail(5000))),
    s("event.cancelled_paid", "event.cancelled_paid", ...pick(cancelledMail(supper, { name: "Ana Lima", email: to }, "", { cents: 3000, price: 3000, tickets: 1 }))),
    ...([
      { kind: "event_proposal", event_type: "Workshop", business: "", place: "", guests: "", message: TYPED_WORDS.proposal },
      { kind: "event_host", event_type: "Happy hour", business: "Lima Bakery", place: "Greenpoint", guests: "25", message: TYPED_WORDS.host },
    ] as const).flatMap((r) => {
      const input = { ...r, name: "Ana Lima", email: to, constellation: "North Brooklyn", consent: true as const, honeypot: "" };
      return [s(`admin.${r.kind}`, `admin.${r.kind}`, ...pick(eventRequestEmail(input)), { kind: `admin.${r.kind}`, constellation: "nb" }), s(`confirmation.${r.kind}`, `confirmation.${r.kind}`, ...pick(eventConfirmation(input)))];
    }),
    s("confirmation.partnership", "confirmation.partnership", "Thanks for reaching out about a partnership", ["Hi Ana,", "",
      "Thanks for writing about a partnership with The Women's Collective. We've got your inquiry and will be in touch.", "", confirmFooter("partnerships form")].join("\n"), undefined, true),
    s("admin.review", "admin.review", "Member review: Ana Lima", ["Ana Lima has sent a member review and answered.", "",
      `Read it, apply what it asks and mark it handled in the Member reviews card: ${base}/admin/reviews`].join("\n"), undefined, true),
    s("admin.spotlight", "admin.spotlight", "Spotlight answer: Ana Lima", ["Ana Lima has sent a Weekly Spotlight answer.", "",
      `Read it in the Spotlight answers card: ${base}/admin/spotlight`].join("\n"), undefined, true),
    s("admin.spot_open", "admin.spot_open", "A spot opened: Supper club", `Supper club has 1 spot open and 2 people on the waitlist.\n\nAdd the first in line from the event's page: ${base}/admin/events/e1\n`, undefined, true),
    s("admin.money", "admin.money", "A ticket payment didn't match its ticket",
      "Stripe says Checkout cs_sample was paid ($30.00), but it doesn't match ticket t1. Check it in Stripe's dashboard and refund it there if it shouldn't stand.", undefined, true),
    s("mail.reply", null, "Re: Market stalls", "Hi Ana,\n\nYes, there's a stall for you. We'll send the details next week.\n\nThe Women's Collective\n", { reply: true }),
  ];
}

const pick = (m: { subject: string; text: string }): [string, string] => [m.subject, m.text];
