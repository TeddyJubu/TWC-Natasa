// Sends the membership applicants who opted in to the newsletter while the Beehiiv keys were missing on to Beehiiv,
// through the same optInApplicant() as a new application (explicit consent, never an address already known, no
// reactivation), but quiet: added straight to the list with no Beehiiv confirmation or welcome email (owner's decision,
// 2026-11-28 — they ticked both boxes already). Prints only a count unless --confirm; never prints an address.
// Node, not bun (bun has no node:sqlite); tsx (a devDependency) resolves the `@/` imports. Node reads its settings
// (DATA_DIR, the Beehiiv key and publication) from app.env itself, as data, so no key is ever in an argument list,
// where every user of the server could read it. On the VPS, from /opt/twc-natasa:
//   sudo -u www-data node --env-file=/etc/twc-natasa/app.env --import tsx scripts/newsletter-backfill.ts [--confirm]
// Each opt-in is queued in the outbox (migration 0040), its claim and row together; the running app's outbox worker sends it.
import { dataDir, openDb } from "@/server/db";
import { missedOptIns, optInApplicant } from "@/features/applications/applications.server";

const db = openDb(`${dataDir()}/twc.db`);
const missed = missedOptIns(db);
console.log(`${missed.length} opt-in(s) never reached Beehiiv`);
if (process.argv.includes("--confirm")) {
  if (!process.env.BEEHIIV_API_KEY || !process.env.BEEHIIV_PUBLICATION_ID) throw new Error("BEEHIIV_API_KEY and BEEHIIV_PUBLICATION_ID must be set");
  for (const applicant of missed) optInApplicant(db, applicant, true);
  console.log(`${missed.length - missedOptIns(db).length} queued for the app to send; ${missedOptIns(db).length} left (a send that fails for good is released and can be retried)`);
}
