// Server-only: an account's claim on the billing her applications made (membership payments slice B3, SYE-57), run by
// claimForAccount (src/features/members/claim.ts). Relative imports only, like claim.ts, so the import and repair
// scripts run it under plain Node.
import { tx, type DB } from "../../server/db.ts";

/**
 * Inside claimForAccount's transaction, once her applications are hers: her account takes one customer. A card saved
 * from her account is never replaced here, since an application matched only by her address may be anyone's: her
 * account keeps its customer while that has a card, else takes the customer of the newest card her applications saved
 * (or keeps the one it had). The cards under her other applications' customers are superseded, so they are never
 * charged, and those customers keep only their application. Calling it again changes nothing.
 */
export function claimBilling(db: DB, userId: string, now = Date.now()): void {
  const candidates = db.prepare(`select c.id, c.user_id, (select max(s.saved_at) from billing_setups s where s.billing_customer_id = c.id and s.superseded_at is null) as saved
    from billing_customers c where c.user_id = ? or (c.user_id is null and c.application_id in (select id from applications where user_id = ?))`).all(userId, userId) as
    { id: number; user_id: string | null; saved: number | null }[];
  if (!candidates.length) return;
  const own = candidates.find((c) => c.user_id === userId);
  const newest = candidates.filter((c) => c.saved !== null).sort((a, b) => (b.saved ?? 0) - (a.saved ?? 0) || b.id - a.id)[0];
  const chosen = (own?.saved != null ? own : undefined) ?? newest ?? own ?? candidates.sort((a, b) => b.id - a.id)[0];
  tx(db, () => {
    if (own && own.id !== chosen.id) db.prepare("update billing_customers set user_id = null where id = ?").run(own.id);
    db.prepare("update billing_customers set user_id = ? where id = ?").run(userId, chosen.id);
    for (const other of candidates) {
      if (other.id === chosen.id) continue;
      db.prepare("update billing_setups set superseded_at = ? where billing_customer_id = ? and saved_at is not null and superseded_at is null").run(now, other.id);
    }
  });
}
