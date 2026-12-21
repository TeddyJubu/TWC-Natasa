// Server-only: the connection to Nataša's Gmail and the header cache of club mail (design TWCN-17 §4, §5, §7). One
// worker in this process looks at Gmail's history every minute while the settings are set and Gmail is connected;
// a page view only reads the cache. Only club mail is ever stored (club.ts), and never a body or a snippet: a
// personal message's headers are read in memory to decide, then dropped. Every failure is a fixed code in gmail_state.
import type { DB } from "@/server/db";
import { tx } from "@/server/db";
import {
  accessToken, forgetAccess, gmailApi, gmailConfig, gmailDisconnected, gmailUnset, METADATA_HEADERS, openToken, parseMessage, parseOr,
  type GmailConfig, type GmailMessage,
} from "@/server/gmail";
import { notifyAdmins } from "@/server/notify";
import { z } from "zod";
import { inboundMail, isAutomatedMail, isInboundMail } from "@/features/automations/engine.server";
import { clubQuery, headerMap, isClubMail } from "./club";

export type GmailStateRow = {
  account: string; token: string; connected_by: string | null; connected_at: string; history_id: string | null;
  synced_at: string | null; sync_error: "unavailable" | "refused" | "disconnected" | null; alerted: number; club: string | null;
};

/** The club list as the cache records it. */
export const clubKey = (club: readonly string[]) => [...club].sort().join(",");

/** The cache was built under another club list (CLUB_ADDRESSES changed): nothing in it may be shown until it is rebuilt. */
export const staleClub = (state: GmailStateRow, club: readonly string[]) => state.club !== null && state.club !== clubKey(club);

export type CachedMessage = {
  id: string; thread_id: string; internal_date: number; from_addr: string; to_addr: string; cc_addr: string; reply_to: string;
  subject: string; message_id: string; refs: string; unread: number; inbox: number; sent: number; spam: number; trash: number; attachments: number;
  starred: number;
  /** 1 when a machine sent it (RFC 3834 headers): no automation answers it. */
  automated: number;
};

/** The backfill on connect (and when Gmail's history has expired): club mail of the last 180 days, at most 2,000. */
export const BACKFILL = "newer_than:180d";
export const BACKFILL_MAX = 2000;
export const TICK_MS = 60_000;

export const gmailState = (db: DB) => db.prepare("select * from gmail_state where id = 1").get() as GmailStateRow | undefined;

/** Drops the connection and everything it kept: a disconnect, or the settings removed. */
export function dropGmail(db: DB): void {
  tx(db, () => {
    db.prepare("delete from gmail_state").run();
    db.prepare("delete from gmail_messages").run();
    db.prepare("delete from gmail_connects").run();
  });
  plan = null;
  forgetAccess();
}

/** An access token for the stored connection; a refusal from Google marks it disconnected (and tells the admins once). */
export async function accessFor(db: DB, config: GmailConfig): Promise<string> {
  const state = gmailState(db);
  const refresh = state ? openToken(state.token, config.key) : null;
  if (!state || !refresh || state.account !== config.account) {
    if (state) markError(db, "disconnected");
    throw gmailDisconnected();
  }
  try {
    return await accessToken(config, refresh);
  } catch (error) {
    if ((error as { code?: string }).code === "GMAIL_DISCONNECTED") markError(db, "disconnected");
    throw error;
  }
}

function markError(db: DB, error: NonNullable<GmailStateRow["sync_error"]>): void {
  tx(db, () => {
    const state = gmailState(db);
    if (!state) return;
    db.prepare("update gmail_state set sync_error = ? where id = 1").run(error);
    if (error === "disconnected" && !state.alerted) {
      db.prepare("update gmail_state set alerted = 1 where id = 1").run();
      notifyAdmins(db, {
        kind: "admin.system",
        subject: "Admin Mail: Gmail is disconnected",
        text: "The site can no longer read the club’s mail in Gmail (the connection was removed, or the Google password changed). Any admin can connect it again on /admin → Inbox → Mail.",
      });
    }
  });
}

