// Server-only: admin Mail on Nataša's Gmail (docs/superpowers/specs/2026-12-08-gmail-admin-mail-design.md). Every
// function starts with requireAdmin and is a 404 while the settings are off. Lists read the header cache
// (sync.server.ts); a search asks Gmail but returns only messages the cache holds; open, actions and attachments touch
// only a cached (so club) message and check its fresh headers again. Replies go out through the site's own sender, From
// the club address the message came to (else EMAIL_FROM; a new message From the club address chosen, checked here),
// under that address's name (senders.ts), and a copy is put into Gmail's Sent; when only the copy fails, the reply
// counts as sent and is never sent again. Every read and action is one audit_log row of ids.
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
import { INBOX_KINDS, inboxText, type EventFacts, type InboxKind } from "@/features/contact/inbox-kinds";
import { z } from "zod";
import { addressParts, badAddresses, notAddresses } from "./addresses";
import { addressesIn, clubAddressOf, clubQuery, firstAddress, headerMap, isClubMail, namesAddress, searchWords } from "./club";
import { attachmentsOf, htmlToText, partById, rawCopy, textOf, type Attachment } from "./mime";
import { senderName } from "./senders";
import { CONNECT_MS, attachmentBytes } from "./routes.server";
import { accessFor, backfillProgress, dropGmail, gmailState, listIds, metadata, rowOf, setLabels, staleClub, store, type CachedMessage } from "./sync.server";

/** The mailboxes the header cache can back: Gmail's own labels on club mail (Drafts aren't kept: a draft isn't mail). */
export type MailView = "inbox" | "starred" | "sent" | "archived" | "all" | "spam" | "trash";
export const MAIL_VIEWS: readonly MailView[] = ["inbox", "starred", "sent", "archived", "all", "spam", "trash"];
export type MailOrder = "newest" | "oldest";
/** `unread`: only unread mail; `threads`: one row per conversation (its newest message in the view), with its size;
 *  `address`: only one club address's mail (that address in its From, To or Cc). */
export type MailFilter = { view?: MailView; q?: string; unread?: boolean; order?: MailOrder; threads?: boolean; address?: string };
/** One message as a list shows it; `threadCount`: the club messages of its conversation in the same place (1 unless `threads`). */
export type MailSummary = {
  id: string; threadId: string; threadCount: number; from: string; to: string; subject: string; at: string;
  unread: boolean; inbox: boolean; sent: boolean; starred: boolean; spam: boolean; trash: boolean; attachments: boolean;
};
export type MailBoxCount = { total: number; unread: number };
/** `connected`: Gmail is connected; `error`: the last sync's fixed code; `more`: the list was cut at LIST_SIZE;
 *  `fetching`: the first copy is still being made (how many of how many read; `total` null before the list is in);
 *  `counts`: every mailbox's messages and unread ones, from the cache (one address's, when the list is narrowed to it);
 *  `club`: the club's addresses, which the list can be narrowed to; `senders`: the addresses a new message may go out
 *  from, the default (EMAIL_FROM) first. */
export type MailOverview = {
  account: string; club: string[]; senders: string[]; connected: boolean; syncedAt: string | null; error: string | null; messages: MailSummary[]; more: boolean;
  fetching: { done: number; total: number | null } | null; counts: Record<MailView, MailBoxCount>;
};
/** One message opened: its text (null when it has none), where a reply goes (and Reply all's copies), its attachments,
 *  its place in Gmail; `club`: the club address it came to (for mail the club sent, the one it went out from), null when
 *  it names none; `replyFrom`: the address a reply to it, or a forward of it, goes out from. */
export type MailDetail = MailSummary & {
  cc: string; replyTo: string; replyAllCc: string[]; text: string | null; files: Attachment[]; link: string; club: string | null; replyFrom: string;
};
/** A conversation opened: its club messages, oldest first (the one asked for included); the rest of it never leaves Gmail. */
export type MailThread = { threadId: string; subject: string; link: string; messages: MailDetail[] };
/** `missed`: the addresses it never reached (a permanent bounce, or on the sender's suppression list), when any. */
export type ReplyOutcome = { sent: true; copied: boolean; missed?: string[] };
export type ForwardOutcome = ReplyOutcome & { attachments: number };

export const LIST_SIZE = 50;
export const REPLY_MAX = 10_000;
/** The largest attachment whose text Eve may read here (plain-text files only). */
export const READ_ATTACHMENT_MAX = 10 * 1024 * 1024;
const TEXT_MAX = 100_000;
const QUERY_MAX = 200;
/** Recipients one new message may have, To and Cc together. */
export const RECIPIENTS_MAX = 50;
/** What a forward may carry along, the original's attachments together (Cloudflare's send takes the files inline). */
export const FORWARD_FILES_MAX = 10 * 1024 * 1024;
const SUBJECT_MAX = 300;
/** A search's hits asked of Gmail: as many as the first copy keeps, so Unread and Oldest first order every match the
 *  cache holds, not the newest hundred (four list calls of 500, 5 quota units each). */
