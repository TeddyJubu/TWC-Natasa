/**
 * Draft accounts (src/features/members/draft-accounts.ts; owner's request, 2026-12-28): one for every person whose
 * application is approved and who has no account. Each stays private and switched off until its owner accepts it. Sends
 * no mail. Prints counts, never a name or an address.
 *
 * A dry run unless `--apply`. `--remove` takes back the drafts nobody has accepted instead, except
 * those an admin has given a photo, a note or an action. Runs on Node; back the
 * database up first (README "Backup"). Running it again adds only who is new.
 *
 *   node --experimental-strip-types scripts/draft-accounts.ts [--db <twc.db>] [--remove] [--apply]
 *
 * `--db` defaults to ${DATA_DIR:-./data}/twc.db; a database that doesn't exist, or isn't at this checkout's latest
 * migration, is refused.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { dataDir, MIGRATIONS_DIR, openDb } from "../src/server/db.ts";
import { createDraftAccounts, removeDraftAccounts } from "../src/features/members/draft-accounts.ts";

const { values } = parseArgs({ options: { db: { type: "string" }, remove: { type: "boolean", default: false }, apply: { type: "boolean", default: false } } });

const path = values.db ?? join(dataDir(), "twc.db");
if (!existsSync(path)) {
  console.error(`No database at ${path}. Set DATA_DIR or pass --db.`);
  process.exit(2);
}
// openDb migrates; a dry run must write nothing, so a database the running server hasn't migrated yet is refused.
const latest = Math.max(0, ...readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f)).map((f) => Number(f.slice(0, 4))));
const probe = new DatabaseSync(path, { readOnly: true });
const version = Number((probe.prepare("pragma user_version").get() as { user_version: number }).user_version);
probe.close();
if (version !== latest) {
  console.error(`The database is at migration ${version}, this checkout at ${latest}. Deploy first: the server migrates at startup.`);
  process.exit(2);
}
const db = openDb(path);
const dryRun = !values.apply;
console.log(dryRun ? "DRY RUN — nothing was written (add --apply to write)" : "applied");
if (values.remove) console.table({ "drafts taken back": removeDraftAccounts(db, { dryRun }) });
else {
  const { people, applications } = createDraftAccounts(db, { dryRun });
  console.table({ "draft accounts": people, "approved applications they sent": applications });
}
