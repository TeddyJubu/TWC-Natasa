import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { adminHome } from "./home.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
/** Sunday 20 December 2026, noon in New York: the week began on Monday the 14th. */
const NOW = Date.parse("2026-12-20T17:00:00Z");
const DAY = 24 * 60 * 60_000;
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
let db: DB, made = 0;

/** An account with its profile; approved unless told otherwise. */
function person(over: { name?: string; since?: string | null; hood?: string; tier?: string; cohort?: string; status?: string; photo?: true } = {}) {
  const id = `00000000-0000-4000-8000-${String(++made).padStart(12, "0")}`;
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`).run(id, over.name ?? `P${made}`, `p${made}@x.test`, ago(0), ago(0));
  db.prepare("update profiles set full_name = ?, neighborhood = ?, tier = ?, founding_cohort = ?, avatar_path = ?, status = ? where id = ?")
    .run(over.name ?? `P${made}`, over.hood ?? null, over.tier ?? "guest", over.cohort ?? null, over.photo ? `${id}/a.webp` : null, over.status ?? "approved", id);
  db.prepare("update profiles set member_since = ? where id = ?").run(over.since === undefined ? ago(1) : over.since, id);
  return id;
}
const home = () => adminHome({ db, actor: { id: ADMIN, email: "a@x.test" } }, NOW);

beforeEach(() => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-home-")));
  for (const name of ["PAYMENTS_ENABLED", "GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_ACCOUNT", "GMAIL_TOKEN_KEY"]) vi.stubEnv(name, "");
  db = openDb(":memory:");
  made = 0;
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'A', 'a@x.test', 1, ?, ?)`).run(ADMIN, ago(0), ago(0));
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
});
afterAll(() => vi.unstubAllEnvs());

