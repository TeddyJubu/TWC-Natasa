// Server-only: the Captain's re-confirm ruling (SYE-57). A start never charges a price she did not confirm and never
// grants one she no longer qualifies for: when the plan, price and offer her card was saved at (step 5's quote, kept on the
// setup since 0065) differ from what she qualifies for when her start would run, in either direction, nothing is
// charged, her card stays saved, and she is emailed her pay link to confirm on the current terms; saving her card there
// again records the new terms, and that card's start goes ahead. The admin's application says she is waiting.
import { logAudit } from "@/server/audit-log";
import { appUrl } from "@/server/config";
import { tx, type DB } from "@/server/db";
import { notify } from "@/server/notify";
import { retireEmails } from "@/server/outbox";
import { isAppliedPlan } from "@/features/membership/plans";
import { payPath, payToken } from "./pay-link.server";
import { POLICY, type PlanKey } from "./plans";
import { changedTerms, type ChangedTerms } from "./price.server";
import { LIVE } from "./sync.server";

const LIVE_SQL = `(${LIVE.map((s) => `'${s}'`).join(", ")})`;
const lower = (wording: string) => wording.charAt(0).toLowerCase() + wording.slice(1);

/** One sentence with both prices: "Your price has changed since you saved your card: it was …, and it is now …." */
export const changedSentence = ({ from, to }: Pick<ChangedTerms, "from" | "to">) =>
  `Your price has changed since you saved your card: it was ${lower(from)}, and ${to ? `it is now ${lower(to)}` : "that plan is no longer open to you"}.`;

/**
 * Whether her start must wait for her to confirm new terms, inside the caller's transaction (startIfOwed, the start's
 * claim). The first time a card meets these terms she is asked: an audit row, and one email to the address of the
 * application the card was saved on, with a fresh pay link for it (a signed-out applicant's link only ever goes there).
 */
export function holdForTerms(db: DB, userId: string, setup: { id: number; plan: PlanKey; terms: string | null; application_id: string }, now = Date.now()): boolean {
  const changed = changedTerms(db, userId, setup, now);
  if (!changed) return false;
  return tx(db, () => {
    const asked = db.prepare(`select 1 from audit_log where kind = 'billing.reconfirm_asked' and subject_type = 'member' and subject_id = ?
      and json_extract(detail, '$.setup') = ? and json_extract(detail, '$.application') = ? and json_extract(detail, '$.to') is ? and json_extract(detail, '$.to_terms') is ?`)
      .get(userId, setup.id, setup.application_id, changed.plan, changed.terms);
    if (asked) return true;
    logAudit(db, { actor: null, kind: "billing.reconfirm_asked", subject: { type: "member", id: userId },
      detail: { setup: setup.id, application: setup.application_id, from: setup.plan, to: changed.plan, to_terms: changed.terms } });
    const app = db.prepare("select email, answers from applications where id = ?").get(setup.application_id) as { email: string; answers: string };
    const applied = (JSON.parse(app.answers) as { plan?: unknown }).plan;
    if (!isAppliedPlan(applied)) return true;
    const topic = `reconfirm:${setup.application_id}`;
    retireEmails(db, topic);
    notify(db, {
      kind: "payment.reconfirm", to: app.email, topic, button: "Save your card",
      subject: "Please confirm your membership price",
      text: [
        changedSentence(changed),
        "",
        "We haven’t charged you, and your card stays saved. To go on at the new price, choose how to pay and save your card again here (the link works for 30 days):",
        `${appUrl()}${payPath(payToken(setup.application_id, applied, now))}`,
        "",
        `Questions? Write to ${POLICY.cancelAddress}.`,
      ].join("\n"),
    }, now);
    return true;
  });
}

/**
 * The applications whose start waits for her to confirm new terms: asked about the card still current on them
 * (saved, not superseded), with no subscription live for her since. The admin's list says it beside "card saved".
 */
export function waitingForTerms(db: DB): Set<string> {
  return new Set((db.prepare(`select distinct s.application_id from audit_log l join billing_setups s on s.id = json_extract(l.detail, '$.setup')
    and s.application_id = json_extract(l.detail, '$.application')
    where l.kind = 'billing.reconfirm_asked' and s.saved_at is not null and s.superseded_at is null
      and not exists (select 1 from subscriptions u where u.user_id = l.subject_id and u.status in ${LIVE_SQL})`).all() as { application_id: string }[])
    .map((r) => r.application_id));
}