const SEARCH_HITS = 2000;
/** The view in Gmail's own words, so a search's hundred hits are all in the view asked for. */
const SEARCH_IN: Record<MailView, string> = {
  inbox: "in:inbox ", starred: "is:starred ", sent: "in:sent ", archived: "-in:inbox ", all: "", spam: "in:spam ", trash: "in:trash ",
};
/** Where each mailbox's mail sits in the cache: Spam and Trash only in their own boxes, as in Gmail. */
const VIEWS: Record<MailView, string> = {
  inbox: "inbox = 1 and spam = 0 and trash = 0",
  starred: "starred = 1 and spam = 0 and trash = 0",
  sent: "sent = 1 and spam = 0 and trash = 0",
  archived: "inbox = 0 and spam = 0 and trash = 0",
  all: "spam = 0 and trash = 0",
  spam: "spam = 1 and trash = 0",
  trash: "trash = 1",
};
/** A mailbox's condition on one table alias of gmail_messages. */
const on = (cond: string, t: string) => cond.replace(/\b(inbox|starred|sent|spam|trash|unread)\b/g, `${t}.$1`);
/** The part of the cache a conversation is counted in, for each view: the ordinary mail, Spam, or Trash. */
const PLACE = (view: MailView, t: string) =>
  view === "trash" ? `${t}.trash = 1` : view === "spam" ? `${t}.spam = 1 and ${t}.trash = 0` : `${t}.spam = 0 and ${t}.trash = 0`;

function config(): GmailConfig {
  const config = gmailConfig();
  if (!config) throw new AccessError("Mail isn’t set up on this site.", 404);
  return config;
}

/** A list row: one message, or a conversation's newest, starred when any of its messages there is (as the reading pane says). */
const summary = (row: CachedMessage & { thread_count?: number; thread_starred?: number }): MailSummary => ({
  id: row.id, threadId: row.thread_id, threadCount: row.thread_count ?? 1, from: row.from_addr, to: row.to_addr, subject: row.subject.trim() || "(no subject)",
  at: row.internal_date ? new Date(row.internal_date).toISOString() : "", unread: !!row.unread, inbox: !!row.inbox, sent: !!row.sent,
  starred: !!(row.thread_starred ?? row.starred), spam: !!row.spam, trash: !!row.trash, attachments: !!row.attachments,
});

function filterOf(input: unknown, club: readonly string[]): { view: MailView; q: string; unread: boolean; order: MailOrder; threads: boolean; address: string | null } {
  if (input !== undefined && !isObject(input)) throw bad("filter");
  const address = input?.address === undefined || input.address === "" ? null : input.address;
  if (address !== null && (typeof address !== "string" || !club.includes(address))) throw bad("filter");
  const view = input?.view ?? "inbox";
  if (typeof view !== "string" || !Object.hasOwn(VIEWS, view)) throw bad("filter");
  const q = input?.q === undefined ? "" : oneLine(str(input.q, "search", QUERY_MAX));
  const order = input?.order ?? "newest";
  if (order !== "newest" && order !== "oldest") throw bad("filter");
  for (const flag of [input?.unread, input?.threads]) if (flag !== undefined && typeof flag !== "boolean") throw bad("filter");
  return { view: view as MailView, q, unread: input?.unread === true, order, threads: input?.threads === true, address };
}

/** The address a send goes out from when nothing else decides it: EMAIL_FROM's. */
export const defaultFrom = () => firstAddress(siteFrom()) || "info@thewomenscollective.club";

/** The addresses a new message may go out from: EMAIL_FROM's first (the default), then the club's. */
export const sendersOf = (c: GmailConfig) => [...new Set([defaultFrom(), ...c.club])];

/** A new message's From: one of `sendersOf`, the default when none is given; any other is refused, never sent. */
export function senderOf(c: GmailConfig, input: unknown): string {
  if (input === undefined || input === null || input === "") return defaultFrom();
  const address = typeof input === "string" ? input.trim().toLowerCase() : "";
  if (!sendersOf(c).includes(address)) throw new AccessError("That isn’t one of the club’s addresses. Choose one from the list.", 400);
  return address;
}

/** The cached message's own From, To and Cc, as the club rule reads headers. */
const cachedHeaders = (row: CachedMessage) => new Map([["from", row.from_addr], ["to", row.to_addr], ["cc", row.cc_addr]]);

/**
 * The address a reply to (or a forward of) a club message goes out from: the club address it came to (club.ts's
 * clubAddressOf, To and Cc as cached, then the forwarding's headers read from Gmail only when those name none), else
 * EMAIL_FROM's. Only ever a configured club address or EMAIL_FROM's, never an address of the message's own unchecked;
 * a failed read of the headers falls back too, so a reply never waits on it.
 */
export function replyFromOf(c: GmailConfig, row: CachedMessage, access: () => Promise<string>): Promise<string> {
  return fromOf(c, row, async () => {
    const message = await metadata(await access(), row.id);
    return message ? headerMap(message.payload?.headers) : undefined;
  });
}

/** replyFromOf with the message's full headers read some other way (a forward has them already). */
export async function fromOf(c: GmailConfig, row: CachedMessage, headers: () => Promise<Map<string, string> | undefined>): Promise<string> {
  const cachedOne = clubAddressOf(cachedHeaders(row), c.club, !!row.sent);
  if (cachedOne) return cachedOne;
  try {
    const h = await headers();
    return (h && clubAddressOf(h, c.club, !!row.sent)) || defaultFrom();
  } catch {
    return defaultFrom();
  }
}

