// Server-only: club mail for /admin (docs/superpowers/specs/2026-12-08-mailflare-design.md §4). Every function starts
// with requireAdmin and reads through Mailflare (src/server/mailflare.ts): nothing of a message is stored here, and the
// browser gets only the fields below, never Mailflare's HTML. A reply takes its recipient, subject and threading from
// the original as Mailflare holds it (or, from the Inbox, from inbox_messages), so the browser chooses only the words.
// Each reply is one audit_log row of ids, written after Mailflare has accepted the send.
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import { tx } from "@/server/db";
import { bareAddress, siteSender } from "@/server/email";
import { AccessError, requireAdmin } from "@/server/guard";
import { listMessages, mailflareConfig, markRead, sendMessage, type Mailbox, type MailflareConfig, type MailRow } from "@/server/mailflare";
import { oneLine } from "@/server/notify";
import { bad, isObject, str } from "@/server/validate";

/** One message as a list shows it. */
export type MailSummary = {
  id: string; direction: "inbound" | "outbound"; from: string; to: string; subject: string; snippet: string;
  at: string; read: boolean; spam: boolean; failed: boolean;
};
/** `more`: Mailflare's newest 100 held fewer than a list's worth of mail to show (the rest drafts, Trash, spam or the
 * site's own mail), so older mail is only in Mailflare or a search. */
export type MailOverview = { mailboxes: string[]; mailbox: string; messages: MailSummary[]; more: boolean };
/** One message opened: its plain text (null when it has none), where a reply goes, and its address in Mailflare. */
export type MailDetail = MailSummary & { cc: string | null; replyTo: string; text: string | null; link: string };
export type MailFilter = { mailbox?: string; q?: string; spam?: boolean };

/** The list shows the newest 50 that are not drafts or in Trash (spam only when asked); opening one looks among 100.
 * The site's own mail to a club address (a sign-in link, a password reset, an alert) is never shown: every admin reads
 * Club mail, and a reset link for an account on a club address would let any of them take that account over. */
export const LIST_SIZE = 50;
const LOOK_AT = 100;
export const REPLY_MAX = 10_000;
const TEXT_MAX = 100_000;
const QUERY_MAX = 200;

function config(): MailflareConfig {
  const config = mailflareConfig();
  if (!config) throw new AccessError("Club mail isn’t set up on this site.", 404);
  return config;
}

function mailboxOf(config: MailflareConfig, address: unknown): Mailbox {
  if (address === undefined || address === "") return config.mailboxes[0]!;
  const found = typeof address === "string" ? config.mailboxes.find((m) => m.address === address.toLowerCase()) : undefined;
  if (!found) throw new AccessError("That mailbox isn’t one of the club’s.", 400);
  return found;
}

function filterOf(input: unknown): { q?: string; spam: boolean } {
  if (input !== undefined && !isObject(input)) throw bad("filter");
  const q = input?.q === undefined ? "" : oneLine(str(input.q, "search", QUERY_MAX));
  if (input?.spam !== undefined && typeof input.spam !== "boolean") throw bad("filter");
  return { ...(q ? { q } : {}), spam: input?.spam === true };
}

function isoOf(value: string | number): string {
  const ms = typeof value === "number" ? (value < 1e12 ? value * 1000 : value) : Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}

// Mailflare files a message by its status (inbox, archived, spam, trash…); trashedAt is only Trash's and Spam's
// clean-up clock, and spamVerdict the classifier's first guess, which a move out of Spam leaves as it was.
const isSpam = (row: MailRow) => row.status === "spam";
const fromSite = (row: MailRow) => row.direction === "inbound" && bareAddress(row.fromAddr) === siteSender();
const shown = (row: MailRow, spam: boolean) =>
  !["trash", "draft", "template"].includes(row.status) && !fromSite(row) && (spam || !isSpam(row));

function summary(row: MailRow): MailSummary {
  return {
    id: row.id, direction: row.direction, from: row.fromAddr, to: row.toAddr,
    subject: row.subject?.trim() || "(no subject)", snippet: (row.snippet ?? "").slice(0, 300),
    at: isoOf(row.createdAt), read: row.read, spam: isSpam(row), failed: row.status === "failed",
  };
}

async function rows(config: MailflareConfig, mailbox: Mailbox, filter: { q?: string; spam: boolean }): Promise<{ list: MailRow[]; full: boolean }> {
  const all = await listMessages(config, mailbox.id, { q: filter.q, limit: LOOK_AT });
  return { list: all.filter((row) => shown(row, filter.spam)), full: all.length >= LOOK_AT };
}

/** The chosen mailbox's newest messages, and the club mailboxes to choose from. */
export async function mailOverview({ db, actor }: Ctx, input: unknown): Promise<MailOverview> {
  requireAdmin(db, actor);
  const c = config();
  const mailbox = mailboxOf(c, isObject(input) ? input.mailbox : undefined);
  const { list, full } = await rows(c, mailbox, filterOf(input));
  return {
    mailboxes: c.mailboxes.map((m) => m.address), mailbox: mailbox.address, messages: list.slice(0, LIST_SIZE).map(summary),
    more: full && list.length < LIST_SIZE,
  };
}