const flag = (labels: readonly string[] | undefined, label: string) => (labels?.includes(label) ? 1 : 0);
const cap = (s: string | undefined, n: number) => (s ?? "").slice(0, n);

/** The cache row for a message Gmail returned with its headers, or null when it isn't club mail. */
export function rowOf(message: GmailMessage, club: readonly string[]): CachedMessage | null {
  const h = headerMap(message.payload?.headers);
  // A draft isn't mail yet: it is kept when it is sent (Gmail adds the sent message and drops the draft).
  if (!isClubMail(h, club) || message.labelIds?.includes("DRAFT")) return null;
  const labels = message.labelIds;
  return {
    id: message.id, thread_id: message.threadId, internal_date: Number(message.internalDate ?? 0),
    from_addr: cap(h.get("from"), 1000), to_addr: cap(h.get("to"), 4000), cc_addr: cap(h.get("cc"), 4000), reply_to: cap(h.get("reply-to"), 1000),
    subject: cap(h.get("subject"), 500), message_id: cap(h.get("message-id"), 998), refs: cap(h.get("references"), 2000),
    unread: flag(labels, "UNREAD"), inbox: flag(labels, "INBOX"), sent: flag(labels, "SENT"), spam: flag(labels, "SPAM"), trash: flag(labels, "TRASH"),
    attachments: /^multipart\/mixed/i.test(h.get("content-type") ?? "") ? 1 : 0, starred: flag(labels, "STARRED"),
    automated: isAutomatedMail(h) ? 1 : 0,
  };
}

export function store(db: DB, row: CachedMessage): void {
  db.prepare(`insert into gmail_messages (id, thread_id, internal_date, from_addr, to_addr, cc_addr, reply_to, subject, message_id, refs, unread, inbox, sent, spam, trash, attachments, starred, automated)
    values (:id, :thread_id, :internal_date, :from_addr, :to_addr, :cc_addr, :reply_to, :subject, :message_id, :refs, :unread, :inbox, :sent, :spam, :trash, :attachments, :starred, :automated)
    on conflict (id) do update set thread_id = excluded.thread_id, internal_date = excluded.internal_date, from_addr = excluded.from_addr, to_addr = excluded.to_addr,
      cc_addr = excluded.cc_addr, reply_to = excluded.reply_to, subject = excluded.subject, message_id = excluded.message_id, refs = excluded.refs,
      unread = excluded.unread, inbox = excluded.inbox, sent = excluded.sent, spam = excluded.spam, trash = excluded.trash, attachments = excluded.attachments,
      starred = excluded.starred, automated = excluded.automated`).run(row);
}

/** A cached message's labels as Gmail now gives them. */
export function setLabels(db: DB, id: string, labels: readonly string[]): void {
  db.prepare("update gmail_messages set unread = ?, inbox = ?, sent = ?, spam = ?, trash = ?, starred = ? where id = ?")
    .run(flag(labels, "UNREAD"), flag(labels, "INBOX"), flag(labels, "SENT"), flag(labels, "SPAM"), flag(labels, "TRASH"), flag(labels, "STARRED"), id);
}

/** One message's headers (only those the site reads), or null when Gmail no longer has it. */
export async function metadata(access: string, id: string, background = false): Promise<GmailMessage | null> {
  const answer = await gmailApi(access, `/messages/${encodeURIComponent(id)}`, { query: { format: "metadata", metadataHeaders: METADATA_HEADERS }, background });
  return answer === null ? null : parseMessage(answer);
}

const ListAnswer = z.object({ messages: z.array(z.object({ id: z.string().min(1).max(64) })).optional(), nextPageToken: z.string().optional() });

