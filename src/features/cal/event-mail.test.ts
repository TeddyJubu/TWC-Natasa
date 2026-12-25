import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { runOutbox } from "@/server/outbox";
import { addAdminRsvp, adminEvent, adminEvents, cancelAdminEvent, cancelPreview, changePreview, clearCalCache, saveAdminEvent, type RawEvent } from "./cal.server";
import { cancelledMail, changedFacts, changedMail, cleanNote, rsvpMail, uniqueRecipients } from "./event-mail.server";
import { refundEventTickets } from "@/features/tickets/queue.server";
import { setOutsideRsvp, setPlace } from "./event-settings.server";
import { formatRange } from "./time";
import { checkEvent } from "./types";

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/server/email", async (original) => ({ ...(await original<typeof import("@/server/email")>()), sendEmail: send }));

const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const stored = (over: Partial<RawEvent> = {}): RawEvent => ({
  uid: "e1", slug: "supper", title: "Supper club", description: null, category: null, coverImageUrl: null, startTime: future(2), endTime: future(2.1),
  timeZone: "America/New_York", location: "The loft", capacity: 10, status: "SCHEDULED", host: { name: "Host", username: "twc" },
  goingCount: 2, maybeCount: 1, spotsLeft: 0, attendees: [], hidden: false, showAttendees: true, ...over,
});
const RSVPS = [
  { uid: "r1", name: "Ana Diaz", email: "Ana@X.test", status: "GOING", plusOnes: 0, note: null, updatedAt: "" },
  { uid: "r2", name: "Bea", email: "bea@x.test", status: "MAYBE", plusOnes: 0, note: null, updatedAt: "" },
  { uid: "r3", name: "Cy", email: "cy@x.test", status: "NOT_GOING", plusOnes: 0, note: null, updatedAt: "" },
];
const ADMIN = "00000000-0000-4000-8000-0000000000ad";

let db: DB;
let current: RawEvent;
const ctx = () => ({ db, actor: { id: ADMIN, email: "a@x.test" } });
beforeEach(() => {
  send.mockReset().mockResolvedValue({ sent: true });
  vi.stubEnv("CAL_API_KEY", "secret-test-key");
  vi.stubEnv("CAL_API_URL", "http://cal.test");
  vi.stubEnv("APP_URL", "https://club.test");
  clearCalCache();
  db = openDb(":memory:");
  const now = new Date().toISOString();
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'A', 'a@x.test', 1, ?, ?)`).run(ADMIN, now, now);
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  db.prepare("insert into event_waitlist (event_uid, email, name) values ('e1', 'dee@x.test', 'Dee'), ('e1', 'ana@x.test', 'Ana again')").run();
  current = stored();
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (url.pathname.endsWith("/rsvps")) return Response.json({ status: "success", data: RSVPS });
    if (url.pathname.endsWith("/cancel")) { current = { ...current, status: "CANCELLED" }; return Response.json({ status: "success", data: {} }); }
    if (init?.method === "PATCH") current = { ...current, ...body };
    return Response.json({ status: "success", data: current });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); clearCalCache(); });
// The mails are outbox rows (task E-15a): one run of its worker sends them, through the mocked sendEmail.
const settled = () => runOutbox(db);
const recipients = () => send.mock.calls.map((c) => c[0].to).sort();
const input = (over: Partial<RawEvent>) => {
  const checked = checkEvent({ ...current, visibility: "public", ...over });
  if (!checked.ok) throw new Error(JSON.stringify(checked.errors));
  return checked.value;
};

/** Mia, a member not on the event, has invited Fran, who hasn't accepted. */
const invited = () => {
  const [mia, at] = ["00000000-0000-4000-8000-0000000000a1", new Date().toISOString()];
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Mia', 'mia@x.test', 1, ?, ?)`).run(mia, at, at);
  db.prepare("update profiles set status = 'approved', full_name = 'Mia May' where id = ?").run(mia);
  db.prepare("insert into guest_invitations (member_id, event_uid, guest_name, guest_email, created_at) values (?, 'e1', 'Fran Friend', 'fran@x.test', ?)").run(mia, at);
};

