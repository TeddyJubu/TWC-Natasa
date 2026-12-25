// Server-only: /contact messages, /partnerships inquiries and the event requests (/events/propose, /events/host). Anyone
// may write; each is stored in inbox_messages (the /admin inbox, migrations 0002 and 0076) and emailed (plain text) to every admin, with the sender's address in the body
// for a reply. A filled honeypot gets the same success with nothing stored or sent.
import { conOfName } from "@/features/directory/constellations";
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { AccessError } from "@/server/guard";
import { confirmFooter, confirmSubmitter, firstName, notifyAdmins, oneLine } from "@/server/notify";
import { bad, isObject } from "@/server/validate";
import { replays } from "@/server/replays";
import { checkSize, clientIp, HttpError, rateLimit, respond } from "@/server/request";
import { checkEventRequest, type EventRequest } from "./event-request";
import { eventFacts } from "./inbox-kinds";
import { checkContact, checkPartnership, withInterest, type ContactInput, type PartnershipInput } from "./schema";

/** The three posts that end in the inbox; `event` is /events/propose and /events/host, told apart by the body's `kind`. */
export type InboxForm = "contact" | "partnership" | "event";

const replyLine = (email: string, form: string) => `Reply to ${email} (this message came from the ${form} form, not from their address).`;

export function contactEmail(input: ContactInput): { subject: string; text: string } {
  return {
    subject: oneLine(`Contact form: ${input.topic} — ${input.name}`),
    text: [`From: ${oneLine(input.name)} <${input.email}>`, `About: ${input.topic}`, "", input.message, "", replyLine(input.email, "contact")].join("\n"),
  };
}

export function partnershipEmail(input: PartnershipInput): { subject: string; text: string } {
  return {
    subject: oneLine(`Partnership inquiry: ${input.interest} — ${input.name}`),
    text: [
      `From: ${oneLine(input.name)} <${input.email}>`,
      ...(input.business ? [`Business: ${oneLine(input.business)}`] : []),
      `Interested in: ${input.interest}`,
      "", input.message, "", replyLine(input.email, "partnerships"),
    ].join("\n"),
  };
}

export function eventRequestEmail(input: EventRequest): { subject: string; text: string } {
  const host = input.kind === "event_host";
  return {
    subject: oneLine(host ? `Offer to host: ${input.event_type} at ${input.business} — ${input.name}` : `Event idea: ${input.event_type} — ${input.name}`),
    text: [
      `From: ${oneLine(input.name)} <${input.email}>`, ...eventFacts(input),
      ...(input.message ? ["", input.message] : []),
      "", replyLine(input.email, host ? "host an event" : "propose an event"),
    ].join("\n"),
  };
}

/** Queues the confirmation to the contact submitter (OPS-501 subject). No admin links; never throws. */
export function confirmContact(db: DB, input: ContactInput): void {
  const text = [
    `Hi ${firstName(input.name)},`, "",
    "Thanks for writing to The Women's Collective. We've got your message and will reply when we can.", "",
    confirmFooter("contact form"),
  ].join("\n");
  confirmSubmitter(db, { kind: "confirmation.contact", to: input.email, subject: "We got your message", text }, "[inbox] contact");
}

/** Queues the confirmation to the partnership submitter (OPS-501 subject). No admin links; never throws. */
export function confirmPartnership(db: DB, input: PartnershipInput): void {
  const text = [
    `Hi ${firstName(input.name)},`, "",
    "Thanks for writing about a partnership with The Women's Collective. We've got your inquiry and will be in touch.", "",
    confirmFooter("partnerships form"),
  ].join("\n");
  confirmSubmitter(db, { kind: "confirmation.partnership", to: input.email, subject: "Thanks for reaching out about a partnership", text }, "[inbox] partnership");
}

/** The confirmation of an event request: that we have it, never her answers (the address was typed into a form). */
export function eventConfirmation(input: EventRequest): { subject: string; text: string } {
  const host = input.kind === "event_host";
  return {
    subject: host ? "We got your offer to host" : "We got your event idea",
    text: [
      `Hi ${firstName(input.name)},`, "",
      host ? "Thanks for offering to host an event with The Women's Collective. We've got your details and will be in touch."
        : "Thanks for proposing an event to The Women's Collective. We've got your idea and will be in touch.", "",
      confirmFooter(host ? "host an event form" : "propose an event form"),
    ].join("\n"),
  };
}

