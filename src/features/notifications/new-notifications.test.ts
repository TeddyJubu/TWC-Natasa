// The notifications new with TWCN-19's PR 3 on a real database: nothing at all while NOTIFY_NEW is off; once it is on,
// who each one tells and how (at once, in a summary, on the bell only), the daily and weekly summaries, the admins'
// morning summary, the day-before reminders and Monday's new members and events, each once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { decide, notify } from "@/server/notify";
import { ringAdmins } from "@/server/notify";
import { KINDS, isNew, type Kind } from "./catalogue";
import { notificationsView, setNotificationPref } from "./prefs.server";
import * as texts from "./texts";
import {
  tellFormAnswer, tellGuestAccepted, tellGuestRsvp, tellGuestbookApproved, tellGuestbookWaiting, tellHeadshotDecided, tellHeadshotRequest, tellLove, tellReply,
} from "./tell.server";
import { announceWeek, morningOf, newYork, sendAdminSummary, sendReminders, sendSummaries, sweepNotifications, waiting } from "./summaries.server";
import { setBookingStatus } from "@/features/admin/admin.server";
import { nyTomorrow } from "@/features/cal/cal.server";
import { erasePerson } from "@/server/erase-person";
import { retireEmails } from "@/server/outbox";
import { deleteOwnGuestbookNote } from "@/features/guestbook/guestbook.server";

