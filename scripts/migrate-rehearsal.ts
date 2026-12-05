// The deploy's migration rehearsal (deploy/twc-natasa/twc-natasa-deploy): opens a copy of the live database (the
// pre-deploy snapshot, copied) with this release's code, so its migrations run there first. A migration that fails, or
// a ledger the runner refuses (a changed or missing file, src/server/db.ts), stops the deploy before the switch, with
// the site untouched. Prints only the version; never a row.
//   node --experimental-strip-types scripts/migrate-rehearsal.ts <copy.db>
import { existsSync } from "node:fs";
import { openDb } from "../src/server/db.ts";

const path = process.argv[2];
if (!path || !existsSync(path)) throw new Error("usage: migrate-rehearsal.ts <copy of the database>");
const db = openDb(path);
const { user_version } = db.prepare("pragma user_version").get() as { user_version: number };
db.exec("pragma wal_checkpoint(truncate)");
db.close();
console.log(`[rehearsal] migrations ran on the copy: user_version ${user_version}`);