describe("moving an event", () => {
  it("tells the waitlist it is still waiting, and an invited friend that her invitation stands, never that an answer does", async () => {
    invited();
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ startTime: future(3), endTime: future(3.1) }) });
    await settled();
    const text = (to: string) => send.mock.calls.find((c) => c[0].to === to)![0].text as string;
    expect(text("ana@x.test")).toContain("Your answer still stands.");
    expect(text("dee@x.test")).toContain("You’re still on the waitlist, not on the list of who’s going");
    expect(text("fran@x.test")).toContain("Your invitation still stands: accept it with the link in the email that invited you.");
    for (const to of ["dee@x.test", "fran@x.test"]) expect(text(to)).not.toContain("Your answer still stands");
    // Each is told why she is written to: Fran never said she was coming.
    expect(text("ana@x.test")).toContain("because you RSVP'd to this event");
    expect(text("fran@x.test")).toContain("because a member invited you to this event.");
  });

  it("sends a ticket holder to where she can change her answer: her account, or the link in her confirmation, never the event page", async () => {
    const add = (id: string, email: string, kind: string) => db.prepare(
      "insert into event_tickets (id, event_uid, email, name, kind, cents, status, created_at, expires_at, paid_at) values (?, 'e1', ?, 'T', ?, 3000, 'seated', 0, 0, 1)").run(id, email, kind);
    add("ticket-ana-000001", "ana@x.test", "member");
    add("ticket-bea-000001", "bea@x.test", "guest");
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ startTime: future(3), endTime: future(3.1) }) });
    await settled();
    const text = (to: string) => send.mock.calls.find((c) => c[0].to === to)![0].text as string;
    expect(text("ana@x.test")).toContain("Your ticket still stands. If you can't make it now, say so on your account: https://club.test/account");
    expect(text("bea@x.test")).toContain("change it with the link in the email that confirmed your answer");
    for (const to of ["ana@x.test", "bea@x.test"]) expect(text(to)).not.toContain("on the event page");
  });

  it("emails Going, Maybe and the waitlist once each, never Can't go", async () => {
    const result = await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ startTime: future(3), endTime: future(3.1) }) });
    await settled();
    expect(result.notified).toBe(3);
    expect(recipients()).toEqual(["ana@x.test", "bea@x.test", "dee@x.test"]);
    expect(send.mock.calls[0][0].text).toContain("https://club.test/events/supper");
  });

  it("emails a new place too", async () => {
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ location: "The garden" }) });
    await settled();
    expect(send.mock.calls[0][0].text).toContain("Where: The garden");
  });

  it("sends no link to a members-only event's page to a guest on it, whose own link changes her answer", async () => {
    const at = new Date().toISOString();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('bea', 'Bea', 'bea@x.test', 1, ?, ?)`).run(at, at);
    db.prepare("update profiles set status = 'approved' where id = 'bea'").run();
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { ...input({ startTime: future(3), endTime: future(3.1) }), visibility: "members" } });
    await settled();
    const textTo = (to: string) => send.mock.calls.find((c) => c[0].to === to)![0].text as string;
    expect(textTo("bea@x.test")).toContain("https://club.test/events/supper");
    expect(textTo("ana@x.test")).not.toContain("/events/supper");
    expect(textTo("ana@x.test")).toContain("change it with the link in the email that confirmed your answer");
  });

  it("sends a call's link only to Going and Maybe; someone only on the waitlist reads Online", async () => {
    current = stored({ location: "https://zoom.us/j/1110002222" });
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ location: "https://zoom.us/j/5550001111" }) });
    await settled();
    const textTo = (to: string) => send.mock.calls.find((c) => c[0].to === to)![0].text as string;
    for (const answered of ["ana@x.test", "bea@x.test"]) {
      // Since E-9 the place is what everyone is shown, and the call's details are their own line (the old ones are gone).
      expect(textTo(answered)).toContain("Where: Online\nJoin: https://zoom.us/j/5550001111");
      expect(textTo(answered)).not.toContain("https://zoom.us/j/1110002222");
    }
    expect(textTo("dee@x.test")).not.toContain("Join:");
    expect(textTo("dee@x.test")).toContain("Where: Online");
    expect(textTo("dee@x.test")).not.toContain("zoom.us");
  });

  it("a stored place (E-9): new joining details alone are a move, and the venue's words never hide it", async () => {
    setPlace(db, "e1", { mode: "hybrid", joinDetails: "Dial in 646-555-0100 PIN 4411" });
    current = stored({ location: "Zoom Bar, 99 Wythe Ave" });
    const result = await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { mode: "hybrid", location: "Zoom Bar, 99 Wythe Ave", joinDetails: "Dial in 646-555-0100 PIN 9999" } });
    expect(result.notified).toBe(3);
    await settled();
    const textTo = (to: string) => send.mock.calls.find((c) => c[0].to === to)![0].text as string;
    expect(textTo("ana@x.test")).toContain("Where: Zoom Bar, 99 Wythe Ave\nJoin: Dial in 646-555-0100 PIN 9999");
    expect(textTo("dee@x.test")).toContain("Where: Zoom Bar, 99 Wythe Ave");
    expect(textTo("dee@x.test")).not.toContain("646-555");
  });

  it("a stored place's new address reaches the waitlist too, without the call's details", async () => {
    setPlace(db, "e1", { mode: "hybrid", joinDetails: "Dial in 646-555-0100 PIN 4411" });
    current = stored({ location: "Zoom Bar, 99 Wythe Ave" });
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { mode: "hybrid", location: "The Virtual Lounge, 5 Bedford Ave", joinDetails: "Dial in 646-555-0100 PIN 4411" } });
    await settled();
    const textTo = (to: string) => send.mock.calls.find((c) => c[0].to === to)![0].text as string;
    expect(textTo("dee@x.test")).toContain("Where: The Virtual Lounge, 5 Bedford Ave");
    expect(textTo("dee@x.test")).not.toContain("646-555");
  });

  it("emails nobody about a draft's new time, place or call link (A-39)", async () => {
    const result = await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { ...input({ startTime: future(3), endTime: future(3.1), location: "https://zoom.us/j/5550001111" }), visibility: "draft" } });
    await settled();
    expect(result.notified).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("tells everyone what moved while the event was a draft once it is published again, and once only", async () => {
    const save = async (version: number, event: object) => { const r = await saveAdminEvent(ctx(), { uid: "e1", version, event }); await settled(); return r.notified; };
    expect(await save(0, { visibility: "draft" })).toBe(0);
    expect(await save(1, { startTime: future(3), endTime: future(3.1), location: "The garden" })).toBe(0);
    expect((await changePreview(ctx(), { uid: "e1", version: 2, event: { visibility: "public" } })).emailed).toBe(3);
    expect(await save(2, { visibility: "public" })).toBe(3);
    expect(send.mock.calls[0][0].text).toContain("Where: The garden");
    expect(await save(3, { description: "Bring a dish" })).toBe(0);
  });

  it("a cancel after a draft's move names the plan its people were told, not one they never heard of", async () => {
    current = stored({ location: "The library" });
    const known = current.startTime;
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { visibility: "draft" } });
    await saveAdminEvent(ctx(), { uid: "e1", version: 1, event: { startTime: future(9), endTime: future(9.1), title: "A new name" } });
    await cancelAdminEvent(ctx(), { uid: "e1" });
    await settled();
    const text = send.mock.calls.find((c) => c[0].to === "ana@x.test")![0].text as string;
    const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: current.timeZone });
    expect(text).toContain(day(known));
    expect(text).not.toContain(day(current.startTime));
    expect(text).not.toContain("A new name");
  });

  it("an event that is over, drafted and given a new day, tells nobody who came to the last one", async () => {
    current = stored({ startTime: future(-3), endTime: future(-2.9) });
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { visibility: "draft" } });
    await saveAdminEvent(ctx(), { uid: "e1", version: 1, event: { startTime: future(3), endTime: future(3.1) } });
    expect((await saveAdminEvent(ctx(), { uid: "e1", version: 2, event: { visibility: "public" } })).notified).toBe(0);
  });

  it("tells nobody when a draft comes back as it was", async () => {
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { visibility: "draft" } });
    expect((await saveAdminEvent(ctx(), { uid: "e1", version: 1, event: { visibility: "public" } })).notified).toBe(0);
  });

  it("Eve's card for a draft's move counts nobody, as the save emails nobody (A-39)", async () => {
    const move = { startTime: future(3), endTime: future(3.1) };
    expect((await changePreview(ctx(), { uid: "e1", version: 0, event: { ...move, visibility: "draft" } })).emailed).toBe(0);
    expect((await changePreview(ctx(), { uid: "e1", version: 0, event: move })).emailed).toBe(3);
  });

  it("Eve's cards count only who will be emailed: a member who turned Events email off is left out of a move and a cancel alike (TWCN-19)", async () => {
    const BEA = "00000000-0000-4000-8000-0000000000be";
    const at = new Date().toISOString();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Bea', 'bea@x.test', 1, ?, ?)`).run(BEA, at, at);
    db.prepare("update profiles set status = 'approved' where id = ?").run(BEA);
    db.prepare("insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'events', 'off', 1)").run(BEA);
    const move = { startTime: future(3), endTime: future(3.1) };
    expect((await changePreview(ctx(), { uid: "e1", version: 0, event: move })).emailed).toBe(2);
    const agreedMove = vi.fn();
    expect((await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input(move) }, agreedMove)).notified).toBe(2);
    expect(agreedMove.mock.calls[0]![0]).toMatchObject({ emailed: 2 });
    expect((await cancelPreview(ctx(), { uid: "e1" })).emailed).toBe(2);
    const agreedCancel = vi.fn();
    expect(await cancelAdminEvent(ctx(), { uid: "e1" }, agreedCancel)).toEqual({ notified: 2 });
    expect(agreedCancel.mock.calls[0]![0]).toMatchObject({ emailed: 2 });
    // Her bell still rings for both, leading to the event by its uid (an edit to its web address keeps it); the cards counted only the emails.
    expect(db.prepare("select kind, link from notifications where user_id = ? order by id").all(BEA).map((r) => ({ ...r }))).toEqual([
      { kind: "event.changed", link: "/events/e1" },
      { kind: "event.cancelled", link: "/events/e1" },
    ]);
  });

  it("a bell link names another business's calendar, never the club's own, whose page keeps her member RSVP", async () => {
    const BEA = "00000000-0000-4000-8000-0000000000be";
    const at = new Date().toISOString();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Bea', 'bea@x.test', 1, ?, ?)`).run(BEA, at, at);
    db.prepare("update profiles set status = 'approved' where id = ?").run(BEA);
    vi.stubEnv("CAL_ACCOUNTS", JSON.stringify({ Club: { apiKey: "k1", apiUrl: "http://cal.test" }, Shop: { apiKey: "k2", apiUrl: "http://cal.test" } }));
    vi.stubEnv("CAL_DEFAULT_ACCOUNT", "Club");
    clearCalCache();
    await cancelAdminEvent(ctx(), { uid: "e1", business: "Club" });
    current = stored();
    clearCalCache();
    await cancelAdminEvent(ctx(), { uid: "e1", business: "Shop" });
    expect(db.prepare("select link from notifications where user_id = ? order by id").all(BEA).map((r) => (r as { link: string }).link)).toEqual(["/events/e1", "/events/e1?business=Shop"]);
  });

  it("emails nobody for a new title or description", async () => {
    const result = await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ title: "Supper club II", description: "More" }) });
    await settled();
    expect(result.notified).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("emails nobody about a past or cancelled event, or a new one", async () => {
    current = stored({ startTime: future(-2), endTime: future(-1.9) });
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ startTime: future(-3), endTime: future(-2.9) }) });
    current = stored({ status: "CANCELLED" });
    await saveAdminEvent(ctx(), { uid: "e1", version: 1, event: input({ location: "Elsewhere" }) });
    await saveAdminEvent(ctx(), { event: input({ location: "Elsewhere" }) });
    await settled();
    expect(send).not.toHaveBeenCalled();
  });
  it("still emails those who answered here, and sends them to the outside place for a change", async () => {
    setOutsideRsvp(db, "e1", { place: "partiful", url: "https://partiful.com/e/abc", lumaId: null });
    const result = await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ startTime: future(3), endTime: future(3.1) }) });
    await settled();
    expect(result.notified).toBe(3);
    const text = send.mock.calls[0][0].text as string;
    expect(text).toContain("RSVPs for this event are now on Partiful: https://partiful.com/e/abc");
    expect(text).not.toContain("change it on the event page");
  });
});