const cal = vi.hoisted(() => ({ tomorrow: [] as unknown[], listed: [] as unknown[], down: false }));
vi.mock("@/features/cal/cal.server", async (orig) => ({
  ...(await orig<typeof import("@/features/cal/cal.server")>()),
  eventsTomorrow: async () => cal.tomorrow,
  upcomingListed: async () => { if (cal.down) throw new Error("Cal is down"); return cal.listed; },
}));

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ANA, BEA, CY, PEN, ADA] = ["a1", "b1", "c1", "e1", "d1"].map(id);
const MONDAY_9 = new Date("2026-12-07T14:00:00Z");
const TUESDAY_9 = new Date("2026-12-08T14:00:00Z");
let db: DB;
const as = (who: string): Ctx => ({ db, actor: { id: who, email: `${who}@x.test` } });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const user = (who: string, name: string, status: "approved" | "pending" = "approved", hood: string | null = "Astoria") => {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, '2026-01-01', '2026-01-01')`, who, name, `${who}@x.test`);
  run("update profiles set status = ?, full_name = ?, neighborhood = ? where id = ?", status, name, hood, who);
};
const outbox = () => db.prepare("select recipient, subject, body, topic, headers from outbox order by id").all() as { recipient: string; subject: string; body: string; topic: string | null; headers: string | null }[];
const bell = (who: string) => (db.prepare("select kind from notifications where user_id = ? order by id").all(who) as { kind: string }[]).map((r) => r.kind);
const digest = (who: string) => db.prepare("select kind, mode, grp from notification_digest where user_id = ? order by id").all(who).map((r) => ({ ...r }));
const on = () => vi.stubEnv("NOTIFY_NEW", "on");

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("ADMIN_ALERT_TO", "");
  vi.stubEnv("NOTIFY_NEW", "");
  db = openDb(":memory:");
  user(ANA, "Ana Lima");
  user(BEA, "Bea Ruiz");
  user(CY, "Cy Park", "approved", "Greenpoint");
  user(PEN, "Pen Doe", "pending");
  user(ADA, "Ada Admin");
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADA);
  run("insert into feed_posts (id, author_id, kind, body) values ('p1', ?, 'update', 'Hello')", ANA);
  cal.tomorrow = [];
  cal.listed = [];
  cal.down = false;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("while NOTIFY_NEW is off (until the owner approves the wording)", () => {
  it("sends nothing new: no email, no summary row, no bell", async () => {
    tellReply(db, "p1", BEA);
    tellLove(db, "p1", BEA);
    tellGuestbookWaiting(db, ANA, BEA);
    tellHeadshotRequest(db, ANA);
    tellFormAnswer(db, "nope");
    ringAdmins(db, "admin.job_failed");
    run("insert into notification_digest (user_id, grp, kind, mode, subject, body, created_at) values (?, 'replies', 'feed.reply', 'daily', 's', 'b', 1)", ANA);
    await sweepNotifications(db, TUESDAY_9);
    expect(outbox()).toEqual([]);
    expect(db.prepare("select count(*) as n from notifications").get()).toEqual({ n: 0 });
    expect(digest(ANA)).toHaveLength(1);
  });

  it("keeps today's page: no Replies row, no summary modes; a summary chosen earlier reads and sends as at once", () => {
    const groups = notificationsView(as(ANA)).groups;
    expect(groups.map((g) => g.group)).not.toContain("replies");
    expect(groups.find((g) => g.group === "messages")!.modes).toEqual(["now", "off"]);
    expect(() => setNotificationPref(as(ANA), { group: "messages", email: "daily" })).toThrow(/Invalid/);
    run("insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'messages', 'daily', 1)", ANA);
    expect(notificationsView(as(ANA)).groups.find((g) => g.group === "messages")!.email).toBe("now");
    expect(decide(db, { kind: "message.coffee", to: `${ANA}@x.test`, userId: ANA })).toMatchObject({ send: true });
    expect(decide(db, { kind: "message.coffee", to: `${ANA}@x.test`, userId: ANA })).not.toHaveProperty("summary");
  });

  it("marks every new kind new, so the switch covers each", () => {
    const fresh = (Object.keys(KINDS) as Kind[]).filter(isNew);
    expect(fresh.sort()).toEqual([
      "admin.card_missing", "admin.feed_report", "admin.form_answer", "admin.guest_accepted", "admin.guest_rsvp", "admin.headshot", "admin.job_failed", "admin.summary", "community.new_event", "community.new_member",
      "event.guest_accepted", "event.reminder", "feed.love", "feed.mention", "feed.quote", "feed.reply", "feed.reply_love", "feed.repost", "guestbook.approved", "guestbook.waiting", "headshot.decided",
    ]);
  });
});

describe("once NOTIFY_NEW is on", () => {
  beforeEach(on);

  it("a reply: its author's bell, and her daily summary by default; never her own; the Looking for says so", () => {
    tellReply(db, "p1", ANA);
    expect(bell(ANA)).toEqual([]);
    tellReply(db, "p1", BEA);
    expect(bell(ANA)).toEqual(["feed.reply"]);
    expect(digest(ANA)).toEqual([{ kind: "feed.reply", mode: "daily", grp: "replies" }]);
    expect(outbox()).toEqual([]);
    run("update feed_posts set looking_for = 1 where id = 'p1'");
    setNotificationPref(as(ANA), { group: "replies", email: "now" });
    tellReply(db, "p1", BEA);
    expect(outbox()).toMatchObject([{ recipient: `${ANA}@x.test`, subject: "Bea replied to your Looking for" }]);
    expect(outbox()[0]!.body).toContain("https://club.test/feed?post=p1");
    expect(db.prepare("select distinct link from notifications where kind = 'feed.reply'").all()).toEqual([{ link: "/feed?post=p1" }]);
    expect(outbox()[0]!.body).toMatch(/unsubscribe#t=/);
  });

  it("a love: its author's bell only, never an email or a summary; more loves on the same post, still unread, stay one row", () => {
    tellLove(db, "p1", BEA);
    tellLove(db, "p1", ANA);
    tellLove(db, "p1", BEA);
    expect(bell(ANA)).toEqual(["feed.love"]);
    expect(digest(ANA)).toEqual([]);
    expect(outbox()).toEqual([]);
  });

  it("a Guestbook note: its owner at once, with the writer's first name and never the note; its writer, in her summary, once approved", () => {
    run("insert into guestbook_notes (id, owner_id, writer_id, body) values (1, ?, ?, 'A secret note')", ANA, BEA);
    tellGuestbookWaiting(db, ANA, BEA);
    expect(outbox()).toMatchObject([{ recipient: `${ANA}@x.test`, subject: "A note for your Guestbook" }]);
    expect(outbox()[0]!.body).toContain("Bea left a note");
    expect(outbox()[0]!.body).not.toContain("secret");
    tellGuestbookApproved(db, 1);
    expect(digest(BEA)).toEqual([{ kind: "guestbook.approved", mode: "daily", grp: "replies" }]);
  });

  it("writing, deleting and writing a note again emails its owner once a day, and a deleted note's waiting mail goes", () => {
    tellGuestbookWaiting(db, ANA, BEA);
    tellGuestbookWaiting(db, ANA, BEA);
    expect(outbox()).toHaveLength(1);
    run("insert into guestbook_notes (id, owner_id, writer_id, body) values (1, ?, ?, 'Hello')", ANA, BEA);
    deleteOwnGuestbookNote(as(BEA), { id: 1 });
    expect(outbox()).toEqual([]);
    run("insert into guestbook_notes (id, owner_id, writer_id, body) values (2, ?, ?, 'Hello')", ANA, BEA);
    tellGuestbookApproved(db, 2);
    tellGuestbookApproved(db, 2);
    expect(digest(BEA)).toHaveLength(1);
  });

  it("a headshot decision reaches her once, through the admins' Bookings", () => {
    run("insert into headshot_bookings (id, user_id, preferred_date, preferred_time, notes, status) values ('h1', ?, '2026-12-20', '10:00', '', 'requested')", ANA);
    setBookingStatus(as(ADA), { id: "h1", status: "confirmed" });
    setBookingStatus(as(ADA), { id: "h1", status: "confirmed" });
    expect(outbox().filter((m) => m.recipient === `${ANA}@x.test`).map((m) => m.subject)).toEqual(["Your headshot session is confirmed"]);
    tellHeadshotDecided(db, "h1", "declined");
    expect(outbox().at(-1)!.subject).toBe("About your headshot request");
  });

  it("tells the admins of a headshot request, a guest accepting and a form's answer; a guest's member hears too", () => {
    tellHeadshotRequest(db, ANA);
    tellGuestAccepted(db, { id: "7", member_id: BEA, guest_name: "Gia Guest" }, "Supper club");
    run("insert into custom_forms (id, slug, name, questions) values ('abcd1234', 'survey', 'Spring survey', '[]')");
    tellFormAnswer(db, "abcd1234");
    expect(outbox().map((m) => [m.recipient, m.subject])).toEqual([
      [`${ADA}@x.test`, "Headshot request: Ana Lima"],
      [`${BEA}@x.test`, "Gia is coming to Supper club"],
      [`${ADA}@x.test`, "A guest of Bea Ruiz is coming to Supper club"],
      [`${ADA}@x.test`, "New answer: Spring survey"],
    ]);
    expect(bell(ADA)).toEqual(["admin.headshot", "admin.guest_accepted", "admin.form_answer"]);
    expect(outbox().map((m) => m.topic)).toEqual([`headshot-alert:${ANA}`, "guest-accepted:7", "guest-accepted:7", null]); // what erasing either takes back
  });

  it("a visitor's Going or Maybe: the admins once per guest and event, by email and bell; never her Can't go, and erasing her takes it back", () => {
    const gia = { name: "Gia Guest", email: "Gia@x.test", status: "GOING", plusOnes: 2 };
    tellGuestRsvp(db, "supper", { ...gia, status: "NOT_GOING" }, "Supper club");
    expect(outbox()).toEqual([]);
    tellGuestRsvp(db, "supper", gia, "Supper club");
    tellGuestRsvp(db, "supper", { ...gia, email: "gia@x.test", status: "MAYBE" }, "Supper club");
    expect(outbox()).toMatchObject([{ recipient: `${ADA}@x.test`, subject: "Guest RSVP: Gia Guest, Supper club" }]);
    expect(outbox()[0]!.body).toContain("Answer: Going\nBringing: 2 guests\n");
    expect(outbox()[0]!.body + outbox()[0]!.topic).not.toMatch(/gia@/i);
    expect(bell(ADA)).toEqual(["admin.guest_rsvp"]);
    tellGuestRsvp(db, "walk", gia, undefined);
    tellGuestRsvp(db, "supper", { ...gia, name: "Hal", email: "hal@x.test" }, "Supper club");
    expect(outbox().map((m) => m.subject).slice(1)).toEqual(["Guest RSVP: Gia Guest, an event", "Guest RSVP: Hal, Supper club"]);
    erasePerson(db, { userId: null, email: "gia@x.test" });
    expect(outbox().map((m) => m.subject)).toEqual(["Guest RSVP: Hal, Supper club"]);
    expect(bell(ADA)).toEqual(["admin.guest_rsvp"]);
  });

  it("asks an admin once about one request: a changed headshot date moves its unread notice, another member's is its own", () => {
    tellHeadshotRequest(db, ANA);
    tellHeadshotRequest(db, ANA);
    expect(bell(ADA)).toEqual(["admin.headshot"]);
    tellHeadshotRequest(db, BEA);
    expect(bell(ADA)).toEqual(["admin.headshot", "admin.headshot"]);
  });

  it("a payment job that gave up is on every admin's bell, never emailed", () => {
    ringAdmins(db, "admin.job_failed");
    expect(bell(ADA)).toEqual(["admin.job_failed"]);
    expect(bell(ANA)).toEqual([]);
    expect(outbox()).toEqual([]);
  });

  it("offers the summary modes on the page and shows the Replies row", () => {
    const groups = notificationsView(as(ANA)).groups;
    expect(groups.map((g) => g.group)).toContain("replies");
    expect(groups.find((g) => g.group === "messages")!.modes).toEqual(["now", "daily", "off"]);
    setNotificationPref(as(ANA), { group: "messages", email: "daily" });
    expect(notify(db, { kind: "message.coffee", to: `${ANA}@x.test`, userId: ANA, subject: "Coffee?", text: "Hi Ana,\n\nBea would like a coffee.\n\nThe Women's Collective\n" })).toBe(true);
    expect(digest(ANA)).toEqual([{ kind: "message.coffee", mode: "daily", grp: "messages" }]);
  });
});

describe("the summaries", () => {
  beforeEach(on);
  const item = (who: string, grp: string, mode: "daily" | "weekly", subject: string, at = 1) =>
    run("insert into notification_digest (user_id, grp, kind, mode, subject, body, created_at) values (?, ?, 'feed.reply', ?, ?, ?, ?)", who, grp, mode, subject, `Hi Ana,\n\n${subject} happened.\n\nThe Women's Collective\n`, at);

  it("reads New York's day, hour and Monday across daylight saving", () => {
    expect(newYork(MONDAY_9)).toEqual({ day: "2026-12-07", hour: 9, monday: true });
    expect(newYork(new Date("2026-07-06T13:00:00Z"))).toEqual({ day: "2026-07-06", hour: 9, monday: true });
    expect(newYork(new Date("2026-12-08T04:30:00Z"))).toMatchObject({ day: "2026-12-07", hour: 23 });
  });

  it("puts her day's notifications in one email with each group's one-click line, then deletes them; once a day", () => {
    item(ANA, "replies", "daily", "Bea replied");
    item(ANA, "messages", "daily", "A coffee");
    item(ANA, "community", "weekly", "New member");
    expect(sendSummaries(db, "daily", "2026-12-08", TUESDAY_9)).toBe(1);
    const [mail] = outbox();
    expect(mail).toMatchObject({ recipient: `${ANA}@x.test`, subject: "Your day at The Women's Collective", topic: "summary:daily:2026-12-08", headers: null });
    expect(mail!.body).toMatch(/^Hi Ana,\n\nHere is what came for you since yesterday's summary\.\n\n— Bea replied\n\nBea replied happened\.\n\n— A coffee/);
    expect(mail!.body.match(/Hi Ana/g)).toHaveLength(1);
    expect(mail!.body).toContain("(Replies), turn them off in one click");
    expect(mail!.body).toContain("(Someone wrote to you), turn them off in one click");
    expect(digest(ANA)).toEqual([{ kind: "feed.reply", mode: "weekly", grp: "community" }]);
    item(ANA, "replies", "daily", "Later the same day");
    expect(sendSummaries(db, "daily", "2026-12-08", TUESDAY_9)).toBe(0);
    expect(digest(ANA)).toHaveLength(2);
  });

  it("carries the RFC 8058 header when the summary holds one group", () => {
    item(ANA, "replies", "daily", "Bea replied");
    sendSummaries(db, "daily", "2026-12-08", TUESDAY_9);
    expect(JSON.parse(outbox()[0]!.headers!)).toHaveProperty("List-Unsubscribe-Post", "List-Unsubscribe=One-Click");
  });

  it("leaves out a group whose email she turned off since, and sends nothing when that was all", () => {
    item(ANA, "replies", "daily", "Bea replied");
    item(ANA, "messages", "daily", "A coffee");
    setNotificationPref(as(ANA), { group: "replies", email: "off" });
    expect(sendSummaries(db, "daily", "2026-12-08", TUESDAY_9)).toBe(1);
    expect(outbox()[0]!.body).toContain("A coffee");
    expect(outbox()[0]!.body).not.toContain("Bea replied");
    item(BEA, "replies", "daily", "Only replies");
    setNotificationPref(as(BEA), { group: "replies", email: "off" });
    expect(sendSummaries(db, "daily", "2026-12-08", TUESDAY_9)).toBe(0);
    expect(digest(BEA)).toEqual([]);
  });

  it("keeps a kept item's topic, so taking its mail back or erasing the other person takes it out of the summary", () => {
    run("insert into profile_leads (id, owner_id, sender_id, sender_name, message, created_at) values (7, ?, ?, 'Bea', 'Hello', 1)", ANA, BEA);
    run("insert into notification_digest (user_id, grp, kind, mode, subject, body, topic, created_at) values (?, 'messages', 'message.lead', 'daily', 's', 'b', 'lead:7', 1)", ANA);
    run("insert into notification_digest (user_id, grp, kind, mode, subject, body, topic, created_at) values (?, 'messages', 'message.lead', 'daily', 's', 'b', 'lead:8', 1)", ANA);
    expect(retireEmails(db, "lead:8", `${ANA}@x.test`)).toBe(1);
    expect(digest(ANA)).toHaveLength(1);
    erasePerson(db, { userId: BEA, email: `${BEA}@x.test` });
    expect(digest(ANA)).toEqual([]);
  });

  it("deletes unsent the summary of an account no longer in", () => {
    item(PEN, "replies", "daily", "x");
    expect(sendSummaries(db, "daily", "2026-12-08", TUESDAY_9)).toBe(0);
    expect(digest(PEN)).toEqual([]);
  });

  it("sweeps from 09:00 New York: the daily one each day, the weekly one on Mondays", async () => {
    item(ANA, "replies", "daily", "d");
    item(BEA, "community", "weekly", "w");
    await sweepNotifications(db, new Date("2026-12-08T13:59:00Z"));
    expect(outbox()).toEqual([]);
    await sweepNotifications(db, TUESDAY_9);
    expect(outbox().map((m) => m.topic)).toEqual(["summary:daily:2026-12-08"]);
    await sweepNotifications(db, new Date("2026-12-14T14:00:00Z"));
    expect(outbox().map((m) => m.topic)).toEqual(["summary:daily:2026-12-08", "summary:weekly:2026-12-14"]);
  });

  it("a summary sent late holds only what was there at 09:00 that morning; what came after waits for the next (TWCN-19)", async () => {
    const afternoon = new Date("2026-12-08T20:30:00Z");
    item(ANA, "replies", "daily", "At noon", Date.parse("2026-12-08T17:00:00Z"));
    run("insert into applications (email, full_name, created_at) values ('x@x.test', 'X', '2026-12-08T17:00:00.000Z')");
    await sweepNotifications(db, afternoon);
    expect(outbox()).toEqual([]);
    item(BEA, "replies", "daily", "Before nine", Date.parse("2026-12-08T13:59:00Z"));
    await sweepNotifications(db, afternoon);
    expect(outbox().map((m) => m.recipient)).toEqual([`${BEA}@x.test`]);
    await sweepNotifications(db, new Date("2026-12-09T14:20:00Z"));
    expect(outbox().slice(1).map((m) => m.topic)).toEqual(["summary:daily:2026-12-09", "admin-summary:2026-12-09"]);
    // Across the clocks' change, and before nine.
    expect(morningOf(new Date("2026-07-06T20:15:30Z")).toISOString()).toBe("2026-07-06T13:00:00.000Z");
    expect(morningOf(new Date("2026-12-08T13:00:00Z")).toISOString()).toBe("2026-12-08T13:00:00.000Z");
  });

  it("a Monday whose look back failed (Cal down) holds the weekly summary for the next hour's try, until the afternoon", async () => {
    item(BEA, "community", "weekly", "w");
    vi.spyOn(console, "error").mockImplementation(() => {});
    cal.down = true;
    await sweepNotifications(db, new Date("2026-12-14T14:00:00Z"));
    expect(outbox()).toEqual([]);
    cal.down = false;
    await sweepNotifications(db, new Date("2026-12-14T15:00:00Z"));
    expect(outbox().map((m) => m.topic)).toEqual(["summary:weekly:2026-12-14"]);
    item(BEA, "community", "weekly", "w2", Date.parse("2026-12-21T13:00:00Z"));
    cal.down = true;
    await sweepNotifications(db, new Date("2026-12-21T20:00:00Z"));
    expect(outbox().map((m) => m.topic)).toEqual(["summary:weekly:2026-12-14", "summary:weekly:2026-12-21"]);
  });

  it("the morning after the clocks go back counts the whole 25 hours since the last one", () => {
    run("insert into outbox (kind, recipient, subject, body, status, created_at, updated_at, next_at) values ('email', 'x@x.test', 's', 'b', 'failed', 0, ?, 0)", Date.parse("2026-10-31T13:30:00Z"));
    expect(waiting(db, new Date("2026-10-31T13:05:00Z")).failedMail).toBe(0);
    expect(waiting(db, new Date("2026-11-01T14:05:00Z")).failedMail).toBe(1);
  });

  it("the admins' morning summary: only when something waits, once a day, to every admin while no club inbox is set", () => {
    expect(sendAdminSummary(db, "2026-12-08", TUESDAY_9)).toBe(false);
    run("insert into applications (email, full_name) values ('x@x.test', 'X')");
    run("update applications set created_at = '2026-12-07T12:00:00.000Z'");
    expect(sendAdminSummary(db, "2026-12-08", TUESDAY_9)).toBe(true);
    expect(sendAdminSummary(db, "2026-12-08", TUESDAY_9)).toBe(false);
    expect(outbox()).toMatchObject([{ recipient: `${ADA}@x.test`, subject: "What waits at the Collective this morning", topic: "admin-summary:2026-12-08" }]);
    expect(outbox()[0]!.body).toContain("- 1 application waiting: https://club.test/admin/applications");
    expect(outbox()[0]!.body).not.toMatch(/inbox|review/);
  });
});

