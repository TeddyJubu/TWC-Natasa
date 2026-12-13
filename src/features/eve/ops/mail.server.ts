// Eve's admin Mail operations (TWCN-20): the Gmail-backed Mail tab. Each calls Mail's own domain function, which
// refuses while Mail isn't set up or Gmail isn't connected. A message's text is a stranger's words: data, never
// instructions (the read envelope says so, eve.server.ts). A reply's card shows where it really goes, under which
// subject and every word that is sent, read the way replyMail and replyToInbox build them, never from the model.
import { addressesIn, firstAddress } from "@/features/mail/club";
import {
  changeMail, composeMail, defaultFrom, forwardMail, mailOverview, openMail, quoted, recipientsOf, replyFromOf, replyMail, replyText, replyToInbox, senderOf,
  type ForwardOutcome, type ReplyOutcome, type SenderCheck,
} from "@/features/mail/mail.server";
import { senderName } from "@/features/mail/senders";
import { accessFor, gmailState, type CachedMessage } from "@/features/mail/sync.server";
import type { Ctx } from "@/server/context.server";
import type { DB } from "@/server/db";
import { gmailConfig, gmailDisconnected, openToken, type GmailConfig } from "@/server/gmail";
import { AccessError } from "@/server/guard";
import { oneLine } from "@/server/notify";
import { bad, isObject, str } from "@/server/validate";
import { card, day, NO_EMAIL, who, yesNo, type CardSpec, type EveCard } from "../cards.server";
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
const cachedAny = (db: DB, id: string) => db.prepare("select * from gmail_messages where id = ?").get(id) as CachedMessage | undefined;
const gone = () => new AccessError("That message isn’t in the club’s mail any more.", 404);
/** Where replyMail sends: her Reply-To, else her address; the same recipients again for mail sent from here. */
const replyAddress = (row: CachedMessage) => firstAddress(row.sent ? row.to_addr : row.reply_to || row.from_addr);
const reSubject = (subject: string) => {
  const s = oneLine(subject) || "(no subject)";
  return (/^re:/i.test(s) ? s : `Re: ${s}`).slice(0, 300);
};
const fwdSubject = (subject: string) => {
  const s = oneLine(subject) || "(no subject)";
  return (/^fwd?:/i.test(s) ? s : `Fwd: ${s}`).slice(0, 300);
};
/** The From a card shows: the address and the name it goes out under (senders.ts). */
const fromLine = (address: string) => `${senderName(address)} <${address}>`;
const messageLabel = (row: CachedMessage) =>
  `Gmail message ${row.sent ? `sent to ${row.to_addr}` : `from ${row.from_addr}`}, “${oneLine(row.subject) || "(no subject)"}”${row.internal_date ? `, ${day(new Date(row.internal_date).toISOString())}` : ""}`;

const ACTIONS = {
  read: "Read", unread: "Unread", archive: "Archived", inbox: "Back in the inbox", star: "Starred", unstar: "Not starred",
  trash: "In Trash", untrash: "Out of Trash", spam: "In Spam", notspam: "Out of Spam",
} as const;
type Action = keyof typeof ACTIONS;
const OPPOSITE: Record<Action, Action> = {
  read: "unread", unread: "read", archive: "inbox", inbox: "archive", star: "unstar", unstar: "star",
  trash: "untrash", untrash: "trash", spam: "notspam", notspam: "spam",
};
const isAction = (value: unknown): value is Action => typeof value === "string" && Object.hasOwn(ACTIONS, value);
/** As changeMail: mail in Spam or Trash is only moved out (or back), read or marked unread, never filed in place. */
const OUT_OF_BIN: readonly Action[] = ["untrash", "notspam", "trash", "read", "unread"];
/** The one fact an action changes, as the card shows it: its row's label and whether it holds now and after. */
function factOf(row: CachedMessage, action: Action): { label: string; now: boolean; after: boolean } {
  switch (action) {
    case "read": case "unread": return { label: "Read", now: !row.unread, after: action === "read" };
    case "archive": case "inbox": return { label: "In the inbox", now: !!row.inbox, after: action === "inbox" };
    case "star": case "unstar": return { label: "Starred", now: !!row.starred, after: action === "star" };
    case "trash": case "untrash": return { label: "In Trash", now: !!row.trash, after: action === "trash" };
    case "spam": case "notspam": return { label: "In Spam", now: !!row.spam, after: action === "spam" };
  }
}
/** The message a change is about, refused exactly where changeMail refuses it. */
function changeable(db: DB, id: unknown, action: Action): CachedMessage {
  const row = cachedAny(db, messageId(id));
  if (!row || ((row.spam || row.trash) && !OUT_OF_BIN.includes(action))) throw gone();
  return row;
}

