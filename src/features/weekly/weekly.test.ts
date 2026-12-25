// The weekly Lexicon question (task SYE-55, migration 0044) on a real database: who sets and answers it, which week
// takes answers, and who reads an answer in the feed and on a profile (the question's tab, as the Lexicon reads it).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { saveLexicon } from "@/features/lexicon/lexicon.server";
import {
  adminWeeks, answerWeekly as answerAt, profileWeekly, removeWeeklyAnswer, removeWeeklyQuestion, setWeeklyQuestion, weeklyQuestion,
} from "./weekly.server";
import { addWeeks, isMonday, mondayOf, weekLabel } from "./weekly";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ADMIN, ANA, BEA, CORA, DORA, PEN] = ["a1", "b1", "c1", "d1", "e1", "f1"].map(id);
const WEEK = "2026-12-07";
const NEXT = "2026-12-14";
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const count = (sql: string, ...args: string[]) => (db.prepare(sql).get(...args) as { n: number }).n;
const now = () => new Date().toISOString();
function member(who: string, name: string, hood: string, listed = true) {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, now(), now());
  run("update profiles set status = 'approved', directory_visible = ?, full_name = ?, neighborhood = ? where id = ?", listed ? 1 : 0, name, hood, who);
}
const slug = (who: string) => `x-${(db.prepare("select catalogue_number as n from profiles where id = ?").get(who) as { n: number }).n}`;
/** This week's question's revision, which the page sends back with an answer. */
const rev = () => (db.prepare("select updated_at as r from weekly_questions where week = ?").get(mondayOf()) as { r: string } | undefined)?.r;
/** An answer as the page sends it: against the wording now shown, unless the test says otherwise. */
const answerWeekly = (c: Ctx, input: Record<string, unknown>) => answerAt(c, { revision: rev(), ...input });
const seen = (who: string) => weeklyQuestion(as(who))!.answers.map((a) => a.name);
/** Runs fn with the clock at `iso`. */
function at<T>(iso: string, fn: () => T): T {
  vi.setSystemTime(new Date(iso));
  try { return fn(); } finally { vi.setSystemTime(new Date("2026-12-09T15:00:00Z")); }
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-09T15:00:00Z")); // a Wednesday: this week is Monday 7 December
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-weekly-")));
  db = openDb(":memory:");
  member(ADMIN, "Admin", "Astoria", false);
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  member(ANA, "Ana", "Astoria");          // Western Queens
  member(BEA, "Bea", "Sunnyside");        // Western Queens
  member(CORA, "Cora", "Greenpoint");     // North Brooklyn
  member(DORA, "Dora", "Astoria", false); // approved, directory switch off
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Pen', 'pen@x.test', 1, ?, ?)`, PEN, now(), now()); // pending
});
afterAll(() => { vi.useRealTimers(); vi.unstubAllEnvs(); db.close(); });
beforeEach(() => { run("delete from weekly_questions"); run("delete from lexicon_tabs"); });

describe("weeks", () => {
  it("a week starts Monday at midnight in New York", () => {
    expect(mondayOf(new Date("2026-12-07T04:59:59Z"))).toBe("2026-11-30"); // Sunday 23:59 in New York
    expect(mondayOf(new Date("2026-12-07T05:00:00Z"))).toBe(WEEK);
    expect(mondayOf(new Date("2026-12-13T23:00:00Z"))).toBe(WEEK);         // Sunday evening
    expect(mondayOf(new Date("2026-03-09T03:30:00Z"))).toBe("2026-03-02"); // the night the clocks go forward
    expect(addWeeks(WEEK, 1)).toBe(NEXT);
    expect(addWeeks("2026-12-28", 1)).toBe("2027-01-04");
    expect(weekLabel(WEEK)).toBe("Week of December 7");
  });
  it("only a real Monday is a week, in code and in the database", () => {
    expect([WEEK, "2026-12-08", "2026-02-30", "2026-12-7", "x"].map(isMonday)).toEqual([true, false, false, false, false]);
    expect(() => run("insert into weekly_questions (week, question) values ('2026-12-08', 'Q?')")).toThrow(/CHECK/);
    expect(() => run("insert into weekly_questions (week, question) values (?, ?)", WEEK, "two\nlines")).toThrow(/CHECK/);
    expect(() => run("insert into weekly_questions (week, question) values ('2026-02-30', 'Q?')")).toThrow(/CHECK/); // SQLite reads it as 2 March, a Monday
    expect(() => run("insert into weekly_questions (week, question) values (null, 'Q?')")).toThrow(/NOT NULL/);
  });
});

