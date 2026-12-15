// Recovery for an account that can no longer get its emailed code and has no backup code (audit A-23): her second factor is
// removed and every session of hers ends, so she signs in with her password alone and sets it up again from Account
// settings. Until then her session is no admin's (guard.ts sessionActor). Run by hand on the server
// (scripts/reset-second-factor.ts, README "Recovering two-step sign-in"); each reset is one audit_log row.
import { logAudit } from "./audit-log.ts";
import { tx, type DB } from "./db.ts";

export type SecondFactorReset = { found: boolean; wasOn: boolean; sessionsEnded: number };

/**
 * Finds the account by address (any case). Only an account with two-step sign-in on is touched; any other is
 * reported and left as it is. A dry run reads only (a read-only connection will do); otherwise it removes, signs out
 * and records in one transaction, counting the sessions it actually ended.
 */
export function resetSecondFactor(db: DB, email: string, { dryRun }: { dryRun: boolean }): SecondFactorReset {
  const user = db.prepare(`select id, twoFactorEnabled from "user" where lower(email) = lower(?)`).get(email.trim()) as { id: string; twoFactorEnabled: number } | undefined;
  if (!user) return { found: false, wasOn: false, sessionsEnded: 0 };
  if (user.twoFactorEnabled !== 1) return { found: true, wasOn: false, sessionsEnded: 0 };
  if (dryRun) return { found: true, wasOn: true, sessionsEnded: (db.prepare("select count(*) as n from session where userId = ?").get(user.id) as { n: number }).n };
  // Turned off by the conditional update inside the transaction, so a second run at the same moment finds it off.
  const sessionsEnded = tx(db, () => {
    if (!db.prepare(`update "user" set twoFactorEnabled = 0 where id = ? and twoFactorEnabled = 1`).run(user.id).changes) return null;
    db.prepare("delete from twoFactor where userId = ?").run(user.id);
    const ended = Number(db.prepare("delete from session where userId = ?").run(user.id).changes);
    logAudit(db, { actor: null, kind: "account.second_factor_reset", subject: { type: "user", id: user.id }, detail: { sessions_ended: ended } });
    return ended;
  });
  return sessionsEnded === null ? { found: true, wasOn: false, sessionsEnded: 0 } : { found: true, wasOn: true, sessionsEnded };
}
