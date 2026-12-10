// Server-only: admin Mail on Nataša's Gmail (docs/superpowers/specs/2026-12-08-gmail-admin-mail-design.md). Every
// function starts with requireAdmin and is a 404 while the settings are off. Lists read the header cache
// (sync.server.ts); a search asks Gmail but returns only messages the cache holds; open, actions and attachments touch
// only a cached (so club) message and check its fresh headers again. Replies go out through the site's own sender as
// EMAIL_FROM, and a copy is put into Gmail's Sent; when only the copy fails, the reply counts as sent and is never sent
// again. Every read and action is one audit_log row of ids.
import { randomBytes, randomUUID } from "node:crypto";
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import { tx, type DB } from "@/server/db";
import { sendEmail, siteFrom } from "@/server/email";
import {
  consentUrl, gmailApi, gmailConfig, gmailFailed, parseMessage, parseOr, revokeToken, openToken,
  type GmailConfig, type GmailMessage,
} from "@/server/gmail";
import { AccessError, requireAdmin } from "@/server/guard";
import { oneLine } from "@/server/notify";
import { HttpError } from "@/server/request";
import { bad, isObject, str } from "@/server/validate";
import { z } from "zod";
import { addressesIn, clubQuery, firstAddress, headerMap, isClubMail, searchWords } from "./club";
import { attachmentsOf, rawCopy, textOf, type Attachment } from "./mime";
import { CONNECT_MS } from "./routes.server";
import { accessFor, backfillProgress, dropGmail, staleClub, gmailState, listIds, setLabels, type CachedMessage } from "./sync.server";

export type MailView = "inbox" | "archived" | "all";
export type MailFilter = { view?: MailView; q?: string };
/** One message as a list shows it. */
export type MailSummary = {
  id: string; from: string; to: string; subject: string; at: string; unread: boolean; inbox: boolean; sent: boolean; attachments: boolean;
};
/** `connected`: Gmail is connected; `error`: the last sync's fixed code; `more`: the list was cut at LIST_SIZE;
 *  `fetching`: the first copy is still being made (how many of how many read; `total` null before the list is in). */
export type MailOverview = {
  account: string; connected: boolean; syncedAt: string | null; error: string | null; messages: MailSummary[]; more: boolean;
  fetching: { done: number; total: number | null } | null;
};
/** One message opened: its text (null when it has none), where a reply goes, its attachments, its place in Gmail. */
export type MailDetail = MailSummary & { cc: string; replyTo: string; text: string | null; files: Attachment[]; link: string };
export type ReplyOutcome = { sent: true; copied: boolean };

export const LIST_SIZE = 50;
export const REPLY_MAX = 10_000;
const TEXT_MAX = 100_000;
const QUERY_MAX = 200;
/** The view in Gmail's own words, so a search's hundred hits are all in the view asked for. */
const SEARCH_IN: Record<MailView, string> = { inbox: "in:inbox ", archived: "-in:inbox ", all: "" };
const VIEWS: Record<MailView, string> = {
  inbox: "inbox = 1 and spam = 0 and trash = 0",
  archived: "inbox = 0 and spam = 0 and trash = 0",
  all: "spam = 0 and trash = 0",
};

function config(): GmailConfig {
  const config = gmailConfig();
  if (!config) throw new AccessError("Mail isn’t set up on this site.", 404);
  return config;
}

const summary = (row: CachedMessage): MailSummary => ({
  id: row.id, from: row.from_addr, to: row.to_addr, subject: row.subject.trim() || "(no subject)",
  at: row.internal_date ? new Date(row.internal_date).toISOString() : "", unread: !!row.unread, inbox: !!row.inbox, sent: !!row.sent, attachments: !!row.attachments,
});

function filterOf(input: unknown): { view: MailView; q: string } {
  if (input !== undefined && !isObject(input)) throw bad("filter");
  const view = input?.view ?? "inbox";
  if (typeof view !== "string" || !(view in VIEWS)) throw bad("filter");
  const q = input?.q === undefined ? "" : oneLine(str(input.q, "search", QUERY_MAX));
  return { view: view as MailView, q };
}