/** Called with the From a reply or forward resolved, just before it is sent; Eve's Confirm passes one that refuses
 *  (nothing sent) when it isn't the From her card showed. */
export type SenderCheck = (from: string) => void;

/** The cached messages that are one address's (namesAddress), found by its text first and then read as headers. */
function addressIds(db: DB, address: string): string[] {
  const rows = db.prepare("select id, from_addr, to_addr, cc_addr from gmail_messages where instr(lower(from_addr || ' ' || to_addr || ' ' || cc_addr), ?) > 0")
    .all(address) as { id: string; from_addr: string; to_addr: string; cc_addr: string }[];
  return rows.filter((row) => namesAddress(row, address)).map((row) => row.id);
}

/** A cached (so club) message the list and Eve may act on: never one in Spam or Trash. */
const cached = (db: DB, id: string) => db.prepare("select * from gmail_messages where id = ? and spam = 0 and trash = 0").get(id) as CachedMessage | undefined;
/** Any cached message, Spam and Trash included: what the page's mailboxes show and may move back. */
const cachedAny = (db: DB, id: string) => db.prepare("select * from gmail_messages where id = ?").get(id) as CachedMessage | undefined;
const gone = () => new AccessError("That message isn’t in the club’s mail any more.", 404);

function idOf(input: unknown): string {
  const id = str(input, "message", 64);
  if (!/^[\w-]{1,64}$/.test(id)) throw bad("message");
  return id;
}

function audit(db: DB, actor: string, kind: string, id: string | null, detail?: Record<string, boolean | number>): void {
  try {
    tx(db, () => logAudit(db, { actor, kind, ...(id ? { subject: { type: "gmail_message", id } } : {}), ...(detail ? { detail } : {}) }));
  } catch (error) {
    console.warn(`[mail] ${kind} done, but its audit row was not written: ${(error as Error | null)?.name ?? "error"}`);
  }
}

const NO_COUNTS = Object.fromEntries(MAIL_VIEWS.map((v) => [v, { total: 0, unread: 0 }])) as Record<MailView, MailBoxCount>;

/** Every mailbox's size and unread count, in one read of the cache; only `ids` when given (one address's mail). */
function countsOf(db: DB, ids: string[] | null = null): Record<MailView, MailBoxCount> {
  const columns = MAIL_VIEWS.flatMap((v) => [`sum(case when ${VIEWS[v]} then 1 else 0 end) as "${v}"`, `sum(case when ${VIEWS[v]} and unread = 1 then 1 else 0 end) as "${v}_unread"`]);
  const row = (ids
    ? db.prepare(`select ${columns.join(", ")} from gmail_messages where id in (select value from json_each(?))`).get(JSON.stringify(ids))
    : db.prepare(`select ${columns.join(", ")} from gmail_messages`).get()) as Record<string, number | null>;
  return Object.fromEntries(MAIL_VIEWS.map((v) => [v, { total: row[v] ?? 0, unread: row[`${v}_unread`] ?? 0 }])) as Record<MailView, MailBoxCount>;
}

