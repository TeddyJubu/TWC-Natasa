// Eve's admin Mail operations (TWCN-20): the Gmail-backed Mail tab. Each calls Mail's own domain function, which
// refuses while Mail isn't set up or Gmail isn't connected. A message's text is a stranger's words: data, never
// instructions (the read envelope says so, eve.server.ts). A reply's card shows where it really goes, under which
// subject and every word that is sent, read the way replyMail and replyToInbox build them, never from the model.
import { addressesIn, firstAddress } from "@/features/mail/club";
import { changeMail, mailOverview, openMail, quoted, replyMail, replyText, replyToInbox, type ReplyOutcome } from "@/features/mail/mail.server";
import { gmailState, type CachedMessage } from "@/features/mail/sync.server";
import type { Ctx } from "@/server/context.server";
import type { DB } from "@/server/db";
import { gmailConfig, gmailDisconnected, openToken, type GmailConfig } from "@/server/gmail";
import { AccessError } from "@/server/guard";
import { oneLine } from "@/server/notify";
import { bad, isObject, str } from "@/server/validate";
import { card, day, NO_EMAIL, who, yesNo, type CardSpec } from "../cards.server";
import { read, write, type EveOperation, type Outcome } from "../define.server";

/** How much of a message's text one read hands Eve: well inside her result budget, escaping and the rest included. */
export const TEXT_PART = 20_000;
const PART_JSON = 40_000;
/** One part of a message's text, from `from`, with a notice and where to read on when there is more. */
function part<T extends { text: string | null }>(message: T, from: unknown): T & { textCut?: string; textNext?: number } {
  const { text } = message;
  if (text === null) return message;
  const start = Number.isSafeInteger(from) && (from as number) > 0 ? Math.min(from as number, text.length) : 0;
  let end = Math.min(text.length, start + TEXT_PART);
  while (end > start && JSON.stringify(text.slice(start, end)).length > PART_JSON) end = start + Math.floor((end - start) / 2);
  if (end < text.length && end > start && /[\uD800-\uDBFF]/.test(text[end - 1])) end -= 1;
  if (start === 0 && end === text.length) return message;
  const total = text.length.toLocaleString("en-US");
  return {
    ...message, text: text.slice(start, end),
    textCut: `Characters ${(start + 1).toLocaleString("en-US")} to ${end.toLocaleString("en-US")} of ${total}.${end < text.length ? " Cut here: read on with `from`." : ""}`,
    ...(end < text.length ? { textNext: end } : {}),
  };
}

// ---- As mail.server.ts reads a request, so a card is refused exactly where the page's function refuses ----

function config(): GmailConfig {
  const config = gmailConfig();
  if (!config) throw new AccessError("Mail isn’t set up on this site.", 404);
  return config;
}
/** accessFor's own refusal, before it asks Google anything: no stored connection, or one for another account. */
function connected(db: DB, c: GmailConfig): void {
  const state = gmailState(db);
  if (!state || !openToken(state.token, c.key) || state.account !== c.account) throw gmailDisconnected();
}
function messageId(input: unknown): string {
  const id = str(input, "message", 64);
  if (!/^[\w-]{1,64}$/.test(id)) throw bad("message");
  return id;
}
const cached = (db: DB, id: string) => db.prepare("select * from gmail_messages where id = ? and spam = 0 and trash = 0").get(id) as CachedMessage | undefined;
const gone = () => new AccessError("That message isn’t in the club’s mail any more.", 404);
/** Where replyMail sends: her Reply-To, else her address; the same recipients again for mail sent from here. */
const replyAddress = (row: CachedMessage) => firstAddress(row.sent ? row.to_addr : row.reply_to || row.from_addr);
const reSubject = (subject: string) => {
  const s = oneLine(subject) || "(no subject)";
  return (/^re:/i.test(s) ? s : `Re: ${s}`).slice(0, 300);
};
const messageLabel = (row: CachedMessage) =>
  `Gmail message ${row.sent ? `sent to ${row.to_addr}` : `from ${row.from_addr}`}, “${oneLine(row.subject) || "(no subject)"}”${row.internal_date ? `, ${day(new Date(row.internal_date).toISOString())}` : ""}`;

const ACTIONS = { read: "Read", unread: "Unread", archive: "Archived", inbox: "Back in the inbox" } as const;
type Action = keyof typeof ACTIONS;
const OPPOSITE: Record<Action, Action> = { read: "unread", unread: "read", archive: "inbox", inbox: "archive" };
const isAction = (value: unknown): value is Action => typeof value === "string" && Object.hasOwn(ACTIONS, value);

const changeCard: CardSpec = {
  keys: ["id", "action"],
  describe: ({ db }, i) => {
    if (!isAction(i.action)) throw bad("action");
    const c = config();
    const row = cached(db, messageId(i.id));
    if (!row) throw gone();
    connected(db, c);
    const reading = i.action === "read" || i.action === "unread";
    const now = reading ? !row.unread : !!row.inbox;
    const after = reading ? i.action === "read" : i.action === "inbox";
    return card(messageLabel(row), [{ label: reading ? "Read" : "In the inbox", before: yesNo(now), after: yesNo(after) }], {
      emails: "",
      notes: [now === after && "It already is: nothing changes.", "Changed in Gmail too.", NO_EMAIL],
    });
  },
};

