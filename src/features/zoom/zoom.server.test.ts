// The Zoom calendar on a real database: who may ask and for which months, what members see of each other's requests,
// the admin's answers with their mail, bell and audit rows, and that nothing about a member outlives her account.
import { beforeEach, afterAll, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { erasePerson } from "@/server/erase-person";
import { adminCounts } from "@/features/admin/admin.server";
import { ASKS_PER_DAY, adminZoomHosts, askToHost, decideZoomHost, myZooms, withdrawZoom, zoomCalendar } from "./zoom.server";
import { dayName, monthSpan, openMonths } from "./zoom";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ADMIN, ANA, BEA, GIA, PAM] = ["a0", "a1", "a2", "a3", "a4"].map(id);
const NOW = new Date("2026-12-14T15:00:00Z");
const MARCH = "2027-03";
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const all = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).all(...args) as T[];
function person(who: string, name: string, tier = "member", status = "approved") {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, NOW.toISOString(), NOW.toISOString());
  run("update profiles set full_name = ?, tier = ?, status = ? where id = ?", name, tier, status, who);
}
const ask = (who: string, over: Record<string, unknown> = {}, now = NOW) => askToHost(as(who), { month: MARCH, topic: "Pricing your work", date: "", time: "", note: "", ...over }, now);
const month = (who: string, m = MARCH, now = NOW) => zoomCalendar(as(who), now).find((x) => x.month === m)!;
const requestOf = (who: string) => all<{ id: string }>("select id from zoom_hosts where user_id = ? order by created_at desc, rowid desc", who)[0]!.id;
const statusOf = (request: unknown) => all<{ status: string }>("select status from zoom_hosts where id = ?", String(request))[0]?.status;
/** An admin who reads the request as it is now, then answers it. */
const decide = (input: Record<string, unknown>, now = NOW) => decideZoomHost(as(ADMIN), { was: statusOf(input.id), ...input }, now);
type Mail = { recipient: string; subject: string; body: string; topic: string | null };
const mails = (who: string) => all<Mail>("select recipient, subject, body, topic from outbox where recipient = ? order by id", `${who}@x.test`);
const bells = (who: string) => all<{ kind: string; link: string }>("select kind, link from notifications where user_id = ? order by id", who);
const audit = () => all<{ kind: string; actor_id: string; subject_id: string; detail: string }>("select kind, actor_id, subject_id, detail from audit_log where kind like 'zoom.%' order by id");

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://twc.example");
  vi.stubEnv("ADMIN_ALERT_TO", "");
  vi.stubEnv("NOTIFY_NEW", "");
  db = openDb(":memory:");
  person(ADMIN, "Nat Admin");
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  person(ANA, "Ana Lima");
  person(BEA, "Bea Ruiz", "business");
  person(GIA, "Gia Moss", "guest");
  person(PAM, "Pam Pending", "member", "pending");
});
afterAll(() => vi.unstubAllEnvs());

describe("the calendar", () => {
  it("is the twelve months after this one, all open, with no weekday or number a month assumed", () => {
    const months = zoomCalendar(as(ANA), NOW);
    expect(months.map((m) => m.month)).toEqual(openMonths(NOW));
    expect([months[0]!.month, months.at(-1)!.month, months.length]).toEqual(["2027-01", "2027-12", 12]);
    expect(months.every((m) => m.open && !m.waiting && m.hosts.length === 0 && m.mine === null)).toBe(true);
  });

  it("is read by New York's month, whatever UTC says", () => {
    expect(openMonths(new Date("2027-01-01T03:00:00Z"))[0]).toBe("2027-01");
    expect(openMonths(new Date("2027-01-01T06:00:00Z"))[0]).toBe("2027-02");
  });

  it("refuses anyone who isn't in, and a guest with the plan that has it", () => {
    expect(() => zoomCalendar(as(null), NOW)).toThrow("Please sign in.");
    expect(() => zoomCalendar(as(PAM), NOW)).toThrow("Members only.");
    let refusal: unknown;
    try { zoomCalendar(as(GIA), NOW); } catch (e) { refusal = e; }
    expect(refusal).toMatchObject({ status: 403, code: "TIER_LOCKED" });
    for (const who of [null, PAM, GIA]) expect(() => ask(who as string)).toThrow();
    expect(all("select 1 from zoom_hosts")).toEqual([]);
  });
});

