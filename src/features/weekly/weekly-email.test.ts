// The weekly question's Monday email (migration 0051) on a real database: off unless WEEKLY_EMAIL is "on", sent only
// from Monday 09:00 in New York, once a week, to approved members with a confirmed address who haven't answered,
// haven't switched it off and haven't said no to collective email.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { inSendWindow, setWeeklyEmail, sweepWeeklyEmail, topicOf, weeklyEmailSetting, weeklyText } from "./weekly-email.server";
import { answerWeekly, removeWeeklyQuestion, setWeeklyQuestion } from "./weekly.server";
import { setNotificationPref, unsubscribe } from "@/features/notifications/prefs.server";
import { unsubscribeToken } from "@/server/unsubscribe";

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

  it("leaves out a member who turned Community email off on Account → Notifications, and carries its one-click unsubscribe (TWCN-19)", () => {
    run("insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'community', 'off', 1)", FAY);
    expect(sweepWeeklyEmail(db, MONDAY_9, ON)).toBe(2);
    expect(mailed()).toEqual([ANA, EVE].map((w) => `${w}@x.test`));
    const body = (db.prepare("select body from outbox where recipient = ?").get(`${ANA}@x.test`) as { body: string }).body;
    expect(body).toMatch(/\/unsubscribe#t=[^.\s]+\.community\./);
  });

  it("drops her waiting mail when she turns Community email off, on Account → Notifications or by its link (TWCN-19)", () => {
    expect(sweepWeeklyEmail(db, MONDAY_9, ON)).toBe(3);
    setNotificationPref(as(FAY), { group: "community", email: "off" });
    expect(mailed()).toEqual([ANA, EVE].map((w) => `${w}@x.test`));
    unsubscribe(db, unsubscribeToken(EVE, "community"));
    expect(mailed()).toEqual([`${ANA}@x.test`]);
  });

  it("its checkbox reads her Community choice too, and ticking it undoes a Community \"No email\" (TWCN-19)", () => {
    vi.stubEnv("WEEKLY_EMAIL", "on");
    unsubscribe(db, unsubscribeToken(ANA, "community"));
    expect(weeklyEmailSetting(as(ANA))).toEqual({ offered: true, on: false });
    expect(setWeeklyEmail(as(ANA), { on: true })).toEqual({ offered: true, on: true });
    expect(db.prepare("select count(*) as n from notification_prefs where user_id = ?").get(ANA)).toEqual({ n: 0 });
    expect(sweepWeeklyEmail(db, MONDAY_9)).toBe(3);
    expect(mailed()).toContain(`${ANA}@x.test`);
  });

  it("goes once a week however often the sweep runs, and again the next Monday", () => {
    expect(sweepWeeklyEmail(db, MONDAY_9, ON)).toBe(3);
    expect(sweepWeeklyEmail(db, new Date("2026-12-07T20:00:00Z"), ON)).toBe(0);
    run("insert into weekly_questions (week, question) values ('2026-12-14', 'Favourite park?')");
    expect(sweepWeeklyEmail(db, new Date("2026-12-14T15:00:00Z"), ON)).toBe(4); // Bea, who answered last week, too
    expect(mailed("2026-12-14")).toHaveLength(4);
  });

  it("goes from Monday 09:00 in New York until the week ends, and only for a week with a question", () => {
    expect(inSendWindow(new Date("2026-12-07T13:59:00Z"))).toBe(false);
    expect(inSendWindow(MONDAY_9)).toBe(true);
    expect(inSendWindow(new Date("2026-12-08T04:59:00Z"))).toBe(true); // 23:59 Monday in New York
    expect(inSendWindow(new Date("2026-12-14T00:59:00Z"))).toBe(true); // 19:59 Sunday
    expect(inSendWindow(new Date("2026-12-14T01:00:00Z"))).toBe(false); // 20:00 Sunday: none queued so late
    expect(inSendWindow(new Date("2026-12-14T05:00:00Z"))).toBe(false); // the next Monday, 00:00
    expect(inSendWindow(new Date("2026-07-06T13:00:00Z"))).toBe(true); // 09:00 EDT
    expect(sweepWeeklyEmail(db, new Date("2026-12-07T13:59:00Z"), ON)).toBe(0);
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

  it("keeps at most half the hourly cap waiting, so other mail never queues behind it", () => {
    const env = { ...ON, OUTBOX_PER_HOUR: "4" };
    expect(sweepWeeklyEmail(db, MONDAY_9, env)).toBe(2);
    expect(sweepWeeklyEmail(db, MONDAY_9, env)).toBe(0);
    run("update outbox set status = 'sent' where id = (select min(id) from outbox)");
    expect(sweepWeeklyEmail(db, MONDAY_9, env)).toBe(1);
    expect(mailed()).toHaveLength(3);
  });

  it("a cap of 1 still makes progress, and members not reached on Monday are reached later in the week", () => {
    const env = { ...ON, OUTBOX_PER_HOUR: "1" };
    expect(sweepWeeklyEmail(db, MONDAY_9, env)).toBe(1);
    run("update outbox set status = 'sent'");
    expect(sweepWeeklyEmail(db, new Date("2026-12-09T15:00:00Z"), env)).toBe(1); // Wednesday
    run("update outbox set status = 'sent'");
    expect(sweepWeeklyEmail(db, new Date("2026-12-14T00:00:00Z"), env)).toBe(1); // 19:00 Sunday
    expect(mailed()).toHaveLength(3);
  });

  it("drops a mail of last week still waiting once the week has turned", () => {
    expect(sweepWeeklyEmail(db, MONDAY_9, ON)).toBe(3);
    expect(sweepWeeklyEmail(db, new Date("2026-12-14T06:00:00Z"), ON)).toBe(0); // 01:00 the next Monday
    expect(mailed()).toEqual([]);
  });

  it("leaves a mail being sent to settle, and it stays the week's record", () => {
    expect(sweepWeeklyEmail(db, MONDAY_9, ON)).toBe(3);
    run("update outbox set status = 'sending', claimed_at = 1 where recipient = ?", `${ANA}@x.test`);
    expect(sweepWeeklyEmail(db, MONDAY_9, {})).toBe(0);
    expect(mailed()).toEqual([`${ANA}@x.test`]);
    expect(sweepWeeklyEmail(db, MONDAY_9, ON)).toBe(2);
    expect(mailed()).toHaveLength(3);
  });

  it("drops her waiting mail when her profile leaves approved, by any path", () => {
    expect(sweepWeeklyEmail(db, MONDAY_9, ON)).toBe(3);
    run("update profiles set status = 'declined' where id = ?", ANA);
    expect(mailed()).toEqual([EVE, FAY].map((w) => `${w}@x.test`));
    run("update profiles set full_name = 'Eve E' where id = ?", EVE);
    expect(mailed()).toHaveLength(2);
  });

  it("drops a mail not yet sent once the setting is off, she switches it off or answers, or the question changes", () => {
    const waiting = () => mailed().length;
    expect(sweepWeeklyEmail(db, MONDAY_9, ON)).toBe(3);
    vi.stubEnv("WEEKLY_EMAIL", "on");
    setWeeklyEmail(as(FAY), { on: false });
    expect(mailed()).toEqual([ANA, EVE].map((w) => `${w}@x.test`));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MONDAY_9);
    try {
      const revision = (db.prepare("select updated_at as r from weekly_questions where week = ?").get(WEEK) as { r: string }).r;
      answerWeekly(as(EVE), { week: WEEK, answer: "Sesame", revision });
    } finally {
      vi.useRealTimers();
    }
    expect(mailed()).toEqual([`${ANA}@x.test`]);
    expect(sweepWeeklyEmail(db, MONDAY_9, {})).toBe(0);
    expect(waiting()).toBe(0);
  });

  it("a reworded question's waiting mails go, and the next sweep sends the new wording; a removed one's go too", () => {
    run("delete from weekly_answers");
    run("insert into user_roles (user_id, role) values (?, 'admin')", ANA);
    const admin = as(ANA);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MONDAY_9);
    try {
      expect(sweepWeeklyEmail(db, MONDAY_9, ON)).toBe(4);
      setWeeklyQuestion(admin, { week: WEEK, question: "Best park?", tab: "fun", choices: [] });
      expect(mailed()).toEqual([]);
      expect(sweepWeeklyEmail(db, MONDAY_9, ON)).toBe(4);
      expect((db.prepare("select body from outbox limit 1").get() as { body: string }).body).toContain("Best park?");
      removeWeeklyQuestion(admin, { week: WEEK, confirm: true });
      expect(mailed()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers the checkbox only to a member the sweep would mail", () => {
    vi.stubEnv("WEEKLY_EMAIL", "on");
    expect(weeklyEmailSetting(as(DORA)).offered).toBe(false);
    expect(weeklyEmailSetting(as(EVE)).offered).toBe(true);
  });

  it("an account's deletion takes her setting with it", () => {
    run(`delete from "user" where id = ?`, CORA);
    expect(db.prepare("select count(*) as n from weekly_email_off").get()).toEqual({ n: 0 });
  });
});