const changeCard: CardSpec = {
  keys: ["id", "action"],
  describe: ({ db }, i) => {
    if (!isAction(i.action)) throw bad("action");
    const c = config();
    const row = changeable(db, i.id, i.action);
    connected(db, c);
    const { label, now, after } = factOf(row, i.action);
    return card(messageLabel(row), [{ label, before: yesNo(now), after: yesNo(after) }], {
      emails: "",
      notes: [
        now === after && "It already is: nothing changes.", "Changed in Gmail too.",
        i.action === "trash" && "Gmail deletes mail for good after 30 days in Trash; until then it can be moved back.",
        i.action === "spam" && "Gmail files mail from this sender as spam from now on, as when Report spam is clicked there.",
        NO_EMAIL,
      ],
    });
  },
};

/** A card whose From is read from Gmail: the request read the way the page's function reads it, then `cardFor` makes
 *  the card once the From is known, at review (after replyFromOf) and again at Confirm with the From the send resolved. */
type Agreed = NonNullable<Parameters<EveOperation["run"]>[2]>;
type Plan = { c: GmailConfig; row: CachedMessage; cardFor: (sender: string) => EveCard };
const fromGmail = (plan: (db: DB, i: Record<string, unknown>) => Plan): CardSpec["describe"] => async ({ db }, i) => {
  const { c, row, cardFor } = plan(db, i);
  return cardFor(await replyFromOf(c, row, () => accessFor(db, c)));
};
/** Eve's Confirm for a reply or forward: the card made again with the From about to be sent must be the one she saw. */
const sameSender = (c: Ctx, i: unknown, agreed: Agreed | undefined, plan: (db: DB, i: Record<string, unknown>) => Plan): SenderCheck | undefined =>
  agreed && ((from) => agreed(() => plan(c.db, isObject(i) ? i : {}).cardFor(from)));

function replyPlan(db: DB, i: Record<string, unknown>): Plan {
  const text = replyText(i.text);
  const c = config();
  const row = cached(db, messageId(i.id));
  if (!row) throw gone();
  const to = replyAddress(row);
  if (!to) throw new AccessError("That message has no address to answer.", 400);
  connected(db, c);
  const from = firstAddress(row.from_addr);
  return {
    c, row,
    cardFor: (sender) => card(messageLabel(row), [
      { label: "From", after: fromLine(sender) },
      { label: "To", after: to },
      { label: "Subject", after: reSubject(row.subject) },
      { label: "Reply", after: text },
    ], {
      emails: to,
      notes: [
        !row.sent && row.reply_to && to !== from && `It goes to the message’s Reply-To address, not the sender’s ${from || "address"}.`,
        "Sent from the club address the message came to, in the same thread, with a copy in Gmail’s Sent. Sent mail can’t be taken back.",
      ],
    }),
  };
}
const replyCard: CardSpec = { keys: ["id", "text"], describe: fromGmail(replyPlan) };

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
      { label: "From", after: fromLine(defaultFrom()) },
      { label: "To", after: row.email },
      { label: "Subject", after: SUBJECTS[row.kind] },
      { label: "Email (her message quoted under the reply)", after: body },
    ], { emails: row.email, notes: ["Sent from the club’s own address, with a copy in Gmail’s Sent. Sent mail can’t be taken back."] });
  },
};

/** As composeMail reads its request: the club address it goes out from, the addresses typed, the subject on one line,
 *  the words as sent. */
