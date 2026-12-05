/**
 * Repair for rows left unlinked before claimForAccount existed (audit A-08): every verified account is given the
 * applications and the imported member record that carry its address and no account, and a profile that is still
 * pending takes their outcome (an imported record or an approved application approves; otherwise a declined
 * application declines). An approved or declined profile never moves. The same rule runs at each sign-in, so this
 * only saves those members the wait.
 *
 * A dry run unless `--apply`: it prints what would change and writes nothing. Prints counts, never a name or an
 * address. Runs on Node (`node:sqlite` is not available in Bun). Back the database up first (README "Backup").
 *
 *   node --experimental-strip-types scripts/claim-accounts.ts [--db <twc.db>] [--apply]
 *
 * `--db` defaults to ${DATA_DIR:-./data}/twc.db; a database that doesn't exist, or isn't at this checkout's latest
 * migration, is refused. Running it again after `--apply` prints zeros.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { dataDir, MIGRATIONS_DIR, openDb } from "../src/server/db.ts";
import { claimAll } from "../src/features/members/claim.ts";

const { values } = parseArgs({ options: { db: { type: "string" }, apply: { type: "boolean", default: false } } });

const path = values.db ?? join(dataDir(), "twc.db");
// openDb would make an empty database at a wrong path and report zeros for it.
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
const report = claimAll(db, { dryRun: !values.apply });
console.log(values.apply ? "applied" : "DRY RUN — nothing was written (add --apply to write)");
console.table({
  "accounts with something unlinked": report.accounts,
  "applications linked": report.applications,
  "imported records linked": report.imported,
  "profiles pending → approved": report.approved,
  "profiles pending → declined": report.declined,
});
