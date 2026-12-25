// The "Today" brief: refused to anyone but an admin, three short lists (what waits, what is coming up, what went wrong)
// built from the pages' own reads, capped at five, a part left out with a plain line when its source can't be read, and
// nothing private in what comes out. The calendar is a stand-in; the clock is fixed to a Saturday morning in New York.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { clearCalCache } from "@/features/cal/cal.server";
import { setDraft, setOutsideRsvp } from "@/features/cal/event-settings.server";
import { EVE_OPERATIONS } from "./catalog.server";
import { CAL_WAIT_MS, todayBrief } from "./today.server";
import { briefIsEmpty } from "./today";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ROSA = "00000000-0000-4000-8000-00000000000c";
const BEA = "00000000-0000-4000-8000-00000000000d";
const NOW = Date.parse("2026-12-26T15:00:00.000Z"); // Saturday 10:00 in New York
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

let db: DB;
let events: Record<string, unknown>[];
let calDown: "ok" | "503" | "hang";
const as = (id: string | null): Ctx => ({ db, actor: id ? { id, email: `${id}@x.test` } : null });
const admin = () => as(ADMIN);
const event = (uid: string, startsInMs: number, over: Record<string, unknown> = {}) => ({
  uid, slug: uid, title: `Event ${uid}`, description: "A SECRET WORD about the event", category: "Happy Hour", coverImageUrl: null,
  startTime: new Date(NOW + startsInMs).toISOString(), endTime: new Date(NOW + startsInMs + 2 * HOUR).toISOString(), timeZone: "America/New_York",
  location: "12 Private Street", capacity: 20, status: "SCHEDULED", host: { name: "Host", username: "twc" }, goingCount: 3, maybeCount: 0, spotsLeft: 17, attendees: [], hidden: false, ...over,
});

const person = (id: string, name: string, email = `${id}@x.test`) => {
  const at = new Date(NOW).toISOString();
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`).run(id, name, email, at, at);
  db.prepare("update profiles set full_name = ?, status = 'approved' where id = ?").run(name, id);
};
const application = (name: string, createdAt: string, over: { status?: string; closed?: string | null; id?: string } = {}) =>
  db.prepare("insert into applications (id, email, full_name, neighborhood, answers, status, closed_as, created_at) values (?, ?, ?, 'Astoria', ?, ?, ?, ?) returning id")
    .get(over.id ?? `app-${name}`, `${name.replace(/\W/g, "").toLowerCase()}@applicant.test`, name, JSON.stringify({ phone: "555-0100-PHONE", story: "A PRIVATE STORY" }), over.status ?? "pending", over.closed ?? null, createdAt) as { id: string };
const message = (name: string, createdAt: string, kind: "contact" | "partnership" = "contact", status = "new") =>
  db.prepare("insert into inbox_messages (kind, name, email, topic, collaboration_type, message, status, created_at) values (?, ?, 'visitor@secret.test', ?, ?, 'A PRIVATE MESSAGE BODY', ?, ?) returning id")
    .get(kind, name, kind === "contact" ? "Press" : null, kind === "partnership" ? "support" : null, status, createdAt) as { id: string };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("CAL_API_KEY", "secret-test-key");
  vi.stubEnv("CAL_API_URL", "http://cal.test");
  vi.stubEnv("PAYMENTS_ENABLED", "");
  clearCalCache();
  db = openDb(":memory:");
  const at = new Date(NOW).toISOString();
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Admin', 'admin@x.test', 1, ?, ?)`).run(ADMIN, at, at);
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  person(ROSA, "Rosa Member");
  events = [];
  calDown = "ok";
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const url = new URL(String(input));
    if (calDown === "hang") return new Promise<Response>(() => {});
    if (calDown === "503") return new Response("down", { status: 503 });
    const slice = (rows: unknown[]) => rows.slice(Number(url.searchParams.get("skip") ?? 0), Number(url.searchParams.get("skip") ?? 0) + Number(url.searchParams.get("take") ?? 100));
    if (url.searchParams.has("period")) return Response.json({ status: "success", data: url.searchParams.get("period") === "upcoming" ? slice(events) : [] });
    return new Response("{}", { status: 404 });
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); clearCalCache(); });

describe("who may read it", () => {
  it("refuses a member and someone signed out, and so does Eve's own operation", async () => {
    await expect(todayBrief(as(ROSA), NOW)).rejects.toMatchObject({ status: 403 });
    await expect(todayBrief(as(null), NOW)).rejects.toMatchObject({ status: 401 });
    expect(EVE_OPERATIONS.get_today_brief?.kind).toBe("read");
    await expect(Promise.resolve().then(() => EVE_OPERATIONS.get_today_brief!.run(as(ROSA), {}))).rejects.toMatchObject({ status: 403 });
  });
});