describe("who to tell can't be read (audit A-06, task E-15a)", () => {
  const rsvpsDown = () => {
    const fake = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) =>
      new URL(String(input)).pathname.endsWith("/rsvps") ? new Response("down", { status: 502 }) : fake(input, init));
  };
  const outbox = () => db.prepare("select recipient, status from outbox order by id").all();

  it("a move is refused before anything is written, never saved and sent to nobody", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    rsvpsDown();
    const moved = { startTime: future(3), endTime: future(3.1) };
    await expect(saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input(moved) })).rejects.toMatchObject({ status: 503, message: /nothing was changed/ });
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
    expect(current.startTime).not.toBe(moved.startTime);
    expect(outbox()).toEqual([]);
    // A change that tells nobody (a new title) still goes through.
    await expect(saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ title: "Supper club II" }) })).resolves.toMatchObject({ notified: 0 });
    error.mockRestore();
  });

  it("a cancel is refused before Cal hears of it, and the waitlist stays", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    rsvpsDown();
    await expect(cancelAdminEvent(ctx(), { uid: "e1" })).rejects.toMatchObject({ status: 503 });
    expect(current.status).toBe("SCHEDULED");
    expect(db.prepare("select count(*) n from event_waitlist where event_uid = 'e1'").get()).toEqual({ n: 2 });
    expect(outbox()).toEqual([]);
    error.mockRestore();
  });

  it("when only the read after the write fails, the people read before it are told: a true count", async () => {
    const fake = vi.mocked(fetch).getMockImplementation()!;
    let patched = false;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (init?.method === "PATCH") patched = true;
      return patched && new URL(String(input)).pathname.endsWith("/rsvps") ? new Response("down", { status: 502 }) : fake(input, init);
    });
    const result = await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ startTime: future(3), endTime: future(3.1) }) });
    expect(result.notified).toBe(3);
    expect(outbox()).toHaveLength(3);
  });

  it("the save answers once the mails are stored: none is sent from the request", async () => {
    const result = await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ startTime: future(3), endTime: future(3.1) }) });
    expect(result.notified).toBe(3);
    expect(send).not.toHaveBeenCalled();
    expect(outbox()).toEqual([
      { recipient: "ana@x.test", status: "pending" }, { recipient: "bea@x.test", status: "pending" }, { recipient: "dee@x.test", status: "pending" },
    ]);
    await settled();
    expect(recipients()).toEqual(["ana@x.test", "bea@x.test", "dee@x.test"]);
  });
});