/** Ids of the messages matching a server-built query, newest first, at most `max`; `spamTrash`: Spam and Trash too. */
export async function listIds(access: string, q: string, max: number, background = false, spamTrash = false): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const answer = parseOr(ListAnswer, await gmailApi(access, "/messages", { query: { q, maxResults: String(Math.min(500, max - ids.length)), pageToken, ...(spamTrash ? { includeSpamTrash: "true" } : {}) }, background }));
    ids.push(...(answer.messages ?? []).map((m) => m.id));
    pageToken = answer.nextPageToken;
  } while (pageToken && ids.length < max);
  return ids.slice(0, max);
}

/** Reads `ids` one at a time under the sync's pace, storing each that is club mail as it comes (the rest are read and
 *  dropped, and a held one Gmail no longer has, or no longer counts as club mail, is dropped from the cache too); `from`
 *  is where to start, and `done` hears each one finished, so a stop (Google's quota) loses nothing. From `refresh` on
 *  the ids are rows held already: each is only updated while the row is still there, never stored anew, so mail erased
 *  with an account meanwhile stays erased. With `live` (new mail Gmail's history reports, never the first copy) a newly
 *  stored incoming message starts or resumes email automations: a new conversation starts them, a reply resumes one. */
async function readInto(db: DB, access: string, club: readonly string[], ids: readonly string[], from = 0, done?: (next: number) => void, refresh = ids.length, live = false): Promise<void> {
  for (let i = from; i < ids.length; i++) {
    const message = await metadata(access, ids[i]!, true);
    const row = message && rowOf(message, club);
    tx(db, () => {
      if (!gmailState(db)) return;
      const held = db.prepare("select 1 from gmail_messages where id = ?").get(row?.id ?? ids[i]!);
      if (row && (i < refresh || held)) store(db, row);
      else if (!row) db.prepare("delete from gmail_messages where id = ?").run(ids[i]!);
      if (live && row && i < refresh && !held && isInboundMail(row)) {
        const earlier = db.prepare(
          "select 1 from gmail_messages where thread_id = ? and (internal_date < ? or (internal_date = ? and id <> ?)) limit 1",
        ).get(row.thread_id, row.internal_date, row.internal_date, row.id);
        inboundMail(db, row, !earlier);
      }
    });
    done?.(i + 1);
  }
}

const Profile = z.object({ emailAddress: z.string(), historyId: z.string().regex(/^\d+$/) });
export const profile = async (access: string, background = false) => parseOr(Profile, await gmailApi(access, "/profile", { background }));

/** The backfill under way in this process: the history id taken before the first read, the ids to read, how far it got.
 *  It belongs to one connection and one club list (`key`); a restart starts it again (re-reading is harmless). */
let plan: { key: string; historyId: string; ids: string[]; done: number; refresh: number } | null = null;
const planKey = (state: GmailStateRow, config: GmailConfig) => `${state.account} ${state.connected_at} ${clubKey(config.club)}`;

/** How far the first copy has got, while there is one to make: null once Gmail's history is followed. */
export function backfillProgress(state: GmailStateRow, config: GmailConfig): { done: number; total: number | null } | null {
  if (state.history_id) return null;
  return plan && plan.key === planKey(state, config) ? { done: plan.done, total: plan.ids.length } : { done: 0, total: null };
}

/** Fills the cache from scratch, resumably: the history id first (so whatever changes during the backfill is caught
 *  after it), then each message stored as it is read, carrying on next run from where Google's quota stopped it; the
 *  history id is set, and what Gmail no longer lists dropped, only when the whole set is in. */
