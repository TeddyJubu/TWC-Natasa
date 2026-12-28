// The Monday Highlights picker on a real database: who may be picked (listed, Member or above, a full star), Business
// overdue at 12 months, what a pick records, and that it is admins' only.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { saveLexicon } from "@/features/lexicon/lexicon.server";
import { adminHighlights, clearHighlight, pickHighlight } from "./highlights.server";
import { factsText } from "./highlights";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ADMIN, ANA, BEA, CORA, GIA, DORA, ELLA] = ["a0", "a1", "a2", "a3", "a4", "a5", "a6"].map(id);
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const admin = (): Ctx => as(ADMIN);
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const NOW = new Date("2026-12-09T15:00:00Z"); // a Wednesday: this week's Monday is 2026-12-07
function member(who: string, name: string, opts: { tier?: string; listed?: boolean; full?: boolean; since?: string } = {}) {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, NOW.toISOString(), NOW.toISOString());
  run("update profiles set status = 'approved', directory_visible = ?, full_name = ?, neighborhood = 'Astoria', role_title = 'Ceramicist', business = 'Clay Co', avatar_path = ?, tier = ?, member_since = ? where id = ?",
    opts.listed === false ? 0 : 1, name, opts.full === false ? null : `${who}/a.webp`, opts.tier ?? "member", opts.since ?? "2026-06-01T00:00:00Z", who);
  saveLexicon(as(who), { answers: {
    grew_up: { kind: "place", place: "Belgrade", country: "Serbia" }, live_now: { kind: "place", place: "Astoria", country: "USA" },
    first_job: { kind: "line", text: "Barista" }, what_i_do: { kind: "line", text: "I make bowls" }, project: { kind: "line", text: "A kiln" },
    spot: { kind: "name", name: "The park" }, book: { kind: "title", title: "Middlemarch" }, screen: { kind: "title", title: "Fleabag" },
    looking_for: { kind: "line", text: "A studio" },
  } });
}
const names = () => adminHighlights(admin(), NOW).candidates.map((c) => c.name);

