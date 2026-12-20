// Eve's event reads and Duplicate: a search covers every page, a buyer's tickets come with their events, a headshot
// request with its member, and a copy is the page's own. The calendar is a stand-in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { clearCalCache, saveAdminEvent } from "@/features/cal/cal.server";
import { EVE_OPERATIONS } from "../catalog.server";
import { CARD_CHANGED, decideProposal, listProposals, propose, resetWriteLimits, shapeRead } from "../eve.server";

vi.mock("@/server/email", async (original) => ({ ...(await original<typeof import("@/server/email")>()), sendEmail: vi.fn(async () => ({ sent: true })) }));

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ROSA = "00000000-0000-4000-8000-00000000000c";
type Fake = Record<string, unknown> & { uid: string };
let db: DB;
let events: Fake[];
let bookings: Record<string, unknown>[];
let posts: Record<string, unknown>[];
let down: boolean;
const ctx = (): Ctx => ({ db, actor: { id: ADMIN, email: "admin@x.test" } });
const fake = (n: number, over: Record<string, unknown> = {}): Fake => ({
  uid: `e${n}`, slug: `event-${n}`, title: `Event ${n}`, description: null, category: "Happy Hour", coverImageUrl: null, startTime: new Date(Date.UTC(2099, 0, 1) + n * 3_600_000).toISOString(), endTime: new Date(Date.UTC(2099, 0, 1, 2) + n * 3_600_000).toISOString(),
  timeZone: "America/New_York", location: "The loft", capacity: 10, status: "SCHEDULED", host: { name: "Host", username: "twc" }, goingCount: 0, maybeCount: 0, spotsLeft: 10, attendees: [], hidden: false, ...over,
});
const read = async (name: string, input: unknown, options: { query?: string; limit?: number; offset?: number } = {}) => shapeRead(await EVE_OPERATIONS[name]!.run(ctx(), input), options) as Record<string, unknown>;
const cardFor = async (operation: string, input: unknown) => {
  const { proposalId } = await propose(ctx(), operation, input);
  return (await listProposals(ctx())).find((p) => p.id === proposalId)!;
};

beforeEach(() => {
  vi.stubEnv("CAL_API_KEY", "secret-test-key");
  vi.stubEnv("CAL_API_URL", "http://cal.test");
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("EVE_ADMIN_WRITES", "on");
  vi.stubEnv("PAYMENTS_ENABLED", "true");
  resetWriteLimits();
  clearCalCache();
  db = openDb(":memory:");
  const now = new Date().toISOString();
  for (const [id, email] of [[ADMIN, "admin@x.test"], [ROSA, "rosa@x.test"]]) db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(id, email, now, now);
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  db.prepare("update profiles set full_name = 'Rosa Member', status = 'approved' where id = ?").run(ROSA);
  events = [fake(1)];
  bookings = [];
  posts = [];
  down = false;
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const ok = (data: unknown, more: object = {}) => Response.json({ status: "success", data, ...more });
    const slice = (rows: unknown[]) => rows.slice(Number(url.searchParams.get("skip") ?? 0), Number(url.searchParams.get("skip") ?? 0) + Number(url.searchParams.get("take") ?? 100));
    if (down) return new Response("down", { status: 503 });
    if (url.pathname.endsWith("/bookings")) return ok(slice(bookings));
    if (url.pathname.endsWith("/rsvps")) return ok([]);
    if (url.searchParams.has("period")) return ok(url.searchParams.get("period") === "upcoming" ? slice(events) : []);
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      posts.push(body);
      const made = fake(900 + posts.length, body);
      events.push(made);
      return ok(made);
    }
    const found = events.find((e) => url.pathname.endsWith(`/${e.uid}`));
    if (found && init?.method === "PATCH") Object.assign(found, JSON.parse(String(init.body)));
    return found ? ok(found) : new Response("{}", { status: 404 });
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); clearCalCache(); });

