// What the admin inbox holds (inbox_messages, migrations 0002 and 0076) and the words each kind goes by in the Inbox, the
// emails, Admin activity and Eve's cards. Client-safe: no server import.
export const INBOX_KINDS = {
  contact: { title: "Contact message", noun: "a contact message", form: "contact form", reply: "Re: Your message to The Women's Collective" },
  partnership: { title: "Partnership inquiry", noun: "a partnership inquiry", form: "partnerships form", reply: "Re: Your partnership inquiry" },
  event_proposal: { title: "Event idea", noun: "an event idea", form: "propose an event form", reply: "Re: Your event idea" },
  event_host: { title: "Offer to host", noun: "an offer to host", form: "host an event form", reply: "Re: Your offer to host an event" },
} as const;
/** The topic a reported private message is filed under (kind `contact`; src/features/messages/messages.server.ts), never one of the contact form's own. */
export const REPORT_TOPIC = "Reported message";
export const REPORT_FOR_EVE = "A member reported a private message. Its words and her reason are only on /admin/inbox.";
/** An inbox row as Eve may see it: a reported private message without its words, which never go to her model's provider. */
export const inboxForEve = <T extends { topic?: string | null; message: string }>(m: T): T => (m.topic === REPORT_TOPIC ? { ...m, message: REPORT_FOR_EVE } : m);

export type InboxKind = keyof typeof INBOX_KINDS;

/** "a partnership inquiry" for a stored kind; one this release doesn't know is "a message". */
export const inboxNoun = (kind: unknown): string => (typeof kind === "string" && Object.hasOwn(INBOX_KINDS, kind) ? INBOX_KINDS[kind as InboxKind].noun : "a message");

/** The facts only an event request has; null (or absent) on the other kinds and where she left one blank. */
export type EventFacts = { business?: string | null; constellation?: string | null; event_type?: string | null; place?: string | null; guests?: string | null };

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** An event request's answers as "Label: value" lines, in the form's order; none for the other kinds. */
export function eventFacts(m: EventFacts & { kind: string }): string[] {
  const facts: [string, string | null | undefined][] =
    m.kind === "event_proposal" ? [["Constellation", m.constellation], ["Type of event", m.event_type]]
    : m.kind === "event_host" ? [["Constellation", m.constellation], ["Venue or business", m.business], ["Address or neighborhood", m.place], ["How many guests fit", m.guests], ["Would like to host", m.event_type]]
    : [];
  return facts.flatMap(([label, value]) => (value ? [`${label}: ${oneLine(value)}`] : []));
}

/** Everything she sent, to read in one piece: an event request's answers, then her own words (an offer to host may have none). */
export const inboxText = (m: EventFacts & { kind: string; message: string }): string =>
  [eventFacts(m).join("\n"), m.message].filter(Boolean).join("\n\n");
