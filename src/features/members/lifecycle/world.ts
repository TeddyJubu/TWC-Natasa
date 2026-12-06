// The membership lifecycle suite's world: one in-memory database and the moves a person or an admin can make, each
// through the same server code the site runs (never a hand-written row where a function exists). One test file per
// scenario family sits beside this one; a family adds the moves it needs here and keeps its cases in its own file.
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { submitApplication } from "@/features/applications/applications.server";
import { sampleApplication } from "@/features/applications/fixtures";
import { adminApplications, approvalEmail, closeAsDuplicate, decisionMails, reviewApplication, setMemberStatus } from "@/features/admin/admin.server";
import { approveAndWelcome } from "@/features/admin/approve-welcome.server";
import { declineAndEmail } from "@/features/admin/decline-email.server";
import { claimAll, claimForAccount } from "@/features/members/claim";
import { importLegacy } from "@/server/legacy-import";
import { MAX_ATTEMPTS, RETRY_AFTER_MS, runOutbox } from "@/server/outbox";

export type Status = "pending" | "approved" | "declined";
type Refusal = { message: string; status: number | undefined };

export function world() {
  const db: DB = openDb(":memory:");
  let users = 0;
  const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
  const get = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;
  const as = (id: string | null, email = ""): Ctx => ({ db, actor: id ? { id, email } : null });

  /** A new account; its profile starts pending. Unverified accounts claim nothing (the sign-up triggers). */
  const signUp = (email: string, { verified = true } = {}) => {
    const id = `00000000-0000-4000-8000-${String(++users).padStart(12, "0")}`;
    const at = new Date().toISOString();
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, '', ?, ?, ?, ?)`, id, email, verified ? 1 : 0, at, at);
    return id;
  };
  const ADMIN = signUp("admin@lifecycle.test");
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  const admin = () => as(ADMIN, "admin@lifecycle.test");

  /** Sends an application: signed in as `from`, or signed out. Returns its id. */
  const apply = (email: string, from: string | null = null) => {
    submitApplication(as(from, email), sampleApplication(email));
    return get<{ id: string }>("select id from applications where email = ? order by rowid desc limit 1", email).id;
  };
  /** What an admin's decision was refused with, or null when it went through. */
  const refused = (decide: () => unknown): Refusal | null => {
    try { decide(); return null; } catch (error) { return { message: (error as Error).message, status: (error as { status?: number }).status }; }
  };

  return {
    db, admin, signUp, apply, refused,
    verify: (id: string) => run(`update "user" set emailVerified = 1 where id = ?`, id),
    /** A decision on an application, as the Applications card makes it. */
    decide: (application: string, status: Status) => reviewApplication(admin(), { id: application, status }),
    /** Approve and welcome, as the Approve button of either card does it: an application, or a member herself. */
    approve: (kind: "application" | "member", id: string) => approveAndWelcome(admin(), { kind, id }),
    /** Decline with the kind email, as the Decline dialog's "Decline and send email" does it. */
    declineWithEmail: (kind: "application" | "member", id: string) => declineAndEmail(admin(), { kind, id }),
    /** The welcome on its own, for one that did not go the first time. */
    resendWelcome: (application: string) => approvalEmail(admin(), application),
    /**
     * The outbox worker, as the server runs it, until nothing is left to try: each retry's pause is waited out, so a
     * mail that keeps failing ends `failed` (task M-7b: the welcome and decline emails are outbox rows).
     */
    deliver: async () => {
      let at = Date.now() + 1000;
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        await runOutbox(db, { now: () => at, production: true });
        at += RETRY_AFTER_MS.at(-1)! + 1000;
      }
    },
    /** Each decision email's delivery state, as the admin reads it (decisionMails), by topic: state only. */
    mails: () => Object.fromEntries(Object.entries(decisionMails(admin())).map(([topic, { state }]) => [topic, state])),
    /** "Close as duplicate" on an application, and Reopen. */
    close: (application: string) => closeAsDuplicate(admin(), { id: application, closed: true }),
    reopen: (application: string) => closeAsDuplicate(admin(), { id: application, closed: false }),
    /** The Applications card's rows, as an admin reads them: in its order, with the duplicate flag. */
    listed: () => adminApplications(admin()).map((a) => ({ id: a.id, status: a.status, closed_as: a.closed_as, duplicate: a.duplicate })),
    /** A decision on a member herself, as the All members card makes it. */
    decideMember: (id: string, status: Status) => setMemberStatus(admin(), { id, status }),
    /** A sign-in: what the session hook in auth.server.ts runs (auth.test.ts checks that a real sign-in gets there). */
    signIn: (id: string) => claimForAccount(db, id),
    /** The old site's import bringing in one member record, as scripts/import-legacy.ts does. */
    importMember: (email: string, { dryRun = false } = {}) =>
      importLegacy(db, { members: [{ member_id: `m-${email}`, email, full_name: "Old Member", business_practice: "Corner Shop", approved_at: "2025-01-01T00:00:00Z" }] }, { dryRun }),
    /** The repair script (scripts/claim-accounts.ts): a dry run unless told to apply. */
    repair: ({ apply = false } = {}) => claimAll(db, { dryRun: !apply }),
    /** The imported record under an address: the account it is linked to, or null. */
    importedOwner: (email: string) => get<{ user_id: string | null } | undefined>("select user_id from legacy_members where email = lower(?)", email)?.user_id ?? null,
    profile: (id: string) => get<{ status: Status; business: string; member_since: string | null }>("select status, business, member_since from profiles where id = ?", id),
    member: (id: string) => get<{ status: Status }>("select status from profiles where id = ?", id).status,
    application: (id: string) => get<{ status: Status; user_id: string | null; reviewed_at: string | null; closed_as: string | null; closed_at: string | null; closed_by: string | null }>(
      "select status, user_id, reviewed_at, closed_as, closed_at, closed_by from applications where id = ?", id),
  };
}
