/**
 * When an admin has lost both her authenticator app and her backup codes (audit A-23): removes her second factor and
 * signs her out everywhere, so she can sign in with her password and set two-step sign-in up again from Account
 * settings. Her password is unchanged; if she has lost that too, she resets it from /auth first. Each reset is
 * recorded in audit_log. Confirm it is her (in person or by phone) before running it: anyone who has her password and
 * gets this run can then put in their own authenticator.
 *
 * A dry run unless `--apply`: it prints what would change and writes nothing. Runs on Node (`node:sqlite`).
 *
 *   node --experimental-strip-types scripts/reset-second-factor.ts --email <her address> [--db <twc.db>] [--apply]
 *
 * `--db` defaults to ${DATA_DIR:-./data}/twc.db; a database that doesn't exist, or isn't at this checkout's latest
 * migration, is refused.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { dataDir, MIGRATIONS_DIR, openDb } from "../src/server/db.ts";
import { resetSecondFactor } from "../src/server/second-factor-reset.ts";

const { values } = parseArgs({ options: { email: { type: "string" }, db: { type: "string" }, apply: { type: "boolean", default: false } } });

if (!values.email) {
  console.error("Pass --email <her address>.");
  process.exit(2);
}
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
// A dry run reads through a read-only connection: openDb would write its migration ledger and journal mode.
const db = values.apply ? openDb(path) : new DatabaseSync(path, { readOnly: true });
const result = resetSecondFactor(db, values.email, { dryRun: !values.apply });
db.close();
if (!result.found) {
  console.error("No account has that address.");
  process.exit(1);
}
if (!result.wasOn) {
  console.error("That account doesn't have two-step sign-in on; nothing to reset.");
  process.exit(1);
}
console.log(values.apply ? "applied" : "DRY RUN — nothing was written (add --apply to write)");
console.table({ "two-step sign-in was on": result.wasOn, "sessions ended": result.sessionsEnded });