/** The club's mail from the cache; a search asks Gmail and keeps only what the cache holds. */
export async function mailOverview({ db, actor }: Ctx, input: unknown): Promise<MailOverview> {
  requireAdmin(db, actor);
  const c = config();
  const { view, q, unread, order, threads, address } = filterOf(input, c.club);
  const state = gmailState(db);
  const connected = !!state && state.sync_error !== "disconnected" && state.account === c.account;
  const head = {
    account: c.account, club: c.club, senders: sendersOf(c), connected, syncedAt: state?.synced_at ?? null, error: state?.sync_error ?? null,
    fetching: connected && state ? backfillProgress(state, c) : null,
  };
  if (!connected || staleClub(state, c.club)) return { ...head, messages: [], more: false, counts: NO_COUNTS };
  let ids: string[] | null = null;
  if (q) {
    const words = searchWords(q);
    ids = words ? await listIds(await accessFor(db, c), `${clubQuery(c.club)} ${SEARCH_IN[view]}${unread ? "is:unread " : ""}${words}`, SEARCH_HITS, false, view === "spam" || view === "trash") : [];
  }
  const narrowed = address ? addressIds(db, address) : null;
  if (narrowed) {
    const theirs = new Set(narrowed);
    ids = ids ? ids.filter((id) => theirs.has(id)) : narrowed;
  }
  const base = `${VIEWS[view]}${unread ? " and unread = 1" : ""}`;
  const where = (t: string) => `${on(base, t)}${ids ? ` and ${t}.id in (select value from json_each(:ids))` : ""}`;
  const dir = order === "oldest" ? "asc" : "desc";
  // One row per conversation: its newest message among those the view shows, with how many club messages it has there.
  const sql = threads
    ? `select m.*, (select count(*) from gmail_messages t where t.thread_id = m.thread_id and ${PLACE(view, "t")}) as thread_count,
       (select max(t.starred) from gmail_messages t where t.thread_id = m.thread_id and ${PLACE(view, "t")}) as thread_starred
       from gmail_messages m where ${where("m")}
       and not exists (select 1 from gmail_messages n where n.thread_id = m.thread_id and ${where("n")}
         and (n.internal_date > m.internal_date or (n.internal_date = m.internal_date and n.id > m.id)))
       order by m.internal_date ${dir}, m.id ${dir} limit :limit`
    : `select m.* from gmail_messages m where ${where("m")} order by m.internal_date ${dir}, m.id ${dir} limit :limit`;
  const rows = ids && !ids.length ? [] : db.prepare(sql).all({ limit: LIST_SIZE + 1, ...(ids ? { ids: JSON.stringify(ids) } : {}) }) as (CachedMessage & { thread_count?: number; thread_starred?: number })[];
  return { ...head, messages: rows.slice(0, LIST_SIZE).map(summary), more: rows.length > LIST_SIZE, counts: countsOf(db, narrowed) };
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

/** A label change in Gmail (or Trash and back, which are their own calls), and the cache set from Gmail's answer. */
async function modify(db: DB, access: string, id: string, change: { addLabelIds?: readonly string[]; removeLabelIds?: readonly string[]; call?: "trash" | "untrash" }): Promise<void> {
  const { call, ...labels } = change;
  const path = `/messages/${encodeURIComponent(id)}/${call ?? "modify"}`;
  const answer = parseOr(LabelAnswer, await gmailApi(access, path, { method: "POST", ...(call ? {} : { body: labels }) }));
  setLabels(db, id, answer.labelIds ?? []);
}

/** Where a reply goes: her Reply-To, else her address; the same recipients again for mail sent from here. */
const replyAddress = (row: CachedMessage) => firstAddress(row.sent ? row.to_addr : row.reply_to || row.from_addr);

/** Reply all's copies: everyone else the message was between, never the club's own addresses or the one answered. */
export function replyAllCc(row: CachedMessage, club: readonly string[], account: string): string[] {
  const to = replyAddress(row);
  const own = new Set([...club, account, to]);
  const all = [...addressesIn(row.from_addr), ...addressesIn(row.to_addr), ...addressesIn(row.cc_addr)];
  return [...new Set(all)].filter((a) => !own.has(a)).slice(0, RECIPIENTS_MAX - 1);
}

function detailOf(c: GmailConfig, row: CachedMessage & { thread_count?: number }, message: GmailMessage, { markRead, wholeText }: { markRead: boolean; wholeText: boolean }): MailDetail {
  const h = headerMap(message.payload?.headers);
  const text = textOf(message.payload);
  const club = clubAddressOf(h, c.club, !!row.sent);
  return {
    ...summary(row), unread: markRead ? false : !!message.labelIds?.includes("UNREAD"), cc: h.get("cc") ?? "", replyTo: replyAddress(row),
    replyAllCc: replyAllCc(row, c.club, c.account),
    text: text === null || wholeText ? text : text.slice(0, TEXT_MAX), files: attachmentsOf(message.payload),
    link: `https://mail.google.com/mail/?authuser=${encodeURIComponent(c.account)}#all/${encodeURIComponent(message.threadId)}`,
    club, replyFrom: clubAddressOf(cachedHeaders(row), c.club, !!row.sent) ?? club ?? defaultFrom(),
  };
}

/** Opens one message: its text and attachments, live from Gmail and not stored; marks it read there. */
/**
 * `markRead: false` reads it without touching its unread label in Gmail (Eve's read, which changes nothing, TWCN-20);
 * `wholeText` skips the Mail tab's display cut, for a caller that hands the text on in parts itself (Eve's open_mail);
 * `allowBin` lets Eve read a message in Spam or Trash (the Mail tab opens those only through its own conversation view).
 */
export async function openMail({ db, actor }: Ctx, input: unknown, { markRead = true, wholeText = false, allowBin = false }: { markRead?: boolean; wholeText?: boolean; allowBin?: boolean } = {}): Promise<MailDetail> {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("message");
  const c = config();
  const id = idOf(input.id);
  const row = (allowBin ? cachedAny : cached)(db, id);
  if (!row) throw gone();
  const access = await accessFor(db, c);
  const message = await fresh(db, c, access, id);
  if (markRead && message.labelIds?.includes("UNREAD")) await modify(db, access, id, { removeLabelIds: ["UNREAD"] }).catch(() => undefined);
  audit(db, me.id, "mail.opened", id);
  return detailOf(c, cached(db, id) ?? row, message, { markRead, wholeText });
}

/** Which part of the mail a message is in, as the mailboxes keep them apart. */
export const placeOf = (m: { spam: boolean | number; trash: boolean | number }) => (m.trash ? "trash" : m.spam ? "spam" : "mail");
/**
 * Opens a conversation for the page: the messages of it the site holds (club mail, in the same mailbox as the one asked
 * for), each read from Gmail on its own, oldest first, and checked against the club rule again. Nothing else in the
 * thread is ever asked for, so a personal message's body never reaches the server and mail erased with an account
 * never comes back. Its unread messages are marked read in Gmail, unless `markRead: false` (Eve's read); `wholeText`
 * skips the Mail tab's display cut, as in openMail.
 */
export async function openThread({ db, actor }: Ctx, input: unknown, { markRead = true, wholeText = false }: { markRead?: boolean; wholeText?: boolean } = {}): Promise<MailThread> {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("message");
  const c = config();
  const id = idOf(input.id);
  const row = cachedAny(db, id);
  if (!row) throw gone();
  const held = (db.prepare("select id from gmail_messages where thread_id = ? and spam = ? and trash = ? order by internal_date, id")
    .all(row.thread_id, row.spam, row.trash) as { id: string }[]).map((r) => r.id);
  const access = await accessFor(db, c);
  const details: MailDetail[] = [];
  for (const each of held) {
    let message: GmailMessage;
    try {
      message = await fresh(db, c, access, each);
    } catch (error) {
      if (each !== id && error instanceof AccessError && error.status === 404) continue;
      throw error;
    }
    const stored = rowOf(message, c.club);
    if (stored) tx(db, () => store(db, stored));
    // Moved to or out of Spam or Trash in Gmail since the last sync: kept as Gmail has it, never opened or marked read here.
    if (each !== id && stored && placeOf(stored) !== placeOf(row)) continue;
    const unread = !!message.labelIds?.includes("UNREAD");
    if (markRead && unread) await modify(db, access, message.id, { removeLabelIds: ["UNREAD"] }).catch(() => undefined);
    const now = cachedAny(db, message.id) ?? stored;
    if (now) details.push(detailOf(c, now, message, { markRead: markRead && unread, wholeText }));
  }
  if (!details.length) throw gone();
  audit(db, me.id, "mail.opened", id, { thread: details.length });
  const latest = details.at(-1)!;
  return { threadId: row.thread_id, subject: latest.subject, link: latest.link, messages: details };
}

const ACTIONS = {
  read: { removeLabelIds: ["UNREAD"], kind: "mail.marked_read" },
  unread: { addLabelIds: ["UNREAD"], kind: "mail.marked_unread" },
  archive: { removeLabelIds: ["INBOX"], kind: "mail.archived" },
  inbox: { addLabelIds: ["INBOX"], kind: "mail.unarchived" },
  star: { addLabelIds: ["STARRED"], kind: "mail.starred" },
  unstar: { removeLabelIds: ["STARRED"], kind: "mail.unstarred" },
  trash: { call: "trash", kind: "mail.trashed" },
  untrash: { call: "untrash", kind: "mail.untrashed" },
  spam: { addLabelIds: ["SPAM"], removeLabelIds: ["INBOX"], kind: "mail.marked_spam" },
  notspam: { addLabelIds: ["INBOX"], removeLabelIds: ["SPAM"], kind: "mail.unmarked_spam" },
} as const;
export type MailAction = keyof typeof ACTIONS;
export const MAIL_ACTIONS = Object.keys(ACTIONS) as MailAction[];
/** The actions on mail in Spam or Trash: moving it out (or back), never filing it in place. */
const OUT_OF_BIN: readonly MailAction[] = ["untrash", "notspam", "trash", "read", "unread"];

/**
 * A label change in Gmail at once, and in the cache: read, unread, archive, back to the inbox, star, unstar, Trash and
 * back, Spam and back (never a permanent delete: gmail.modify can't). `thread: true` does it to every club message of
 * the conversation the site holds. Only mail in Spam or Trash may be moved out of it.
 */
export async function changeMail({ db, actor }: Ctx, input: unknown): Promise<{ done: true }> {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || typeof input.action !== "string" || !Object.hasOwn(ACTIONS, input.action)) throw bad("action");
  if (input.thread !== undefined && typeof input.thread !== "boolean") throw bad("action");
  const action = input.action as MailAction;
  const c = config();
  const id = idOf(input.id);
  const row = cachedAny(db, id);
  if (!row || ((row.spam || row.trash) && !OUT_OF_BIN.includes(action))) throw gone();
  const ids = input.thread
    ? (db.prepare("select id from gmail_messages where thread_id = ? and spam = ? and trash = ?").all(row.thread_id, row.spam, row.trash) as { id: string }[]).map((r) => r.id)
    : [id];
  const { kind, ...change } = ACTIONS[action];
  const access = await accessFor(db, c);
  for (const each of ids) await modify(db, access, each, change);
  audit(db, me.id, kind, id, input.thread ? { thread: ids.length } : undefined);
  return { done: true };
}