async function original(c: MailflareConfig, input: Record<string, unknown>): Promise<{ mailbox: Mailbox; row: MailRow }> {
  const mailbox = mailboxOf(c, input.mailbox);
  const id = str(input.id, "message", 200);
  const filter = filterOf({ q: input.q, spam: input.spam });
  let row = (await rows(c, mailbox, filter)).list.find((r) => r.id === id);
  // Opening a message marks it read, so a search for unread mail no longer finds it: look again without that term.
  const unfiltered = filter.q?.replace(/(^|\s)-?is:(un)?read(?=\s|$)/gi, " ").trim();
  if (!row && unfiltered !== undefined && unfiltered !== filter.q) {
    row = (await rows(c, mailbox, unfiltered ? { ...filter, q: unfiltered } : { spam: filter.spam })).list.find((r) => r.id === id);
  }
  if (!row) throw new AccessError("That message isn’t in this list any more. Open the mailbox in Mailflare to find it.", 404);
  return { mailbox, row };
}

function linkTo(c: MailflareConfig, row: MailRow): string {
  const folder = row.direction === "outbound" ? "sent" : isSpam(row) ? "spam" : "inbox";
  return `${c.url}/${folder}/${encodeURIComponent(row.id)}`;
}

/** Opens one message of the list (the same mailbox and search), as plain text, and marks it read in Mailflare. */
export async function openMail({ db, actor }: Ctx, input: unknown): Promise<MailDetail> {
  requireAdmin(db, actor);
  if (!isObject(input)) throw bad("message");
  const c = config();
  const { row } = await original(c, input);
  // Best effort: a message that stays unread in Mailflare is no reason to refuse to show it (the failure is logged).
  if (!row.read && row.direction === "inbound") await markRead(c, row.userId, row.id).catch(() => undefined);
  const text = row.textBody?.trim() ? row.textBody.slice(0, TEXT_MAX) : null;
  return { ...summary(row), read: true, cc: row.ccAddr || null, replyTo: replyAddress(row), text, link: linkTo(c, row) };
}

function replyText(input: unknown): string {
  const text = str(input, "reply", REPLY_MAX).replace(/\r\n?/g, "\n");
  if (!text.trim()) throw new AccessError("Write something to send.", 400);
  return text;
}

const reSubject = (subject: string | null | undefined) => {
  const s = oneLine(subject ?? "") || "(no subject)";
  return (/^re:/i.test(s) ? s : `Re: ${s}`).slice(0, 300);
};

const messageIds = (value: string | null | undefined) => (value ?? "").split(/\s+/).filter((id) => id.length > 2 && id.length <= 998);

function recorded(write: () => void): void {
  try {
    write();
  } catch (error) {
    console.warn(`[mail] reply sent, but its audit row was not written: ${(error as Error | null)?.name ?? "error"}`);
  }
}

/** Where a reply goes: her Reply-To, else her address; the same recipients again for mail sent from here. */
const replyAddress = (row: MailRow) => (row.direction === "outbound" ? row.toAddr : row.replyTo || row.fromAddr);

/** Replies to one message of the list from the mailbox it is in: to its Reply-To or sender (to its recipients when it was sent from here). */
export async function replyMail({ db, actor }: Ctx, input: unknown): Promise<{ sent: true }> {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("reply");
  const text = replyText(input.text);
  const c = config();
  const { mailbox, row } = await original(c, input);
  const to = replyAddress(row);
  const parent = row.providerMessageId ?? undefined;
  const references = [...messageIds(row.references), ...(parent ? [parent] : [])].slice(-20);
  await sendMessage(c, {
    mailboxId: mailbox.id, from: mailbox.address, to, subject: reSubject(row.subject), text,
    ...(parent ? { inReplyTo: parent } : {}), ...(references.length ? { references } : {}), ...(row.threadId ? { threadId: row.threadId } : {}),
  });
  recorded(() => tx(db, () => logAudit(db, { actor: me.id, kind: "mail.replied", subject: { type: "mail", id: row.id }, detail: { mailbox: mailbox.id } })));
  return { sent: true };
}

type InboxRow = { id: string; kind: "contact" | "partnership"; name: string; email: string; message: string; created_at: string };

const SUBJECTS: Record<InboxRow["kind"], string> = {
  contact: "Re: Your message to The Women's Collective",
  partnership: "Re: Your partnership inquiry",
};

/** Her message quoted under the reply, so the answer reads on its own in her mail. */
export function quoted(row: Pick<InboxRow, "kind" | "name" | "message" | "created_at">): string {
  const day = row.created_at.slice(0, 10);
  const form = row.kind === "contact" ? "contact form" : "partnerships form";
  const lines = row.message.replace(/\r\n?/g, "\n").split("\n").map((line) => `> ${line}`);
  return [`On ${day}, ${oneLine(row.name)} wrote through our ${form}:`, ...lines].join("\n");
}

/** Answers a contact message or partnership inquiry by email, from a club mailbox, to the address she gave. */
export async function replyToInbox({ db, actor }: Ctx, input: unknown): Promise<{ sent: true }> {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("reply");
  const id = str(input.id, "message", 64);
  const text = replyText(input.text);
  const c = config();
  const mailbox = mailboxOf(c, input.mailbox);
  const row = db.prepare("select id, kind, name, email, message, created_at from inbox_messages where id = ?").get(id) as InboxRow | undefined;
  if (!row) throw new AccessError("That message is gone.", 404);
  await sendMessage(c, {
    mailboxId: mailbox.id, from: mailbox.address, to: row.email, subject: SUBJECTS[row.kind],
    text: `${text.trimEnd()}\n\n${quoted(row)}`,
  });
  recorded(() => tx(db, () => logAudit(db, { actor: me.id, kind: "inbox.replied", subject: { type: "inbox_message", id: row.id }, detail: { kind: row.kind, mailbox: mailbox.id } })));
  return { sent: true };
}