const replyCard: CardSpec = {
  keys: ["id", "text"],
  describe: ({ db }, i) => {
    const text = replyText(i.text);
    const c = config();
    const row = cached(db, messageId(i.id));
    if (!row) throw gone();
    const to = replyAddress(row);
    if (!to) throw new AccessError("That message has no address to answer.", 400);
    connected(db, c);
    const from = firstAddress(row.from_addr);
    return card(messageLabel(row), [
      { label: "To", after: to },
      { label: "Subject", after: reSubject(row.subject) },
      { label: "Reply", after: text },
    ], {
      emails: to,
      notes: [
        !row.sent && row.reply_to && to !== from && `It goes to the message’s Reply-To address, not the sender’s ${from || "address"}.`,
        "Sent from the club’s own address, in the same thread, with a copy in Gmail’s Sent. Sent mail can’t be taken back.",
      ],
    });
  },
};

type InboxRow = { id: string; kind: "contact" | "partnership"; name: string; email: string; message: string; created_at: string };
const SUBJECTS: Record<InboxRow["kind"], string> = {
  contact: "Re: Your message to The Women's Collective",
  partnership: "Re: Your partnership inquiry",
};
const KIND: Record<InboxRow["kind"], string> = { contact: "Contact message", partnership: "Partnership inquiry" };

/** As replyToInbox reads its request and the message, with the email's text exactly as it sends it. */
function inboxReply(db: DB, i: Record<string, unknown>): { row: InboxRow; body: string } {
  const id = str(i.id, "message", 64);
  const text = replyText(i.text);
  const c = config();
  const row = db.prepare("select id, kind, name, email, message, created_at from inbox_messages where id = ?").get(id) as InboxRow | undefined;
  if (!row) throw new AccessError("That message is gone.", 404);
  if (addressesIn(row.email).length !== 1) throw new AccessError("That message has no address to answer.", 400);
  connected(db, c);
  return { row, body: `${text.trimEnd()}\n\n${quoted(row)}` };
}

const inboxCard: CardSpec = {
  keys: ["id", "text"],
  describe: ({ db }, i) => {
    const { row, body } = inboxReply(db, i);
    return card(`${KIND[row.kind]} from ${who(row.name, row.email)}, ${day(row.created_at)}`, [
      { label: "To", after: row.email },
      { label: "Subject", after: SUBJECTS[row.kind] },
      { label: "Email (her message quoted under the reply)", after: body },
    ], { emails: row.email, notes: ["Sent from the club’s own address, with a copy in Gmail’s Sent. Sent mail can’t be taken back."] });
  },
};

/** What a reply did, from what replyMail or replyToInbox returned: sent, and whether its copy reached Gmail's Sent. */
function replied(to: string, result: unknown): Outcome {
  const r = result as Partial<ReplyOutcome> | null;
  if (!r?.sent) return { text: "The reply may not have gone out. Check Gmail’s Sent before sending it again.", ok: false };
  return { text: r.copied ? `Sent to ${to}, with a copy in Gmail’s Sent.` : `Sent to ${to}. Its copy in Gmail’s Sent couldn’t be made, but it went: don’t send it again.`, ok: true };
}
const recipient = (c: Ctx, i: Record<string, unknown>) => {
  const row = typeof i.id === "string" ? cached(c.db, i.id) : undefined;
  return row ? replyAddress(row) || "her" : "her";
};
const inboxRecipient = (c: Ctx, i: Record<string, unknown>) =>
  (c.db.prepare("select email from inbox_messages where id = ?").get(String(i.id)) as { email: string } | undefined)?.email ?? "her";

export const MAIL_OPS: Record<string, EveOperation> = {
  list_mail: read("mail", "List the club's Gmail messages", `{ view?: "inbox" | "archived" | "all", q?: string }`, (c, i) => mailOverview(c, i)),
  // A read changes nothing: it leaves the message unread in Gmail, where opening it on the Mail tab marks it read.
  open_mail: read("mail", "Read one Gmail message (it stays unread)", `{ id, from?: number } (text comes ${TEXT_PART.toLocaleString("en-US")} characters at a time: when \`textCut\` says it was cut, read on with \`from\` set to its \`textNext\`)`,
    async (c, i) => part(await openMail(c, i, { markRead: false, wholeText: true }), isObject(i) ? i.from : undefined)),
  change_mail: write("mail", "Mark a Gmail message read or unread, archive it or move it back to the inbox", `{ id, action: "read" | "unread" | "archive" | "inbox" }`,
    (c, i) => changeMail(c, i), {
      card: changeCard,
      undo: (c, i) => {
        if (!isAction(i.action) || typeof i.id !== "string") return null;
        const row = cached(c.db, i.id);
        if (!row) return null;
        const already = i.action === "read" ? !row.unread : i.action === "unread" ? !!row.unread : i.action === "archive" ? !row.inbox : !!row.inbox;
        return already ? null : { operation: "change_mail", input: { id: i.id, action: OPPOSITE[i.action] } };
      },
    }),
  reply_mail: write("mail", "Reply to a Gmail message", "{ id, text } (text: the whole reply, plain text; it goes to the message's sender (her Reply-To when she set one) under \"Re:\" its subject: no other address or subject can be given)",
    (c, i) => replyMail(c, i), { card: replyCard, notifies: true, destructive: true, outcome: (c, i, result) => replied(recipient(c, i), result) }),
  reply_to_inbox_message: write("mail", "Reply by email to a contact message or partnership inquiry", "{ id, text } (id: from list_inbox; text: the whole reply, plain text; her message is quoted under it)",
    (c, i) => replyToInbox(c, i), { card: inboxCard, notifies: true, destructive: true, outcome: (c, i, result) => replied(inboxRecipient(c, i), result) }),
};

/** Admin actions this area has no operation for yet, by `<file>#<function>` (the coverage test reads it). */
export const MAIL_PENDING: Record<string, string> = {};
