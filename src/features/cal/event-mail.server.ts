// Server-only: telling the people on an event (Going, Maybe, the waitlist) that it was cancelled or moved. Cal keeps
// the RSVPs but writes to no one when an admin changes a community event, so the site does. Plain text, one email per
// person, each a row in the outbox (src/server/outbox.ts, task E-15a), whose worker sends, retries and records it; a
// failed send never undoes the change.
import { appUrl } from "@/server/email";
import { firstName, oneLine } from "@/server/notify";
import type { TicketTold } from "@/features/tickets/queue.server";
import { formatRange } from "./time";
import { formatCents, RSVP_PLACE_NAME, type OutsideRsvp } from "./types";

/** `location` is where it is as everyone is shown it; `joinDetails`, the call's link or dial-in, only in the mail to someone who answered. */
export type EventFacts = {
  title: string; slug: string; startTime: string; endTime: string; timeZone: string; location: string | null; joinDetails?: string | null; rsvp?: OutsideRsvp | null;
};
export type Recipient = { name: string; email: string };

const when = (e: EventFacts) => formatRange(e.startTime, e.endTime, e.timeZone, "en-US");
const page = (e: EventFacts) => `${appUrl()}/events/${encodeURIComponent(e.slug)}`;
/** Why she is written to: an answer or a waitlist place of her own, a friend's invitation, or the invitation she sent. */
const WHY = { rsvp: "you RSVP'd to this event or joined its waitlist", invited: "a member invited you to this event", inviter: "you invited a guest to this event" } as const;
const footer = (why: keyof typeof WHY = "rsvp") => `You're getting this because ${WHY[why]}.\n\nThe Women's Collective\n`;

/** An admin's note, kept as written but without control characters, and short. */
export const cleanNote = (note: unknown) =>
  typeof note === "string" ? note.replace(/[^\P{Cc}\n]/gu, "").trim().slice(0, 1000) : "";

/** What moved: only the time, the place and the call matter to someone who is coming. */
export function changedFacts(before: EventFacts, after: EventFacts): boolean {
  return Date.parse(before.startTime) !== Date.parse(after.startTime) || Date.parse(before.endTime) !== Date.parse(after.endTime)
    || (before.location ?? "").trim() !== (after.location ?? "").trim() || (before.joinDetails ?? "").trim() !== (after.joinDetails ?? "").trim();
}

/** Her refund in words: a ticket in full, or what is left of one refunded in part; two when an earlier one's refund had failed. */
function refundLine({ cents, price, tickets }: Pick<TicketTold, "cents" | "price" | "tickets">): string {
  const whole = tickets > 1 ? `Your ${tickets} tickets are refunded: ${formatCents(cents)} in all`
    : cents < price ? `The remaining ${formatCents(cents)} of your ${formatCents(price)} ticket is refunded` : `Your ${formatCents(cents)} ticket is refunded in full`;
  return `${whole}; it reaches your card within 5–10 days.\n\n`;
}

/** `refund`: what the cancel refunds of a ticket she bought here (SYE-79). */
export function cancelledMail(e: EventFacts, to: Recipient, note: string, refund?: Pick<TicketTold, "cents" | "price" | "tickets">, why?: "invited" | "inviter") {
  return {
    kind: refund !== undefined ? "event.cancelled_paid" as const : "event.cancelled" as const,
    to: to.email,
    subject: oneLine(`Cancelled: ${e.title}`),
    text: `Hi ${firstName(to.name)},\n\n${oneLine(e.title)} (${when(e)}) has been cancelled.\n\n${note ? `${note}\n\n` : ""}`
      + (refund !== undefined ? refundLine(refund) : "")
      + `Sorry to miss you there. Here's what else is coming up: ${appUrl()}/events\n\n${footer(why)}`,
  };
}