export function replyText(input: unknown): string {
  const text = str(input, "reply", REPLY_MAX).replace(/\r\n?/g, "\n");
  if (!text.trim()) throw new AccessError("Write something to send.", 400);
  return text;
}

const reSubject = (subject: string) => {
  const s = oneLine(subject) || "(no subject)";
  return (/^re:/i.test(s) ? s : `Re: ${s}`).slice(0, SUBJECT_MAX);
};
const fwdSubject = (subject: string) => {
  const s = oneLine(subject) || "(no subject)";
  return (/^fwd?:/i.test(s) ? s : `Fwd: ${s}`).slice(0, SUBJECT_MAX);
};

/** References for the reply: the original's own, then its Message-ID, kept within Cloudflare's 2,048 bytes. */
function referencesOf(refs: string, parent: string): string {
  const ids = [...refs.split(/\s+/), parent].filter((x) => /^<[^<>\s]{1,996}>$/.test(x));
  while (ids.join(" ").length > 2000) ids.shift();
  return ids.join(" ");
}

const domainOf = (address: string) => address.split("@")[1] || "thewomenscollective.club";

/** The addresses an admin typed (commas, semicolons or spaces between them), each checked; none twice. */
export function recipientsOf(input: unknown, what: "to" | "cc"): string[] {
  if (input === undefined || input === null || input === "") {
    if (what === "cc") return [];
    throw new AccessError("Who is it to? Add an address.", 400);
  }
  const raw = str(input, what, 4000);
  const parts = addressParts(raw);
  const bad = badAddresses(parts);
  if (bad.length) throw new AccessError(notAddresses(bad.slice(0, 1)), 400);
  if (what === "to" && !parts.length) throw new AccessError("Who is it to? Add an address.", 400);
  return [...new Set(parts)];
}

