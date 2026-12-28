// Server-only: the outbox (migration 0035; audit A-06, A-19 and section 4.4, task S-14). Mail that announces a change
// is a row written in the same transaction as the change (`enqueueEmail`, inside the caller's `tx()`), so the request
// answers once the row is stored and never waits on the mail provider. One worker in this process (`startOutbox`,
// from src/server.ts) claims due rows by a conditional update, sends each through `sendEmail()` (with its timeout),
// retries a failure after a growing pause, enforces the caps per recipient and in total, and records every outcome
// on the row. A claim is a lease: a worker that stops mid-send (a deploy's restart) leaves the row `sending`, and
// once the lease has run out the next run takes it back, so a row is sent at least once and may, in that case only,
// go twice. `outboxHealth` is the deep check's reading (src/routes/status.mail.ts). A row of kind 'newsletter'
// (migration 0040, task M-7a) is a Beehiiv subscribe instead of a mail, sent by `sendSubscription` with the same
// retries and outside both caps; when it fails for good the address's claim in `newsletter_subscribers` is released.
// It waits as `queued` and is in flight as `posting` (an email: `pending`, `sending`), so a release from before 0040
// running after a rollback never takes it for a mail. A row of kind 'unsubscribe' (migration 0041, task M-8b) deletes
// an erased person's Beehiiv subscription, waiting as `erase_queued` and in flight as `erasing`; once it is done the
// row is deleted, one that fails for good stays with its audit row, and while one waits or is in flight a newer opt-in
// for the address waits behind it, so a retried deletion never removes it. A confirmation to an address someone typed into a public form
// has the topic CONFIRMATION: it counts towards her day's cap, but other mail to her never counts it, so a stranger's
// form posts can't use up what her event mails are allowed. An introduction (topic `introduction:<id>`, SYE-59) is the same:
// other members' introductions count towards her day's cap, never towards her other mail's, and so does a member's
// guest invitation (topic `guest-invite:<id>`, SYE-70), a coffee request (topic `coffee:<id>`, SYE-84), a reply to her
// post (`feed-reply:<post>:<replier>`), a mention (`feed-mention:<post>:<writer>`) and a Guestbook note (`guestbook:<owner>:<writer>`). An admin alert has a larger cap
// of its own, and one about money or the site itself has none: a busy day never drops a payment that needs an admin.
import { logAudit } from "./audit-log";
import { sendSubscription, sendUnsubscribe, type SubscriptionRequest } from "./beehiiv";
import { tx, type DB } from "./db";
import { sendEmail, type Email, type EmailResult } from "./email";
import { readLook } from "./email-layout";
import { senderName } from "@/features/mail/senders";

type Env = Record<string, string | undefined>;

/** How long a claim holds a row: well past a send's own 10 seconds (SEND_TIMEOUT_MS), so a live send is never taken back. */
export const LEASE_MS = 2 * 60_000;
/** Sends a row gets before it is `failed`; the pause before each retry, by the attempt that failed. */
export const MAX_ATTEMPTS = 6;
export const RETRY_AFTER_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 3 * 60 * 60_000];
/** How often the worker looks for due rows, and how many it sends in one run. */
export const TICK_MS = 15_000;
const BATCH = 20;
/** A finished row (sent, failed, capped) is deleted this long after it finished: the table holds addresses. */
export const KEEP_MS = 30 * 86_400_000;
/** A row not sent this long after it was written makes the deep check fail; so does a row that failed within a day. */
export const STUCK_MS = 15 * 60_000;
const DAY_MS = 86_400_000;
const HOUR_MS = 60 * 60_000;

/** The caps (audit A-19): mails to one address in 24 hours, beyond which a row is `capped` and never sent, and mails in
 * all per hour, beyond which rows wait. Server settings OUTBOX_PER_RECIPIENT_DAY and OUTBOX_PER_HOUR. */
export const PER_RECIPIENT_DAY = 10;
export const PER_HOUR = 200;
const setting = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};
export const outboxCaps = (env: Env = process.env) => ({
  perRecipientDay: setting(env.OUTBOX_PER_RECIPIENT_DAY, PER_RECIPIENT_DAY),
  perHour: setting(env.OUTBOX_PER_HOUR, PER_HOUR),
});
export type OutboxCaps = ReturnType<typeof outboxCaps>;