describe("what waits on her", () => {
  it("lists everything behind Home's counts, longest first, with who, fixed words, how long and its page", async () => {
    application("Ann Applicant", ago(12 * DAY), { id: "app-1" });
    message("Mo Messenger", ago(3 * DAY), "partnership");
    db.prepare("insert into member_links (id, member_id, purpose, token_hash, created_by, created_at, expires_at) values ('link1', ?, 'review', ?, ?, ?, ?)").run(ROSA, "a".repeat(64), ADMIN, ago(40 * DAY), ago(-DAY));
    db.prepare("insert into member_reviews (id, link_id, member_id, answers, form_version, created_at) values ('rev-1', 'link1', ?, '{}', 1, ?)").run(ROSA, ago(1 * DAY));
    db.prepare("insert into headshot_bookings (id, user_id, preferred_date, preferred_time, created_at) values ('book-1', ?, '2026-12-30', 'Evening', ?)").run(ROSA, ago(5 * DAY));
    db.prepare("insert into zoom_hosts (id, user_id, month, topic, preferred_date, preferred_time, created_at) values ('zoom-1', ?, '2027-01', 'Pricing your work', '2027-01-11', '18:30', ?)").run(ROSA, NOW - 20 * DAY);

    const { waiting } = await todayBrief(admin(), NOW);
    expect(waiting.items.map((i) => [i.kind, i.id, i.name, i.waited])).toEqual([
      ["zoom", "zoom-1", "Rosa Member", "2 weeks"],
      ["applications", "app-1", "Ann Applicant", "12 days"],
      ["bookings", "book-1", "Rosa Member", "5 days"],
      ["inbox", expect.any(String), "Mo Messenger", "3 days"],
      ["reviews", "rev-1", "Rosa Member", "1 day"],
    ]);
    expect(waiting.items.map((i) => [i.what, i.noun, i.page])).toEqual([
      ["Zoom host", "Zoom host request", "/admin/zoom"],
      ["Application", "application", "/admin/applications"],
      ["Headshot request", "headshot request", "/admin/bookings"],
      ["Partnership inquiry", "partnership inquiry", "/admin/inbox"],
      ["Member review", "member review", "/admin/reviews"],
    ]);
    expect(waiting).toMatchObject({ more: 0, rest: "/admin" });
    expect(waiting.problem).toBeUndefined();
  });

  it("leaves out what is decided, closed as a duplicate or archived, and shows five with how many more", async () => {
    for (let n = 1; n <= 7; n++) application(`Applicant ${n}`, ago((10 - n) * DAY), { id: `a${n}` });
    application("Decided Dee", ago(30 * DAY), { status: "approved" });
    application("Duplicate Dot", ago(30 * DAY), { closed: "duplicate" });
    message("Archived Al", ago(30 * DAY), "contact", "archived");
    const { waiting } = await todayBrief(admin(), NOW);
    expect(waiting.items.map((i) => i.id)).toEqual(["a1", "a2", "a3", "a4", "a5"]);
    expect(waiting.more).toBe(2);
  });

  it("calls two namesakes apart by their ids, and reads a name as one short line", async () => {
    application("Sam Same", ago(2 * DAY), { id: "same-1" });
    application("Sam Same", ago(1 * DAY), { id: "same-2" });
    application(`Line\nBreak ${"x".repeat(100)}`, ago(3 * DAY), { id: "long" });
    const { waiting } = await todayBrief(admin(), NOW);
    expect(waiting.items.filter((i) => i.name === "Sam Same").map((i) => i.id)).toEqual(["same-1", "same-2"]);
    const long = waiting.items.find((i) => i.id === "long")!;
    expect(long.name).not.toMatch(/\n/);
    expect(long.name.length).toBeLessThanOrEqual(60);
  });

  it("holds nothing she wrote: no message body, answer, address, phone or note", async () => {
    application("Ann Applicant", ago(2 * DAY));
    message("Mo Messenger", ago(1 * DAY));
    db.prepare("insert into admin_notes (application_id, author_id, body) values ('app-Ann Applicant', ?, 'A PRIVATE NOTE')").run(ADMIN);
    events = [event("e1", DAY)];
    const text = JSON.stringify(await todayBrief(admin(), NOW));
    for (const secret of ["PRIVATE", "SECRET", "555-0100", "@", "Private Street", "Astoria", "applicant.test", "secret.test"]) expect(text, secret).not.toContain(secret);
  });

  it("leaves one source out with a plain line and still gives the rest", async () => {
    application("Ann Applicant", ago(2 * DAY), { id: "app-1" });
    db.exec("drop table zoom_hosts");
    const { waiting } = await todayBrief(admin(), NOW);
    expect(waiting.items.map((i) => i.id)).toEqual(["app-1"]);
    expect(waiting.problem).toBe("Zoom host requests couldn’t be read just now.");
  });
});