async function backfill(db: DB, config: GmailConfig, access: string): Promise<void> {
  const state = gmailState(db);
  if (!state) return;
  const key = planKey(state, config);
  if (plan?.key !== key) {
    const { historyId } = await profile(access, true);
    // Spam and Trash too, so their mailboxes on the page are true from the first copy.
    const listed = await listIds(access, `${clubQuery(config.club)} ${BACKFILL}`, BACKFILL_MAX, true, true);
    // Mail already held that this bounded list leaves out (older than it reaches, or deleted in Gmail) is read again
    // too: its flags set from Gmail, or dropped when Gmail no longer has it, so nothing held goes stale.
    const held = (db.prepare("select id from gmail_messages where id not in (select value from json_each(?)) order by internal_date desc")
      .all(JSON.stringify(listed)) as { id: string }[]).map((r) => r.id);
    plan = { key, historyId, ids: [...listed, ...held], done: 0, refresh: listed.length };
    // The club list is recorded before the first row is kept, so a partial copy is dropped like a whole one when
    // CLUB_ADDRESSES changes (staleClub) and never shown under another list.
    db.prepare("update gmail_state set club = ? where id = 1").run(clubKey(config.club));
  }
  const current = plan;
  await readInto(db, access, config.club, current.ids, current.done, (next) => { current.done = next; }, current.refresh);
  tx(db, () => {
    if (!gmailState(db)) return;
    // Every row held when the copy began was read again above; one stored since by an earlier copy's run is kept only
    // when this copy read it too.
    db.prepare("delete from gmail_messages where id not in (select value from json_each(?))").run(JSON.stringify(current.ids));
    db.prepare("update gmail_state set history_id = ?, club = ? where id = 1").run(current.historyId, clubKey(config.club));
  });
  if (plan === current) plan = null;
}

const Labelled = z.object({ message: z.object({ id: z.string(), labelIds: z.array(z.string()).optional() }), labelIds: z.array(z.string()).optional() });
const FLAGS: Record<string, string> = { UNREAD: "unread", INBOX: "inbox", SENT: "sent", SPAM: "spam", TRASH: "trash", STARRED: "starred" };

/** A label change as Gmail's event gives it: the labels added or removed, the cached message's other flags kept. */
function applyDelta(db: DB, id: string, labels: readonly string[], on: boolean): void {
  for (const label of labels) {
    const column = FLAGS[label];
    if (column) db.prepare(`update gmail_messages set ${column} = ? where id = ?`).run(on ? 1 : 0, id);
  }
}
const HistoryAnswer = z.object({
  history: z.array(z.object({
    messagesAdded: z.array(Labelled).optional(), messagesDeleted: z.array(Labelled).optional(),
    labelsAdded: z.array(Labelled).optional(), labelsRemoved: z.array(Labelled).optional(),
  })).optional(),
  historyId: z.string().regex(/^\d+$/).optional(),
  nextPageToken: z.string().optional(),
});

/** What changed since the last run: new club mail stored, labels copied, deleted mail dropped. False: history expired. */
async function applyHistory(db: DB, config: GmailConfig, access: string, start: string): Promise<boolean> {
  let pageToken: string | undefined;
  let latest = start;
  const added = new Set<string>();
  do {
    const raw = await gmailApi(access, "/history", { query: { startHistoryId: start, pageToken, maxResults: "500" }, background: true });
    if (raw === null) return false;
    const answer = parseOr(HistoryAnswer, raw);
    for (const record of answer.history ?? []) {
      for (const { message } of record.messagesAdded ?? []) added.add(message.id);
      for (const { message } of record.messagesDeleted ?? []) {
        added.delete(message.id);
        db.prepare("delete from gmail_messages where id = ?").run(message.id);
      }
      for (const [events, on] of [[record.labelsAdded, true], [record.labelsRemoved, false]] as const) {
        for (const { message, labelIds } of events ?? []) {
          if (message.labelIds) setLabels(db, message.id, message.labelIds);
          else applyDelta(db, message.id, labelIds ?? [], on);
        }
      }
    }
    if (answer.historyId) latest = answer.historyId;
    pageToken = answer.nextPageToken;
  } while (pageToken);
  // Mail already in the cache needs no read (its labels came with the events); the rest is read under the pace.
  const known = new Set((db.prepare("select id from gmail_messages where id in (select value from json_each(?))").all(JSON.stringify([...added])) as { id: string }[]).map((r) => r.id));
  const fresh = [...added].filter((id) => !known.has(id));
  await readInto(db, access, config.club, fresh, 0, undefined, fresh.length, true);
  // A new message already in the cache (a page opened it before the sync did, or a past run stopped after storing it)
  // still starts or resumes the email automations; the run's unique index makes a repeat harmless.
  for (const id of added) {
    if (!known.has(id)) continue;
    const row = db.prepare("select * from gmail_messages where id = ?").get(id) as CachedMessage | undefined;
    if (!row || !isInboundMail(row)) continue;
    tx(db, () => {
      if (!gmailState(db)) return;
      const earlier = db.prepare(
        "select 1 from gmail_messages where thread_id = ? and (internal_date < ? or (internal_date = ? and id <> ?)) limit 1",
      ).get(row.thread_id, row.internal_date, row.internal_date, row.id);
      inboundMail(db, row, !earlier);
    });
  }
  tx(db, () => {
    if (!gmailState(db)) return;
    db.prepare("update gmail_state set history_id = ?, club = ? where id = 1").run(latest, clubKey(config.club));
  });
  return true;
}