describe("a search covers the whole list", () => {
  it("finds an event far past the first page, and pages through them all", async () => {
    events = Array.from({ length: 230 }, (_, n) => fake(n + 1));
    events[228]!.title = "The last Supper";
    expect(await read("list_events", {}, { query: "last supper" })).toMatchObject({ events: { total: 1, items: [{ uid: "e229" }] } });
    expect(await read("list_events", {}, { offset: 225, limit: 5 })).toMatchObject({ total: 230, events: { total: 230, offset: 225, items: [{ uid: "e226" }, {}, {}, {}, { uid: "e230" }] } });
  });

  it("finds a booking far past the first page, and says where a very long list was cut", async () => {
    const booking = (n: number) => ({ uid: `b${n}`, title: "Intro call", start: "2099-01-01T10:00:00Z", end: "2099-01-01T10:30:00Z", status: "accepted", attendees: [{ name: `Guest ${n}`, email: `g${n}@x.test` }] });
    bookings = Array.from({ length: 130 }, (_, n) => booking(n + 1));
    const found = await read("list_bookings", {}, { query: "g129@x.test" });
    expect(found).toMatchObject({ bookings: { total: 1, items: [{ uid: "b129" }] } });
    expect(found).not.toHaveProperty("nextSkip");
    bookings = Array.from({ length: 1005 }, (_, n) => booking(n + 1));
    expect(await read("list_bookings", {})).toMatchObject({ bookings: { total: 1000 }, nextSkip: 1000 });
    expect(await read("list_bookings", { skip: 1000 })).toMatchObject({ bookings: { total: 5, items: [{ uid: "b1001" }, {}, {}, {}, {}] } });
  });
});

describe("what a read says", () => {
  it("an event says whether its tickets are on sale right now, whatever its switch says", async () => {
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { access: { kind: "ticketed", memberPrice: "20", guestPrice: null, online: true } } });
    expect(await read("get_event", { uid: "e1" })).toMatchObject({ access: { online: true }, ticketsOnSale: true });
    vi.stubEnv("PAYMENTS_ENABLED", "");
    expect(await read("get_event", { uid: "e1" })).toMatchObject({ access: { online: true }, ticketsOnSale: false });
  });

  it("a headshot request carries its member's name and the email the Bookings page shows", async () => {
    db.prepare("insert into headshot_bookings (user_id, preferred_date, preferred_time) values (?, '2027-01-10', 'morning')").run(ROSA);
    const [member] = (await EVE_OPERATIONS.list_members!.run(ctx(), {}) as { id: string; email: string | null }[]).filter((m) => m.id === ROSA);
    expect(await read("list_headshot_requests", {}, { query: "rosa" })).toMatchObject({ total: 1, items: [{ user_id: ROSA, name: "Rosa Member", email: member!.email }] });
  });
});

describe("a buyer's tickets", () => {
  const ticket = (id: string, uid: string, name: string | null, email: string | null, paid: number | null, purpose = "ticket") =>
    db.prepare(`insert into event_tickets (id, purpose, subject, event_uid, email, name, kind, cents, status, created_at, expires_at, paid_at) values (?, ?, ?, ?, ?, ?, 'guest', 3500, ?, 1, 1, ?)`)
      .run(id, purpose, uid, uid, email, name, paid === null ? "open" : "seated", paid);
  beforeEach(() => {
    events = [fake(1, { title: "Supper club" }), fake(2, { title: "Book night" })];
    ticket("ticket_000000001", "e1", "Gil Park", "gil@x.test", 10);
    ticket("ticket_000000002", "e2", "Gil Park", "gil@x.test", 20);
    ticket("ticket_000000003", "e2", "Ana Diaz", "ana@x.test", 30);
    ticket("ticket_000000004", "e1", "Gil Other", "gil.other@x.test", null);
    ticket("ticket_000000005", "headshot:ticket_000000005", "Gil Park", "gil@x.test", 40, "headshot");
  });

  it("are found by name or email across every event, newest first, each with its event", async () => {
    const found = await EVE_OPERATIONS.find_tickets!.run(ctx(), { buyer: "park GIL" }) as Record<string, unknown>[];
    expect(found.map((t) => [t.id, t.eventUid, t.eventTitle])).toEqual([["ticket_000000002", "e2", "Book night"], ["ticket_000000001", "e1", "Supper club"]]);
    expect(found[0]).toMatchObject({ name: "Gil Park", cents: 3500, status: "seated", eventStart: events[1]!.startTime });
    expect(await EVE_OPERATIONS.find_tickets!.run(ctx(), { buyer: "nobody" })).toEqual([]);
    await expect(EVE_OPERATIONS.find_tickets!.run(ctx(), { buyer: " " })).rejects.toThrow("Whose tickets?");
  });

  it("still read without the calendar, and a refund's card names the event once it can", async () => {
    expect((await cardFor("refund_ticket", { ticket: "ticket_000000001", why: "other" })).target).toMatch(/^Gil Park <gil@x\.test>’s \$35 ticket for Supper club, Wed, Dec 31, 2098/);
    clearCalCache();
    down = true;
    expect(await EVE_OPERATIONS.find_tickets!.run(ctx(), { buyer: "ana" })).toMatchObject([{ id: "ticket_000000003", eventUid: "e2", eventTitle: null }]);
    const shown = await cardFor("refund_ticket", { ticket: "ticket_000000003", why: "other" });
    expect(shown.target).toBe("Ana Diaz <ana@x.test>’s $35 ticket for the event e2");
    expect(shown.notes).toContain("The calendar couldn’t say which event this is, so it is named by its id.");
  });
});

