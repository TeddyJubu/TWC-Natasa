import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { runOutbox } from "@/server/outbox";
import { adminEvent, adminEvents, clearCalCache, saveAdminEvent, type RawEvent } from "./cal.server";
import { EVENT_CHANGED } from "./types";

// Audit A-03: a save replaced the whole event, so a field that wasn't sent was erased and one sent from an older copy
// was put back. A change is now laid over the stored event, and names the version it was loaded at.

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/server/email", async (original) => ({ ...(await original<typeof import("@/server/email")>()), sendEmail: send }));

const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const COVER = "https://images.example/supper.jpg";
const stored = (): RawEvent => ({
  uid: "e1", slug: "supper", title: "Supper club", description: "Bring a dish", category: "Supper", coverImageUrl: COVER, startTime: future(2), endTime: future(2.1),
  timeZone: "America/New_York", location: "The loft", capacity: 10, status: "SCHEDULED", host: { name: "Host", username: "twc" },
  goingCount: 1, maybeCount: 0, spotsLeft: 9, attendees: [], hidden: false, showAttendees: false,
});
const RSVPS = [{ uid: "r1", name: "Ana Diaz", email: "ana@x.test", status: "GOING", plusOnes: 0, note: null, updatedAt: "" }];
const ADMIN = "00000000-0000-4000-8000-0000000000ad";

let db: DB;
/** The event as the fake Cal has it, every body it was sent, and what it answers a write with. */
let current: RawEvent;
let patches: Record<string, unknown>[];
let patchStatus: number;
/** When set, Cal holds a PATCH until it resolves. */
let patchGate: Promise<void> | null;
const ctx = () => ({ db, actor: { id: ADMIN, email: "a@x.test" } });
const row = () => db.prepare("select version, members_only from event_settings where event_uid = 'e1'").get();
// The event mails are outbox rows (task E-15a): one run of its worker sends them, through the mocked sendEmail.
const settled = () => runOutbox(db);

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
  current = stored();
  patches = [];
  patchStatus = 200;
  patchGate = null;
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const ok = (data: unknown) => Response.json({ status: "success", data });
    if (url.pathname.endsWith("/rsvps")) return ok(RSVPS);
    if (url.searchParams.has("period")) return ok(url.searchParams.get("period") === "upcoming" ? [current] : []);
    if (url.pathname.endsWith("/missing")) return new Response("{}", { status: 404 });
    if (init?.method === "PATCH") {
      if (patchGate) await patchGate;
      if (patchStatus !== 200) return new Response("down", { status: patchStatus });
      patches.push(body);
      current = { ...current, ...body };
    }
    if (init?.method === "POST") {
      patches.push(body);
      current = { ...stored(), description: null, category: null, coverImageUrl: null, location: null, capacity: null, ...body, uid: "fresh", slug: "fresh" };
    }
    return ok(current);
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); clearCalCache(); });