describe("a stored mail that no longer holds is never sent (audit A-06, task E-15a)", () => {
  const ZOOM = "https://zoom.us/j/5550001111";
  const later = () => Date.now() + 86_400_000;
  let quiet: { mockRestore(): void } | undefined;
  afterEach(() => quiet?.mockRestore());
  const failing = () => { send.mockResolvedValue({ sent: false, reason: "send-failed" }); quiet = vi.spyOn(console, "error").mockImplementation(() => undefined); };
  const moveFailed = async (over: Partial<RawEvent>, version = 0) => {
    await saveAdminEvent(ctx(), { uid: "e1", version, event: input(over) });
    await runOutbox(db, { production: true });
  };
  const waiting = () => db.prepare("select recipient, subject from outbox where status = 'pending' order by recipient").all();

  it("a cancel retires the event's unsent move mails: nobody reads it still stands after it was cancelled", async () => {
    failing();
    await moveFailed({ startTime: future(3), endTime: future(3.1) });
    send.mockReset().mockResolvedValue({ sent: true });
    await cancelAdminEvent(ctx(), { uid: "e1" });
    await runOutbox(db, { production: true, now: later });
    expect(send.mock.calls.map((c) => c[0].subject)).toEqual(Array(3).fill("Cancelled: Supper club"));
  });

  it("a second move replaces the first one's unsent mail, so each person gets the newest details once", async () => {
    const first = { startTime: future(3), endTime: future(3.1) };
    const second = { startTime: future(4), endTime: future(4.1) };
    failing();
    await moveFailed(first);
    await moveFailed(second, 1);
    expect(waiting()).toHaveLength(3);
    send.mockReset().mockResolvedValue({ sent: true });
    await runOutbox(db, { production: true, now: later });
    expect(recipients()).toEqual(["ana@x.test", "bea@x.test", "dee@x.test"]);
    for (const [mail] of send.mock.calls) {
      expect(mail.text).toContain(`When: ${formatRange(second.startTime, second.endTime, "America/New_York", "en-US")}`);
      expect(mail.text).toContain(`It was: ${formatRange(first.startTime, first.endTime, "America/New_York", "en-US")}`);
    }
  });

  it("a cancel and an admin's RSVP are each one row in the admins' log: the event's id, never who or what was said (SYE-71)", async () => {
    await cancelAdminEvent(ctx(), { uid: "e1", note: "Rain, sorry" });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Ana Diaz", email: "ana@x.test", status: "NOT_GOING" } });
    const rows = db.prepare("select kind, subject_type, subject_id, detail from audit_log where kind like 'event.%' order by id").all() as { kind: string; detail: string }[];
    expect(rows.map((r) => r.kind)).toEqual(["event.cancelled", "event.rsvp_set"]);
    expect(rows).toEqual(rows.map((r) => ({ ...r, subject_type: "event", subject_id: "e1" })));
    expect(rows.every((r) => !/Rain|ana@|Ana/.test(r.detail))).toBe(true);
    expect(JSON.parse(rows[0].detail)).toMatchObject({ emailed: 3, note: true });
    expect(JSON.parse(rows[1].detail)).toMatchObject({ status: "NOT_GOING" });
  });

  it("a cancel refunds every ticket paid online, and her cancel mail says so, one paid but not yet on Cal's list too (SYE-79)", async () => {
    const add = (id: string, email: string, name: string, cents: number, status: string) => db.prepare(
      "insert into event_tickets (id, event_uid, email, name, kind, cents, status, created_at, expires_at, paid_at) values (?, 'e1', ?, ?, 'guest', ?, ?, 0, 0, ?)",
    ).run(id, email, name, cents, status, status === "open" ? null : 1);
    add("ticket-ana-000001", "ana@x.test", "Ana Diaz", 3000, "seated");
    add("ticket-zed-000001", "zed@x.test", "Zed Q", 4550, "paid");
    add("ticket-ivy-000001", "ivy@x.test", "Ivy", 3000, "open");
    add("ticket-old-000001", "old@x.test", "Old", 3000, "refunded");
    await cancelAdminEvent(ctx(), { uid: "e1" });
    expect(db.prepare("select email, status, refund_reason from event_tickets order by email").all().map((r) => ({ ...r }))).toEqual([
      { email: "ana@x.test", status: "refunding", refund_reason: "event_cancelled" }, { email: "ivy@x.test", status: "expired", refund_reason: null },
      { email: "old@x.test", status: "refunded", refund_reason: null }, { email: "zed@x.test", status: "refunding", refund_reason: "event_cancelled" },
    ]);
    await settled();
    expect(recipients()).toEqual(["ana@x.test", "bea@x.test", "dee@x.test", "zed@x.test"]);
    const textTo = (to: string) => send.mock.calls.find((c) => c[0].to === to)![0].text as string;
    expect(textTo("ana@x.test")).toContain("Your $30 ticket is refunded in full; it reaches your card within 5–10 days.");
    expect(textTo("zed@x.test")).toMatch(/^Hi Zed,[\s\S]*Your \$45\.50 ticket is refunded in full/);
    expect(textTo("bea@x.test")).not.toContain("ticket");
    const queued = db.prepare("select actor_id, detail from audit_log where kind = 'ticket.refund_queued' order by id").all() as { actor_id: string; detail: string }[];
    expect(queued.map((r) => [r.actor_id, JSON.parse(r.detail).reason])).toEqual([[ADMIN, "event_cancelled"], [ADMIN, "event_cancelled"]]);
  });

  it("an event hidden from its buyers stops the payment pages still open for them, never a ticket already paid", async () => {
    const add = (id: string, email: string, kind: string, status: string) => db.prepare(
      "insert into event_tickets (id, event_uid, email, name, kind, cents, status, created_at, expires_at, paid_at) values (?, 'e1', ?, 'T', ?, 3000, ?, 0, 0, ?)").run(id, email, kind, status, status === "open" ? null : 1);
    add("ticket-mem-000001", "mem@x.test", "member", "open");
    add("ticket-vis-000001", "vis@x.test", "guest", "open");
    add("ticket-paid-00001", "paid@x.test", "guest", "seated");
    const rows = () => db.prepare("select email, status, last_error from event_tickets order by email").all().map((r) => ({ ...r }));
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { ...input({}), visibility: "members" } });
    expect(rows()).toEqual([
      { email: "mem@x.test", status: "open", last_error: null }, { email: "paid@x.test", status: "seated", last_error: null }, { email: "vis@x.test", status: "expired", last_error: "event_closed" },
    ]);
    await saveAdminEvent(ctx(), { uid: "e1", version: 1, event: { ...input({}), visibility: "draft" } });
    expect(rows()[0]).toEqual({ email: "mem@x.test", status: "expired", last_error: "event_closed" });
    expect(rows()[1]).toMatchObject({ status: "seated" });
  });

  it("a cancel mail names what is left of a ticket refunded in part, and both of two (an earlier one's refund had failed)", () => {
    const text = (refund: { cents: number; price: number; tickets: number }) => cancelledMail({ title: "Supper", slug: "supper", startTime: future(2), endTime: future(2.1), timeZone: "America/New_York", location: null }, { name: "Ana", email: "a@x.test" }, "", refund).text;
    expect(text({ cents: 1000, price: 3000, tickets: 1 })).toContain("The remaining $10 of your $30 ticket is refunded; it reaches your card");
    expect(text({ cents: 6000, price: 6000, tickets: 2 })).toContain("Your 2 tickets are refunded: $60 in all; it reaches your card");
    const add = (id: string, status: string, refunded: number) => db.prepare(
      "insert into event_tickets (id, event_uid, email, name, kind, cents, refunded_cents, status, refund_reason, created_at, expires_at, paid_at) values (?, 'e9', 'ana@x.test', 'Ana', 'guest', 3000, ?, ?, ?, 0, 0, 1)",
    ).run(id, refunded, status, status === "refund_failed" ? "dashboard" : null);
    add("ticket-two-000001", "refund_failed", 1000);
    add("ticket-two-000002", "seated", 0);
    expect(refundEventTickets(db, "e9", null, 1).told.get("ana@x.test")).toEqual({ name: "Ana", cents: 5000, price: 6000, tickets: 2 });
  });

  it("a cancel that emails nobody logs that no note went, whatever was typed", async () => {
    current = stored({ startTime: future(-2), endTime: future(-1.9) });
    await cancelAdminEvent(ctx(), { uid: "e1", note: "Rain, sorry" });
    const row = db.prepare("select detail from audit_log where kind = 'event.cancelled'").get() as { detail: string };
    expect(JSON.parse(row.detail)).toMatchObject({ emailed: 0, note: false });
  });

  it("a cancel's notices stay: a repeat cancel or a guest's Can't go never takes them back", async () => {
    failing();
    await cancelAdminEvent(ctx(), { uid: "e1" });
    await runOutbox(db, { production: true });
    await cancelAdminEvent(ctx(), { uid: "e1" });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Ana Diaz", email: "ana@x.test", status: "NOT_GOING" } });
    send.mockReset().mockResolvedValue({ sent: true });
    await runOutbox(db, { production: true, now: later });
    expect(recipients()).toEqual(["ana@x.test", "bea@x.test", "dee@x.test"]);
    expect(send.mock.calls.map((c) => c[0].subject)).toEqual(Array(3).fill("Cancelled: Supper club"));
  });

  it("a guest who says she can't go is never sent the call's link stored for her", async () => {
    current = stored({ location: "https://zoom.us/j/1110002222" });
    failing();
    await moveFailed({ location: ZOOM });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Ana Diaz", email: "ana@x.test", status: "NOT_GOING" } });
    // Her move mail is retired; what waits for her is the confirmation of her answer (task E-15b), with no call in it.
    expect(waiting()).toEqual([
      { recipient: "ana@x.test", subject: "You can’t make it: Supper club" }, { recipient: "bea@x.test", subject: "New details: Supper club" }, { recipient: "dee@x.test", subject: "New details: Supper club" },
    ]);
    send.mockReset().mockResolvedValue({ sent: true });
    await runOutbox(db, { production: true, now: later });
    expect(recipients()).toEqual(["ana@x.test", "bea@x.test", "dee@x.test"]);
    const hers = send.mock.calls.map((c) => c[0]).find((m) => m.to === "ana@x.test")!;
    expect(hers.text).not.toContain("zoom.us");
  });

  it("when the read after the write fails, the people read before are told without the call's link", async () => {
    current = stored({ location: "https://zoom.us/j/1110002222" });
    const fake = vi.mocked(fetch).getMockImplementation()!;
    let patched = false;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (init?.method === "PATCH") patched = true;
      return patched && new URL(String(input)).pathname.endsWith("/rsvps") ? new Response("down", { status: 502 }) : fake(input, init);
    });
    expect((await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ location: ZOOM }) })).notified).toBe(3);
    await settled();
    expect(recipients()).toEqual(["ana@x.test", "bea@x.test", "dee@x.test"]);
    for (const [mail] of send.mock.calls) {
      expect(mail.text).toContain("Where: Online");
      expect(mail.text).not.toContain("zoom.us");
    }
  });
});