const normalized = (address: string) => address.trim().toLowerCase();

/** The topic of a submitter's confirmation (notify.ts): outside the day's cap for her other mail. */
export const CONFIRMATION = "confirmation";
/** Mail sent at someone else's word (a confirmation, an introduction, a guest invitation, a coffee request, a lead, a reply, a mention, a Guestbook note): capped, but never counted against her other mail. */
const SET_ASIDE = `(topic = '${CONFIRMATION}' or topic like 'introduction:%' or topic like 'guest-invite:%' or topic like 'coffee:%' or topic like 'lead:%'
  or topic like 'feed-reply:%' or topic like 'feed-mention:%' or topic like 'guestbook:%')`;
const setAside = (topic: string | null) => topic === CONFIRMATION || ["introduction:", "guest-invite:", "coffee:", "lead:", "feed-reply:", "feed-mention:", "guestbook:"].some((p) => !!topic?.startsWith(p));
/** An admin alert (notifyAdmins), by the kind its look carries. */
const ADMIN_ALERT = "coalesce(json_extract(look, '$.kind'), '') like 'admin.%'";
/** Admin alerts to one address in a day, as many times the recipient's cap: the inbox hears of every application on a busy day. */
const ADMIN_TIMES = 5;
/** Never dropped: a payment, or the site itself, needs an admin. The hour's total still paces them. */
const UNCAPPED: readonly string[] = ["admin.money", "admin.system", "admin.eve_down"];
/** A row's waiting and in-flight status, by kind. */
const WAITING = "case kind when 'email' then 'pending' when 'newsletter' then 'queued' else 'erase_queued' end";
const IN_FLIGHT = "case kind when 'email' then 'sending' when 'newsletter' then 'posting' else 'erasing' end";
/** Every waiting status and every in-flight one, for the queries that take any kind. */
const ANY_WAITING = "('pending', 'queued', 'erase_queued')";
const ANY_IN_FLIGHT = "('sending', 'posting', 'erasing')";

/**
 * Stores one email to send, inside the caller's transaction: it leaves only if the change it announces is committed.
 * Returns the row's id; the worker is woken to send it once this transaction has ended.
 */
export function enqueueEmail(db: DB, email: Email & { topic?: string }, now = Date.now()): number {
  const row = tx(db, () => db.prepare(
    "insert into outbox (kind, recipient, subject, body, topic, headers, look, from_addr, next_at, created_at, updated_at) values ('email', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) returning id",
  ).get(normalized(email.to), email.subject, email.text, email.topic ?? null, email.headers && Object.keys(email.headers).length ? JSON.stringify(email.headers) : null,
    lookOf(email.look), email.from?.address ? normalized(email.from.address) : null, now, now, now) as { id: number });
  wake();
  return row.id;
}

/** Stores one Beehiiv subscribe for `address`, inside the caller's transaction, for the worker to send. */
export function enqueueSubscription(db: DB, address: string, request: SubscriptionRequest, now = Date.now()): number {
  const row = tx(db, () => db.prepare(
    "insert into outbox (kind, recipient, subject, body, status, next_at, created_at, updated_at) values ('newsletter', ?, 'newsletter', ?, 'queued', ?, ?, ?) returning id",
  ).get(normalized(address), JSON.stringify(request), now, now, now) as { id: number });
  wake();
  return row.id;
}

/**
 * Stores the deletion of `address`'s Beehiiv subscription (migration 0041, task M-8b), inside the caller's transaction
 * (`erasePerson`, which has already dropped her claim). Once Beehiiv has no subscription for her, the row goes.
 */
export function enqueueUnsubscribe(db: DB, address: string, now = Date.now()): number {
  const row = tx(db, () => db.prepare(
    "insert into outbox (kind, recipient, subject, body, status, next_at, created_at, updated_at) values ('unsubscribe', ?, 'unsubscribe', '{}', 'erase_queued', ?, ?, ?) returning id",
  ).get(normalized(address), now, now, now) as { id: number });
  wake();
  return row.id;
}