describe("a change is laid over the stored event", () => {
  it("leaves every field that wasn't sent as it is, and emails nobody about a place that didn't move", async () => {
    // The audit's reproduction: a rename that carries a title, the times, the zone and who can see it, as a model sent it.
    const rename = { title: "Supper club, renamed", startTime: current.startTime, endTime: current.endTime, timeZone: "America/New_York", visibility: "public" };
    const saved = await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: rename });
    await settled();
    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({
      title: "Supper club, renamed", slug: "supper", description: "Bring a dish", category: "Supper", coverImageUrl: COVER,
      location: "The loft", capacity: 10, showAttendees: false, hidden: false,
    });
    expect(saved).toMatchObject({ title: "Supper club, renamed", description: "Bring a dish", location: "The loft", capacity: 10, coverImageUrl: COVER, notified: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it("changes one field when one is sent, and still sends Cal the whole record", async () => {
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { capacity: 12 } });
    expect(patches[0]).toEqual({
      title: "Supper club", slug: "supper", description: "Bring a dish", category: "Supper", coverImageUrl: COVER, startTime: current.startTime, endTime: current.endTime,
      timeZone: "America/New_York", location: "The loft", capacity: 12, showAttendees: false, hidden: false,
    });
    const published = await saveAdminEvent(ctx(), { uid: "e1", version: 1, event: { visibility: "members" } });
    expect(published).toMatchObject({ visibility: "members", capacity: 12, title: "Supper club", version: 2 });
    expect(patches[1]).toMatchObject({ hidden: true, capacity: 12, description: "Bring a dish", location: "The loft" });
    expect(row()).toEqual({ version: 2, members_only: 1 });
  });

  it("is laid over the event as Cal has it now, not as the page had it", async () => {
    current = { ...current, location: "The garden" };
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { title: "Supper in the garden" } });
    expect(patches[0]).toMatchObject({ title: "Supper in the garden", location: "The garden" });
  });

  it("clears a field only when it is sent empty: null clears, left out or undefined keeps", async () => {
    const saved = await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { description: null, capacity: null, category: undefined, coverImageUrl: "" } });
    expect(patches[0]).toMatchObject({ description: null, capacity: null, coverImageUrl: null, category: "Supper", location: "The loft" });
    expect(saved).toMatchObject({ description: null, capacity: null, category: "Supper" });
  });

  it("still checks the whole event, and takes no version for a change that is refused", async () => {
    await expect(saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { endTime: future(1) } })).rejects.toThrow(/end must be after the start/i);
    await expect(saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { title: "" } })).rejects.toThrow(/title/i);
    await expect(saveAdminEvent(ctx(), { uid: "missing", version: 0, event: { title: "Nothing" } })).rejects.toMatchObject({ status: 404 });
    expect(patches).toEqual([]);
    expect(db.prepare("select count(*) as n from event_settings").get()).toEqual({ n: 0 });
  });

  it("a new event still needs every required field, and starts at version 0", async () => {
    await expect(saveAdminEvent(ctx(), { event: { title: "Brunch" } })).rejects.toThrow(/start|who can see it/i);
    expect(patches).toEqual([]);
    const made = await saveAdminEvent(ctx(), { event: { title: "Brunch", startTime: future(5), endTime: future(5.1), timeZone: "America/New_York", visibility: "link" } });
    expect(made).toMatchObject({ uid: "fresh", version: 0 });
    // Titled like one of the site's own pages with no web address of its own: refused before Cal makes a draft there.
    const host = { title: "Host", startTime: future(5), endTime: future(5.1), timeZone: "America/New_York", visibility: "draft" };
    await expect(saveAdminEvent(ctx(), { event: host })).rejects.toThrow(/site already has a page/);
    expect(patches).toHaveLength(1);
    expect((await saveAdminEvent(ctx(), { event: { ...host, slug: "open-house" } })).uid).toBe("fresh");
    expect(await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { title: "Host" } })).toMatchObject({ title: "Host" });
    expect(patches[0]).toMatchObject({ title: "Brunch", description: null, location: null, capacity: null, hidden: true });
  });
});

describe("an event hidden by a save Cal refuses", () => {
  it.each([["draft", ["expired", "expired"]], ["members", ["expired", "open"]]])("closes its payment pages with it: made %s", async (visibility, left) => {
    const ticket = db.prepare("insert into event_tickets (id, purpose, subject, event_uid, email, name, kind, cents, status, created_at, expires_at) values (?, 'ticket', 'e1', 'e1', ?, 'X', ?, 3000, 'open', 1, ?)");
    ticket.run("ticket-guest-00001", "g@x.test", "guest", Date.now() + 600_000);
    ticket.run("ticket-member-0001", "m@x.test", "member", Date.now() + 600_000);
    patchStatus = 400;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { visibility } })).rejects.toThrow();
    quiet.mockRestore();
    expect(db.prepare("select status from event_tickets order by id").all().map((r) => (r as { status: string }).status)).toEqual(left);
  });
});