describe("what is coming up", () => {
  it("lists the next seven New York days in the order they start, with day, time and how many are going", async () => {
    events = [
      event("late", 6 * DAY + 2 * HOUR), // Friday, Jan 1 12:00 in New York: still the seventh day
      event("today", 5 * HOUR, { goingCount: 12 }), // 15:00 in New York
      event("tomorrow", DAY, { goingCount: 0 }),
      event("elsewhere", 2 * DAY, { goingCount: 99 }),
    ].sort((a, b) => Date.parse(String(a.startTime)) - Date.parse(String(b.startTime)));
    setOutsideRsvp(db, "elsewhere", { place: "luma", url: "https://luma.com/x", lumaId: null });
    const { coming } = await todayBrief(admin(), NOW);
    expect(coming.items).toEqual([
      { uid: "today", title: "Event today", day: "Today", time: "3:00 PM", going: 12, page: "/admin/events/today" },
      { uid: "tomorrow", title: "Event tomorrow", day: "Tomorrow", time: "10:00 AM", going: 0, page: "/admin/events/tomorrow" },
      { uid: "elsewhere", title: "Event elsewhere", day: "Mon, Dec 28", time: "10:00 AM", going: null, page: "/admin/events/elsewhere" },
      { uid: "late", title: "Event late", day: "Fri, Jan 1", time: "12:00 PM", going: 3, page: "/admin/events/late" },
    ]);
    expect(coming).toMatchObject({ more: 0, rest: "/admin/events" });
  });

  it("stops at the eighth day, leaves out drafts and cancelled events, and shows five with how many more", async () => {
    events = [
      ...Array.from({ length: 7 }, (_, n) => event(`day${n + 1}`, (n + 1) * HOUR)),
      event("cancelled", 2 * HOUR, { status: "CANCELLED" }),
      event("draft", 3 * HOUR),
      event("eighth", 7 * DAY + 3 * HOUR),
    ].sort((a, b) => Date.parse(String(a.startTime)) - Date.parse(String(b.startTime)));
    setDraft(db, "draft", true);
    const { coming } = await todayBrief(admin(), NOW);
    expect(coming.items.map((i) => i.uid)).toEqual(["day1", "day2", "day3", "day4", "day5"]);
    expect(coming.more).toBe(2); // day6 and day7: not the draft, the cancelled event or the eighth day's
  });

  it("leaves the part out with a plain line when Cal is down, and the other lists are still there", async () => {
    application("Ann Applicant", ago(2 * DAY), { id: "app-1" });
    calDown = "503";
    const brief = await todayBrief(admin(), NOW);
    expect(brief.coming).toEqual({ items: [], more: 0, rest: "/admin/events", problem: "Events couldn’t be read just now." });
    expect(brief.waiting.items.map((i) => i.id)).toEqual(["app-1"]);
    expect(briefIsEmpty(brief)).toBe(false);
  });

  it("doesn't wait on a Cal that never answers longer than a few seconds", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    calDown = "hang";
    application("Ann Applicant", ago(2 * DAY), { id: "app-1" });
    const pending = todayBrief(admin(), NOW);
    await vi.advanceTimersByTimeAsync(CAL_WAIT_MS);
    const brief = await pending;
    expect(brief.coming.problem).toBe("Events couldn’t be read just now.");
    expect(brief.waiting.items).toHaveLength(1);
  });
});