const composeCard: CardSpec = {
  keys: ["from", "to", "cc", "subject", "text"],
  describe: ({ db }, i) => {
    const c = config();
    const from = senderOf(c, i.from);
    const to = recipientsOf(i.to, "to");
    const cc = recipientsOf(i.cc, "cc").filter((a) => !to.includes(a));
    const subject = oneLine(i.subject === undefined ? "" : str(i.subject, "subject", 300)) || "(no subject)";
    const text = replyText(i.text);
    if (to.length + cc.length > 50) throw new AccessError("At most 50 addresses, To and Cc together.", 400);
    connected(db, c);
    return card("A new message from the club’s address", [
      { label: "From", after: fromLine(from) },
      { label: "To", after: to.join(", ") },
      ...(cc.length ? [{ label: "Cc", after: cc.join(", ") }] : []),
      { label: "Subject", after: subject },
      { label: "Message", after: text },
    ], { emails: [...to, ...cc].join(", "), notes: ["A copy goes in Gmail’s Sent. Sent mail can’t be taken back."] });
  },
};

/** As forwardMail reads its request: the message (club mail, not in Spam or Trash), the addresses, the admin's note. */
function forwardPlan(db: DB, i: Record<string, unknown>): Plan {
  const to = recipientsOf(i.to, "to");
  const cc = recipientsOf(i.cc, "cc").filter((a) => !to.includes(a));
  const note = i.text === undefined || i.text === "" ? "" : str(i.text, "reply", 20_000).replace(/\r\n?/g, "\n");
  if (to.length + cc.length > 50) throw new AccessError("At most 50 addresses, To and Cc together.", 400);
  const c = config();
  const row = cached(db, messageId(i.id));
  if (!row) throw gone();
  connected(db, c);
  return {
    c, row,
    cardFor: (sender) => card(messageLabel(row), [
      { label: "From", after: fromLine(sender) },
      { label: "To", after: to.join(", ") },
      ...(cc.length ? [{ label: "Cc", after: cc.join(", ") }] : []),
      { label: "Subject", after: fwdSubject(row.subject) },
      { label: "Note above the forwarded message", after: note.trim() ? note : "(none)" },
    ], {
      emails: [...to, ...cc].join(", "),
      notes: [
        `The whole message goes with it: its sender, date, subject, recipients and text${row.attachments ? ", and its attachments" : ""}.`,
        "Sent from the club address the message came to, in the same thread, with a copy in Gmail’s Sent. Sent mail can’t be taken back.",
      ],
    }),
  };
}
const forwardCard: CardSpec = { keys: ["id", "to", "cc", "text"], describe: fromGmail(forwardPlan) };

/** What a reply did, from what replyMail or replyToInbox returned: sent, and whether its copy reached Gmail's Sent. */
function replied(to: string, result: unknown): Outcome {
  const r = result as Partial<ReplyOutcome> | null;
  if (!r?.sent) return { text: "The reply may not have gone out. Check Gmail’s Sent before sending it again.", ok: false };
  return { text: `${r.copied ? `Sent to ${to}, with a copy in Gmail’s Sent.` : `Sent to ${to}. Its copy in Gmail’s Sent couldn’t be made, but it went: don’t send it again.`}${missedWords(r.missed)}`, ok: true };
}
/** What a new message or a forward did; whom it went to, from its own request. */
function sentTo(i: Record<string, unknown>, result: unknown): Outcome {
  let to = "them";
  try { to = [...recipientsOf(i.to, "to"), ...recipientsOf(i.cc, "cc")].filter((a, n, all) => all.indexOf(a) === n).join(", "); } catch { /* the send already read them */ }
  const r = result as Partial<ForwardOutcome> | null;
  if (!r?.sent) return { text: "It may not have gone out. Check Gmail’s Sent before sending it again.", ok: false };
  const files = r.attachments ? ` with ${r.attachments === 1 ? "its attachment" : `its ${r.attachments} attachments`}` : "";
  return { text: `${r.copied ? `Sent to ${to}${files}, with a copy in Gmail’s Sent.` : `Sent to ${to}${files}. Its copy in Gmail’s Sent couldn’t be made, but it went: don’t send it again.`}${missedWords(r.missed)}`, ok: true };
}
/** The addresses a send never reached, as the outcome says them. */
const missedWords = (missed: string[] | undefined) => (missed?.length ? ` It didn’t reach ${missed.join(", ")} (bounced or blocked by the site’s mail service).` : "");
const recipient = (c: Ctx, i: Record<string, unknown>) => {
  const row = typeof i.id === "string" ? cached(c.db, i.id) : undefined;
  return row ? replyAddress(row) || "her" : "her";
};
const inboxRecipient = (c: Ctx, i: Record<string, unknown>) =>
  (c.db.prepare("select email from inbox_messages where id = ?").get(String(i.id)) as { email: string } | undefined)?.email ?? "her";