const cached = (db: DB, id: string) => db.prepare("select * from gmail_messages where id = ? and spam = 0 and trash = 0").get(id) as CachedMessage | undefined;
const gone = () => new AccessError("That message isn’t in the club’s mail any more.", 404);

function idOf(input: unknown): string {
  const id = str(input, "message", 64);
  if (!/^[\w-]{1,64}$/.test(id)) throw bad("message");
  return id;
}

function audit(db: DB, actor: string, kind: string, id: string, detail?: Record<string, boolean>): void {
  try {
    tx(db, () => logAudit(db, { actor, kind, subject: { type: "gmail_message", id }, ...(detail ? { detail } : {}) }));
  } catch (error) {
    console.warn(`[mail] ${kind} done, but its audit row was not written: ${(error as Error | null)?.name ?? "error"}`);
  }
}

/** The club's mail from the cache, newest first; a search asks Gmail and keeps only what the cache holds. */
export async function mailOverview({ db, actor }: Ctx, input: unknown): Promise<MailOverview> {
  requireAdmin(db, actor);
  const c = config();
  const { view, q } = filterOf(input);
  const state = gmailState(db);
  const connected = !!state && state.sync_error !== "disconnected" && state.account === c.account;
  const head = {
    account: c.account, connected, syncedAt: state?.synced_at ?? null, error: state?.sync_error ?? null,
    fetching: connected && state ? backfillProgress(state, c) : null,
  };
  if (!connected || staleClub(state, c.club)) return { ...head, messages: [], more: false };
  let rows: CachedMessage[];
  if (q) {
    const words = searchWords(q);
    const ids = words ? await listIds(await accessFor(db, c), `${clubQuery(c.club)} ${SEARCH_IN[view]}${words}`, 100) : [];
    rows = ids.length
      ? db.prepare(`select * from gmail_messages where ${VIEWS[view]} and id in (select value from json_each(?)) order by internal_date desc, id desc limit ?`)
        .all(JSON.stringify(ids), LIST_SIZE + 1) as CachedMessage[]
      : [];
  } else {
    rows = db.prepare(`select * from gmail_messages where ${VIEWS[view]} order by internal_date desc, id desc limit ?`).all(LIST_SIZE + 1) as CachedMessage[];
  }
  return { ...head, messages: rows.slice(0, LIST_SIZE).map(summary), more: rows.length > LIST_SIZE };
}

/** The message as Gmail holds it now, only if it is still club mail; null when it isn't (its cache row goes). */
async function fresh(db: DB, c: GmailConfig, access: string, id: string): Promise<GmailMessage> {
  const raw = await gmailApi(access, `/messages/${encodeURIComponent(id)}`, { query: { format: "full" } });
  const message = raw === null ? null : parseMessage(raw);
  if (!message || !isClubMail(headerMap(message.payload?.headers), c.club)) {
    db.prepare("delete from gmail_messages where id = ?").run(id);
    throw gone();
  }
  return message;
}

const LabelAnswer = z.object({ labelIds: z.array(z.string()).optional() });

async function modify(db: DB, access: string, id: string, change: { addLabelIds?: readonly string[]; removeLabelIds?: readonly string[] }): Promise<void> {
  const answer = parseOr(LabelAnswer, await gmailApi(access, `/messages/${encodeURIComponent(id)}/modify`, { method: "POST", body: change }));
  setLabels(db, id, answer.labelIds ?? []);
}

/** Opens one message: its text and attachments, live from Gmail and not stored; marks it read there. */
/**
 * `markRead: false` reads it without touching its unread label in Gmail (Eve's read, which changes nothing, TWCN-20);
 * `wholeText` skips the Mail tab's display cut, for a caller that hands the text on in parts itself (Eve's open_mail).
 */
