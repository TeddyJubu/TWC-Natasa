// Migration 0085 (owner's decision, 2026-12-21): whoever became a member in 2026 is a founding member, on every path
// that approves a profile, and nobody after it. Dates are set by hand, so the suite says the same in any year.
import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "@/server/db";

let db: DB;
let users: number;
beforeEach(() => { db = openDb(":memory:"); users = 0; });

const account = (since: string | null, email = `f${users}@founding.test`) => {
  const id = `00000000-0000-4000-8000-${String(++users).padStart(12, "0")}`;
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, '', ?, 1, '2026-12-01', '2026-12-01')`).run(id, email);
  db.prepare("update profiles set member_since = coalesce(member_since, ?) where id = ?").run(since, id);
  return id;
};
const status = (id: string, to: string) => db.prepare("update profiles set status = ? where id = ?").run(to, id);
const founding = (id: string) => (db.prepare("select founding from profiles where id = ?").get(id) as { founding: number }).founding === 1;
const approvedSince = (since: string) => { const id = account(since); status(id, "approved"); return founding(id); };

describe("the Founding Member badge of 2026", () => {
  it("goes to a member of 2026, through the last minute of the year in New York, and to nobody outside it", () => {
    expect(approvedSince("2026-01-01T00:00:00.000Z")).toBe(true);
    expect(approvedSince("2027-01-01T04:59:59.999Z")).toBe(true);
    expect(approvedSince("2027-01-01T05:00:00.000Z")).toBe(false);
    expect(approvedSince("2025-12-31T23:59:59.999Z")).toBe(false);
  });

  it("reads the approval's own time when no date is kept", () => {
    const id = account(null);
    status(id, "approved");
    const { member_since } = db.prepare("select member_since from profiles where id = ?").get(id) as { member_since: string };
    expect(founding(id)).toBe(member_since >= "2026-01-01" && member_since < "2027-01-01T05:00:00.000Z");
  });

  it("reaches an imported member when she creates her account (the sign-up triggers)", () => {
    const add = (email: string, since: string) =>
      db.prepare("insert into legacy_members (legacy_id, email, member_since) values (?, ?, ?)").run(email, email, since);
    add("ana@founding.test", "2026-04-13T00:00:00.000Z");
    add("bea@founding.test", "2027-02-01T00:00:00.000Z");
    expect(founding(account(null, "ana@founding.test"))).toBe(true);
    expect(founding(account(null, "bea@founding.test"))).toBe(false);
  });

  it("waits for the approval, and a badge an admin took off stays off when she is approved again", () => {
    const id = account("2026-12-20T00:00:00.000Z");
    expect(founding(id)).toBe(false);
    status(id, "declined");
    expect(founding(id)).toBe(false);
    status(id, "approved");
    expect(founding(id)).toBe(true);
    db.prepare("update profiles set founding = 0 where id = ?").run(id);
    status(id, "pending");
    status(id, "approved");
    expect(founding(id)).toBe(false);
  });
});