describe("cancelling an event", () => {
  it("emails everyone on it with the admin's note, and clears the waitlist", async () => {
    const result = await cancelAdminEvent(ctx(), { uid: "e1", note: "Rain\u0007 — see you next week." });
    await settled();
    expect(result.notified).toBe(3);
    expect(recipients()).toEqual(["ana@x.test", "bea@x.test", "dee@x.test"]);
    expect(send.mock.calls[0][0].subject).toBe("Cancelled: Supper club");
    expect(send.mock.calls[0][0].text).toContain("Rain — see you next week.");
    expect(db.prepare("select count(*) n from event_waitlist where event_uid = 'e1'").get()).toEqual({ n: 0 });
  });

  it("tells a friend whose invitation still waits, and the member who invited her, and counts them", async () => {
    invited();
    expect((await cancelPreview(ctx(), { uid: "e1" })).emailed).toBe(5);
    expect((await cancelAdminEvent(ctx(), { uid: "e1" })).notified).toBe(5);
    await settled();
    expect(recipients()).toEqual(["ana@x.test", "bea@x.test", "dee@x.test", "fran@x.test", "mia@x.test"]);
    const text = (to: string) => send.mock.calls.find((c) => c[0].to === to)![0].text as string;
    expect(text("ana@x.test")).toContain("because you RSVP'd to this event");
    expect(text("fran@x.test")).toContain("because a member invited you to this event.");
    expect(text("mia@x.test")).toContain("because you invited a guest to this event.");
  });

  it("emails nobody when the event had already ended", async () => {
    current = stored({ startTime: future(-2), endTime: future(-1.9) });
    expect((await cancelAdminEvent(ctx(), { uid: "e1" })).notified).toBe(0);
    await settled();
    expect(send).not.toHaveBeenCalled();
  });

  it("a cancel Cal took but never answered goes on: everyone is told and the waitlist cleared; one it didn't take is refused", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fake = vi.mocked(fetch).getMockImplementation()!;
    let took = false;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (!new URL(String(input)).pathname.endsWith("/cancel")) return fake(input, init);
      if (took) await fake(input, init);
      return new Response("down", { status: 502 });
    });
    await expect(cancelAdminEvent(ctx(), { uid: "e1" })).rejects.toMatchObject({ status: 503 });
    await settled();
    expect(send).not.toHaveBeenCalled();
    took = true;
    expect(await cancelAdminEvent(ctx(), { uid: "e1" })).toEqual({ notified: 3 });
    await settled();
    expect(recipients()).toEqual(["ana@x.test", "bea@x.test", "dee@x.test"]);
    expect(db.prepare("select count(*) n from event_waitlist where event_uid = 'e1'").get()).toEqual({ n: 0 });
  });

  it("a cancel the site stopped in the middle of can be finished: everyone is told, once, and Cal isn't asked to cancel again", async () => {
    invited();
    current = stored({ status: "CANCELLED" });
    expect(await adminEvent(ctx(), { uid: "e1" })).toMatchObject({ cancelUnfinished: true });
    expect((await cancelPreview(ctx(), { uid: "e1" })).emailed).toBe(5);
    expect((await cancelAdminEvent(ctx(), { uid: "e1" })).notified).toBe(5);
    await settled();
    expect(recipients()).toEqual(["ana@x.test", "bea@x.test", "dee@x.test", "fran@x.test", "mia@x.test"]);
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/cancel"))).toBe(false);
    expect(await adminEvent(ctx(), { uid: "e1" })).not.toHaveProperty("cancelUnfinished");
    expect((await cancelAdminEvent(ctx(), { uid: "e1" })).notified).toBe(0);
  });

  it("nobody is added to a cancelled event, though an answer can still be turned to Can't go", async () => {
    current = stored({ status: "CANCELLED" });
    await expect(addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Flo", email: "flo@x.test", status: "GOING" } })).rejects.toMatchObject({ status: 400, message: "This event has been cancelled, so nobody can be added to it." });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Ana", email: "ana@x.test", status: "NOT_GOING" } });
  });

  it("tells nobody of an invitation whose member is no longer in the club", async () => {
    invited();
    db.prepare("update profiles set status = 'declined' where full_name = 'Mia May'").run();
    expect((await cancelAdminEvent(ctx(), { uid: "e1" })).notified).toBe(3);
  });

  it("a failed send never undoes the cancel, and is kept to retry", async () => {
    send.mockResolvedValue({ sent: false, reason: "send-failed" });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(cancelAdminEvent(ctx(), { uid: "e1" })).resolves.toEqual({ notified: 3 });
    expect(current.status).toBe("CANCELLED");
    await runOutbox(db, { production: true });
    expect(db.prepare("select status, last_error from outbox").all()).toEqual(Array(3).fill({ status: "pending", last_error: "send-failed" }));
  });
});