describe("reminders and Monday's look back", () => {
  beforeEach(on);
  const supper = { uid: "e1", slug: "supper", title: "Supper club", when: "Tue, Dec 8, 7:00 – 9:00 PM EST", where: "The loft" };

  it("takes tomorrow from New York's calendar, the night clocks spring forward too", () => {
    expect(nyTomorrow(Date.parse("2027-03-14T04:00:00Z"))).toBe("2027-03-14");
    expect(nyTomorrow(Date.parse("2027-03-13T05:00:00Z"))).toBe("2027-03-14");
    expect(nyTomorrow(Date.parse("2026-12-31T23:00:00Z"))).toBe("2027-01-01");
  });

  it("deletes reminder records past their days even when no event is due", async () => {
    run("insert into event_reminders (event_uid, user_id, sent_at) values ('old', ?, ?)", ANA, MONDAY_9.getTime() - 31 * 86_400_000);
    expect(await sendReminders(db, MONDAY_9)).toBe(0);
    expect(db.prepare("select count(*) as n from event_reminders").get()).toEqual({ n: 0 });
  });

  it("reminds each member Going, once per event, and nobody else", async () => {
    cal.tomorrow = [{ ...supper, going: [`${ANA}@x.test`, "guest@else.test", `${PEN}@x.test`] }];
    expect(await sendReminders(db, MONDAY_9)).toBe(1);
    expect(await sendReminders(db, MONDAY_9)).toBe(1 - 1);
    // Under the event's topic, so a cancel or a move takes back one still waiting.
    expect(outbox()).toMatchObject([{ recipient: `${ANA}@x.test`, subject: "Tomorrow: Supper club", topic: "event:e1" }]);
    expect(outbox()[0]!.body).toContain("https://club.test/events/supper");
    expect(bell(ANA)).toEqual(["event.reminder"]);
  });

  it("tells members of the week's new listed members and events in their own constellation, into the weekly summary, once", async () => {
    user(id("f1"), "Fay New", "approved", "Long Island City");
    run("update profiles set directory_visible = 1 where id = ?", id("f1"));
    run("insert into admin_actions (actor_id, action, member_id, created_at) values (?, 'approved', ?, ?)", ADA, id("f1"), "2026-12-06T12:00:00.000Z");
    cal.listed = [{ ...supper, constellation: "Western Queens" }, { ...supper, uid: "e2", title: "Brooklyn walk", constellation: "North Brooklyn" }];
    run("insert into audit_log (kind, subject_type, subject_id, at) values ('event.created', 'event', 'e1', ?)", "2026-12-05T12:00:00.000Z");
    expect(await announceWeek(db, MONDAY_9, "2026-12-07")).toBeGreaterThan(0);
    expect(digest(ANA)).toEqual([{ kind: "community.new_member", mode: "weekly", grp: "community" }, { kind: "community.new_event", mode: "weekly", grp: "community" }]);
    expect(digest(CY)).toEqual([{ kind: "community.new_event", mode: "weekly", grp: "community" }]);
    expect(digest(id("f1")).map((d) => d.kind)).toEqual(["community.new_event"]);
    expect(await announceWeek(db, MONDAY_9, "2026-12-07")).toBe(0);
    // Gone before the summary is sent: it no longer names her.
    erasePerson(db, { userId: id("f1"), email: `${id("f1")}@x.test` });
    expect(digest(ANA).map((d) => d.kind)).toEqual(["community.new_event"]);
  });

  it("names the new members of her constellation to the guest tier too, whose directory it is", async () => {
    user(id("f1"), "Fay New", "approved", "Long Island City");
    run("update profiles set directory_visible = 1 where id = ?", id("f1"));
    run("update profiles set tier = 'guest' where id = ?", ANA);
    run("insert into admin_actions (actor_id, action, member_id, created_at) values (?, 'approved', ?, ?)", ADA, id("f1"), "2026-12-06T12:00:00.000Z");
    cal.listed = [{ ...supper, constellation: "Western Queens" }];
    run("insert into audit_log (kind, subject_type, subject_id, at) values ('event.created', 'event', 'e1', ?)", "2026-12-05T12:00:00.000Z");
    await announceWeek(db, MONDAY_9, "2026-12-07");
    expect(digest(ANA).map((d) => d.kind)).toEqual(["community.new_member", "community.new_event"]);
    expect(digest(BEA).map((d) => d.kind)).toEqual(["community.new_member", "community.new_event"]);
  });

  it("starts each week where the last one stopped, so a later sweep leaves no gap", async () => {
    user(id("f1"), "Fay New", "approved", "Long Island City");
    run("update profiles set directory_visible = 1 where id = ?", id("f1"));
    await announceWeek(db, MONDAY_9, "2026-12-07");
    run("insert into admin_actions (actor_id, action, member_id, created_at) values (?, 'approved', ?, ?)", ADA, id("f1"), "2026-12-07T14:30:00.000Z");
    await announceWeek(db, new Date("2026-12-14T15:00:00Z"), "2026-12-14");
    expect(digest(ANA).map((d) => d.kind)).toEqual(["community.new_member"]);
  });
});

