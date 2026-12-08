// Server-only: emailing the admins, and short confirmation emails to a submitter. Every alert (new contact message,
// partnership inquiry, application, member review, Spotlight answer) and every confirmation is an outbox row
// (`enqueueEmail`, audit A-06, task M-7a), stored in the caller's transaction with what it announces: the request
// answers before any send, and the worker sends, retries and records each one. A row that can't be stored is logged
// and never fails the request.
import type { DB } from "./db";
import type { Email } from "./email";
import { CONFIRMATION, enqueueEmail } from "./outbox";

/** Header-safe: no CR/LF, other control characters or Unicode line breaks can reach a subject line. */
export const oneLine = (s: string) => s.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();

/**
 * First word of a name for "Hi …," — only when it looks like a plain name (letters / apostrophe / hyphen / period,
 * ≤ 60 chars, no URL-ish or address-ish text). Otherwise "there", so a forged name can't inject a link into the greeting.
 */
export function firstName(name: string): string {
  const word = oneLine(name).split(/\s+/).find(Boolean) ?? "";
  if (!word || word.length > 60 || /[@/\\<>]|https?:|www\./i.test(word)) return "there";
  if (!/^[\p{L}][\p{L}'’.-]*$/u.test(word)) return "there";
  return word;
}

/** Fixed footer on every confirmation: explains why they got it, and that a stranger can ignore it. */
export const confirmFooter = (form: string) =>
  `You're getting this because this address was used on our ${form}. If that wasn't you, you can ignore this email; we won't write again unless you do.\n\nThe Women's Collective\n`;

/**
 * Who gets the alerts: the club's inbox when server env ADMIN_ALERT_TO is set (comma-separated; it lives only in the
 * server's environment, since this repository is public), otherwise every admin account.
 */
export function adminAddresses(db: DB): string[] {
  const inbox = (process.env.ADMIN_ALERT_TO ?? "").split(",").map((a) => a.trim()).filter(Boolean);
  if (inbox.length) return inbox;
  return (db.prepare(`select distinct u.email from "user" u join user_roles r on r.user_id = u.id where r.role = 'admin' order by u.email`).all() as { email: string }[]).map((a) => a.email);
}

/** Stores one mail; false (and one log line, never the address) when the row can't be stored. */
function queue(db: DB, mail: Email & { topic?: string }, log: string): boolean {
  try {
    enqueueEmail(db, { ...mail, subject: mail.subject.slice(0, 300) });
    return true;
  } catch (error) {
    console.warn(`${log} not queued: ${(error as Error | null)?.name ?? "error"}`);
    return false;
  }
}

/**
 * Queues one mail to each recipient; true when at least one was queued. `replyTo` (a contact or partnership alert
 * while Mailflare is on) makes an answer to the alert reach the sender. Callers store first, so false is a warning,
 * not an error. A failed send shows on its outbox row and in the deep check, never here.
 */
export function notifyAdmins(db: DB, { subject, text, replyTo }: Pick<Email, "subject" | "text" | "replyTo">): boolean {
  const to = adminAddresses(db);
  // Which of the recipients (adminAddresses()' order), never the address: the journal is not where it is kept.
  return to.map((address, i) => queue(db, { to: address, subject, text, ...(replyTo ? { replyTo } : {}) }, `[notify] admin alert to recipient ${i + 1} of ${to.length}`)).some(Boolean);
}

/**
 * Queues one plain-text confirmation to the submitter. Never throws: the row it confirms is already stored. Its topic
 * keeps it out of the day's cap for her other mail (outbox.ts): the address was typed into a public form.
 */
export function confirmSubmitter(db: DB, mail: Email, log: string): void {
  queue(db, { ...mail, topic: CONFIRMATION }, `${log} confirmation`);
}