export async function openMail({ db, actor }: Ctx, input: unknown, { markRead = true, wholeText = false }: { markRead?: boolean; wholeText?: boolean } = {}): Promise<MailDetail> {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("message");
  const c = config();
  const id = idOf(input.id);
  const row = cached(db, id);
  if (!row) throw gone();
  const access = await accessFor(db, c);
  const message = await fresh(db, c, access, id);
  if (markRead && message.labelIds?.includes("UNREAD")) await modify(db, access, id, { removeLabelIds: ["UNREAD"] }).catch(() => undefined);
  audit(db, me.id, "mail.opened", id);
  const now = cached(db, id) ?? row;
  const h = headerMap(message.payload?.headers);
  const text = textOf(message.payload);
  return {
    ...summary(now), unread: markRead ? false : !!message.labelIds?.includes("UNREAD"), cc: h.get("cc") ?? "", replyTo: replyAddress(now),
    text: text === null || wholeText ? text : text.slice(0, TEXT_MAX), files: attachmentsOf(message.payload),
    link: `https://mail.google.com/mail/?authuser=${encodeURIComponent(c.account)}#all/${encodeURIComponent(message.threadId)}`,
  };
}

const ACTIONS = {
  read: { removeLabelIds: ["UNREAD"], kind: "mail.marked_read" },
  unread: { addLabelIds: ["UNREAD"], kind: "mail.marked_unread" },
  archive: { removeLabelIds: ["INBOX"], kind: "mail.archived" },
  inbox: { addLabelIds: ["INBOX"], kind: "mail.unarchived" },
} as const;
export type MailAction = keyof typeof ACTIONS;

/** Read, unread, archive or back to the inbox: the same label change in Gmail at once, and in the cache. */
export async function changeMail({ db, actor }: Ctx, input: unknown): Promise<{ done: true }> {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || typeof input.action !== "string" || !(input.action in ACTIONS)) throw bad("action");
  const c = config();
  const id = idOf(input.id);
  if (!cached(db, id)) throw gone();
  const { kind, ...change } = ACTIONS[input.action as MailAction];
  const access = await accessFor(db, c);
  await modify(db, access, id, change);
  audit(db, me.id, kind, id);
  return { done: true };
}

/** Where a reply goes: her Reply-To, else her address; the same recipients again for mail sent from here. */
const replyAddress = (row: CachedMessage) => firstAddress(row.sent ? row.to_addr : row.reply_to || row.from_addr);

export function replyText(input: unknown): string {
  const text = str(input, "reply", REPLY_MAX).replace(/\r\n?/g, "\n");
  if (!text.trim()) throw new AccessError("Write something to send.", 400);
  return text;
}

const reSubject = (subject: string) => {
  const s = oneLine(subject) || "(no subject)";
  return (/^re:/i.test(s) ? s : `Re: ${s}`).slice(0, 300);
};

/** References for the reply: the original's own, then its Message-ID, kept within Cloudflare's 2,048 bytes. */
function referencesOf(refs: string, parent: string): string {
  const ids = [...refs.split(/\s+/), parent].filter((x) => /^<[^<>\s]{1,996}>$/.test(x));
  while (ids.join(" ").length > 2000) ids.shift();
  return ids.join(" ");
}

const domainOf = (address: string) => address.split("@")[1] || "thewomenscollective.club";

/** Sends through the site's sender, then puts the copy into Gmail's Sent; only the send can fail the call. */
async function sendAndCopy(db: DB, c: GmailConfig, access: string, mail: { to: string; subject: string; text: string; threadId?: string; inReplyTo?: string; references?: string }): Promise<boolean> {
  const headers = { ...(mail.inReplyTo ? { "In-Reply-To": mail.inReplyTo } : {}), ...(mail.references ? { References: mail.references } : {}) };
  // A person's own words: the layout as a letter (no heading, badge or button), the plain text as she wrote it.
  const result = await sendEmail({ to: mail.to, subject: mail.subject, text: mail.text, look: { reply: true }, ...(Object.keys(headers).length ? { headers } : {}) });
  if (!result.sent) {
    throw result.reason === "not-configured"
      ? new HttpError("The site’s own mail isn’t set up, so nothing was sent.", 503, "MAIL_NOT_CONFIGURED")
      : new HttpError("The reply couldn’t be sent. Nothing went out; try again in a minute.", 502, "SEND_FAILED");
  }
  // Sent: from here on nothing may throw, so the admin never sends it twice.
  try {
    const raw = rawCopy({
      from: siteFrom(), to: mail.to, subject: mail.subject, text: mail.text, date: new Date(),
      messageId: `<${randomUUID()}@${domainOf(firstAddress(siteFrom()))}>`, inReplyTo: mail.inReplyTo, references: mail.references,
    });
    const answer = await gmailApi(access, "/messages", { method: "POST", query: { internalDateSource: "dateHeader" }, body: { raw, labelIds: ["SENT"], ...(mail.threadId ? { threadId: mail.threadId } : {}) } });
    return answer !== null;
  } catch {
    gmailFailed("none", "copy");
    return false;
  }
}