/**
 * Deletes the unsent mails stored under a topic (migration 0036), or only those to one address, so a mail that no
 * longer holds is never sent or retried: a move's details after the event is cancelled or moved again, a call's link
 * after she withdrew. A row being sent right now goes too, so its failure is never retried; its settle then finds
 * nothing to record. One kept for a daily or weekly summary (notification_digest, TWCN-19) goes alike. Returns how
 * many were deleted.
 */
export function retireEmails(db: DB, topic: string, recipient?: string): number {
  return tx(db, () => (recipient === undefined
    ? db.prepare("delete from outbox where topic = ? and status in ('pending', 'sending')").run(topic).changes as number
      + (db.prepare("delete from notification_digest where topic = ?").run(topic).changes as number)
    : db.prepare("delete from outbox where topic = ? and recipient = ? and status in ('pending', 'sending')").run(topic, normalized(recipient)).changes as number
      + (db.prepare(`delete from notification_digest where topic = ? and user_id in (select id from "user" where lower(trim(email)) = ?)`).run(topic, normalized(recipient)).changes as number)));
}

type Row = { id: number; kind: "email" | "newsletter" | "unsubscribe"; recipient: string; subject: string; body: string; headers: string | null; look: string | null; from_addr: string | null; attempts: number; claimed_at: number };

/** A mail's look as stored (migration 0072): its checked fields as JSON, or null. */
const lookOf = (look: Email["look"]) => {
  const checked = readLook(look);
  return checked ? JSON.stringify(checked) : null;
};

/** A row's stored look (migration 0072): none for a row from before it, or one that doesn't read, which renders plain. */
function lookFrom(row: Row): Pick<Email, "look"> {
  const look = row.look ? readLook(row.look) : undefined;
  return look ? { look } : {};
}

/** A row's stored headers (migration 0068), or none when there are none or they don't parse. */
function headersOf(row: Row): Pick<Email, "headers"> {
  if (!row.headers) return {};
  try {
    const parsed: unknown = JSON.parse(row.headers);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? { headers: parsed as Email["headers"] } : {};
  } catch {
    return {};
  }
}
export type Send = (email: Email) => Promise<EmailResult>;
export type Subscribe = (address: string, request: SubscriptionRequest) => Promise<EmailResult>;
export type Unsubscribe = (address: string) => Promise<EmailResult>;
type RunOptions = { send?: Send; subscribe?: Subscribe; unsubscribe?: Unsubscribe; now?: () => number; caps?: OutboxCaps; production?: boolean };

/** A subscribe that failed for good gives the address back, so her next opt-in is tried again (an imported row stays). */
const releaseClaim = (db: DB, address: string) =>
  db.prepare("delete from newsletter_subscribers where email = ? and legacy_id is null").run(address);

/**
 * A row that lost its worker (a restart mid-send) is due again once its lease has run out; the attempt is counted, so
 * one whose lost send was its last try is `failed` instead, like any other last failure.
 */
function takeBackExpired(db: DB, at: number) {
  tx(db, () => {
    const lost = db.prepare(`select id, kind, recipient, attempts from outbox where status in ${ANY_IN_FLIGHT} and claimed_at <= ?`).all(at - LEASE_MS) as Pick<Row, "id" | "kind" | "recipient" | "attempts">[];
    for (const { id, kind, recipient, attempts } of lost) {
      if (attempts >= MAX_ATTEMPTS) {
        db.prepare("update outbox set status = 'failed', claimed_at = null, last_error = 'lease-expired', updated_at = ? where id = ?").run(at, id);
        logAudit(db, { actor: null, kind: "outbox.failed", subject: { type: "outbox", id: String(id) }, detail: { attempts, code: "lease-expired" } });
        if (kind === "newsletter") releaseClaim(db, recipient);
      } else {
        db.prepare(`update outbox set status = ${WAITING}, claimed_at = null, next_at = ?, last_error = 'lease-expired', updated_at = ? where id = ?`).run(at, at, id);
      }
    }
  });
}

/**
 * Claims one due row for this run, or decides it without sending: `capped` when its address has had the day's mails,
 * left waiting a minute when the hour's total is reached. A claim is a conditional update, so of two runs one gets it.
 */