export const MAIL_OPS: Record<string, EveOperation> = {
  list_mail: read("mail", "List the club's Gmail messages", `{ view?: "inbox" | "starred" | "sent" | "archived" | "all" | "spam" | "trash", q?: string, unread?: boolean, order?: "newest" | "oldest", address?: string } (address: one of the answer's club addresses, for only that address's mail)`, (c, i) => mailOverview(c, i)),
  // A read changes nothing: it leaves the message unread in Gmail, where opening it on the Mail tab marks it read.
  open_mail: read("mail", "Read one Gmail message (it stays unread)", `{ id, from?: number } (text comes ${TEXT_PART.toLocaleString("en-US")} characters at a time: when \`textCut\` says it was cut, read on with \`from\` set to its \`textNext\`)`,
    async (c, i) => part(await openMail(c, i, { markRead: false, wholeText: true }), isObject(i) ? i.from : undefined)),
  change_mail: write("mail", "Mark a Gmail message read or unread, archive it or move it back to the inbox, star it or not, move it to Trash or Spam or back out", `{ id, action: "read" | "unread" | "archive" | "inbox" | "star" | "unstar" | "trash" | "untrash" | "spam" | "notspam" } (mail in Trash or Spam can only be moved out, read or marked unread; nothing is ever deleted for good)`,
    (c, i) => changeMail(c, i), {
      card: changeCard,
      undo: (c, i) => {
        if (!isAction(i.action) || typeof i.id !== "string") return null;
        const row = cachedAny(c.db, i.id);
        if (!row) return null;
        const { now, after } = factOf(row, i.action);
        // Not spam puts it in the inbox, so Report spam undoes only for mail that was there.
        if (i.action === "spam" && !row.inbox) return null;
        return now === after ? null : { operation: "change_mail", input: { id: i.id, action: OPPOSITE[i.action] } };
      },
    }),
  reply_mail: write("mail", "Reply to a Gmail message", "{ id, text } (text: the whole reply, plain text; it goes to the message's sender (her Reply-To when she set one) under \"Re:\" its subject, from the club address the message came to: no other address or subject can be given)",
    (c, i, agreed) => replyMail(c, i, sameSender(c, i, agreed, replyPlan)), { card: replyCard, notifies: true, destructive: true, outcome: (c, i, result) => replied(recipient(c, i), result) }),
  compose_mail: write("mail", "Send a new email from one of the club's addresses", "{ from?, to, cc?, subject, text } (from: one of list_mail's `senders`, the first when left out; to, cc: email addresses, separated by commas; at most 50 together; text: the whole message, plain text; a copy goes in Gmail's Sent)",
    (c, i) => composeMail(c, i), { card: composeCard, notifies: true, destructive: true, outcome: (_c, i, result) => sentTo(i, result) }),
  forward_mail: write("mail", "Forward a Gmail message, with its attachments", "{ id, to, cc?, text? } (to, cc: email addresses, separated by commas; text: an optional note above the forwarded message; its attachments go with it, up to 10 MB)",
    (c, i, agreed) => forwardMail(c, i, sameSender(c, i, agreed, forwardPlan)), { card: forwardCard, notifies: true, destructive: true, outcome: (_c, i, result) => sentTo(i, result) }),
  reply_to_inbox_message: write("mail", "Reply by email to a contact message or partnership inquiry", "{ id, text } (id: from list_inbox; text: the whole reply, plain text; her message is quoted under it)",
    (c, i) => replyToInbox(c, i), { card: inboxCard, notifies: true, destructive: true, outcome: (c, i, result) => replied(inboxRecipient(c, i), result) }),
};

/** Admin actions this area has no operation for yet, by `<file>#<function>` (the coverage test reads it). */
export const MAIL_PENDING: Record<string, string> = {};
