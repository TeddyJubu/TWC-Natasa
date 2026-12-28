// Server-only: draft accounts (migration 0095; owner's request, 2026-12-28). The club makes an account for each person
// whose application it approved and who never signed up; it stays a draft until she accepts it herself. Relative
// imports only, so scripts/draft-accounts.ts runs it under plain Node.
import { randomUUID } from "node:crypto";
import { logAudit } from "../../server/audit-log.ts";
import { tx, type DB } from "../../server/db.ts";
import { FILL_FROM_IMPORT } from "./claim.ts";
import { prefillProfileFromApplication } from "./prefill-from-application.ts";
import { NAME_MAX } from "./profile-name.ts";

/** An account nobody has accepted yet. One with any way to sign in is never treated as a draft. */
const DRAFT = `u.emailVerified = 0 and exists (select 1 from draft_accounts d where d.user_id = u.id)
  and not exists (select 1 from account a where a.userId = u.id)`;

export const isDraft = (db: DB, userId: string): boolean => !!db.prepare(`select 1 from "user" u where u.id = ? and ${DRAFT}`).get(userId);

/** Everyone whose account is still a draft, for the admins' lists. */
export const draftIds = (db: DB): Set<string> =>
  new Set((db.prepare(`select u.id from "user" u where ${DRAFT}`).all() as { id: string }[]).map((r) => r.id));

/**
 * She signed in with Google and Google confirmed the address: that accepts her draft (the user_verified trigger, 0004,
 * then approves her), so Better Auth may link the sign-in to it. Any other unconfirmed account is left as it is: it has
 * a password somebody typed, and Google never links to one.
 */
export function acceptDraftByGoogle(db: DB, email: string): boolean {
  return db.prepare(`update "user" as u set emailVerified = 1, updatedAt = ? where lower(u.email) = lower(?) and ${DRAFT}`)
    .run(new Date().toISOString(), email.trim()).changes > 0;
}

/** `people`: the drafts made; `applications`: how many approved applications they sent (some sent two). */
export type DraftReport = { applications: number; people: number };

/**
 * One draft for each address whose newest open application is approved and linked to no account, when no account has
 * that address. Her profile is filled from her imported record, then the application, blanks only, as it would be at
 * her sign-up. The application and the record stay unlinked: she claims them when she accepts. No mail is sent, and
 * running it again adds only who is new. `dryRun` writes nothing.
 */
export function createDraftAccounts(db: DB, { dryRun = false } = {}): DraftReport {
  return tx(db, () => {
    const rows = db.prepare(`select id, lower(trim(email)) as email, trim(full_name) as name, status, user_id from applications
      where closed_as is null order by created_at desc, id desc`).all() as { id: string; email: string; name: string; status: string; user_id: string | null }[];
    const newest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) if (!newest.has(row.email)) newest.set(row.email, row);
    const taken = new Set((db.prepare(`select lower(trim(email)) as email from "user"`).all() as { email: string }[]).map((r) => r.email));
    const people = [...newest.values()].filter((a) => a.status === "approved" && a.user_id === null && !taken.has(a.email));
    const emails = new Set(people.map((p) => p.email));
    const now = new Date().toISOString();
    for (const { id: applicationId, email, name } of people) {
      const id = randomUUID();
      db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 0, ?, ?)`)
        .run(id, [...name].slice(0, NAME_MAX).join(""), email, now, now);
      db.prepare("insert into draft_accounts (user_id, created_at) values (?, ?)").run(id, now);
      db.prepare(FILL_FROM_IMPORT).run({ email, id });
      prefillProfileFromApplication(db, id, { applicationId });
    }
    if (people.length) logAudit(db, { actor: null, kind: "account.drafts_made", detail: { accounts: people.length } });
    return { applications: rows.filter((a) => a.status === "approved" && a.user_id === null && emails.has(a.email)).length, people: people.length };
  }, dryRun ? "rollback" : "commit");
}

/** Takes back every draft nobody accepted (the script's `--remove`); her application and imported record stay. One an admin has worked on (a photo, a note, a logged or recorded action) is kept, as the 30-day purge keeps it: deleting it would take that with it. */
export function removeDraftAccounts(db: DB, { dryRun = false } = {}): number {
  return tx(db, () => {
    const removed = Number(db.prepare(`delete from "user" where id in (select u.id from "user" u join profiles p on p.id = u.id
      where ${DRAFT} and p.avatar_path is null
        and not exists (select 1 from admin_notes n where n.member_id = u.id)
        and not exists (select 1 from logged_actions l where l.member_id = u.id)
        and not exists (select 1 from admin_actions x where x.member_id = u.id))`).run().changes);
    if (removed) logAudit(db, { actor: null, kind: "account.drafts_removed", detail: { accounts: removed } });
    return removed;
  }, dryRun ? "rollback" : "commit");
}