describe("the emails", () => {
  const facts = { title: "Supper\nclub", slug: "supper", startTime: "2030-01-10T23:00:00.000Z", endTime: "2030-01-11T01:00:00.000Z", timeZone: "America/New_York", location: "Loft" };
  it("keep headers to one line and greet only a plain first name", () => {
    const mail = cancelledMail(facts, { name: "https://evil.test", email: "x@x.test" }, "");
    expect(mail.subject).toBe("Cancelled: Supper club");
    expect(mail.text.startsWith("Hi there,")).toBe(true);
  });
  it("say what it was before", () => {
    const text = changedMail(facts, { ...facts, location: "Garden" }, { name: "Ana", email: "a@x.test" }).text;
    expect(text).toContain("Where: Garden");
    expect(text).toContain(", Loft");
  });
  it("only a new time or place counts as a change", () => {
    expect(changedFacts(facts, { ...facts, title: "New" })).toBe(false);
    expect(changedFacts(facts, { ...facts, location: " Loft " })).toBe(false);
    expect(changedFacts(facts, { ...facts, endTime: "2030-01-11T02:00:00.000Z" })).toBe(true);
  });
  it("a guest's confirmation links the event on the calendar she answered on (task E-15b)", () => {
    const mine = rsvpMail(facts, { name: "Vi", email: "vi@x.test" }, "MAYBE", "https://app.test/rsvp#token=t", { business: "acme co" }).text;
    expect(mine).toMatch(/\/events\/supper\?business=acme%20co\n/);
    expect(rsvpMail(facts, { name: "Vi", email: "vi@x.test" }, "MAYBE", "https://app.test/rsvp#token=t").text).toMatch(/\/events\/supper\n/);
    // A members-only event's page opens only for signed-in members: the mail doesn't link it.
    expect(rsvpMail(facts, { name: "Vi", email: "vi@x.test" }, "MAYBE", "https://app.test/rsvp#token=t", { membersOnly: true }).text).not.toContain("/events/");
  });
  it("dedupe addresses and clean the note", () => {
    expect(uniqueRecipients([{ name: "A", email: "A@x.test" }, { name: "B", email: "a@x.test " }])).toEqual([{ name: "A", email: "a@x.test" }]);
    expect(cleanNote("one\r\ntwo\u0000")).toBe("one\ntwo");
  });
});