function claim(db: DB, id: number, at: number, caps: OutboxCaps): Row | "wait" | null {
  return tx(db, () => {
    const row = db.prepare(`select id, kind, recipient, subject, body, topic, headers, look, from_addr, attempts from outbox where id = ? and status in ${ANY_WAITING} and next_at <= ?`).get(id, at) as (Omit<Row, "claimed_at"> & { topic: string | null }) | undefined;
    if (!row) return null;
    const mail = row.kind === "email";
    // An opt-in waits behind a deletion of the same address still to be done, so the deletion's retry can't remove it.
    if (row.kind === "newsletter" && db.prepare("select 1 from outbox where kind = 'unsubscribe' and recipient = ? and status in ('erase_queued', 'erasing')").get(row.recipient)) {
      db.prepare("update outbox set next_at = ?, updated_at = ? where id = ?").run(at + 60_000, at, id);
      return "wait";
    }
    const lastHour = db.prepare("select count(*) as n from outbox where kind = 'email' and ((status = 'sent' and updated_at > ?) or status = 'sending')").get(at - HOUR_MS) as { n: number };
    if (mail && lastHour.n >= caps.perHour) {
      db.prepare("update outbox set next_at = ?, updated_at = ? where id = ?").run(at + 60_000, at, id);
      return "wait";
    }
    const alert = readLook(row.look)?.kind;
    const admin = !!alert?.startsWith("admin.");
    // Admin alerts count only each other, and never against an admin's own mail.
    const others = admin ? `and ${ADMIN_ALERT}` : `and not ${ADMIN_ALERT} ${setAside(row.topic) ? "" : `and (topic is null or not ${SET_ASIDE})`}`;
    const limit = admin ? caps.perRecipientDay * ADMIN_TIMES : caps.perRecipientDay;
    const toHer = db.prepare(`select count(*) as n from outbox where kind = 'email' and recipient = ? ${others} and ((status = 'sent' and updated_at > ?) or status = 'sending')`).get(row.recipient, at - DAY_MS) as { n: number };
    if (mail && !(alert && UNCAPPED.includes(alert)) && toHer.n >= limit) {
      db.prepare("update outbox set status = 'capped', last_error = 'recipient-cap', updated_at = ? where id = ?").run(at, id);
      logAudit(db, { actor: null, kind: "outbox.capped", subject: { type: "outbox", id: String(id) }, detail: { cap: limit } });
      return null;
    }
    const taken = db.prepare(`update outbox set status = ${IN_FLIGHT}, claimed_at = ?, attempts = attempts + 1, updated_at = ? where id = ? and status in ${ANY_WAITING}`).run(at, at, id);
    const { topic: _topic, ...claimed } = row;
    return taken.changes ? { ...claimed, attempts: row.attempts + 1, claimed_at: at } : null;
  });
}

/** Records a send's outcome on the row it claimed, unless the claim was taken back meanwhile (then that run's outcome stands). */
function settle(db: DB, row: Row, result: EmailResult, at: number, production: boolean) {
  tx(db, () => {
    const mine = `where id = ? and status in ${ANY_IN_FLIGHT} and claimed_at = ?`;
    // Her subscription is gone at Beehiiv: nothing of hers is kept, not even the record of the deletion.
    if (result.sent && row.kind === "unsubscribe") {
      db.prepare(`delete from outbox ${mine}`).run(row.id, row.claimed_at);
      return;
    }
    // Outside production nothing can send: sendEmail prints the mail to the console, which is its delivery there.
    if (result.sent || row.kind === "email" && !production && result.reason === "not-configured") {
      db.prepare(`update outbox set status = 'sent', claimed_at = null, last_error = null, updated_at = ? ${mine}`).run(at, row.id, row.claimed_at);
      return;
    }
    // Refused for its address: no retry can deliver it, so it fails now, as `suppressed` (migration 0078).
    if (row.attempts >= MAX_ATTEMPTS || row.kind === "email" && result.reason === "suppressed") {
      const done = db.prepare(`update outbox set status = 'failed', claimed_at = null, last_error = ?, updated_at = ? ${mine}`).run(result.reason, at, row.id, row.claimed_at);
      if (!done.changes) return;
      logAudit(db, { actor: null, kind: "outbox.failed", subject: { type: "outbox", id: String(row.id) }, detail: { attempts: row.attempts, code: result.reason } });
      if (row.kind === "newsletter") releaseClaim(db, row.recipient);
      return;
    }
    const pause = RETRY_AFTER_MS[Math.min(row.attempts, RETRY_AFTER_MS.length) - 1];
    db.prepare(`update outbox set status = ${WAITING}, claimed_at = null, next_at = ?, last_error = ?, updated_at = ? ${mine}`).run(at + pause, result.reason, at, row.id, row.claimed_at);
  });
}

