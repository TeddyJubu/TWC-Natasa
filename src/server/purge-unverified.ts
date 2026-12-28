// Accounts that never confirmed their address are removed after UNVERIFIED_DAYS (audit A-09, task S-17; the owner's
// answer to question 36: "erase all we can", 30 days). Such an account holds an address someone typed and a password
// nobody proved, and while it exists the address's owner meets "already signed up". The rule is its own: never
// verified, profile still pending, older than the limit, and nothing an admin did with it — no admin role, no admin
// note, logged action or recorded admin action (a decision, a neighborhood correction) on her, no portrait (only an
// admin can have put it there, since an unconfirmed account can't sign in), no application linked
// to her (an admin can approve an unverified account directly, which makes it approved, and approving is never undone
// here), and not a draft account the club made for her (draft_accounts, 0095), which waits for her as long as it takes. Guest waitlist places and outbox mail for the same address stay: the address was never proved hers. Deleting the user takes her profile, sessions and credentials with
// it (the foreign keys); her applications and imported record stay, keyed by her address for the next account.
import { logAudit } from "./audit-log.ts";
import { tx, type DB } from "./db.ts";

export const UNVERIFIED_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;

const PURGEABLE = `
  from "user" u
  where u.emailVerified = 0
    and julianday(u.createdAt) < julianday(?)
    and exists (select 1 from profiles p where p.id = u.id and p.status = 'pending' and p.avatar_path is null)
    and not exists (select 1 from user_roles r where r.user_id = u.id and r.role = 'admin')
    and not exists (select 1 from admin_notes n where n.member_id = u.id)
    and not exists (select 1 from logged_actions l where l.member_id = u.id)
    and not exists (select 1 from admin_actions x where x.member_id = u.id)
    and not exists (select 1 from applications a where a.user_id = u.id)
    and not exists (select 1 from draft_accounts d where d.user_id = u.id)`;

/** Removes the accounts the rule names, in one transaction, and records how many (never who) in audit_log. */
export function purgeUnverified(db: DB, now = Date.now()): number {
  const cutoff = new Date(now - UNVERIFIED_DAYS * DAY_MS).toISOString();
  return tx(db, () => {
    const removed = Number(db.prepare(`delete from "user" where id in (select u.id ${PURGEABLE})`).run(cutoff).changes);
    if (removed) logAudit(db, { actor: null, kind: "account.unverified_purged", detail: { accounts: removed } });
    return removed;
  });
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Runs the purge now and once a day in this process (src/server.ts); never keeps the process alive. Twice does nothing. */
export function startUnverifiedPurge(db: DB): void {
  if (timer) return;
  const run = () => {
    try {
      purgeUnverified(db);
    } catch (error) {
      console.error("[purge-unverified] failed:", (error as Error | null)?.name ?? "error");
    }
  };
  timer = setInterval(run, DAY_MS);
  timer.unref();
  run();
}

/** For tests. */
export function stopUnverifiedPurge(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