beforeAll(() => { vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-highlights-"))); vi.stubEnv("APP_URL", "https://twc.example"); });
beforeEach(() => {
  db = openDb(":memory:");
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Admin', 'admin@x.test', 1, ?, ?)`, ADMIN, NOW.toISOString(), NOW.toISOString());
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  member(ANA, "Ana");
  member(BEA, "Bea", { tier: "business", since: "2025-06-01T00:00:00Z" });
  member(CORA, "Cora", { full: false });
  member(GIA, "Gia", { tier: "guest" });
  member(DORA, "Dora", { listed: false });
  member(ELLA, "Ella", { tier: "nonprofit", since: "2026-11-01T00:00:00Z" });
});
afterAll(() => vi.unstubAllEnvs());

describe("who can be picked", () => {
  it("lists listed Member-and-above members with a full star, the overdue Business one first", () => {
    const h = adminHighlights(admin(), NOW);
    expect(h.current).toBe("2026-12-07");
    expect(h.candidates.map((c) => [c.name, c.guaranteed, c.overdue])).toEqual([["Bea", true, true], ["Ana", false, false], ["Ella", true, false]]);
  });
  it("hands an admin her stored facts to copy, each answer with who may see it", () => {
    const ana = adminHighlights(admin(), NOW).candidates.find((c) => c.name === "Ana")!;
    expect(ana.facts).toMatchObject({ name: "Ana", role: "Ceramicist", business: "Clay Co", neighborhood: "Astoria", constellation: "Western Queens" });
    expect(ana.facts.profileUrl).toMatch(/^https:\/\/twc\.example\/members\/ana-\d+$/);
    expect(ana.facts.answers).toContainEqual({ label: "What are you looking for right now?", text: "A studio", visibility: "members" });
    expect(factsText(ana.facts)).toContain("Ceramicist, Clay Co\nAstoria · Western Queens");
    saveLexicon(as(ANA), { visibility: { looking: "hidden" } });
    const hidden = adminHighlights(admin(), NOW).candidates.find((c) => c.name === "Ana")!;
    expect(hidden.facts.answers.map((a) => a.text)).not.toContain("A studio");
  });
  it("is admins' only", () => {
    for (const who of [as(null), as(ANA)]) {
      expect(() => adminHighlights(who, NOW)).toThrow();
      expect(() => pickHighlight(who, { week: "2026-12-07", member: ANA }, NOW)).toThrow();
      expect(() => clearHighlight(who, { week: "2026-12-07" }, NOW)).toThrow();
    }
    expect(db.prepare("select count(*) as n from monday_highlights").get()).toEqual({ n: 0 });
  });
});

describe("a pick", () => {
  it("records one member per Monday, with an audit row, and a later pick replaces it", () => {
    const h = pickHighlight(admin(), { week: "2026-12-14", member: ANA }, NOW);
    expect(h.picks).toMatchObject([{ week: "2026-12-14", memberId: ANA, name: "Ana", pickedBy: ADMIN }]);
    pickHighlight(admin(), { week: "2026-12-14", member: BEA }, NOW);
    pickHighlight(admin(), { week: "2026-12-14", member: BEA }, NOW);
    expect(db.prepare("select week, member_id from monday_highlights").all().map((r) => ({ ...r }))).toEqual([{ week: "2026-12-14", member_id: BEA }]);
    expect(db.prepare("select actor_id, kind, subject_id, detail from audit_log where kind like 'highlight.%' order by id").all().map((r) => ({ ...r }))).toEqual([
      { actor_id: ADMIN, kind: "highlight.picked", subject_id: ANA, detail: JSON.stringify({ week: "2026-12-14", replaced: null }) },
      { actor_id: ADMIN, kind: "highlight.picked", subject_id: BEA, detail: JSON.stringify({ week: "2026-12-14", replaced: ANA }) },
    ]);
  });
  it("takes Mondays from this week on, and only someone who can be picked", () => {
    expect(() => pickHighlight(admin(), { week: "2026-11-30", member: ANA }, NOW)).toThrow(/passed/);
    expect(() => pickHighlight(admin(), { week: "2026-12-08", member: ANA }, NOW)).toThrow(/Monday/);
    for (const who of [CORA, GIA, DORA]) expect(() => pickHighlight(admin(), { week: "2026-12-07", member: who }, NOW)).toThrow(/can’t be picked/);
  });
  it("moves her down the list and off overdue; taking it back is logged too", () => {
    pickHighlight(admin(), { week: "2026-12-07", member: BEA }, NOW);
    expect(names()).toEqual(["Ana", "Ella", "Bea"]);
    clearHighlight(admin(), { week: "2026-12-07" }, NOW);
    expect(names()).toEqual(["Bea", "Ana", "Ella"]);
    expect(db.prepare("select kind, subject_id, detail from audit_log where kind = 'highlight.cleared'").get()).toEqual({ kind: "highlight.cleared", subject_id: BEA, detail: JSON.stringify({ week: "2026-12-07" }) });
  });
  it("takes back only the pick the page showed", () => {
    pickHighlight(admin(), { week: "2026-12-07", member: BEA }, NOW);
    expect(() => clearHighlight(admin(), { week: "2026-12-07", member: ANA }, NOW)).toThrow(/Someone else has been picked/);
    expect(adminHighlights(admin(), NOW).picks[0]).toMatchObject({ memberId: BEA });
    clearHighlight(admin(), { week: "2026-12-07", member: BEA }, NOW);
    expect(adminHighlights(admin(), NOW).picks).toEqual([]);
  });
  it("picks only over the pick the page showed", () => {
    pickHighlight(admin(), { week: "2026-12-07", member: BEA, was: null }, NOW);
    for (const was of [null, ELLA]) expect(() => pickHighlight(admin(), { week: "2026-12-07", member: ANA, was }, NOW)).toThrow(/Another admin has changed/);
    expect(adminHighlights(admin(), NOW).picks[0]).toMatchObject({ memberId: BEA });
    pickHighlight(admin(), { week: "2026-12-07", member: BEA, was: null }, NOW); // the same one twice is no quarrel
    expect(pickHighlight(admin(), { week: "2026-12-07", member: ANA, was: BEA }, NOW).picks[0]).toMatchObject({ memberId: ANA });
  });
  it("says when a pick still to run is on someone whose card can't be marked", () => {
    pickHighlight(admin(), { week: "2026-12-07", member: ANA }, NOW);
    expect(adminHighlights(admin(), NOW).picks[0]).not.toHaveProperty("unlisted");
    run("update profiles set directory_visible = 0 where id = ?", ANA);
    expect(adminHighlights(admin(), NOW).picks[0]).toMatchObject({ memberId: ANA, unlisted: true });
    run("update profiles set directory_visible = 1, tier = 'guest' where id = ?", ANA);
    expect(adminHighlights(admin(), NOW).picks[0]).toMatchObject({ unlisted: true });
    expect(adminHighlights(admin(), new Date("2026-12-16T15:00:00Z")).picks[0]).not.toHaveProperty("unlisted"); // her Monday has passed
  });
  it("goes with her account", () => {
    pickHighlight(admin(), { week: "2026-12-07", member: ANA }, NOW);
    run(`delete from "user" where id = ?`, ANA);
    expect(db.prepare("select count(*) as n from monday_highlights").get()).toEqual({ n: 0 });
  });
});
