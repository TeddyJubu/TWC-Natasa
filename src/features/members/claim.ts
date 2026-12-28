// Server-only: what a verified address is owed (audit A-08). Relative imports only, so the import and repair scripts
// run it under plain Node.
import { tx, type DB } from "../../server/db.ts";
import { claimBilling } from "../billing/claim-billing.ts";

export type Claim = {
  /** Applications and imported records newly linked to the account. */
  applications: number; imported: number;
  /** What her profile became, when it moved (it moves only from pending). */
  became: "approved" | "declined" | null;
};
const NOTHING: Claim = { applications: 0, imported: 0, became: null };

/** Blank profile fields from her newest unclaimed imported record, and the oldest member-since: what user_verified (0004) fills. */
export const FILL_FROM_IMPORT = `update profiles set
    business = coalesce(nullif(business, ''), (select business from legacy_members where user_id is null and email = :email order by member_since desc, legacy_id limit 1), ''),
    role_title = coalesce(nullif(role_title, ''), (select role_title from legacy_members where user_id is null and email = :email order by member_since desc, legacy_id limit 1), ''),
    website = coalesce(nullif(website, ''), (select website from legacy_members where user_id is null and email = :email order by member_since desc, legacy_id limit 1), ''),
    bio = coalesce(nullif(bio, ''), (select bio from legacy_members where user_id is null and email = :email order by member_since desc, legacy_id limit 1), ''),
    member_since = coalesce(member_since, (select min(member_since) from legacy_members where user_id is null and email = :email))
  where id = :id`;

/**
 * Gives an account what its verified address is owed: the applications and imported records that carry that address
 * and no account are linked to it, and, only while her profile is still pending, it takes their outcome — an imported
 * record or an approved application approves, otherwise a declined application declines (approved wins). A profile
 * that is already approved or declined never moves here. An unverified account claims nothing: nobody takes someone
 * else's answers by signing up with their address.
 *
 * This is the rule the sign-up triggers apply (0004: user_created, user_verified). They fire only when an account is
 * made or verified, so a row that arrives afterwards (an application sent signed out, an import) stayed unlinked and
 * her profile stayed pending while the welcome email went out. It is called where they cannot see: when an admin
 * decides, at sign-in, and after an import. Calling it again changes nothing.
 */
export function claimForAccount(db: DB, userId: string): Claim {
  return tx(db, () => {
    const user = db.prepare(`select lower(email) as email from "user" where id = ? and emailVerified = 1`).get(userId) as { email: string } | undefined;
    if (!user) return NOTHING;
    const { email } = user;
    // Two verified accounts whose addresses differ only by case: whose rows these are is not known, so neither claims.
    if (accountFor(db, email) !== userId) return NOTHING;
    const imported = Number((db.prepare("select count(*) as n from legacy_members where user_id is null and email = ?").get(email) as { n: number }).n);
    const waiting = (db.prepare("select status from applications where user_id is null and lower(email) = ?").all(email) as { status: string }[]).map((a) => a.status);
    // Her billing (membership payments): one customer for her account, from what her linked applications saved; also
    // when the sign-up triggers (0004) linked them before this ran.
    if (!imported && !waiting.length) {
      claimBilling(db, userId);
      return NOTHING;
    }

    if (imported) db.prepare(FILL_FROM_IMPORT).run({ email, id: userId });
    const outcome = imported || waiting.includes("approved") ? "approved" : waiting.includes("declined") ? "declined" : null;
    const moved = outcome !== null && db.prepare("update profiles set status = ? where id = ? and status = 'pending'").run(outcome, userId).changes > 0;
    db.prepare("update legacy_members set user_id = ?, linked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where user_id is null and email = ?").run(userId, email);
    db.prepare("update applications set user_id = ? where user_id is null and lower(email) = ?").run(userId, email);
    claimBilling(db, userId);
    return { applications: waiting.length, imported, became: moved ? outcome : null };
  });
}

/** The verified account an address belongs to: none when there is none, or more than one differing only by case. */
export function accountFor(db: DB, email: string): string | undefined {
  const ids = db.prepare(`select id from "user" where lower(email) = lower(?) and emailVerified = 1 limit 2`).all(email) as { id: string }[];
  return ids.length === 1 ? ids[0].id : undefined;
}

export type ClaimReport = { accounts: number; applications: number; imported: number; approved: number; declined: number };

/**
 * Runs claimForAccount for every verified account that has something unlinked under its address, and counts what it
 * did: after an import, and as the repair for rows left unlinked before this existed. `dryRun` changes nothing.
 */
export function claimAll(db: DB, { dryRun = false } = {}): ClaimReport {
  return tx(db, () => {
    const owed = db.prepare(`select u.id from "user" u where u.emailVerified = 1 and (
        exists (select 1 from legacy_members l where l.user_id is null and l.email = lower(u.email))
        or exists (select 1 from applications a where a.user_id is null and lower(a.email) = lower(u.email)))`).all() as { id: string }[];
    const report: ClaimReport = { accounts: owed.length, applications: 0, imported: 0, approved: 0, declined: 0 };
    for (const { id } of owed) {
      const claim = claimForAccount(db, id);
      report.applications += claim.applications;
      report.imported += claim.imported;
      if (claim.became) report[claim.became] += 1;
    }
    return report;
  }, dryRun ? "rollback" : "commit");
}
