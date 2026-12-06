// Recovery for an account whose authenticator and backup codes are both lost (audit A-23): her second factor is
// removed and every session of hers ends, so she signs in with her password alone and sets it up again from Account
// settings. Until then her session is no admin's (guard.ts sessionActor). Run by hand on the server
// (scripts/reset-second-factor.ts, README "Recovering two-step sign-in"); each reset is one audit_log row.
import { logAudit } from "./audit-log.ts";
import { tx, type DB } from "./db.ts";

export type SecondFactorReset = { found: boolean; wasOn: boolean; sessionsEnded: number };

/** Finds the account by address (any case). A dry run reads only; otherwise removes, ends and records in one step. */
export function resetSecondFactor(db: DB, email: string, { dryRun }: { dryRun: boolean }): SecondFactorReset {
  const user = db.prepare(`select id, twoFactorEnabled from "user" where lower(email) = lower(?)`).get(email.trim()) as { id: string; twoFactorEnabled: number } | undefined;
  if (!user) return { found: false, wasOn: false, sessionsEnded: 0 };
  const sessions = (db.prepare("select count(*) as n from session where userId = ?").get(user.id) as { n: number }).n;
  const result = { found: true, wasOn: user.twoFactorEnabled === 1, sessionsEnded: sessions };
  if (dryRun) return result;
  tx(db, () => {
    db.prepare("delete from twoFactor where userId = ?").run(user.id);
    db.prepare(`update "user" set twoFactorEnabled = 0 where id = ?`).run(user.id);
    db.prepare("delete from session where userId = ?").run(user.id);
    logAudit(db, { actor: null, kind: "account.second_factor_reset", subject: { type: "user", id: user.id }, detail: { sessions_ended: sessions } });
  });
  return result;
}