const lastCleanup = new WeakMap<DB, number>();

/** One pass of the worker: take back expired claims, send what is due (one at a time), and once an hour drop old finished rows. */
export async function runOutbox(db: DB, { send = sendEmail, subscribe = sendSubscription, unsubscribe = sendUnsubscribe, now = Date.now, caps = outboxCaps(), production = process.env.NODE_ENV === "production" }: RunOptions = {}): Promise<void> {
  const start = now();
  takeBackExpired(db, start);
  if (start - (lastCleanup.get(db) ?? -Infinity) >= HOUR_MS) {
    lastCleanup.set(db, start);
    db.prepare("delete from outbox where status in ('sent', 'failed', 'capped') and updated_at <= ?").run(start - KEEP_MS);
  }
  const due = db.prepare(`select id from outbox where status in ${ANY_WAITING} and next_at <= ? order by next_at, id limit ?`).all(start, BATCH) as { id: number }[];
  for (const { id } of due) {
    // A mail held back by the hour's total waits a minute; the rows after it (an opt-in, outside the caps) still go.
    const row = claim(db, id, now(), caps);
    if (!row || row === "wait") continue;
    let result: EmailResult;
    try {
      result = row.kind === "newsletter" ? await subscribe(row.recipient, JSON.parse(row.body) as SubscriptionRequest)
        : row.kind === "unsubscribe" ? await unsubscribe(row.recipient)
        : await send({
          to: row.recipient, subject: row.subject, text: row.body, ...headersOf(row), ...lookFrom(row),
          ...(row.from_addr ? { from: { address: row.from_addr, name: senderName(row.from_addr) } } : {}),
        });
    } catch {
      result = { sent: false, reason: "send-failed" };
    }
    settle(db, row, result, now(), production);
  }
}

/**
 * The deep check's reading: `stuck` when a row has waited unsent past STUCK_MS, or one failed for good within a day.
 * A mail refused for its address (`suppressed`) is about that address, not the mail system: the admin sees it on her
 * row, and it never makes the check fail.
 */
export function outboxHealth(db: DB, now = Date.now()): "ok" | "stuck" {
  const late = db.prepare(`select 1 from outbox where status in ('pending', 'sending', 'queued', 'posting', 'erase_queued', 'erasing') and created_at <= ? limit 1`).get(now - STUCK_MS);
  const failed = db.prepare("select 1 from outbox where status = 'failed' and last_error is not 'suppressed' and updated_at > ? limit 1").get(now - DAY_MS);
  return late || failed ? "stuck" : "ok";
}

let worker: { db: DB; timer: ReturnType<typeof setInterval>; running: Promise<void> | null; again: boolean } | null = null;

function tick() {
  const w = worker;
  if (!w) return;
  if (w.running) {
    w.again = true;
    return;
  }
  w.running = runOutbox(w.db)
    .catch((error: unknown) => console.error("[outbox] run failed:", (error as Error | null)?.name ?? "unknown"))
    .finally(() => {
      w.running = null;
      if (w.again) {
        w.again = false;
        tick();
      }
    });
}

/** Wakes the worker after the current transaction: a new row goes out at once instead of at the next tick. */
function wake() {
  if (worker) setTimeout(tick, 0);
}

/** Starts the one worker of this process (src/server.ts); it never keeps the process alive. A second call does nothing. */
export function startOutbox(db: DB): void {
  if (worker) return;
  worker = { db, timer: setInterval(tick, TICK_MS), running: null, again: false };
  worker.timer.unref();
  tick();
}

/** Stops the worker and waits for a run in progress: for tests. */
export async function stopOutbox(): Promise<void> {
  const w = worker;
  if (!w) return;
  clearInterval(w.timer);
  worker = null;
  await w.running;
}
