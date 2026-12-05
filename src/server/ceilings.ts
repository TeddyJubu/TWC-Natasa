// Ceilings per target, kept in SQLite (migration 0029, audit A-05): wrong PINs across every client together, and
// failed password sign-ins per account. The per-address limits (rateLimit) stop one sender; these stop many senders
// and outlive a restart, so changing address or waiting for a deploy earns no more guesses.
import { createHash } from "node:crypto";
import { tx, type DB } from "./db";

export type CeilingKind = "pin" | "sign-in";

/** Failures allowed per target in the window; the next attempt is refused until the oldest leaves it. */
export const CEILINGS: Readonly<Record<CeilingKind, { max: number; windowMs: number }>> = {
  // The preview PIN is one target for everyone: 50 wrong a hour in all, after the 10 per address.
  pin: { max: 50, windowMs: 60 * 60_000 },
  // One account: 10 wrong passwords in 15 minutes, whatever addresses they come from.
  "sign-in": { max: 10, windowMs: 15 * 60_000 },
};

const hashed = (kind: CeilingKind, target: string) => createHash("sha256").update(`${kind}:${target.trim().toLowerCase()}`).digest("hex");

/** Whether the target has used up its failures for now. */
export function atCeiling(db: DB, kind: CeilingKind, target: string, now = Date.now()): boolean {
  const { max, windowMs } = CEILINGS[kind];
  const row = db.prepare("select count(*) as n from failed_attempts where kind = ? and target = ? and at > ?").get(kind, hashed(kind, target), now - windowMs) as { n: number };
  return row.n >= max;
}

/** Counts one failure, and drops this kind's rows that have left the window, so the table holds one window at most. */
export function recordFailure(db: DB, kind: CeilingKind, target: string, now = Date.now()): void {
  tx(db, () => {
    db.prepare("delete from failed_attempts where kind = ? and at <= ?").run(kind, now - CEILINGS[kind].windowMs);
    db.prepare("insert into failed_attempts (kind, target, at) values (?, ?, ?)").run(kind, hashed(kind, target), now);
  });
}