describe("a change names the version it was loaded at", () => {
  const whole = (e: RawEvent, over: object) => ({
    title: e.title, slug: e.slug, description: e.description, category: e.category, coverImageUrl: e.coverImageUrl, startTime: e.startTime, endTime: e.endTime,
    timeZone: e.timeZone, location: e.location, capacity: e.capacity, visibility: "public", showAttendees: false, ...over,
  });

  it("two tabs: the second save from the older copy is refused, and nothing of it reaches Cal, the database or a guest", async () => {
    const [first, second] = [await adminEvent(ctx(), { uid: "e1" }), await adminEvent(ctx(), { uid: "e1" })];
    expect([first.version, second.version]).toEqual([0, 0]);
    const saved = await saveAdminEvent(ctx(), { uid: "e1", version: first.version, event: whole(first, { title: "Supper club, first tab" }) });
    expect(saved.version).toBe(1);
    // The other tab still holds the old title; it moves the place and closes the event to members.
    const stale = saveAdminEvent(ctx(), { uid: "e1", version: second.version, event: whole(second, { location: "Somewhere else", visibility: "members" }) });
    await expect(stale).rejects.toMatchObject({ status: 409, code: "EVENT_CHANGED", message: EVENT_CHANGED });
    await settled();
    expect(patches).toHaveLength(1);
    expect(current).toMatchObject({ title: "Supper club, first tab", location: "The loft" });
    expect(row()).toEqual({ version: 1, members_only: 0 });
    expect(send).not.toHaveBeenCalled();
    // Loaded again, the same change goes through, over the first tab's title.
    const again = await adminEvent(ctx(), { uid: "e1" });
    expect(again).toMatchObject({ version: 1, title: "Supper club, first tab" });
    expect((await saveAdminEvent(ctx(), { uid: "e1", version: again.version, event: { location: "Somewhere else" } })).version).toBe(2);
    expect(current).toMatchObject({ title: "Supper club, first tab", location: "Somewhere else" });
  });

  it("two saves from the same copy at the same moment: one goes through", async () => {
    const results = await Promise.allSettled([
      saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { title: "One" } }),
      saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { title: "Two" } }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { status: 409 } });
    expect(patches).toHaveLength(1);
    expect(row()).toMatchObject({ version: 1 });
  });

  it.each([["none", undefined], ["a later one", 5], ["text", "0"], ["a fraction", 0.5], ["null", null]])("refuses a change that names %s", async (_name, version) => {
    await expect(saveAdminEvent(ctx(), { uid: "e1", version, event: { title: "Renamed" } })).rejects.toMatchObject({ status: 409, message: EVENT_CHANGED });
    expect(patches).toEqual([]);
    expect(current.title).toBe("Supper club");
    // A refused change writes nothing of its own either.
    expect(db.prepare("select count(*) as n from event_settings").get()).toEqual({ n: 0 });
  });

  it.each([["text", "rename it"], ["a list", ["title"]], ["null", null], ["nothing", undefined]])("refuses a change whose fields are %s, before Cal is asked or a version taken", async (_name, event) => {
    await expect(saveAdminEvent(ctx(), { uid: "e1", version: 0, event })).rejects.toMatchObject({ status: 400 });
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(db.prepare("select count(*) as n from event_settings").get()).toEqual({ n: 0 });
  });

  it("a read of the event's page waits for a change that is on its way to Cal, so it never gets the new version with the old fields", async () => {
    let release = () => {};
    patchGate = new Promise<void>((resolve) => { release = resolve; });
    const saving = saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { title: "Renamed", slug: "renamed" } });
    await vi.waitFor(() => expect(row()).toMatchObject({ version: 1 }));
    const reading = adminEvent(ctx(), { uid: "e1" });
    await settled();
    release();
    expect(await reading).toMatchObject({ version: 1, title: "Renamed", slug: "renamed" });
    await saving;
    // A change that fails on the way lets the read through as well, with the fields that stand.
    patchStatus = 502;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(saveAdminEvent(ctx(), { uid: "e1", version: 1, event: { title: "Never lands" } })).rejects.toMatchObject({ status: 503 });
    expect(await adminEvent(ctx(), { uid: "e1" })).toMatchObject({ version: 2, title: "Renamed" });
  });

  it("the number only goes up: a save Cal refused keeps it, and the event read again can be saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    patchStatus = 502;
    await expect(saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { title: "Renamed" } })).rejects.toMatchObject({ status: 503 });
    patchStatus = 200;
    const read = await adminEvent(ctx(), { uid: "e1" });
    expect(read).toMatchObject({ version: 1, title: "Supper club" });
    await expect(saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { title: "Renamed" } })).rejects.toMatchObject({ status: 409 });
    expect((await saveAdminEvent(ctx(), { uid: "e1", version: read.version, event: { title: "Renamed" } })).version).toBe(2);
  });

  it("a save that was overtaken before it read the event back answers with what it wrote, under its own version", async () => {
    // Another admin, who loaded the event after this save's change reached Cal, saves hers before this save reads it back.
    const real = globalThis.fetch;
    let overtake = false;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (overtake && (init?.method ?? "GET") === "GET") {
        overtake = false;
        await saveAdminEvent(ctx(), { uid: "e1", version: 1, event: { description: "Hers", capacity: 40, location: "Her place", slug: "her-address" } });
      }
      const response = await real(input, init);
      if (init?.method === "PATCH" && patches.length === 1) overtake = true;
      return response;
    }));
    const mine = await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { description: "Mine", location: "My place" } });
    expect(mine).toMatchObject({ version: 1, description: "Mine", capacity: 10, location: "My place", slug: "supper" });
    expect(await adminEvent(ctx(), { uid: "e1" })).toMatchObject({ version: 2, description: "Hers", capacity: 40, location: "Her place", slug: "her-address" });
    // The guest is told where the event is now, with a link that opens: never this save's superseded place or address.
    await settled();
    expect(send).toHaveBeenCalled();
    for (const [mail] of send.mock.calls as [{ text: string }][]) {
      expect(mail.text).toContain("Where: Her place");
      expect(mail.text).toContain("https://club.test/events/her-address");
      expect(mail.text).not.toContain("Where: My place");
    }
  });

  it("an overtaken save answers with its own place and joining details, so its editor never takes the later ones for its own (E-9)", async () => {
    const real = globalThis.fetch;
    let overtake = false;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (overtake && (init?.method ?? "GET") === "GET") {
        overtake = false;
        await saveAdminEvent(ctx(), { uid: "e1", version: 1, event: { mode: "online", location: "", joinDetails: "https://zoom.us/j/222" } });
      }
      const response = await real(input, init);
      if (init?.method === "PATCH" && patches.length === 1) overtake = true;
      return response;
    }));
    const mine = await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { mode: "hybrid", location: "My place", joinDetails: "https://zoom.us/j/111" } });
    expect(mine).toMatchObject({ version: 1, mode: "hybrid", location: "My place", joinDetails: "https://zoom.us/j/111", placeKept: true });
    expect(await adminEvent(ctx(), { uid: "e1" })).toMatchObject({ version: 2, mode: "online", location: "Online", joinDetails: "https://zoom.us/j/222" });
  });

  describe("a save whose answer never comes (E-9)", () => {
    const place = () => db.prepare("select mode, join_details from event_settings where event_uid = 'e1'").get();
    const change = (joinDetails: string) => ({ mode: "online", location: "", joinDetails });
    beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });

    const inPerson = { mode: "in_person", location: "The loft" };
    const lostReply = () => {
      const real = globalThis.fetch;
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
        const response = await real(input, init);
        return init?.method === "PATCH" ? new Response("down", { status: 502 }) : response;
      }));
    };

    it("Cal didn't take it: the place kept before goes back, so the retry is still a change and still tells the guests", async () => {
      await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: inPerson });
      patchStatus = 502;
      await expect(saveAdminEvent(ctx(), { uid: "e1", version: 1, event: change("https://zoom.us/j/333") })).rejects.toMatchObject({ status: 503 });
      expect(place()).toEqual({ mode: "in_person", join_details: null });
      patchStatus = 200;
      expect((await saveAdminEvent(ctx(), { uid: "e1", version: 2, event: change("https://zoom.us/j/333") })).notified).toBe(1);
    });

    it("Cal took a stored event's move online but its answer was lost: Cal read again says so, and the save goes on, guests told", async () => {
      await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: inPerson });
      lostReply();
      const saved = await saveAdminEvent(ctx(), { uid: "e1", version: 1, event: change("https://zoom.us/j/333") });
      expect(saved).toMatchObject({ mode: "online", joinDetails: "https://zoom.us/j/333", notified: 1 });
      expect(current.location).toBe("Online");
      expect(place()).toEqual({ mode: "online", join_details: "https://zoom.us/j/333" });
    });

    it("Cal took a new time but its answer was lost: the guests are told of it", async () => {
      await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: inPerson });
      lostReply();
      const startTime = future(6), endTime = future(6.1);
      expect(await saveAdminEvent(ctx(), { uid: "e1", version: 1, event: { startTime, endTime } })).toMatchObject({ startTime, notified: 1 });
    });

    it("a save Cal took still answers when Cal can't be read again after it", async () => {
      const real = globalThis.fetch;
      let took = false;
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
        if (took && (init?.method ?? "GET") === "GET") return new Response("down", { status: 502 });
        if (init?.method === "PATCH") took = true;
        return real(input, init);
      }));
      expect(await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { title: "Supper club, again" } })).toMatchObject({ title: "Supper club, again" });
      expect(current.title).toBe("Supper club, again");
    });

    it("Cal took an older event's Online but its answer was lost: the save goes on, and the call's details are kept", async () => {
      current = { ...stored(), location: "https://zoom.us/j/111" };
      lostReply();
      expect(await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: change("https://zoom.us/j/222") })).toMatchObject({ joinDetails: "https://zoom.us/j/222" });
      expect(place()).toEqual({ mode: "online", join_details: "https://zoom.us/j/222" });
    });

    it("an older event whose save got no answer keeps the reading it had, with its link: a write that timed out may yet replace Cal's text", async () => {
      current = { ...stored(), location: "https://zoom.us/j/111" };
      patchStatus = 502;
      await expect(saveAdminEvent(ctx(), { uid: "e1", version: 0, event: change("https://zoom.us/j/222") })).rejects.toMatchObject({ status: 503 });
      expect(place()).toEqual({ mode: "online", join_details: "https://zoom.us/j/111" });
    });

    it("an older event's save Cal refused is read from Cal's text again: a meeting code there never becomes a venue", async () => {
      current = { ...stored(), location: "Teams meeting 261 334 221 81" };
      patchStatus = 400;
      await expect(saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { mode: "hybrid", location: "The loft", joinDetails: "https://zoom.us/j/1" } })).rejects.toMatchObject({ status: 400 });
      expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true);
      expect(place()).toEqual({ mode: null, join_details: null });
    });

    it("a place kept before goes back after any failure: its call's details were only ever here", async () => {
      expect((await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: change("https://zoom.us/j/333") })).placeKept).toBe(true);
      for (const status of [502, 400]) {
        patchStatus = status;
        await expect(saveAdminEvent(ctx(), { uid: "e1", version: status === 502 ? 1 : 2, event: change("https://zoom.us/j/444") })).rejects.toBeTruthy();
        expect(place()).toEqual({ mode: "online", join_details: "https://zoom.us/j/333" });
      }
    });
  });

  it("a new event Cal made without answering is found and given its place, so its call's details aren't lost", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      const response = await real(input, init);
      return init?.method === "POST" ? new Response("down", { status: 502 }) : response;
    }));
    current = { ...stored(), uid: "old" };
    const fresh = { title: "Call", startTime: future(5), endTime: future(5.1), timeZone: "America/New_York", visibility: "public", mode: "online", joinDetails: "Dial in 646-555-0100" };
    expect(await saveAdminEvent(ctx(), { event: fresh })).toMatchObject({ uid: "fresh" });
    expect(db.prepare("select kind, subject_id from audit_log where kind like 'event.%'").all()).toEqual([{ kind: "event.created", subject_id: "fresh" }]);
    expect(db.prepare("select mode, join_details from event_settings where event_uid = 'fresh'").get()).toEqual({ mode: "online", join_details: "Dial in 646-555-0100" });
  });

  it("a new event Cal made without answering keeps who it is for and its outside RSVP link", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      const response = await real(input, init);
      return init?.method === "POST" ? new Response("down", { status: 502 }) : response;
    }));
    current = { ...stored(), uid: "old" };
    const fresh = { title: "Call", startTime: future(5), endTime: future(5.1), timeZone: "America/New_York", visibility: "public", access: { kind: "members" }, rsvp: { place: "partiful", url: "https://partiful.com/e/abc" } };
    expect(await saveAdminEvent(ctx(), { event: fresh })).toMatchObject({ uid: "fresh" });
    expect(db.prepare("select access, rsvp_url from event_settings where event_uid = 'fresh'").get()).toEqual({ access: "members", rsvp_url: "https://partiful.com/e/abc" });
  });

  it("the admin's list and the event's page both carry it", async () => {
    expect((await adminEvents(ctx(), { tab: "upcoming" })).events[0].version).toBe(0);
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { title: "Renamed" } });
    expect((await adminEvents(ctx(), { tab: "upcoming" })).events[0]).toMatchObject({ version: 1, title: "Renamed" });
    expect((await adminEvent(ctx(), { uid: "e1" })).version).toBe(1);
  });
});