/** Replies to one club message: recipient, subject and threading from the original, the words from the admin. */
export async function replyMail({ db, actor }: Ctx, input: unknown): Promise<ReplyOutcome> {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("reply");
  const text = replyText(input.text);
  const c = config();
  const id = idOf(input.id);
  const row = cached(db, id);
  if (!row) throw gone();
  const to = replyAddress(row);
  if (!to) throw new AccessError("That message has no address to answer.", 400);
  const access = await accessFor(db, c);
  const parent = /^<[^<>\s]{1,996}>$/.test(row.message_id.trim()) ? row.message_id.trim() : undefined;
  const copied = await sendAndCopy(db, c, access, {
    to, subject: reSubject(row.subject), text, threadId: row.thread_id,
    ...(parent ? { inReplyTo: parent, references: referencesOf(row.refs, parent) } : {}),
  });
  audit(db, me.id, "mail.replied", id, { copied });
  return { sent: true, copied };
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

/** Answers a contact message or partnership inquiry by email, as the club, with a copy in Gmail's Sent. */
export async function replyToInbox({ db, actor }: Ctx, input: unknown): Promise<ReplyOutcome> {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("reply");
  const id = str(input.id, "message", 64);
  const text = replyText(input.text);
  const c = config();
  const row = db.prepare("select id, kind, name, email, message, created_at from inbox_messages where id = ?").get(id) as InboxRow | undefined;
  if (!row) throw new AccessError("That message is gone.", 404);
  if (addressesIn(row.email).length !== 1) throw new AccessError("That message has no address to answer.", 400);
  const access = await accessFor(db, c);
  const copied = await sendAndCopy(db, c, access, { to: row.email, subject: SUBJECTS[row.kind], text: `${text.trimEnd()}\n\n${quoted(row)}` });
  try {
    tx(db, () => logAudit(db, { actor: me.id, kind: "inbox.replied", subject: { type: "inbox_message", id: row.id }, detail: { kind: row.kind, copied } }));
  } catch (error) {
    console.warn(`[mail] inbox.replied done, but its audit row was not written: ${(error as Error | null)?.name ?? "error"}`);
  }
  return { sent: true, copied };
}

// ---------- connecting ----------

/** Starts Connect Gmail: a one-time state bound to this admin, and Google's consent page to send her to. */
export function connectGmail({ db, actor }: Ctx, now = Date.now()): { url: string } {
  const me = requireAdmin(db, actor);
  const c = config();
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  tx(db, () => {
    db.prepare("delete from gmail_connects where created_at < ? or user_id = ?").run(now - CONNECT_MS, me.id);
    db.prepare("insert into gmail_connects (state, user_id, verifier, created_at) values (?, ?, ?, ?)").run(state, me.id, verifier, now);
  });
  return { url: consentUrl(c, state, verifier) };
}

/** Disconnect: the token revoked at Google, then the connection and every cached header dropped. */
export async function disconnectGmail({ db, actor }: Ctx): Promise<{ done: true }> {
  const me = requireAdmin(db, actor);
  const c = config();
  const state = gmailState(db);
  const token = state ? openToken(state.token, c.key) : null;
  if (token) await revokeToken(token);
  dropGmail(db);
  tx(db, () => logAudit(db, { actor: me.id, kind: "gmail.disconnected" }));
  return { done: true };
}