describe("the figures on /admin", () => {
  it("are an admin's only", () => {
    const member = person();
    expect(() => adminHome({ db, actor: { id: member, email: "m@x.test" } }, NOW)).toThrow();
    expect(() => adminHome({ db, actor: null } as never, NOW)).toThrow();
  });

  it("count nothing on a site nobody has joined, and say so with zeros, not gaps", () => {
    const h = home();
    expect(h.members).toMatchObject({ approved: 0, joined30: 0, notSignedUp: 0, elsewhere: 0, founding: { nb50: 0, wq12: 0 } });
    expect(h.members.growth).toHaveLength(12);
    expect(h.members.constellations.map((c) => [c.id, c.members])).toEqual([["nb", 0], ["wq", 0], ["sb", 0], ["uptown", 0], ["downtown", 0]]);
    expect(h.payments).toEqual({ on: false });
    expect(h.community).toMatchObject({ question: null, highlights: [{ week: "2026-12-14", name: null }, { week: "2026-12-21", name: null }], posts: 0 });
    expect(h.running).toEqual({ outbox: { waiting: 0, failedDay: 0, stuck: false }, automations: { on: 0, draft: 0, off: 0, emails7: 0 }, gmail: "off" });
  });

  it("grow by the month each of today's members joined, in New York, with the undated ones there from the start", () => {
    person({ since: null });
    person({ since: "2023-05-01" }); // the old site's date alone
    person({ since: "2026-02-01" }); // a date alone is that day, not the evening before it in New York
    person({ since: "2026-12-01T03:00:00Z" }); // still 30 November in New York
    person({ since: ago(3) });
    person({ since: ago(2), status: "declined" });
    const { growth, approved, joined30 } = home().members;
    expect(approved).toBe(5);
    expect(joined30).toBe(2);
    expect([growth[0]!.month, growth.at(-1)!.month]).toEqual(["2026-01", "2026-12"]);
    const of = (month: string) => growth.find((g) => g.month === month)!;
    expect(of("2026-01")).toEqual({ month: "2026-01", joined: 0, total: 2 });
    expect(of("2026-02")).toEqual({ month: "2026-02", joined: 1, total: 3 });
    expect(of("2026-11")).toEqual({ month: "2026-11", joined: 1, total: 4 });
    expect(of("2026-12")).toEqual({ month: "2026-12", joined: 1, total: 5 });
    expect(growth.at(-1)!.total).toBe(approved);
  });

  it("take no formatter per member: a club of thousands is counted with one", () => {
    for (let i = 0; i < 30; i++) person({ since: ago(i) });
    person({ since: "soon" }); // not a date: a member all the same, in no month
    const made = vi.spyOn(Intl, "DateTimeFormat");
    const { growth, approved } = home().members;
    expect(made.mock.calls.length).toBeLessThan(30);
    made.mockRestore();
    expect(approved).toBe(31);
    expect(growth.at(-1)!.total).toBe(31);
  });

  it("place members by constellation and plan, and count every founding seat", () => {
    person({ hood: "Greenpoint", tier: "member", cohort: "nb50" });
    person({ hood: "Astoria", tier: "business", cohort: "wq12", photo: true });
    person({ tier: "member" }); // no neighborhood on file
    const h = home();
    expect(h.members.constellations.filter((c) => c.members).map((c) => [c.id, c.members])).toEqual([["nb", 1], ["wq", 1]]);
    expect(h.members.elsewhere).toBe(1);
    expect(h.members.tiers).toEqual({ guest: 0, member: 2, business: 1, nonprofit: 0 });
    expect(h.members.founding).toEqual({ nb50: 1, wq12: 1 });
    expect(h.counts.withoutPhoto).toBe(2);
  });

  it("read the community's last seven days, this week's question and both Mondays' picks", () => {
    const rosa = person({ name: "Rosa Lind" }), ines = person({ name: "Ines Moreau" });
    db.prepare("insert into weekly_questions (week, question, tab) values ('2026-12-14', 'Coffee or tea?', 'fun')").run();
    for (const id of [rosa, ines]) db.prepare("insert into weekly_answers (week, user_id, answer) values ('2026-12-14', ?, 'Tea')").run(id);
    db.prepare("insert into monday_highlights (week, member_id) values ('2026-12-21', ?)").run(rosa);
    const post = db.prepare("insert into feed_posts (author_id, kind, body, created_at) values (?, 'update', 'Hi', ?)");
    post.run(rosa, ago(1)); post.run(ines, ago(6.9)); post.run(ines, ago(8));
    db.prepare("insert into room_messages (constellation, channel, author_id, body, created_at) values ('nb', 'general', ?, 'Hi', ?)").run(rosa, ago(2));
    const { community } = home();
    expect(community.question).toEqual({ week: "2026-12-14", question: "Coffee or tea?", answers: 2 });
    expect(community.highlights).toEqual([{ week: "2026-12-14", name: null }, { week: "2026-12-21", name: "Rosa Lind" }]);
    expect(community).toMatchObject({ posts: 2, replies: 0, roomMessages: 1 });
  });

  it("say whether the mail is going out: what waits, what failed today, and not an address that refuses it", () => {
    const row = db.prepare("insert into outbox (kind, recipient, subject, body, status, topic, last_error, next_at, created_at, updated_at) values ('email', 'x@x.test', 'S', 'B', ?, ?, ?, 0, ?, ?)");
    row.run("pending", null, null, NOW - 60_000, NOW - 60_000);
    row.run("failed", null, "suppressed", NOW - 60_000, NOW - 60_000);
    expect(home().running.outbox).toEqual({ waiting: 1, failedDay: 0, stuck: false });
    row.run("failed", "automation:a1", "send-failed", NOW - 60_000, NOW - 60_000);
    row.run("sent", "automation:a1", null, NOW - 9 * DAY, NOW - 9 * DAY);
    const { running } = home();
    expect(running.outbox).toEqual({ waiting: 1, failedDay: 1, stuck: true });
    expect(running.automations.emails7).toBe(1);
  });

  it("show payments only once they are on: who pays, what came in, what renews and what failed", () => {
    const a = person(), b = person();
    const sub = db.prepare(`insert into subscriptions (user_id, stripe_subscription_id, stripe_customer_id, plan, status, current_period_end, latest_paid_at, latest_paid_cents, created_at, updated_at)
      values (?, ?, ?, 'member_yearly', ?, ?, ?, ?, ?, ?)`);
    sub.run(a, "sub_1", "cus_1", "active", NOW + 10 * DAY, NOW - 2 * DAY, 15000, NOW, NOW);
    sub.run(b, "sub_2", "cus_2", "past_due", NOW + 400 * DAY, NOW - 40 * DAY, 30000, NOW, NOW);
    expect(home().payments).toEqual({ on: false });
    vi.stubEnv("PAYMENTS_ENABLED", "true");
    expect(home().payments).toEqual({ on: true, live: 2, received30Cents: 15000, renewals30: 1, pastDue: 1 });
  });
});