describe("what went wrong", () => {
  const failed = (status: string, error: string | null, at: number) =>
    db.prepare("insert into outbox (kind, recipient, subject, body, status, last_error, next_at, created_at, updated_at) values ('email', 'someone@secret.test', 'S', 'B', ?, ?, 0, ?, ?)").run(status, error, at, at);
  const job = (key: string, kind: string, status: string, at: number, user: string | null = ROSA) =>
    db.prepare(`insert into billing_jobs (kind, user_id, payload, idempotency_key, status, tries, next_at, last_error, created_at, updated_at) values (?, ?, '{"subscription":"sub_secret"}', ?, ?, 6, 0, ?, ?, ?)`)
      .run(kind, user, key, status, status === "failed" ? "card-declined" : null, at, at);

  it("says how many emails failed for good in the last day, never to whom, and not those a mail service refuses", async () => {
    failed("failed", "send-failed", NOW - HOUR);
    failed("failed", "lease-expired", NOW - 2 * HOUR);
    failed("failed", "suppressed", NOW - HOUR);
    failed("failed", "send-failed", NOW - 3 * DAY);
    failed("pending", null, NOW - HOUR);
    const { wrong } = await todayBrief(admin(), NOW);
    expect(wrong.items).toEqual([{ text: "2 emails couldn’t be delivered in the last day", page: "/admin/activity?q=gave%20up%20sending" }]);
    expect(JSON.stringify(wrong)).not.toContain("secret.test");
  });

  it("lists the billing jobs that gave up in the last two weeks, with whose, in plain words and no Stripe id", async () => {
    job("k1", "refund", "failed", NOW - 2 * DAY);
    job("k2", "start_subscription", "failed", NOW - 3 * DAY, null);
    job("k3", "cancel_now", "failed", NOW - 30 * DAY);
    job("k4", "sync_subscription", "queued", NOW - DAY);
    const { wrong } = await todayBrief(admin(), NOW);
    expect(wrong.items.map((i) => i.text)).toEqual(["Rosa Member’s refund couldn’t be finished", "A member’s membership couldn’t be started"]);
    expect(JSON.stringify(wrong)).not.toMatch(/sub_secret|card-declined/);
  });

  it("names the members past due, only while payments are on, and caps the whole list at five", async () => {
    vi.stubEnv("PAYMENTS_ENABLED", "true");
    const sub = db.prepare(`insert into subscriptions (user_id, stripe_subscription_id, stripe_customer_id, plan, status, current_period_end, latest_paid_at, latest_paid_cents, created_at, updated_at)
      values (?, ?, ?, 'member_yearly', ?, ?, ?, ?, ?, ?)`);
    sub.run(ROSA, "sub_1", "cus_1", "past_due", NOW + 30 * DAY, NOW - 40 * DAY, 30000, NOW, NOW);
    for (let n = 1; n <= 5; n++) {
      const id = `00000000-0000-4000-8000-0000000001${n}0`;
      person(id, `Member ${n}`);
      sub.run(id, `sub_p${n}`, `cus_p${n}`, "past_due", NOW + 30 * DAY, NOW - 40 * DAY, 30000, NOW, NOW);
    }
    person(BEA, "Bea Fine");
    sub.run(BEA, "sub_b", "cus_b", "active", NOW + 30 * DAY, NOW - 2 * DAY, 30000, NOW, NOW);
    const { wrong } = await todayBrief(admin(), NOW);
    expect(wrong.items).toHaveLength(5);
    expect(wrong.more).toBe(1);
    expect(wrong.rest).toBe("/admin/activity");
    expect(wrong.items.every((i) => /’s payment is overdue$/.test(i.text))).toBe(true);
    expect(JSON.stringify(wrong)).not.toMatch(/Bea Fine|@/);
  });

  it("reads no standings, and says nothing, while payments are off", async () => {
    db.prepare(`insert into subscriptions (user_id, stripe_subscription_id, stripe_customer_id, plan, status, created_at, updated_at) values (?, 'sub_1', 'cus_1', 'member_yearly', 'past_due', ?, ?)`).run(ROSA, NOW, NOW);
    expect((await todayBrief(admin(), NOW)).wrong.items).toEqual([]);
  });

  it("leaves a part out with a plain line when its source can't be read", async () => {
    db.exec("drop table billing_jobs");
    const { wrong, waiting } = await todayBrief(admin(), NOW);
    expect(wrong.problem).toBe("Billing jobs couldn’t be read just now.");
    expect(waiting.problem).toBeUndefined();
  });
});

describe("a quiet day", () => {
  it("is empty, which the chat says in one warm line", async () => {
    const brief = await todayBrief(admin(), NOW);
    expect(brief).toEqual({
      waiting: { items: [], more: 0, rest: "/admin" }, coming: { items: [], more: 0, rest: "/admin/events" }, wrong: { items: [], more: 0, rest: "/admin/activity" },
    });
    expect(briefIsEmpty(brief)).toBe(true);
  });

  it("is what Eve's get_today_brief answers", async () => {
    application("Ann Applicant", ago(2 * DAY), { id: "app-1" });
    expect(await EVE_OPERATIONS.get_today_brief!.run(admin(), {})).toEqual(await todayBrief(admin(), NOW));
  });
});