// SYE-71: every admin save of an event is one audit_log row, written with what is kept here after Cal's answer:
// the event's id and the names of the fields it changed, never the text.
describe("the admins' log", () => {
  const log = () => db.prepare("select actor_id, kind, subject_type, subject_id, detail from audit_log where kind like 'event.%' order by id").all() as
    { actor_id: string; kind: string; subject_type: string; subject_id: string; detail: string }[];
  const kinds = () => log().map((r) => [r.kind, JSON.parse(r.detail).fields]);

  it("names each save's kind and the fields it changed, by name only", async () => {
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { title: "Supper club, renamed", capacity: 12 } });
    await saveAdminEvent(ctx(), { uid: "e1", version: 1, event: { visibility: "draft" } });
    await saveAdminEvent(ctx(), { uid: "e1", version: 2, event: { visibility: "members" } });
    await saveAdminEvent(ctx(), { uid: "e1", version: 3, event: { visibility: "link" } });
    await saveAdminEvent(ctx(), { uid: "e1", version: 4, event: { visibility: "public" } });
    await saveAdminEvent(ctx(), { uid: "e1", version: 5, event: { access: { kind: "ticketed", memberPrice: "$10", guestPrice: "$20" } } });
    await saveAdminEvent(ctx(), { uid: "e1", version: 6, event: { access: { kind: "ticketed", memberPrice: "$12", guestPrice: "$20" }, title: "Supper" } });
    expect(kinds()).toEqual([
      ["event.updated", "capacity,title"],
      ["event.drafted", "visibility"],
      ["event.members_only", "visibility"],
      ["event.link_only", "visibility"],
      ["event.published", "visibility"],
      ["event.access_changed", "access"],
      ["event.updated", "access,title"],
    ]);
    for (const r of log()) {
      expect(r).toMatchObject({ actor_id: ADMIN, subject_type: "event", subject_id: "e1" });
      expect(r.detail).not.toMatch(/Supper|\$1|\$2/);
    }
  });

  it("an older event's place, read from Cal's text, is no change when the save leaves it as it was", async () => {
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { mode: "in_person", location: "The loft", title: "Supper" } });
    expect(kinds()).toEqual([["event.updated", "title"]]);
  });

  it("a new event is event.created under its new id, naming the fields it was given", async () => {
    await saveAdminEvent(ctx(), { event: { title: "Picnic", startTime: future(5), endTime: future(5.1), timeZone: "America/New_York", visibility: "draft", location: null, description: null, category: null, coverImageUrl: null, capacity: null, showAttendees: false } });
    expect(log()).toHaveLength(1);
    expect(log()[0]).toMatchObject({ kind: "event.created", subject_id: "fresh" });
    expect(JSON.parse(log()[0].detail).fields).toBe("endTime,showAttendees,startTime,timeZone,title,visibility");
  });

  it("a save Cal refused writes no row, and neither does one refused before Cal", async () => {
    patchStatus = 502;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { title: "Nope" } })).rejects.toMatchObject({ status: 503 });
    await expect(saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { title: "" } })).rejects.toThrow(/title/i);
    expect(log()).toEqual([]);
  });
});