describe("asking to host", () => {
  it("keeps her request, shows it to her, and tells the admins without her topic or note", () => {
    ask(ANA, { topic: "  Pricing\nyour work ", date: "2027-03-11", time: "18:30", note: " I have slides.\r\nAnd a guest. " });
    expect(month(ANA)).toMatchObject({ waiting: true, hosts: [], mine: { topic: "Pricing your work", date: "2027-03-11", time: "18:30", note: "I have slides.\nAnd a guest.", status: "requested" } });
    const [mail, ...more] = mails(ADMIN);
    expect(more).toEqual([]);
    expect(mail!.subject).toBe("Zoom host request: Ana Lima, March 2027");
    expect(mail!.body).toContain("https://twc.example/admin/zoom");
    expect(`${mail!.subject}${mail!.body}`).not.toMatch(/Pricing|slides/);
    expect(bells(ADMIN)).toEqual([{ kind: "admin.zoom_host", link: "/admin/zoom" }]);
  });

  it("shows everyone else only that the month is waiting: no name, topic, number or id", () => {
    ask(ANA, { note: "Secret plan" });
    const seen = month(BEA);
    expect(seen).toEqual({ month: MARCH, open: true, waiting: true, hosts: [], mine: null });
    expect(JSON.stringify(zoomCalendar(as(BEA), NOW))).not.toMatch(/Ana|Pricing|Secret/);
  });

  it("lets two members ask for the same month, each once", () => {
    ask(ANA);
    ask(BEA, { topic: "Hiring" });
    expect(() => ask(ANA, { topic: "Another" })).toThrow(/already asked for March 2027/);
    expect(all("select 1 from zoom_hosts")).toHaveLength(2);
  });

  it.each([
    [{ month: "2026-12" }, /next twelve months/], [{ month: "2028-01" }, /next twelve months/], [{ month: "2027-13" }, /next twelve months/],
    [{ topic: "  " }, /what your Zoom is about/], [{ topic: "x".repeat(121) }, /120 characters/], [{ note: "x".repeat(501) }, /500 characters/],
    [{ date: "2027-04-01" }, /a day in March 2027/], [{ date: "2027-03-32" }, /Invalid date/], [{ date: "2027-02-30" }, /Invalid date/],
    [{ time: "18:30" }, /a day to go with the time/], [{ date: "2027-03-11", time: "25:00" }, /Invalid time/],
  ])("refuses %j", (over, message) => {
    expect(() => ask(ANA, over)).toThrow(message);
    expect(all("select 1 from zoom_hosts")).toEqual([]);
    expect(mails(ADMIN)).toEqual([]);
  });

  it(`stops at ${ASKS_PER_DAY} a day, withdrawn ones counted, and starts again the next`, () => {
    for (const m of openMonths(NOW).slice(0, ASKS_PER_DAY)) { ask(ANA, { month: m }); withdrawZoom(as(ANA), { id: requestOf(ANA) }, NOW); }
    expect(() => ask(ANA)).toThrow(/5 requests a day/);
    expect(() => ask(ANA, {}, new Date(NOW.getTime() + 86_400_001))).not.toThrow();
  });
});

