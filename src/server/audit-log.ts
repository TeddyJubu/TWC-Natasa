// The one way to write the audit log (migration 0030, audit A-67): a row per thing done, appended inside the caller's
// transaction so a change and its record land together, never updated or deleted (the table's triggers refuse both).
// Kinds are open (`member.removed`, `review.opened`, …) but shaped: lower case, digits, `_`, `.` and `-`, at most 64.
// `detail` holds ids and short facts only; never a note's text, a message, an email address or a token.
import { AsyncLocalStorage } from "node:async_hooks";
import type { DB } from "./db";

/**
 * Set while a change the admin confirmed on one of Eve's cards runs (eve.server.ts): every row written meanwhile says
 * it was made through Eve, and by which proposal, besides the acting admin it already names (TWCN-20).
 */
export const viaEve = new AsyncLocalStorage<{ proposal: string }>();

export type AuditEntry = {
  /** Who did it; null for the system (a scheduled job, a migration). */
  actor: string | null;
  kind: string;
  /** What it was done to, as a type (`member`, `application`, …) and an id. */
  subject?: { type: string; id: string };
  detail?: Record<string, string | number | boolean | null>;
};

const KIND = /^[a-z][a-z0-9_.-]{0,63}$/;
const SUBJECT_TYPE = /^[a-z_]{1,32}$/;
const MAX_DETAIL = 2000;

/** Appends one row and returns its id. Refuses (throws) an entry the table would refuse, before writing anything. */
export function logAudit(db: DB, entry: AuditEntry): number {
  if (!KIND.test(entry.kind)) throw new Error(`audit log: a kind is lower-case letters, digits, "_", "." or "-": ${JSON.stringify(entry.kind)}`);
  const { subject } = entry;
  if (subject && (!SUBJECT_TYPE.test(subject.type) || !subject.id || [...subject.id].length > 128)) throw new Error("audit log: a subject is a type and an id");
  if (entry.actor !== null && (entry.actor.includes("\0") || [...entry.actor].length > 64)) throw new Error("audit log: an actor is an id of at most 64 characters");
  if (subject?.id.includes("\0")) throw new Error("audit log: a subject is a type and an id");
  if (entry.detail !== undefined && (typeof entry.detail !== "object" || entry.detail === null || Array.isArray(entry.detail))) throw new Error("audit log: detail is an object");
  const eve = viaEve.getStore();
  const detail = JSON.stringify(eve ? { ...entry.detail, via: "eve", proposal: eve.proposal } : entry.detail ?? {});
  // Counted as SQLite's length() counts, in characters, not UTF-16 units.
  if ([...detail].length > MAX_DETAIL) throw new Error(`audit log: detail is over ${MAX_DETAIL} characters`);
  const row = db.prepare("insert into audit_log (actor_id, kind, subject_type, subject_id, detail) values (?, ?, ?, ?, ?) returning id")
    .get(entry.actor, entry.kind, subject?.type ?? null, subject?.id ?? null, detail) as { id: number };
  return row.id;
}