/** `from`: the club address it goes out from (replyFromOf, senderOf or EMAIL_FROM's), named by senders.ts. */
type Outgoing = {
  from: string; to: string[]; cc?: string[]; subject: string; text: string; threadId?: string; inReplyTo?: string; references?: string;
  files?: { name: string; type: string; data: Buffer }[];
};

/** Sends through the site's sender From `mail.from` under its name, then puts the copy into Gmail's Sent; only the
 *  send can fail the call. */
async function sendAndCopy(access: string, mail: Outgoing): Promise<Sent> {
  if (mail.to.length + (mail.cc?.length ?? 0) > RECIPIENTS_MAX) throw new AccessError(`At most ${RECIPIENTS_MAX} addresses, To and Cc together.`, 400);
  const headers = { ...(mail.inReplyTo ? { "In-Reply-To": mail.inReplyTo } : {}), ...(mail.references ? { References: mail.references } : {}) };
  // A person's own words: the layout as a letter (no heading, badge or button), the plain text as she wrote it.
  const result = await sendEmail({
    to: mail.to[0]!, ...(mail.to.length > 1 ? { moreTo: mail.to.slice(1) } : {}), subject: mail.subject, text: mail.text, look: { reply: true },
    from: { address: mail.from, name: senderName(mail.from) },
    ...(mail.cc?.length ? { cc: mail.cc } : {}), ...(Object.keys(headers).length ? { headers } : {}),
    ...(mail.files?.length ? { attachments: mail.files.map((f) => ({ filename: f.name, type: f.type, content: f.data.toString("base64") })) } : {}),
  });
  if (!result.sent) {
    throw result.reason === "not-configured"
      ? new HttpError("The site’s own mail isn’t set up, so nothing was sent.", 503, "MAIL_NOT_CONFIGURED")
      : new HttpError("It couldn’t be sent. Nothing went out; try again in a minute.", 502, "SEND_FAILED");
  }
  const missed = result.missed ?? [];
  if (missed.length && [...mail.to, ...(mail.cc ?? [])].every((a) => missed.includes(a.toLowerCase()))) {
    throw new HttpError("It wasn’t delivered: every address bounced or is blocked by the site’s mail service. Nothing went out.", 502, "UNDELIVERED");
  }
  // Sent: from here on nothing may throw, so the admin never sends it twice.
  try {
    const raw = rawCopy({
      from: mail.from, fromName: senderName(mail.from), to: mail.to.join(", "), ...(mail.cc?.length ? { cc: mail.cc.join(", ") } : {}), subject: mail.subject, text: mail.text, date: new Date(),
      messageId: `<${randomUUID()}@${domainOf(mail.from)}>`, inReplyTo: mail.inReplyTo, references: mail.references, files: mail.files,
    });
    const answer = await gmailApi(access, "/messages", { method: "POST", query: { internalDateSource: "dateHeader" }, body: { raw, labelIds: ["SENT"], ...(mail.threadId ? { threadId: mail.threadId } : {}) } });
    return { copied: answer !== null, missed };
  } catch {
    gmailFailed("none", "copy");
    return { copied: false, missed };
  }
}
type Sent = { copied: boolean; missed: string[] };
/** The outcome the page reads: sent, whether its copy is in Sent, and the addresses it never reached, when any. */
const outcome = ({ copied, missed }: Sent): ReplyOutcome => ({ sent: true, copied, ...(missed.length ? { missed } : {}) });
/** The audit's facts about a send: whether it was copied, and how many addresses it missed (never which). */
const sentFacts = ({ copied, missed }: Sent) => ({ copied, ...(missed.length ? { missed: missed.length } : {}) });

/** Replies to one club message: recipient, subject, threading and the From (the club address it came to) from the
 *  original, the words from the admin; `all: true` copies everyone else it was between (never the club's own addresses). */
export async function replyMail({ db, actor }: Ctx, input: unknown, check?: SenderCheck): Promise<ReplyOutcome> {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("reply");
  if (input.all !== undefined && typeof input.all !== "boolean") throw bad("reply");
  const text = replyText(input.text);
  const c = config();
  const id = idOf(input.id);
  const row = cached(db, id);
  if (!row) throw gone();
  const to = replyAddress(row);
  if (!to) throw new AccessError("That message has no address to answer.", 400);
  const cc = input.all ? replyAllCc(row, c.club, c.account) : [];
  const access = await accessFor(db, c);
  const from = await replyFromOf(c, row, async () => access);
  check?.(from);
  const parent = /^<[^<>\s]{1,996}>$/.test(row.message_id.trim()) ? row.message_id.trim() : undefined;
  const sent = await sendAndCopy(access, {
    from, to: [to], cc, subject: reSubject(row.subject), text, threadId: row.thread_id,
    ...(parent ? { inReplyTo: parent, references: referencesOf(row.refs, parent) } : {}),
  });
  audit(db, me.id, "mail.replied", id, input.all ? { ...sentFacts(sent), all: true } : sentFacts(sent));
  return outcome(sent);
}