describe("withdrawing", () => {
  it("takes back a pending request and its unsent alert, and opens the month again", () => {
    ask(ANA);
    withdrawZoom(as(ANA), { id: requestOf(ANA) }, NOW);
    expect(month(ANA)).toMatchObject({ waiting: false, mine: null });
    expect(mails(ADMIN)).toEqual([]);
    expect(adminZoomHosts(as(ADMIN), NOW)).toEqual([]);
    expect(audit()).toEqual([]);
    expect(() => ask(ANA)).not.toThrow();
  });

  it("is only ever her own", () => {
    ask(ANA);
    expect(() => withdrawZoom(as(BEA), { id: requestOf(ANA) }, NOW)).toThrow(/couldn’t find that request/);
    expect(month(ANA).mine?.status).toBe("requested");
  });

  it("takes a confirmed host off the calendar and tells the admins", () => {
    ask(ANA, { date: "2027-03-11" });
    decide({ id: requestOf(ANA), status: "confirmed" });
    withdrawZoom(as(ANA), { id: requestOf(ANA) }, NOW);
    expect(month(BEA).hosts).toEqual([]);
    expect(mails(ANA)).toEqual([]); // the unsent "You're hosting" no longer holds
    expect(mails(ADMIN).map((m) => m.subject)).toEqual(["Zoom host withdrew: Ana Lima, March 2027"]);
    expect(audit().map((a) => a.kind)).toEqual(["zoom.confirmed", "zoom.host_withdrew"]);
    expect(() => decide({ id: requestOf(ANA), was: "confirmed", status: "confirmed" })).toThrow(/withdrawn this request/);
  });

  it("stays open to a host whose plan no longer has the calendar: her own requests, nobody else's, and the way out", () => {
    ask(ANA, { date: "2027-03-11", time: "18:30" });
    ask(ANA, { month: "2027-05", topic: "Saying no" });
    ask(ANA, { month: "2027-06" });
    ask(BEA, { topic: "Hiring" });
    decide({ id: all<{ id: string }>("select id from zoom_hosts where user_id = ? and month = ?", ANA, MARCH)[0]!.id, status: "confirmed", date: "2027-03-18" });
    decide({ id: all<{ id: string }>("select id from zoom_hosts where user_id = ? and month = '2027-06'", ANA)[0]!.id, status: "declined" });
    run("update profiles set tier = 'guest' where id = ?", ANA);
    expect(month(BEA).hosts).toMatchObject([{ name: "Ana Lima" }]); // still shown to members
    expect(() => zoomCalendar(as(ANA), NOW)).toThrow();
    const hers = myZooms(as(ANA), NOW);
    expect(hers.map((z) => [z.month, z.topic, z.status, z.date])).toEqual([[MARCH, "Pricing your work", "confirmed", "2027-03-18"], ["2027-05", "Saying no", "requested", null]]);
    withdrawZoom(as(ANA), { id: hers[0]!.id }, NOW);
    expect(month(BEA).hosts).toEqual([]);
    expect(myZooms(as(ANA), NOW).map((z) => z.month)).toEqual(["2027-05"]);
    expect(myZooms(as(ANA), new Date("2027-06-02T15:00:00Z"))).toEqual([]); // a month gone by has nothing to step down from
    expect(myZooms(as(GIA), NOW)).toEqual([]);
    expect(() => myZooms(as(null), NOW)).toThrow("Please sign in.");
  });
});

