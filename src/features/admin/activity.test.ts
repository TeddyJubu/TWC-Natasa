// Activity's sentences (SYE-68): one plain sentence for every kind of audit_log row the code writes.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { describeAudit, REMOVED_ACCOUNT, type AuditRow } from "./activity";

const NAMES: Record<string, string> = { u1: "Rosa Diaz", u2: "Ana Ruiz" };
const names = (id: unknown) => (typeof id === "string" ? NAMES[id] ?? null : null);
const say = (kind: string, detail: Record<string, unknown> = {}, subject: [string, string] | null = ["member", "u1"]) =>
  describeAudit({ kind, subject_type: subject?.[0] ?? null, subject_id: subject?.[1] ?? null, detail } as AuditRow, names);

/** Every kind passed to logAudit in src/ (string literals, ternaries included), read from the code itself. */
function loggedKinds(): string[] {
  const files: string[] = [];
  const walk = (dir: string) => { for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(f) && !/\.test\./.test(f)) files.push(p); } };
  walk("src");
  const kinds = new Set<string>();
  for (const f of files) {
    for (const m of readFileSync(f, "utf8").matchAll(/logAudit\([\s\S]{0,200}?kind:\s*([^,}]+)[,}]/g)) {
      for (const lit of m[1]!.matchAll(/"([a-z0-9_.-]+)"/g)) kinds.add(lit[1]!);
    }
  }
  return [...kinds].sort();
}

describe("Activity's sentences", () => {
  it("has its own sentence for every kind the code logs, never the fallback", () => {
    const kinds = loggedKinds();
    expect(kinds).toEqual(expect.arrayContaining(["member.tier", "member.cohort", "member.tier-source", "guestbook.remove", "billing.tier"]));
    for (const kind of kinds) expect(say(kind), kind).not.toMatch(/^recorded “/);
    expect(say("market.item-removed")).toBe("recorded “market.item-removed” on a member");
  });

  it("says what changed on a member's tier, founding and ambassador marks", () => {
    expect(say("member.tier", { from_tier: "member", tier: "business", from_founding: false, founding: true, from_ambassador: false, ambassador: false }))
      .toBe("changed Rosa Diaz’s tier from Member to Business; marked Rosa Diaz a founding member");
    expect(say("member.tier", { from_tier: "member", tier: "member", from_founding: true, founding: true, from_ambassador: true, ambassador: false }))
      .toBe("took Rosa Diaz’s ambassador mark off");
    expect(say("member.tier", { from_tier: "guest", tier: "member", from_founding: false, founding: false, from_ambassador: false, ambassador: false, tier_source: "admin" }))
      .toBe("changed Rosa Diaz’s tier from Guest to Member; took her tier over from payment");
  });

  it("names cohorts, nonprofit status and the tier source plainly", () => {
    expect(say("member.cohort", { from: null, to: "nb50" })).toBe("put Rosa Diaz in the North Brooklyn Founding 50 cohort");
    expect(say("member.cohort", { from: "wq12", to: null })).toBe("took Rosa Diaz out of the first 12 Western Queens cohort");
    expect(say("member.nonprofit-verified")).toBe("verified Rosa Diaz’s nonprofit status");
    expect(say("member.tier-source", { from: "admin", to: "payment", from_tier: "business", tier: "guest" }))
      .toBe("handed Rosa Diaz’s tier back to her payment, so with no live subscription she went from Business to Guest");
    expect(say("member.tier-source", { from: "payment", to: "admin" })).toBe("took Rosa Diaz’s tier over from her payment");
  });

  it("calls a deleted account a removed account, and names the people in a guestbook note or review", () => {
    expect(say("member.cohort", { from: null, to: "wq12" }, ["member", "gone"])).toBe(`put ${REMOVED_ACCOUNT} in the first 12 Western Queens cohort`);
    expect(say("member.removed", {}, ["member", "gone"])).toBe("removed a member for good");
    expect(say("guestbook.remove", { owner: "u1", writer: "u2", status: "approved" }, ["guestbook_note", "7"])).toBe("removed a guestbook note from Ana Ruiz to Rosa Diaz");
    expect(say("review.handled", { member: "gone" }, ["member_review", "r1"])).toBe("marked a removed account’s review handled");
  });

  it("describes the site's own jobs with their counts", () => {
    expect(say("account.unverified_purged", { accounts: 1 }, null)).toBe("removed 1 account never confirmed in 30 days");
    expect(say("waitlist.purged", { rows: 3, events: 2 }, null)).toBe("cleared 3 waitlist places from 2 past events");
    expect(say("outbox.failed", { attempts: 5, code: "send-failed" }, ["outbox", "9"])).toBe("gave up sending an email (send-failed)");
  });
});