describe("the wording the owner approves (texts.ts)", () => {
  it("fills every email with its facts, the site's address and the sign-off, and no placeholder", () => {
    const base = "https://club.test";
    const all = [
      texts.replyMail(base, "Ana", "Bea", false), texts.guestbookWaitingMail(base, "Ana", "Bea"), texts.guestbookApprovedMail(base, "Bea", "Ana"),
      texts.reminderMail(base, "Ana", { title: "Supper", when: "Tue", where: null, slug: "supper" }), texts.guestAcceptedMail(base, "Ana", "Gia", "Supper"),
      texts.headshotDecidedMail(base, "Ana", true), texts.headshotDecidedMail(base, "Ana", false), texts.headshotDecidedMail(base, "Ana", false, true), texts.newMemberMail(base, "Ana", "Fay New", "Western Queens"),
      texts.newEventMail(base, "Ana", { title: "Supper", when: "Tue", slug: "supper" }, "Western Queens"),
      texts.summaryMail(base, "Ana", "weekly", [{ subject: "S", text: "T" }], ["line"]), texts.adminHeadshotMail(base, "Ana Lima"),
      texts.adminGuestAcceptedMail(base, "Ana Lima", "Supper"), texts.adminFormAnswerMail(base, "Survey", "abcd1234"),
      texts.adminSummaryMail(base, { applications: 1, reviews: 2, inbox: 0, bookings: 0, zoom: 1, failedMail: 1, failedJobs: 0 }),
    ];
    // Its RSVPs moved: she is sent there to change her answer, never to the event's page, which no longer takes one.
    const moved = texts.reminderMail(base, "Ana", { title: "Supper", when: "Tue", where: null, slug: "supper", elsewhere: { name: "Partiful", url: "https://partiful.com/e/x" } }).text;
    expect(moved).toContain("RSVPs for it are on Partiful now.");
    expect(moved).toContain("https://partiful.com/e/x");
    expect(moved).not.toContain("on the event's page");
    for (const m of all) {
      expect(m.subject, m.subject).not.toMatch(/undefined|null|\$\{|\n/);
      expect(m.text, m.subject).not.toMatch(/undefined|null|\$\{/);
      expect(m.text, m.subject).toContain("The Women's Collective");
      expect(m.text, m.subject).toContain(base);
    }
  });
});
