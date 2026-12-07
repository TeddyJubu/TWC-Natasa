// The weekly question's Monday email (migration 0046) on a real database: off unless WEEKLY_EMAIL is "on", sent only
// on Monday from 09:00 in New York, once a week, to approved members with a confirmed address who haven't answered,
// haven't switched it off and haven't said no to collective email.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { inSendWindow, setWeeklyEmail, sweepWeeklyEmail, topicOf, weeklyEmailSetting, weeklyText } from "./weekly-email.server";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ANA, BEA, CORA, DORA, EVE, FAY, PEN, NEW] = ["a1", "b1", "c1", "d1", "e1", "f1", "p1", "n1"].map(id);
const WEEK = "2026-12-07";
const MONDAY_9 = new Date("2026-12-07T14:00:00Z"); // 09:00 in New York
const ON = { WEEKLY_EMAIL: "on" };
let db: DB;
const as = (who: string): Ctx => ({ db, actor: { id: who, email: `${who}@x.test` } });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const now = () => new Date().toISOString();
function account(who: string, name: string, { verified = true, approved = true } = {}) {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, ?, ?, ?)`, who, name, `${who}@x.test`, verified ? 1 : 0, now(), now());
  if (approved) run("update profiles set status = 'approved', full_name = ? where id = ?", name, who);
}
const mailed = (week = WEEK) =>
  (db.prepare("select recipient from outbox where topic = ? order by recipient").all(topicOf(week)) as { recipient: string }[]).map((r) => r.recipient);

beforeAll(() => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-weekly-email-")));
});
beforeEach(() => {
  db = openDb(":memory:");
  account(ANA, "Ana Lima");
  account(BEA, "Bea");
  account(CORA, "Cora");
  account(DORA, "Dora");
  account(EVE, "Eve");
  account(FAY, "Fay");
  account(PEN, "Pen", { approved: false });
  account(NEW, "New", { verified: false });
  run("insert into weekly_questions (week, question, choices) values (?, 'Best bagel in Queens?', '[\"Sesame\",\"Everything\"]')", WEEK);
  run("insert into weekly_answers (week, user_id, answer) values (?, ?, 'Sesame')", WEEK, BEA);
  run("insert into weekly_email_off (user_id) values (?)", CORA);
  run("insert into newsletter_subscribers (email, source, consent) values (?, 'website', 0)", `${DORA}@x.test`);
  run("insert into newsletter_subscribers (email, source, consent) values (?, 'website', 1)", `${EVE}@x.test`);
});
afterEach(() => vi.unstubAllEnvs());

describe("the Monday email", () => {
  it("sends nothing while WEEKLY_EMAIL is unset or anything but \"on\"", () => {
    vi.stubEnv("WEEKLY_EMAIL", "");
    expect(sweepWeeklyEmail(db, MONDAY_9)).toBe(0);
    expect(sweepWeeklyEmail(db, MONDAY_9, {})).toBe(0);
    expect(sweepWeeklyEmail(db, MONDAY_9, { WEEKLY_EMAIL: "true" })).toBe(0);
    expect(db.prepare("select count(*) as n from outbox").get()).toEqual({ n: 0 });
  });

  it("goes to approved, confirmed members who haven't answered, switched it off or said no to collective email", () => {
    expect(sweepWeeklyEmail(db, MONDAY_9, ON)).toBe(3);
    expect(mailed()).toEqual([ANA, EVE, FAY].map((w) => `${w}@x.test`));
    const audit = db.prepare("select kind, detail from audit_log where kind = 'weekly.email.queued'").all();
    expect(audit).toEqual([{ kind: "weekly.email.queued", detail: JSON.stringify({ week: WEEK, mails: 3 }) }]);
  });

  it("goes once a week however often the sweep runs, and again the next Monday", () => {
    expect(sweepWeeklyEmail(db, MONDAY_9, ON)).toBe(3);
    expect(sweepWeeklyEmail(db, new Date("2026-12-07T20:00:00Z"), ON)).toBe(0);
    run("insert into weekly_questions (week, question) values ('2026-12-14', 'Favourite park?')");
    expect(sweepWeeklyEmail(db, new Date("2026-12-14T15:00:00Z"), ON)).toBe(4); // Bea, who answered last week, too
    expect(mailed("2026-12-14")).toHaveLength(4);
  });

  it("goes only on Monday from 09:00 in New York, and only for a week with a question", () => {
    expect(inSendWindow(new Date("2026-12-07T13:59:00Z"))).toBe(false);
    expect(inSendWindow(MONDAY_9)).toBe(true);
    expect(inSendWindow(new Date("2026-12-08T04:59:00Z"))).toBe(true); // 23:59 Monday in New York
    expect(inSendWindow(new Date("2026-12-08T05:00:00Z"))).toBe(false);
    expect(inSendWindow(new Date("2026-07-06T13:00:00Z"))).toBe(true); // 09:00 EDT
    expect(sweepWeeklyEmail(db, new Date("2026-12-07T13:59:00Z"), ON)).toBe(0);
    expect(sweepWeeklyEmail(db, new Date("2026-12-09T15:00:00Z"), ON)).toBe(0);
    run("delete from weekly_questions");
    expect(sweepWeeklyEmail(db, MONDAY_9, ON)).toBe(0);
  });

  it("names the question, its choices, where to answer and how to stop", () => {
    vi.stubEnv("APP_URL", "https://club.test");
    sweepWeeklyEmail(db, MONDAY_9, ON);
    const row = db.prepare("select subject, body from outbox where recipient = ?").get(`${ANA}@x.test`) as { subject: string; body: string };
    expect(row.subject).toBe("This week’s Lexicon question");
    expect(row.body).toContain("Hi Ana,");
    expect(row.body).toContain("Best bagel in Queens?");
    expect(row.body).toContain("Pick one: Sesame · Everything");
    expect(row.body).toContain("Answer it in one tap: https://club.test/account#weekly");
    expect(row.body).toContain("To stop the Monday email");
    expect(weeklyText("<a href=x>", "Q?", [])).toContain("Hi there,");
  });

  it("a member switches it off and on; it is offered only while the server sends it and she is approved", () => {
    expect(weeklyEmailSetting(as(ANA))).toEqual({ offered: false, on: true });
    vi.stubEnv("WEEKLY_EMAIL", "on");
    expect(weeklyEmailSetting(as(ANA))).toEqual({ offered: true, on: true });
    expect(setWeeklyEmail(as(ANA), { on: false })).toEqual({ offered: true, on: false });
    expect(setWeeklyEmail(as(ANA), { on: false })).toEqual({ offered: true, on: false });
    expect(sweepWeeklyEmail(db, MONDAY_9)).toBe(2);
    expect(mailed()).not.toContain(`${ANA}@x.test`);
    expect(setWeeklyEmail(as(ANA), { on: true }).on).toBe(true);
    expect(() => setWeeklyEmail(as(ANA), { on: "no" })).toThrow(/Invalid on/);
    expect(sweepWeeklyEmail(db, MONDAY_9)).toBe(1);
  });

  it("an account's deletion takes her setting with it", () => {
    run(`delete from "user" where id = ?`, CORA);
    expect(db.prepare("select count(*) as n from weekly_email_off").get()).toEqual({ n: 0 });
  });
});