describe("the admins' answer", () => {
  it("is the admins' alone", () => {
    ask(ANA);
    for (const who of [null, ANA, BEA]) {
      expect(() => adminZoomHosts(as(who), NOW)).toThrow();
      expect(() => decideZoomHost(as(who), { id: requestOf(ANA), status: "confirmed" }, NOW)).toThrow();
    }
    expect(month(ANA).mine?.status).toBe("requested");
  });

  it("lists what she asked with her plan, and counts it as waiting", () => {
    ask(BEA, { date: "2027-03-11", note: "Please" });
    expect(adminZoomHosts(as(ADMIN), NOW)).toMatchObject([{ name: "Bea Ruiz", email: `${BEA}@x.test`, tier: "business", active: true, past: false, note: "Please", preferredDate: "2027-03-11", date: null, status: "requested" }]);
    expect(adminCounts(as(ADMIN)).zoom).toBe(1);
    decide({ id: requestOf(BEA), status: "declined" });
    expect(adminCounts(as(ADMIN)).zoom).toBe(0);
  });

  it("confirms with the day she asked for, shows her to members and tells her", () => {
    ask(ANA, { date: "2027-03-11", time: "18:30" });
    decide({ id: requestOf(ANA), status: "confirmed" });
    expect(month(BEA)).toMatchObject({ waiting: false, open: true, hosts: [{ name: "Ana Lima", topic: "Pricing your work", date: "2027-03-11", time: "18:30", mine: false }] });
    expect(month(ANA)).toMatchObject({ hosts: [{ mine: true }], mine: { status: "confirmed" } });
    const [mail] = mails(ANA);
    expect(mail!.subject).toBe("You're hosting a Zoom in March 2027");
    expect(mail!.body).toContain("When: Thursday, March 11, 6:30 PM New York time");
    expect(bells(ANA)).toEqual([{ kind: "zoom.decided", link: "/zoom" }]);
    expect(audit()).toMatchObject([{ kind: "zoom.confirmed", actor_id: ADMIN, subject_id: ANA }]);
    expect(audit()[0]!.detail).not.toContain("Pricing");
  });

  it("confirms with no day, then sets it, changes it and leaves it alone, telling her of each real change once", () => {
    ask(ANA, { date: "2027-03-11" });
    const yes = { id: requestOf(ANA), status: "confirmed" };
    decide({ ...yes, date: "", time: "" });
    expect(month(BEA).hosts[0]).toMatchObject({ date: null, time: null });
    run("update outbox set status = 'sent'");
    decide({ ...yes, date: "2027-03-18", time: "19:00" });
    decide({ ...yes, date: "2027-03-18", time: "19:00" });
    decide(yes); // left out: the day it has
    expect(month(BEA).hosts[0]).toMatchObject({ date: "2027-03-18", time: "19:00" });
    expect(mails(ANA).map((m) => m.subject)).toEqual(["You're hosting a Zoom in March 2027", "The day of your Zoom: Thursday, March 18"]);
    expect(audit().map((a) => a.kind)).toEqual(["zoom.confirmed", "zoom.rescheduled"]);
    expect(() => decide({ ...yes, date: "2027-04-01" })).toThrow(/a day in March 2027/);
  });

  it("refuses an answer to a page left behind, writing and sending nothing", () => {
    ask(ANA, { date: "2027-03-11" });
    const request = requestOf(ANA);
    const before = () => [statusOf(request), mails(ANA).length, bells(ANA).length, audit().length];
    const stale = (was: string, status: string, over = {}) => {
      const held = before();
      expect(() => decide({ id: request, was, status, ...over })).toThrow(/answered since you opened it, so nothing was changed\. Reload/);
      expect(before()).toEqual(held);
    };
    decide({ id: request, status: "declined" });
    stale("requested", "confirmed"); // another admin said no meanwhile
    decide({ id: request, was: "declined", status: "confirmed" }); // on purpose: a no turned into a yes
    expect(month(BEA).hosts).toHaveLength(1);
    stale("requested", "declined"); // and what she'd be taking back is now confirmed
    decide({ id: request, status: "declined" });
    stale("confirmed", "confirmed", { date: "2027-03-18" }); // the new day of a Zoom taken back
    expect(month(BEA).hosts).toEqual([]);
    expect(() => decide({ id: request, was: undefined, status: "confirmed" })).toThrow(/Invalid was/);
  });

  it("refuses a new day set on a page that shows an older one", () => {
    ask(ANA, { date: "2027-03-11" });
    const id = requestOf(ANA);
    decide({ id, status: "confirmed" });
    const shown = { wasDate: "2027-03-11", wasTime: "" };
    decide({ id, status: "confirmed", date: "2027-03-18", time: "19:00", ...shown });
    expect(() => decide({ id, status: "confirmed", date: "2027-03-11", time: "18:00", ...shown })).toThrow(/day of this Zoom was changed since you opened it/);
    expect(month(BEA).hosts[0]).toMatchObject({ date: "2027-03-18", time: "19:00" });
    expect(audit().map((a) => a.kind)).toEqual(["zoom.confirmed", "zoom.rescheduled"]);
  });

  it("can confirm more than one host in a month", () => {
    ask(ANA);
    ask(BEA, { topic: "Hiring", date: "2027-03-02" });
    for (const who of [ANA, BEA]) decide({ id: requestOf(who), status: "confirmed" });
    expect(month(ANA).hosts.map((h) => h.name)).toEqual(["Bea Ruiz", "Ana Lima"]); // the one with a day first
  });

  it("tells her of a no, even with her Events email off, and she can ask again", () => {
    run("insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'events', 'off', 1)", ANA);
    ask(ANA);
    decide({ id: requestOf(ANA), status: "declined" });
    expect(mails(ANA).map((m) => m.subject)).toEqual(["About your request to host a Zoom in March 2027"]);
    expect(month(ANA)).toMatchObject({ waiting: false, mine: { status: "declined" } });
    expect(month(BEA)).toMatchObject({ waiting: false, mine: null });
    const first = requestOf(ANA);
    ask(ANA, { topic: "Take two" }, new Date(NOW.getTime() + 1000));
    expect(month(ANA).mine).toMatchObject({ topic: "Take two", status: "requested" });
    expect(() => decide({ id: first, status: "confirmed" })).toThrow(/Answer her newer request/);
  });

  it("takes back a confirmed one, off the calendar and with its own words", () => {
    ask(ANA);
    decide({ id: requestOf(ANA), status: "confirmed" });
    run("update outbox set status = 'sent'");
    decide({ id: requestOf(ANA), status: "declined" });
    expect(month(BEA).hosts).toEqual([]);
    expect(mails(ANA).at(-1)!.subject).toBe("Your March 2027 Zoom won't go ahead");
    expect(audit().at(-1)!.kind).toBe("zoom.taken_back");
  });

  it("can't confirm a month that has passed or someone who has left, only decline", () => {
    ask(ANA, { month: "2027-01" });
    const later = new Date("2027-02-03T15:00:00Z");
    expect(() => decide({ id: requestOf(ANA), status: "confirmed" }, later)).toThrow(/January 2027 has passed/);
    expect(adminZoomHosts(as(ADMIN), later)).toMatchObject([{ past: true, status: "requested" }]);
    ask(BEA);
    run("update outbox set status = 'sent'");
    run("update profiles set status = 'declined' where id = ?", BEA);
    expect(month(ANA).waiting).toBe(false);
    expect(() => decide({ id: requestOf(BEA), status: "confirmed" })).toThrow(/isn’t a member any more/);
    decide({ id: requestOf(BEA), status: "declined" });
    expect(mails(BEA)).toEqual([]);
  });

  it("never confirms or moves a Zoom to a day that has gone by, today being New York's", () => {
    ask(ANA, { month: "2027-01", date: "2027-01-05" });
    const later = new Date("2027-01-10T03:00:00Z"); // still the 9th in New York
    const id = requestOf(ANA);
    expect(() => decide({ id, status: "confirmed" }, later)).toThrow("Tuesday, January 5 has passed. Pick a day still ahead, or leave the day open.");
    decide({ id, status: "confirmed", date: "2027-01-09" }, later);
    const after = new Date("2027-01-20T15:00:00Z");
    expect(() => decide({ id, status: "confirmed", date: "2027-01-12" }, after)).toThrow(/has passed/);
    // Saving it as it stands, once it has been, changes nothing and refuses nothing.
    decide({ id, status: "confirmed" }, after);
    decide({ id, status: "confirmed", date: "" }, after);
    expect(statusOf(id)).toBe("confirmed");
  });

  it("stops showing a confirmed host who has left", () => {
    ask(ANA);
    decide({ id: requestOf(ANA), status: "confirmed" });
    run("update profiles set status = 'declined' where id = ?", ANA);
    expect(month(BEA)).toMatchObject({ hosts: [], waiting: false });
  });

  it("keeps the month first once it is this month, for what is settled, and takes no new request for it", () => {
    ask(ANA, { month: "2027-01" });
    decide({ id: requestOf(ANA), status: "confirmed" });
    const january = new Date("2027-01-05T15:00:00Z");
    const months = zoomCalendar(as(BEA), january);
    expect([months.length, months[0]]).toMatchObject([13, { month: "2027-01", open: false, hosts: [{ name: "Ana Lima" }] }]);
    expect(() => ask(BEA, { month: "2027-01" }, january)).toThrow(/next twelve months/);
  });
});

describe("her account goes", () => {
  it("and her requests, and every mail that names her, go with it", () => {
    ask(ANA);
    ask(BEA, { topic: "Hiring" });
    erasePerson(db, { userId: ANA, email: `${ANA}@x.test` });
    expect(all<{ user_id: string }>("select user_id from zoom_hosts").map((r) => r.user_id)).toEqual([BEA]);
    expect(mails(ADMIN).map((m) => m.subject)).toEqual(["Zoom host request: Bea Ruiz, March 2027"]);
  });
});

describe("the words for a day", () => {
  it("say as much as is set", () => {
    expect(dayName(null, null)).toBeNull();
    expect(dayName("2027-03-11", null)).toBe("Thursday, March 11");
    expect(dayName("2027-03-11", "09:05")).toBe("Thursday, March 11, 9:05 AM New York time");
    expect(monthSpan("2028-02")).toEqual({ min: "2028-02-01", max: "2028-02-29" });
  });
});