/** `stands`: she holds no answer, only a place on the waitlist or a friend's invitation still to accept. `noPage`: she can't open the event's page (a members-only event's guest), so she is sent to the link in her own confirmation. `ticket`: she paid for her place here, whose answer the event's page doesn't change. */
export function changedMail(before: EventFacts, after: EventFacts, to: Recipient, { noPage = false, stands, ticket }: { noPage?: boolean; stands?: "waiting" | "invited"; ticket?: "member" | "guest" } = {}) {
  const place = (after.location ?? "").trim();
  return {
    kind: "event.changed" as const,
    to: to.email,
    subject: oneLine(`New details: ${after.title}`),
    text: `Hi ${firstName(to.name)},\n\n${oneLine(after.title)} has new details.\n\n`
      + `When: ${when(after)}\n${place ? `Where: ${oneLine(place)}\n` : ""}${after.joinDetails ? `Join: ${oneLine(after.joinDetails)}\n` : ""}\n`
      + `It was: ${when(before)}${(before.location ?? "").trim() ? `, ${oneLine(before.location!.trim())}` : ""}\n\n`
      + (after.rsvp
        ? `RSVPs for this event are now on ${RSVP_PLACE_NAME[after.rsvp.place]}: ${after.rsvp.url}\n`
        : stands === "invited" ? "Your invitation still stands: accept it with the link in the email that invited you.\n"
        : stands === "waiting" ? `You’re still on the waitlist, not on the list of who’s going${noPage ? "." : `. The event page: ${page(after)}`}\n`
        : ticket === "member" ? `Your ticket still stands. If you can't make it now, say so on your account: ${appUrl()}/account\n`
        : noPage || ticket ? "Your answer still stands. If you can't make it now, change it with the link in the email that confirmed your answer.\n"
        : `Your answer still stands. If you can't make it now, change it on the event page: ${page(after)}\n`)
      + `If you saved it to your calendar, ${after.rsvp ? "add it again from there" : "change it there too"} so the time is right.\n\n${footer(stands === "invited" ? "invited" : "rsvp")}`,
  };
}

const ANSWERED = { GOING: "You’re going to", MAYBE: "You said maybe to", NOT_GOING: "You can’t make it to" } as const;
const SUBJECT = { GOING: "You’re going", MAYBE: "You said maybe", NOT_GOING: "You can’t make it" } as const;

/**
 * A guest's confirmation of her answer (task E-15b; owner's answer to question 10): what she said, where and when, the
 * call's details if she is Going or Maybe (the one way a guest is given them), and her link to change it. The link's
 * token is in the fragment, so it reaches no server log and no other site.
 */
/** `business`: the calendar she answered on, kept in the event's link; `membersOnly`: no link to a page she may not open. */
export function rsvpMail(
  e: EventFacts, to: Recipient, status: keyof typeof ANSWERED, manageUrl: string, { business, membersOnly = false, guests = 0 }: { business?: string; membersOnly?: boolean; guests?: number } = {},
) {
  const eventPage = membersOnly ? "" : ` The event's page: ${page(e)}${business ? `?business=${encodeURIComponent(business)}` : ""}`;
  const place = (e.location ?? "").trim();
  const join = status !== "NOT_GOING" ? (e.joinDetails ?? "").trim() : "";
  return {
    kind: "event.rsvp_confirmation" as const,
    to: to.email,
    subject: oneLine(`${SUBJECT[status]}: ${e.title}`),
    text: `Hi ${firstName(to.name)},\n\n${ANSWERED[status]} ${oneLine(e.title)}.\n\n`
      + `When: ${when(e)}\n${place ? `Where: ${oneLine(place)}\n` : ""}${join ? `Join: ${oneLine(join)}\n` : ""}${status === "GOING" && guests ? `Bringing: ${guests} ${guests === 1 ? "guest" : "guests"}\n` : ""}\n`
      + `To change your answer, open your link: ${manageUrl}\nIt works once; each change sends you a new one.${eventPage}\n\n`
      + "You’re getting this because this address was used to RSVP on our site. If that wasn’t you, you can ignore it.\n\nThe Women's Collective\n",
  };
}

/** Each address once, case-insensitively, first name seen wins. */
export function uniqueRecipients(people: Recipient[]): Recipient[] {
  const seen = new Map<string, Recipient>();
  for (const p of people) {
    const key = p.email.trim().toLowerCase();
    if (key && !seen.has(key)) seen.set(key, { name: p.name, email: key });
  }
  return [...seen.values()];
}