describe("setting the question", () => {
  it("is for admins only", () => {
    for (const who of [null, ANA, PEN]) expect(() => setWeeklyQuestion(as(who), { week: WEEK, question: "Q?" })).toThrow();
    expect(() => adminWeeks(as(ANA))).toThrow(/admin/i);
  });
  it("takes this week or a later Monday, a one-line question and no choices or two to four different ones", () => {
    const set = (input: Record<string, unknown>) => () => setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Q?", ...input });
    expect(set({ week: "2026-11-30" })).toThrow(/passed/);
    expect(set({ week: "2026-12-09" })).toThrow(/Monday/);
    expect(set({ question: "  " })).toThrow(/Write the question/);
    expect(set({ question: "x".repeat(161) })).toThrow(/160/);
    expect(set({ choices: ["Yes"] })).toThrow(/at least two/);
    expect(set({ choices: ["Yes", "yes"] })).toThrow(/different/);
    expect(set({ choices: ["a", "b", "c", "d", "e"] })).toThrow(/Up to 4/);
    expect(set({ tab: "month" })).toThrow(/tab/);
    expect(set({ author: ANA })).toThrow(/author/);
    const weeks = setWeeklyQuestion(as(ADMIN), { week: NEXT, question: "  Coffee   or tea? ", choices: ["Coffee", " ", "Tea"] });
    expect(weeks.weeks).toEqual([{ week: NEXT, question: "Coffee or tea?", tab: "fun", choices: ["Coffee", "Tea"], answers: 0, current: false, editable: true, saved: expect.any(String) }]);
    expect(count("select count(*) as n from audit_log where kind = 'weekly.question.set' and subject_id = ?", NEXT)).toBe(1);
  });
  it("can be reworded until someone answers, then not", () => {
    setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Best bagel?" });
    setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Best bagel in your neighborhood?" });
    // Saved again as it stands: no second line in the log.
    setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Best bagel in your neighborhood?" });
    expect(count("select count(*) as n from audit_log where kind = 'weekly.question.set' and subject_id = ?", WEEK)).toBe(2);
    answerWeekly(as(ANA), { week: WEEK, answer: "Sesame at the corner" });
    expect(() => setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Best pizza?" })).toThrow(/answered/);
    expect(adminWeeks(as(ADMIN)).weeks[0]).toMatchObject({ question: "Best bagel in your neighborhood?", answers: 1, current: true, editable: false });
  });
  it("never saves over a question another admin has set, changed or removed since the form read it", () => {
    const shown = setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Best bagel?", was: null }).weeks[0]!.saved;
    expect(() => setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Best soup?", was: null })).toThrow(/now “Best bagel\?”/);
    at("2026-12-09T16:00:00Z", () => run("update weekly_questions set question = 'Best pie?', updated_at = '2026-12-09T16:00:00.000Z'"));
    expect(() => setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Best soup?", was: shown })).toThrow(/now “Best pie\?”/);
    setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Best soup?", was: "2026-12-09T16:00:00.000Z" });
    run("delete from weekly_questions");
    expect(() => setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Best tea?", was: shown })).toThrow(/removed/);
  });
  it("removing a week takes its answers, only when confirmed, with an audit_log row", () => {
    setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Q?" });
    answerWeekly(as(ANA), { answer: "A" });
    expect(() => removeWeeklyQuestion(as(ADMIN), { week: WEEK })).toThrow(/Confirm/);
    // The admin confirmed none; one came in since.
    expect(() => removeWeeklyQuestion(as(ADMIN), { week: WEEK, confirm: true, answers: 0 })).toThrow(/answered since/);
    expect(() => removeWeeklyQuestion(as(ANA), { week: WEEK, confirm: true })).toThrow();
    removeWeeklyQuestion(as(ADMIN), { week: WEEK, confirm: true });
    expect(count("select count(*) as n from weekly_answers")).toBe(0);
    expect(weeklyQuestion(as(ANA))).toBeNull();
    expect(count("select count(*) as n from audit_log where kind = 'weekly.question.removed' and subject_id = ?", WEEK)).toBeGreaterThan(0);
  });
});

describe("answering", () => {
  it("one tap: one of the choices, and tapping it again takes it back", () => {
    setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Coffee or tea?", choices: ["Coffee", "Tea"] });
    expect(answerWeekly(as(ANA), { week: WEEK, answer: "Tea" })!.mine).toBe("Tea");
    expect(() => answerWeekly(as(ANA), { week: WEEK, answer: "Matcha" })).toThrow(/Invalid answer/);
    expect(answerWeekly(as(ANA), { week: WEEK, answer: "Coffee" })!.mine).toBe("Coffee");
    expect(answerWeekly(as(ANA), { week: WEEK, answer: null })!.mine).toBeNull();
    expect(count("select count(*) as n from weekly_answers")).toBe(0);
  });
  it("a short line when there are no choices", () => {
    setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Best bagel?" });
    expect(answerWeekly(as(ANA), { answer: "  Everything,   toasted " })!.mine).toBe("Everything, toasted");
    expect(() => answerWeekly(as(ANA), { answer: "x".repeat(161) })).toThrow(/160/);
    // Nothing anyone could see: refused, and what she had answered stays.
    expect(() => answerWeekly(as(ANA), { answer: "\u200b\u200b\u2060" })).toThrow("Write an answer first.");
    expect(weeklyQuestion(as(ANA))!.mine).toBe("Everything, toasted");
    expect(() => answerWeekly(as(ANA), { answer: "a\u0007b" })).toThrow("Please remove the control characters from your answer.");
  });
  it("is refused against wording that has since changed, so no answer sits under words she never saw", () => {
    setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Best bagel?" });
    const shown = rev();
    setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Best pizza?" }); // an admin's rewording since
    run("update weekly_questions set updated_at = '2026-12-09T15:00:01.000Z' where week = ?", WEEK); // a later moment, whatever the clock's grain
    expect(() => answerAt(as(ANA), { answer: "Joe's", revision: shown })).toThrow(/reworded/);
    expect(() => answerAt(as(ANA), { answer: "Joe's" })).toThrow(/reworded/);
    expect(count("select count(*) as n from weekly_answers")).toBe(0);
    expect(answerWeekly(as(ANA), { answer: "Joe's" })!.mine).toBe("Joe's");
  });
  it("members and admins only, and only this week's question", () => {
    expect(() => answerWeekly(as(ANA), { answer: "A" })).toThrow(/closed/); // none set
    setWeeklyQuestion(as(ADMIN), { week: NEXT, question: "Next week's?" });
    expect(() => answerWeekly(as(ANA), { week: NEXT, answer: "A" })).toThrow(/closed/);
    setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "This week's?" });
    for (const who of [null, PEN]) expect(() => answerWeekly(as(who), { answer: "A" })).toThrow();
    expect(() => weeklyQuestion(as(PEN))).toThrow(/Members only/);
    expect(answerWeekly(as(ADMIN), { answer: "From the admin" })!.mine).toBe("From the admin");
    // A page left open over Sunday night: last week's question no longer takes answers.
    at("2026-12-14T06:00:00Z", () => expect(() => answerWeekly(as(ANA), { week: WEEK, answer: "Late" })).toThrow(/closed/));
  });
});

describe("who reads an answer", () => {
  beforeEach(() => {
    setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "Best bagel?" });
    for (const [who, answer] of [[ANA, "Ana's"], [BEA, "Bea's"], [CORA, "Cora's"], [DORA, "Dora's"]]) answerWeekly(as(who), { answer });
  });
  it("members see listed members' answers, newest first, never their own in the list nor an unlisted member's", () => {
    for (const [who, t] of [[ANA, "08T10"], [BEA, "08T11"], [CORA, "08T12"]]) run(`update weekly_answers set answered_at = '2026-12-${t}:00:00.000Z' where user_id = ?`, who);
    expect(seen(BEA)).toEqual(["Cora", "Ana"]); // a paid plan reads all five constellations
    expect(weeklyQuestion(as(BEA))!.mine).toBe("Bea's");
    expect([BEA, DORA, ADMIN].map((who) => weeklyQuestion(as(who))!.listed)).toEqual([true, false, false]);
    expect(seen(DORA)).toEqual(["Cora", "Bea", "Ana"]);
    run("update profiles set tier = 'guest' where id = ?", ANA); // the free tier reads her own, Western Queens
    try { expect(seen(ANA)).toEqual(["Bea"]); } finally { run("update profiles set tier = 'member' where id = ?", ANA); }
    expect(weeklyQuestion(as(BEA))!.answers.every((a) => !a.removable)).toBe(true);
    expect(weeklyQuestion(as(ADMIN))!.answers.every((a) => a.removable)).toBe(true);
  });
  it("follows the visibility she set for the question's tab: hidden, constellation", () => {
    saveLexicon(as(ANA), { visibility: { fun: "hidden" } });
    saveLexicon(as(CORA), { visibility: { fun: "constellation" } });
    run("update profiles set tier = 'business' where id = ?", BEA); // a plan that reads members in every constellation
    expect(seen(BEA)).not.toContain("Ana");
    expect(seen(BEA)).not.toContain("Cora");      // Western Queens, not North Brooklyn
    expect(seen(ADMIN)).toContain("Cora");        // admins pass the constellation rule
    expect(seen(ADMIN)).not.toContain("Ana");     // hidden is hers alone
    expect(weeklyQuestion(as(ANA))!.mine).toBe("Ana's");
    expect(profileWeekly(as(BEA), slug(ANA))).toEqual([]);
    expect(profileWeekly(as(BEA), slug(CORA))).toEqual([]);
    run("update profiles set tier = 'member' where id = ?", BEA);
    expect(profileWeekly(as(ANA), slug(ANA)).map((a) => a.answer)).toEqual(["Ana's"]);
  });
  it("a Guest's answer, from when she was a member, is on nobody's page or list but her own", () => {
    run("update profiles set tier = 'guest' where id = ?", ANA);
    expect(seen(BEA)).not.toContain("Ana");
    expect(profileWeekly(as(BEA), slug(ANA))).toEqual([]);
    expect(profileWeekly(as(ANA), slug(ANA)).map((a) => a.answer)).toEqual(["Ana's"]);
    run("update profiles set tier = 'member' where id = ?", ANA);
    expect(seen(BEA)).toContain("Ana");
  });
  it("a question on another tab follows that tab", () => {
    saveLexicon(as(ANA), { visibility: { fun: "hidden" } });
    removeWeeklyQuestion(as(ADMIN), { week: WEEK, confirm: true });
    setWeeklyQuestion(as(ADMIN), { week: WEEK, question: "What are you working on?", tab: "business" });
    answerWeekly(as(ANA), { answer: "A shop" });
    expect(seen(BEA)).toEqual(["Ana"]);
  });
  it("her profile lists this and past weeks' answers, newest first, to members who may see them", () => {
    run("insert into weekly_questions (week, question) values ('2026-11-30', 'Last week?')");
    run("insert into weekly_answers (week, user_id, answer) values ('2026-11-30', ?, 'Then')", ANA);
    expect(profileWeekly(as(BEA), slug(ANA))).toEqual([
      { week: WEEK, question: "Best bagel?", answer: "Ana's", tab: "fun" },
      { week: "2026-11-30", question: "Last week?", answer: "Then", tab: "fun" },
    ]);
    for (const who of [null, PEN]) expect(profileWeekly(as(who), slug(ANA))).toEqual([]);
    expect(profileWeekly(as(BEA), slug(DORA))).toEqual([]); // not listed
    expect(profileWeekly(as(DORA), slug(DORA)).map((a) => a.answer)).toEqual(["Dora's"]); // her own page
  });
  it("her profile shows her newest twelve answers, never a week still to come", () => {
    for (let i = 1; i <= 13; i++) {
      const week = addWeeks(WEEK, -i);
      run("insert into weekly_questions (week, question) values (?, ?)", week, `Q${i}?`);
      run("insert into weekly_answers (week, user_id, answer) values (?, ?, ?)", week, BEA, `A${i}`);
    }
    run("insert into weekly_questions (week, question) values (?, 'Ahead?')", NEXT);
    run("insert into weekly_answers (week, user_id, answer) values (?, ?, 'Too soon')", NEXT, BEA);
    const list = profileWeekly(as(ANA), slug(BEA));
    expect(list.map((a) => a.answer)).toEqual(["Bea's", ...Array.from({ length: 11 }, (_, i) => `A${i + 1}`)]);
  });
  it("an admin removes one answer, confirmed and logged; a member can't", () => {
    expect(() => removeWeeklyAnswer(as(BEA), { week: WEEK, slug: slug(ANA), confirm: true })).toThrow();
    expect(() => removeWeeklyAnswer(as(ADMIN), { week: WEEK, slug: slug(ANA) })).toThrow(/Confirm/);
    expect(removeWeeklyAnswer(as(ADMIN), { week: WEEK, slug: slug(ANA), confirm: true })!.answers.map((a) => a.name)).not.toContain("Ana");
    expect(() => removeWeeklyAnswer(as(ADMIN), { week: WEEK, slug: slug(ANA), confirm: true })).toThrow(/removed already/);
    expect(count("select count(*) as n from audit_log where kind = 'weekly.answer.removed' and subject_id = ?", ANA)).toBe(1);
  });
  it("her answers go with her account", () => {
    run(`delete from "user" where id = ?`, CORA);
    expect(count("select count(*) as n from weekly_answers where user_id = ?", CORA)).toBe(0);
  });
});