describe("a spot opening on a full event", () => {
  // The alerts are outbox rows (task M-7a), queued when the check sees the spot: read them there, in the shape of a send.
  const alerts = () => (db.prepare("select recipient as \"to\", subject, body as text from outbox order by id").all() as { to: string; subject: string; text: string }[])
    .filter((m) => /A spot opened/.test(m.subject)).map((m) => [{ ...m }]);
  it("tells the admins once, with how many wait and a link, until the event fills again", async () => {
    current = stored({ spotsLeft: 1 });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Cy", email: "cy@x.test", status: "NOT_GOING" } });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Bea", email: "bea@x.test", status: "NOT_GOING" } });
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0][0].to).toBe("a@x.test");
    expect(alerts()[0][0].text).toContain("2 people on the waitlist");
    expect(alerts()[0][0].text).toContain("https://club.test/admin/events/e1");
    // Full again, someone joins the waitlist, then a spot opens: news again.
    db.prepare("delete from event_spot_alerts").run(); // what joinWaitlist does on a full event
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Cy", email: "cy@x.test", status: "NOT_GOING" } });
    expect(alerts()).toHaveLength(2);
  });

  it("tells them again when the open spot is taken and another opens, with nobody new on the waitlist", async () => {
    current = stored({ spotsLeft: 1 });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Cy", email: "cy@x.test", status: "NOT_GOING" } });
    expect(alerts()).toHaveLength(1);
    // Someone not on the waitlist takes the spot: the event is full again.
    current = stored({ spotsLeft: 0 });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Flo", email: "flo@x.test", status: "GOING" } });
    expect(alerts()).toHaveLength(1);
    // She can't come after all: a spot is open again, and the admins hear it.
    current = stored({ spotsLeft: 1 });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Flo", email: "flo@x.test", status: "NOT_GOING" } });
    expect(alerts()).toHaveLength(2);
  });

  it("tells them when the limit on spots is taken off with people waiting", async () => {
    current = stored({ capacity: null, spotsLeft: null });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Cy", email: "cy@x.test", status: "NOT_GOING" } });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Bea", email: "bea@x.test", status: "NOT_GOING" } });
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0][0].text).toContain("has no limit on spots now and 2 people on the waitlist");
  });

  it("sends one alert when a spot opens while an earlier check's read, which saw the event full, is still on its way", async () => {
    const fake = vi.mocked(fetch).getMockImplementation()!;
    let release!: () => void;
    const slow = new Promise<void>((r) => { release = r; });
    const reads: string[] = [];
    let asked = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      const seen = current;
      if ((init?.method ?? "GET") !== "GET" || !new URL(String(input)).pathname.endsWith("/e1")) return fake(input, init);
      // The first is the add's own look at whether the event is cancelled, before the seat is taken.
      if ((asked += 1) === 1) return fake(input, init);
      reads.push(`read ${seen.spotsLeft}`);
      if (reads.length === 1) await slow;
      reads.push(`answer ${seen.spotsLeft}`);
      return Response.json({ status: "success", data: seen });
    }));
    // Flo takes the last spot; Cal's answer to that check, "full", is slow to arrive.
    current = stored({ spotsLeft: 0 });
    const taken = addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Flo", email: "flo@x.test", status: "GOING" } });
    await vi.waitFor(() => expect(reads).toEqual(["read 0"]));
    // She cancels at once: a spot is open while the first read is still on its way.
    current = stored({ spotsLeft: 1 });
    const freed = addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Flo", email: "flo@x.test", status: "NOT_GOING" } });
    for (let n = 0; n < 5; n += 1) await settled();
    release();
    await Promise.all([taken, freed]);
    // The second check read Cal only after the first had its answer and acted on it. Each add also reads the event once
    // more for the guest's confirmation (task E-15b), after its check: Flo's first, then the second check and its own.
    expect(reads).toEqual(["read 0", "answer 0", "read 1", "answer 1", "read 1", "answer 1", "read 1", "answer 1"]);
    // Nothing changed since: the spot is still the same open spot, and the admins heard about it once.
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Cy", email: "cy@x.test", status: "NOT_GOING" } });
    expect(alerts()).toHaveLength(1);
  });

  it("tells them about a second opening that comes while the first alert is still being sent", async () => {
    let deliver: (() => void) | undefined;
    send.mockImplementationOnce(() => new Promise((r) => { deliver = () => r({ sent: true }); }));
    current = stored({ spotsLeft: 1 });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Cy", email: "cy@x.test", status: "NOT_GOING" } });
    expect(alerts()).toHaveLength(1);
    const first = runOutbox(db, { production: true });
    await vi.waitFor(() => expect(deliver).toBeDefined());
    // While that email is on its way, Flo takes the spot and then gives it back.
    current = stored({ spotsLeft: 0 });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Flo", email: "flo@x.test", status: "GOING" } });
    current = stored({ spotsLeft: 1 });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Flo", email: "flo@x.test", status: "NOT_GOING" } });
    deliver!();
    await first;
    expect(alerts()).toHaveLength(2);
  });

  it("says nothing while the event is full, or when nobody waits", async () => {
    current = stored({ spotsLeft: 0 });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Cy", email: "cy@x.test", status: "MAYBE" } });
    db.prepare("delete from event_waitlist").run();
    current = stored({ spotsLeft: 3 });
    await addAdminRsvp(ctx(), { uid: "e1", rsvp: { name: "Cy", email: "cy@x.test", status: "NOT_GOING" } });
    expect(alerts()).toHaveLength(0);
  });

  it("counts who is waiting on the admin list", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      return Response.json({ status: "success", data: url.searchParams.get("period") === "upcoming" ? [current] : [] });
    }));
    const list = await adminEvents(ctx(), { tab: "upcoming" });
    expect(list.events[0].waiting).toBe(2);
  });
  it("says nothing once people RSVP elsewhere: nobody can be added from our waitlist", async () => {
    setOutsideRsvp(db, "e1", { place: "luma", url: "https://luma.com/abc", lumaId: null });
    current = stored({ spotsLeft: 1 });
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: input({ capacity: 12 }) });
    expect(alerts()).toHaveLength(0);
  });
});