/** One run: nothing while off or not connected; otherwise the backfill once, then history. */
export async function syncGmail(db: DB, now = Date.now()): Promise<void> {
  const config = gmailConfig();
  const state = gmailState(db);
  if (!config || !state || state.sync_error === "disconnected") return;
  if (staleClub(state, config.club)) {
    tx(db, () => {
      db.prepare("delete from gmail_messages").run();
      db.prepare("update gmail_state set history_id = null, club = null where id = 1").run();
    });
  }
  const run = async () => {
    const access = await accessFor(db, config);
    const history = gmailState(db)?.history_id;
    if (!history || !(await applyHistory(db, config, access, history))) await backfill(db, config, access);
  };
  try {
    try {
      await run();
    } catch (error) {
      // Gmail refused the access token in memory (revoked since it was issued): once more with a fresh one, whose
      // refusal marks the connection disconnected (accessFor).
      if ((error as { code?: string }).code !== "GMAIL_DISCONNECTED" || gmailState(db)?.sync_error === "disconnected") throw error;
      await run();
    }
    db.prepare("update gmail_state set synced_at = ?, sync_error = null where id = 1").run(new Date(now).toISOString());
  } catch (error) {
    const code = (error as { code?: string }).code;
    // Google's quota: a wait, not a failure. What was read is kept, and the next run goes on from there.
    if (code === "GMAIL_BUSY") db.prepare("update gmail_state set sync_error = null where id = 1 and sync_error is not 'disconnected'").run();
    else if (code === "GMAIL_DISCONNECTED") markError(db, "disconnected");
    else markError(db, code === "GMAIL_REFUSED" ? "refused" : "unavailable");
  }
}

let worker: { timer: ReturnType<typeof setInterval>; running: Promise<void> | null; db: DB } | null = null;

function tick(): void {
  const w = worker;
  if (!w || w.running) return;
  w.running = syncGmail(w.db)
    .catch((error: unknown) => console.error("[gmail] sync failed:", (error as Error | null)?.name ?? "unknown"))
    .finally(() => { w.running = null; });
}

/** A run now (after a connect), instead of at the next minute. */
export function wakeGmailSync(): void {
  if (worker) setTimeout(tick, 0);
}

/** Starts the one worker (src/server.ts). With no Gmail setting at all, whatever a past connection kept is dropped. */
export function startGmailSync(db: DB): void {
  if (worker) return;
  if (gmailUnset()) {
    if (gmailState(db) || db.prepare("select 1 from gmail_messages limit 1").get()) dropGmail(db);
    return;
  }
  worker = { db, timer: setInterval(tick, TICK_MS), running: null };
  worker.timer.unref();
  tick();
}

/** For tests. */
export async function stopGmailSync(): Promise<void> {
  const w = worker;
  if (!w) return;
  clearInterval(w.timer);
  worker = null;
  await w.running;
}