/** A new message to anyone: From the club address the admin chose (senderOf; EMAIL_FROM's when none), her addresses,
 *  subject and words, a copy in Gmail's Sent. */
export async function composeMail({ db, actor }: Ctx, input: unknown): Promise<ReplyOutcome> {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("message");
  const to = recipientsOf(input.to, "to");
  const cc = recipientsOf(input.cc, "cc").filter((a) => !to.includes(a));
  const subject = oneLine(input.subject === undefined ? "" : str(input.subject, "subject", SUBJECT_MAX)) || "(no subject)";
  const text = replyText(input.text);
  const c = config();
  const from = senderOf(c, input.from);
  const access = await accessFor(db, c);
  const sent = await sendAndCopy(access, { from, to, cc, subject, text });
  audit(db, me.id, "mail.composed", null, { ...sentFacts(sent), recipients: to.length + cc.length });
  return outcome(sent);
}

const AttachmentAnswer = z.object({ data: z.string() });

/** The original's files as a forward carries them, read from Gmail; refused (nothing sent) past FORWARD_FILES_MAX. */
async function filesOf(access: string, message: GmailMessage): Promise<{ name: string; type: string; data: Buffer }[]> {
  const files: { name: string; type: string; data: Buffer }[] = [];
  let total = 0;
  for (const file of attachmentsOf(message.payload)) {
    const part = partById(message.payload, file.part);
    if (!part) continue;
    if ((total += part.body?.size ?? 0) > FORWARD_FILES_MAX) throw tooBig();
    let data = part.body?.data;
    if (!data && part.body?.attachmentId) {
      const answer = await gmailApi(access, `/messages/${encodeURIComponent(message.id)}/attachments/${encodeURIComponent(part.body.attachmentId)}`);
      if (answer === null) continue;
      data = parseOr(AttachmentAnswer, answer).data;
    }
    const bytes = Buffer.from(data ?? "", "base64url");
    files.push({ name: file.name, type: file.type, data: bytes });
  }
  if (files.reduce((n, f) => n + f.data.length, 0) > FORWARD_FILES_MAX) throw tooBig();
  return files;
}
const tooBig = () => new HttpError(`Its attachments are over ${FORWARD_FILES_MAX / 1024 / 1024} MB together, too much to forward from here. Forward it from Gmail.`, 413, "TOO_LARGE");

/** What a forward reads from Gmail before it sends: the message, its full headers and its attachment list. */
export type ForwardSource = { access: string; message: GmailMessage; headers: Map<string, string>; files: Attachment[] };

/** The message a forward carries, live from Gmail, refused past FORWARD_FILES_MAX (so Eve's card can check it too). */
export async function forwardSource(db: DB, c: GmailConfig, id: string): Promise<ForwardSource> {
  const access = await accessFor(db, c);
  const message = await fresh(db, c, access, id);
  const files = attachmentsOf(message.payload);
  if (files.reduce((n, f) => n + f.size, 0) > FORWARD_FILES_MAX) throw tooBig();
  return { access, message, headers: headerMap(message.payload?.headers), files };
}

/** Called with the From a forward resolved and what it read, just before it is sent; Eve's Confirm checks the card. */
export type ForwardCheck = (from: string, facts: Pick<ForwardSource, "headers" | "files">) => void;

/** The original under a forward, as mail programs write it. */
export function forwarded(message: { from: string; to: string; cc: string; subject: string; at: string; text: string | null }): string {
  return [
    "---------- Forwarded message ---------", `From: ${oneLine(message.from)}`, `Date: ${message.at ? new Date(message.at).toUTCString() : ""}`,
    `Subject: ${oneLine(message.subject)}`, `To: ${oneLine(message.to)}`, ...(message.cc ? [`Cc: ${oneLine(message.cc)}`] : []), "", message.text ?? "",
  ].join("\n");
}

/** Forwards one club message to anyone, From the club address it came to: the admin's words, then the original with
 *  its attachments; a copy in Sent. */
export async function forwardMail({ db, actor }: Ctx, input: unknown, check?: ForwardCheck): Promise<ForwardOutcome> {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("message");
  const to = recipientsOf(input.to, "to");
  const cc = recipientsOf(input.cc, "cc").filter((a) => !to.includes(a));
  const note = input.text === undefined || input.text === "" ? "" : str(input.text, "reply", REPLY_MAX).replace(/\r\n?/g, "\n");
  const c = config();
  const id = idOf(input.id);
  const row = cached(db, id);
  if (!row) throw gone();
  const source = await forwardSource(db, c, id);
  const { access, message, headers: h } = source;
  const files = await filesOf(access, message);
  const body = `${note.trimEnd()}${note.trim() ? "\n\n" : ""}${forwarded({ ...summary(row), cc: h.get("cc") ?? "", text: textOf(message.payload) })}`;
  const parent = /^<[^<>\s]{1,996}>$/.test(row.message_id.trim()) ? row.message_id.trim() : undefined;
  const from = await fromOf(c, row, async () => h);
  check?.(from, source);
  const sent = await sendAndCopy(access, {
    from, to, cc, subject: fwdSubject(row.subject), text: body, threadId: row.thread_id, files,
    ...(parent ? { inReplyTo: parent, references: referencesOf(row.refs, parent) } : {}),
  });
  audit(db, me.id, "mail.forwarded", id, { ...sentFacts(sent), recipients: to.length + cc.length, attachments: files.length });
  return { ...outcome(sent), attachments: files.length };
}

