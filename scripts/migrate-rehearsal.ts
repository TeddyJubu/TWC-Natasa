// The deploy's migration rehearsal (deploy/twc-natasa/twc-natasa-deploy): opens a copy of the live database (the
// pre-deploy snapshot, copied) with this release's code, so its migrations run there first. A migration that fails, or
// a ledger the runner refuses (a changed or missing file, src/server/db.ts), stops the deploy before the switch, with
// the site untouched. Prints only the version; never a row.
//   node --experimental-strip-types scripts/migrate-rehearsal.ts <copy.db>
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { openDb } from "../src/server/db.ts";

const path = process.argv[2];
if (!path || !existsSync(path)) throw new Error("usage: migrate-rehearsal.ts <copy of the database>");
const version = () => {
  const db = new DatabaseSync(path);
  const v = (db.prepare("pragma user_version").get() as { user_version: number }).user_version;
  db.close();
  return v;
};
const before = version();
const db = openDb(path);
db.exec("pragma wal_checkpoint(truncate)");
db.close();
const after = version();
console.log(after === before
  ? `[rehearsal] nothing to run on the copy: user_version ${after}`
  : `[rehearsal] migrations ran on the copy: user_version ${before} -> ${after}`);
