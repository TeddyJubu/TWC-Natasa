// /google-data states only what the code makes true (owner's decision, 2026-12-08): each fact in facts.ts is tied here
// to the constant, column or script line behind it; page.test.tsx checks the page states each one. A change in the code
// fails the suite until the page says it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INDEXED } from "@/app/seo";
import { openDb } from "@/server/db";
import { GMAIL_SCOPE } from "@/server/gmail";
import { isPinOpen } from "@/server/pin-open";
import { BACKFILL, BACKFILL_MAX as SYNC_MAX, TICK_MS } from "@/features/mail/sync.server";
import { BACKFILL_DAYS, BACKFILL_MAX, BACKUP_DAYS, GOOGLE_SCOPE, STORED_CONNECTION, STORED_MESSAGE, SYNC_EVERY } from "./facts";

const columns = (table: string) => (openDb(":memory:").prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

describe("/google-data's facts", () => {
  it("names the one scope Connect Gmail asks for", () => {
    expect(GOOGLE_SCOPE).toBe(GMAIL_SCOPE);
  });

  it("gives the backfill's days and count, and the sync's pace, as the sync has them", () => {
    expect(BACKFILL).toBe(`newer_than:${BACKFILL_DAYS}d`);
    expect(BACKFILL_MAX).toBe(SYNC_MAX);
    expect(TICK_MS).toBe(60_000);
    expect(SYNC_EVERY).toBe("about once a minute");
  });

  it("lists every column the site keeps, and no other (migrations 0066 and 0073)", () => {
    expect(Object.keys(STORED_MESSAGE)).toEqual(columns("gmail_messages"));
    expect(Object.keys(STORED_CONNECTION)).toEqual(columns("gmail_state"));
  });

  it("gives the backups' days as the backup script deletes them", () => {
    expect(readFileSync("deploy/twc-natasa/twc-natasa-backup", "utf8")).toMatch(new RegExp(`-name 'nightly-\\*\\.db'[^\\n]*-mtime \\+${BACKUP_DAYS} -delete`));
  });

  it("is open without the PIN and kept out of search's list", () => {
    expect(isPinOpen("/google-data")).toBe(true);
    expect(INDEXED.has("/google-data")).toBe(false);
  });
});