describe("duplicating an event", () => {
  it("shows the copy and creates it as the page does: a draft a week on, its own web address, and nobody emailed", async () => {
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { title: "Supper club", access: { kind: "ticketed", memberPrice: "20", guestPrice: "35", online: true }, rsvp: { place: "luma", url: "https://luma.com/supper", lumaId: null } } });
    const shown = await cardFor("duplicate_event", { uid: "e1" });
    expect(shown).toMatchObject({ target: expect.stringMatching(/^A copy of Supper club, /), notifies: false, destructive: false, emails: "" });
    expect(shown.rows).toEqual(expect.arrayContaining([
      { label: "Title", after: "Supper club" }, { label: "Who can see it", after: "Only admins (a draft)" }, { label: "Web address", after: "/events/supper-club-2099-01-07" }, { label: "RSVPs", after: "On this site" }, { label: "Sold online", after: "Yes" },
    ]));
    expect(shown.notes).toContain("Its RSVPs, waitlist and tickets stay with the original, and so does its RSVP link elsewhere.");
    expect(posts).toEqual([]);
    const done = await decideProposal(ctx(), shown.id, "confirm", shown.seen);
    expect(done).toMatchObject({ ok: true, outcome: { ok: true, text: expect.stringMatching(/^Created the copy as a draft: Supper club, .* at \/admin\/events\/e901\.$/) } });
    const week = 7 * 86_400_000;
    expect(posts).toEqual([expect.objectContaining({ title: "Supper club", slug: "supper-club-2099-01-07", hidden: true, capacity: 10, startTime: new Date(Date.parse(String(events[0]!.startTime)) + week).toISOString() })]);
    expect(await read("get_event", { uid: "e901" })).toMatchObject({ visibility: "draft", rsvp: null, access: { online: true, guestPrice: "$35" } });
    expect(db.prepare("select actor_id from audit_log where kind = 'event.created' and subject_id = 'e901'").get()).toEqual({ actor_id: ADMIN });
    expect(db.prepare("select count(*) as n from outbox").get()).toEqual({ n: 0 });
  });

  it("takes a day of its own, and refuses one that isn't a day, a key it doesn't take and an event that isn't there", async () => {
    expect((await cardFor("duplicate_event", { uid: "e1", date: "2099-03-20" })).rows).toContainEqual({ label: "Web address", after: "/events/event-1-2099-03-20" });
    expect((await cardFor("duplicate_event", { uid: "e1", date: "2020-03-20" })).notes).toContain("This day is in the past.");
    for (const date of ["2099-02-30", "next Friday", 5]) await expect(propose(ctx(), "duplicate_event", { uid: "e1", date })).rejects.toThrow("Invalid date.");
    await expect(propose(ctx(), "duplicate_event", { uid: "e1", visibility: "public" })).rejects.toThrow("This change doesn’t take “visibility”.");
    await expect(propose(ctx(), "duplicate_event", { uid: "gone" })).rejects.toMatchObject({ status: 404 });
  });

  it("creates nothing when the original changes between Confirm's card and the copy", async () => {
    const shown = await cardFor("duplicate_event", { uid: "e1" });
    const cal = globalThis.fetch;
    let reads = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (new URL(String(input)).pathname.endsWith("/e1") && ++reads === 2) events[0]!.title = "Renamed";
      return cal(input, init);
    }));
    await expect(decideProposal(ctx(), shown.id, "confirm", shown.seen)).rejects.toThrow(CARD_CHANGED);
    expect(posts).toEqual([]);
  });
});

describe("a category already in use", () => {
  it("keeps its spelling, on the card and in what is saved, whoever saves it", async () => {
    const event = { title: "Drinks", category: " happy  hour", startTime: "2099-01-01T18:00:00Z", endTime: "2099-01-01T20:00:00Z", timeZone: "America/New_York", visibility: "link" };
    const shown = await cardFor("create_event", { event });
    expect(shown.rows).toContainEqual({ label: "Category", after: "Happy Hour" });
    expect(await decideProposal(ctx(), shown.id, "confirm", shown.seen)).toMatchObject({ ok: true });
    expect(posts[0]).toMatchObject({ category: "Happy Hour" });
    expect((await cardFor("update_event", { uid: "e1", version: 0, event: { category: "HAPPY HOUR" } })).rows).toEqual([{ label: "Category", before: "Happy Hour", after: "Happy Hour" }]);
    expect((await cardFor("update_event", { uid: "e1", version: 0, event: { category: "Book club" } })).rows[0]!.after).toBe("Book club");
  });
});
