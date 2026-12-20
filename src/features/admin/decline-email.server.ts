// Server-only: a decline the admin chose to send the kind email with. Declining without it stays on the plain paths.
import type { Ctx } from "@/server/context.server";
import type { DB } from "@/server/db";
import { appUrl } from "@/server/email";
import { notify } from "@/server/notify";
import { requireAdmin } from "@/server/guard";
import { bad, isObject, oneOf, str } from "@/server/validate";
import { reviewApplication, setMemberStatus } from "./admin.server";
import { DECLINE_SUBJECT, declineText } from "./decline-email";
import { declineTopic } from "./mail-topics";

/**
 * Fixed codes. Every one but `already-declined` means the decline itself went through. `queued` means the email is an
 * outbox row (task M-7b) under `topic`, whose state the admin reads (decisionMails).
 */
export type DeclineEmailResult =
  | { queued: true; topic: string }
  | { queued: false; reason: "already-declined" | "no-address" };

/** Where a decline is written: an application's own address (topic by the application), else her account's (by member). */
type Recipient = { email: string | null; full_name: string; topic: string };

/** A member's newest application (not one closed as a duplicate), as the welcome email uses; her account when she has none. */
const memberRecipient = (db: DB, id: string): Recipient | undefined => {
  const app = db.prepare("select id, email, full_name from applications where user_id = ? and closed_as is null order by created_at desc, id desc limit 1")
    .get(id) as { id: string; email: string; full_name: string } | undefined;
  if (app) return { email: app.email, full_name: app.full_name, topic: declineTopic("application", app.id) };
  const own = db.prepare(`select u.email, p.full_name from profiles p left join "user" u on u.id = p.id where p.id = ?`).get(id) as Omit<Recipient, "topic"> | undefined;
  return own && { ...own, topic: declineTopic("member", id) };
};

/**
 * Declines and queues the email once. Only a real change sends, so a double click or a replay can't email twice, and undoing then
 * declining again is a new decision. Nothing awaits between the status read and the write, so two requests can't both
 * see the change. The email is queued inside the decline's own transaction, so the two land together or not at all.
 * `was` is the status the admin's page showed: one that has moved on since refuses the decline, and nobody is emailed.
 */
export async function declineAndEmail(c: Ctx, input: unknown): Promise<DeclineEmailResult> {
  requireAdmin(c.db, c.actor);
  return declineNow(c, input);
}

/** declineAndEmail's whole step, synchronous, so Eve's card can run it in a transaction it rolls back (reviewApplication and setMemberStatus check the admin). */
export function declineNow(c: Ctx, input: unknown): DeclineEmailResult {
  if (!isObject(input)) throw bad("decline");
  const kind = oneOf(input.kind, ["application", "member"] as const, "kind");
  const id = str(input.id, kind, 64);
  const row = c.db.prepare(kind === "application" ? "select status from applications where id = ?" : "select status from profiles where id = ?")
    .get(id) as { status: string } | undefined;
  if (!row) throw bad(kind);
  if (row.status === "declined") return { queued: false, reason: "already-declined" };

  let result: DeclineEmailResult = { queued: false, reason: "already-declined" };
  const queue = (to: Recipient | undefined) => {
    if (!to?.email) return void (result = { queued: false, reason: "no-address" });
    notify(c.db, { kind: "decision.decline", to: to.email, subject: DECLINE_SUBJECT, text: declineText(to.full_name, `${appUrl()}/contact`), topic: to.topic });
    result = { queued: true, topic: to.topic };
  };
  if (kind === "application") {
    reviewApplication(c, { id, status: "declined", was: input.was }, () => {
      const app = c.db.prepare("select email, full_name from applications where id = ?").get(id) as Omit<Recipient, "topic"> | undefined;
      queue(app && { ...app, topic: declineTopic("application", id) });
    });
  } else {
    setMemberStatus(c, { id, status: "declined", was: input.was }, () => queue(memberRecipient(c.db, id)));
  }
  return result;
}