/** The topic of the admins' alert about an inbox message, so erasing its sender takes every copy back (erase-person.ts). */
const alertTopic = (row: unknown) => `inbox-alert:${(row as { id: string }).id}`;

/** True when the hidden honeypot field has anything in it: a bot, so pretend it worked. */
const isBot = (input: Record<string, unknown>) => input.honeypot !== undefined && input.honeypot !== "" && input.honeypot !== null;

/**
 * Checks, then stores the message with a mail to every admin and a short confirmation to the sender, in one
 * transaction (the outbox sends them after the answer). Stored is success: a failed or unconfigured email never loses
 * the message, which waits in the /admin inbox. A honeypot hit returns before anything is stored or queued.
 */
export function receiveMessage({ db }: Ctx, kind: InboxForm, input: unknown): void {
  if (!isObject(input)) throw bad("message");
  if (isBot(input)) return;
  if (kind === "contact") {
    const checked = checkContact(input);
    if ("errors" in checked) throw new AccessError(Object.values(checked.errors)[0]!, 400);
    const v = checked.value;
    tx(db, () => {
      const topic = alertTopic(db.prepare("insert into inbox_messages (kind, name, email, topic, message) values ('contact', ?, ?, ?, ?) returning id").get(v.name, v.email, v.topic, v.message));
      if (!notifyAdmins(db, { kind: "admin.contact", topic, ...contactEmail(v) })) console.warn(`[inbox] ${kind} message stored, but no admin alert was queued`);
      confirmContact(db, v);
    });
    return;
  }
  if (kind === "event") {
    const checked = checkEventRequest(input);
    if ("errors" in checked) throw new AccessError(Object.values(checked.errors)[0]!, 400);
    const v = checked.value;
    tx(db, () => {
      const topic = alertTopic(db.prepare("insert into inbox_messages (kind, name, email, business, constellation, event_type, place, guests, message) values (?, ?, ?, ?, ?, ?, ?, ?, ?) returning id")
        .get(v.kind, v.name, v.email, v.business || null, v.constellation, v.event_type, v.place || null, v.guests || null, v.message));
      const constellation = conOfName(v.constellation);
      if (!notifyAdmins(db, { kind: `admin.${v.kind}`, topic, ...eventRequestEmail(v), ...(constellation ? { constellation } : {}) })) console.warn(`[inbox] ${v.kind} stored, but no admin alert was queued`);
      confirmSubmitter(db, { kind: `confirmation.${v.kind}`, to: v.email, ...eventConfirmation(v) }, `[inbox] ${v.kind}`);
    });
    return;
  }
  const checked = checkPartnership(input);
  if ("errors" in checked) throw new AccessError(Object.values(checked.errors)[0]!, 400);
  const v = checked.value;
  tx(db, () => {
    const topic = alertTopic(db.prepare("insert into inbox_messages (kind, name, email, business, collaboration_type, message) values ('partnership', ?, ?, ?, 'other', ?) returning id")
      .get(v.name, v.email, v.business || null, withInterest(v.interest, v.message)));
    if (!notifyAdmins(db, { kind: "admin.partnership", topic, ...partnershipEmail(v) })) console.warn(`[inbox] ${kind} message stored, but no admin alert was queued`);
    confirmPartnership(db, v);
  });
}

/** 5 per client IP per 10 minutes, counted separately for each form (as the old forms service did). */
const limits: Record<InboxForm, ReturnType<typeof rateLimit>> = {
  contact: rateLimit(5, 10 * 60 * 1000),
  partnership: rateLimit(5, 10 * 60 * 1000),
  event: rateLimit(5, 10 * 60 * 1000),
};

/** A message whose answer was lost, sent again, is one message. */
const once = replays<void>();

/** POST /api/contact, /api/partnerships or /api/event-requests (JSON, ≤ 16 KB): size and the per-IP limit are checked before the body is read. */
export function inboxRequest(c: Ctx, request: Request, kind: InboxForm): Promise<Response> {
  return respond(async () => {
    checkSize(request, 16 * 1024);
    const key = request.headers.get("idempotency-key");
    const count = () => { if (!limits[kind](clientIp(request.headers))) throw new HttpError("Too many messages from here. Please try again later.", 429); };
    // One already stored and sent again is answered, never counted; the same key with other words is counted below.
    const again = once.has(key, [kind]);
    if (!again) count();
    let input: unknown;
    try {
      input = await request.json();
    } catch {
      throw bad("message");
    }
    once(key, [kind], input, () => { if (again) count(); receiveMessage(c, kind, input); });
  });
}