/** A same-origin link to one attachment of a message, for an admin to click (the existing download route). */
export const attachmentLink = (id: string, part: string) => `/api/gmail/attachment/${encodeURIComponent(id)}/${encodeURIComponent(part)}`;

const PLAIN_TEXT: Record<string, "text" | "html"> = {
  txt: "text", csv: "text", md: "text", markdown: "text", html: "html", htm: "html", ics: "text", json: "text",
};
const PLAIN_MIME: Record<string, "text" | "html"> = {
  "text/plain": "text", "text/csv": "text", "text/markdown": "text", "text/x-markdown": "text", "text/html": "html",
  "text/calendar": "text", "application/json": "text", "application/ics": "text",
};
const plainKind = (name: string, type: string): "text" | "html" | null => {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  return PLAIN_TEXT[ext] ?? PLAIN_MIME[type.toLowerCase().split(";")[0]!.trim()] ?? null;
};

/** One attachment of a club message as text Eve can read, or a link and a note for a file whose text can't be read. */
export type MailAttachmentText = {
  id: string; part: string; name: string; type: string; size: number; link: string; text: string | null;
  note?: string; textCut?: string; textNext?: number;
};

/**
 * Reads the text of one attachment of a club message: plain-text types only (txt, csv, md, html as text, ics, json),
 * up to READ_ATTACHMENT_MAX; PDFs, Office files and the rest come back as their download link and a note. The bytes
 * are never stored. Eve's read is untrusted input like every mail body.
 */
export async function readMailAttachment({ db, actor }: Ctx, input: unknown): Promise<MailAttachmentText> {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("attachment");
  const c = config();
  const id = idOf(input.id);
  const part = str(input.part, "part", 20);
  if (!/^[\d.]{1,20}$/.test(part)) throw bad("part");
  if (!db.prepare("select 1 from gmail_messages where id = ? and spam = 0").get(id)) throw gone();
  const link = attachmentLink(id, part);
  const file = await attachmentBytes(db, c, id, part, READ_ATTACHMENT_MAX, "That attachment is over 10 MB, too large to read here. Download it with its link instead.");
  audit(db, me.id, "mail.attachment_downloaded", id);
  const kind = plainKind(file.name, file.type);
  const base = { id, part, name: file.name, type: file.type, size: file.data.length, link };
  if (!kind) {
    return {
      ...base, text: null,
      note: `The text of “${file.name}” can’t be read here (PDF and Office files can’t be read on this site). Download it with \`link\` instead.`,
    };
  }
  const raw = new TextDecoder("utf-8").decode(file.data).replace(/^\uFEFF/, "");
  return { ...base, text: kind === "html" ? htmlToText(raw) : raw };
}

export type InboxRow = { id: string; kind: InboxKind; topic?: string | null; name: string; email: string; message: string; created_at: string } & EventFacts;

/** Her message (an event request's answers with it) quoted under the reply, so the answer reads on its own in her mail. */
export function quoted(row: Pick<InboxRow, "kind" | "name" | "message" | "created_at"> & EventFacts): string {
  const day = row.created_at.slice(0, 10);
  const lines = inboxText(row).replace(/\r\n?/g, "\n").split("\n").map((line) => `> ${line}`);
  return [`On ${day}, ${oneLine(row.name)} wrote through our ${INBOX_KINDS[row.kind].form}:`, ...lines].join("\n");
}

/** Answers an inbox message by email, as the club (EMAIL_FROM), with a copy in Gmail's Sent. */
export async function replyToInbox({ db, actor }: Ctx, input: unknown): Promise<ReplyOutcome> {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("reply");
  const id = str(input.id, "message", 64);
  const text = replyText(input.text);
  const c = config();
  const row = db.prepare("select * from inbox_messages where id = ?").get(id) as InboxRow | undefined;
  if (!row) throw new AccessError("That message is gone.", 404);
  if (addressesIn(row.email).length !== 1) throw new AccessError("That message has no address to answer.", 400);
  const access = await accessFor(db, c);
  const sent = await sendAndCopy(access, { from: defaultFrom(), to: [row.email], subject: INBOX_KINDS[row.kind].reply, text: `${text.trimEnd()}\n\n${quoted(row)}` });
  try {
    tx(db, () => logAudit(db, { actor: me.id, kind: "inbox.replied", subject: { type: "inbox_message", id: row.id }, detail: { kind: row.kind, ...sentFacts(sent) } }));
  } catch (error) {
    console.warn(`[mail] inbox.replied done, but its audit row was not written: ${(error as Error | null)?.name ?? "error"}`);
  }
  return outcome(sent);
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

