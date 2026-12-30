import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { coverVersion } from "@/server/covers";
import type { Ctx } from "@/server/context.server";
import { enqueueEmail } from "@/server/outbox";
import { openDb, type DB } from "@/server/db";
import {
  addAdminRsvp, adminEvent, eventsTomorrow, memberFeedEvents, publicFeedEvents, adminEvents, adminWaitlist, CalError, memberEventRsvp, memberGatherings, memberPassport, memberPlans, memberRsvps, rsvpRequest, guestLinkAgainRequest, guestRsvpRequest, setMemberRsvp, setMemberWaitlist, waitlistRequest, clearCalCache, coverSource, createBooking, filterListed, getPublicBooking, getPublicEvent, getSlots, listMemberEvents, listPublicEvents,
  businesses, manageBooking, publicGatherings, saveAdminEvent, sendRsvp, sitemapEvents, toAdminBooking, toCalError, toPublicEvent, toPublicEventType, type RawEvent,
  releaseTicketSeat, seatTicket, ticketEvent,
} from "./cal.server";
import { eventAccess, setAccess, setDraft, setMembersOnly, setOutsideRsvp, setPlace } from "./event-settings.server";
import { createAutomation, saveAutomation, setAutomationStatus } from "@/features/automations/automations.server";
import { startRuns } from "@/features/automations/engine.server";
import { passportLine } from "@/features/events/passport";
import { checkEvent, formatCents, outsideLink, priceCents, type OutsideRsvp } from "./types";

/** A visitor, on an empty database. */
const plain: Ctx = { db: openDb(":memory:"), actor: null };

const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const event = (uid: string, over: Partial<RawEvent> = {}): RawEvent => ({
  uid, slug: uid, title: `Event ${uid}`, description: null, category: null, coverImageUrl: null, startTime: future(2), endTime: future(3),
  timeZone: "America/New_York", location: null, capacity: null, status: "SCHEDULED", host: { name: "Host", username: "twc" },
  goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [], ...over,
});

type Call = { url: URL; method: string; body: unknown; headers: Headers };
let calls: Call[] = [];
let answer: (call: Call) => Response;
const ok = (data: unknown) => Response.json({ status: "success", data });

beforeEach(() => {
  calls = [];
  vi.stubEnv("CAL_API_KEY", "secret-test-key");
  vi.stubEnv("CAL_API_URL", "http://cal.test");
  vi.stubEnv("CAL_WEB_URL", "https://cal.example");
  vi.stubEnv("CAL_WEB_PRIVATE_URL", "http://cal-web.test");
  clearCalCache();
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
    const call = { url: new URL(String(input)), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: new Headers(init?.headers) };
    calls.push(call);
    return answer(call);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  clearCalCache();
});
const eventsApi = (events: RawEvent[]) => (c: Call) => {
  if (c.url.pathname.endsWith("/me")) return ok({ username: "twc", name: "TWC" });
  const one = /\/community-events\/([^/]+)$/.exec(c.url.pathname);
  if (one) {
    const found = events.find((e) => e.uid === decodeURIComponent(one[1]));
    return found ? ok(found) : Response.json({ status: "error", error: { message: "Not found" } }, { status: 404 });
  }
  return ok(c.url.searchParams.get("period") === "upcoming" ? events : []);
};

describe("the Cal configuration", () => {
  it("reads an empty CAL_ACCOUNTS as no accounts rather than refusing the configuration", () => {
    vi.stubEnv("CAL_ACCOUNTS", "");
    expect(businesses()).toEqual([]);
  });
});

describe("members-only events (0023)", () => {
  const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
  const [ADMIN, BEA, PIA, DEE] = ["a2", "b2", "c2", "d2"].map(id);
  let db: DB;
  const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
  const COVER = "https://images.example/inner.jpg";
  // `inner` is hidden in Cal as saved; `leaky` is members-only here although someone cleared "hidden" inside Cal.
  const inner = event("inner", { hidden: true, category: "Inner", coverImageUrl: COVER, capacity: 1, spotsLeft: 0, goingCount: 1 });
  const leaky = event("leaky", { hidden: false, category: "Leaky" });
  const shown = event("shown", { category: "Supper" });
  const link = event("link", { hidden: true });
  const outsiders = (): [string, Ctx][] => [["a visitor", as(null)], ["a pending account", as(PIA)], ["a declined account", as(DEE)]];
  const insiders = (): [string, Ctx][] => [["a member", as(BEA)], ["an admin", as(ADMIN)]];

  beforeEach(() => {
    vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-cal-inner-")));
    db = openDb(":memory:");
    const now = new Date().toISOString();
    for (const who of [ADMIN, BEA, PIA, DEE]) {
      db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(who, `${who}@x.test`, now, now);
    }
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
    db.prepare("update profiles set status = 'approved' where id = ?").run(BEA);
    db.prepare("update profiles set status = 'declined' where id = ?").run(DEE);
    for (const uid of ["inner", "leaky"]) setMembersOnly(db, uid, true);
    answer = eventsApi([shown, link, inner, leaky]);
  });

  it("no public read carries one, for anyone, even with hidden cleared in Cal", async () => {
    const list = await listPublicEvents(db, { tab: "all" });
    expect(list.events.map((e) => e.uid)).toEqual(["shown"]);
    expect(list.total).toBe(1);
    expect(list.categories).toEqual(["Supper"]);
    expect(JSON.stringify(list)).not.toContain("membersOnly");
    expect((await listPublicEvents(db, { tab: "all", q: "leaky" })).events).toEqual([]);
    expect((await sitemapEvents(db)).map((e) => e.slug)).toEqual(["shown"]);
    expect((await publicGatherings(db, new Date().toISOString())).map((g) => g.id)).toEqual(["shown"]);
  });

  it("its page and cover answer an outsider exactly like an unknown event", async () => {
    const unknown = await getPublicEvent(as(null), "nope").catch((e: Error) => e);
    for (const [who, c] of outsiders()) {
      for (const uid of ["inner", "leaky"]) {
        const refused = await getPublicEvent(c, uid).catch((e: Error) => e);
        expect(refused, who).toMatchObject({ message: (unknown as Error).message, status: 404 });
      }
      expect(await coverSource(c, "inner"), who).toBeNull();
    }
  });

  it("a member or admin opens it, out of search, with a cover no cache may keep", async () => {
    for (const [who, c] of insiders()) {
      expect(await getPublicEvent(c, "inner"), who).toMatchObject({ uid: "inner", unlisted: true, membersOnly: true });
      expect(await coverSource(c, "inner"), who).toEqual({ url: COVER, unlisted: true, membersOnly: true });
    }
    expect(await getPublicEvent(as(BEA), "link")).toMatchObject({ unlisted: true, membersOnly: false });
  });

  it("members' lists add it; link-only events stay out of them", async () => {
    for (const [who, c] of insiders()) {
      expect((await listMemberEvents(c, { tab: "all" })).events.map((e) => e.uid).sort(), who).toEqual(["inner", "leaky", "shown"]);
      // It says which are theirs alone, for the tag on /calendar's card; a public list has nothing to say it of.
      expect((await listMemberEvents(c, { tab: "all" })).events.filter((e) => e.membersOnly).map((e) => e.uid).sort(), who).toEqual(["inner", "leaky"]);
      expect((await memberGatherings(c)).map((g) => g.id).sort(), who).toEqual(["inner", "leaky", "shown"]);
    }
    for (const [who, c] of outsiders()) await expect(listMemberEvents(c, {}), who).rejects.toThrow(/sign in|members only/i);
  });

  it("what comes after a month is within the viewer's reach: a members-only event only for members and admins", async () => {
    const at = (day: string) => ({ startTime: `${day}T23:00:00.000Z`, endTime: `${day}T23:30:00.000Z` });
    answer = eventsApi([event("shown", at("2027-05-12")), event("inner", { hidden: true, ...at("2027-07-14") }), event("link", { hidden: true, ...at("2027-08-02") })]);
    clearCalCache();
    const next = { tab: "all" as const, take: 1 };
    expect((await listPublicEvents(db, { ...next, after: "2027-04" })).events.map((e) => e.uid)).toEqual(["shown"]);
    expect((await listPublicEvents(db, { ...next, after: "2027-05" })).events).toEqual([]);
    for (const [who, c] of insiders()) {
      expect((await listMemberEvents(c, { ...next, after: "2027-05" })).events.map((e) => e.uid), who).toEqual(["inner"]);
      expect((await listMemberEvents(c, { ...next, after: "2027-07" })).events, who).toEqual([]); // a link-only event is on no list
    }
  });

  it("a withdrawn approval closes it on the next read", async () => {
    expect((await getPublicEvent(as(BEA), "inner")).uid).toBe("inner");
    db.prepare("update profiles set status = 'declined' where id = ?").run(BEA);
    await expect(getPublicEvent(as(BEA), "inner")).rejects.toMatchObject({ status: 404 });
    expect(await coverSource(as(BEA), "inner")).toBeNull();
    await expect(listMemberEvents(as(BEA), {})).rejects.toThrow(/members only/i);
  });

  it("the visitors' RSVP and waitlist posts are refused before Cal hears of them", async () => {
    const post = (path: string, body: unknown) => {
      const text = JSON.stringify(body);
      return new Request(`http://app.test/api/gatherings/inner/${path}`, {
        method: "POST", body: text, headers: { "content-type": "application/json", "content-length": String(text.length), "cf-connecting-ip": "198.51.100.231" },
      });
    };
    expect((await rsvpRequest(post("rsvp", { name: "Guest", email: "g@x.test", status: "GOING" }), "inner", db)).status).toBe(404);
    expect((await waitlistRequest(db, post("waitlist", { name: "Guest", email: "g@x.test" }), "inner")).status).toBe(404);
    // A bad form is refused the same way for any address, so it can't be used to ask which ones exist.
    expect((await rsvpRequest(post("rsvp", {}), "inner", db)).status).toBe((await rsvpRequest(post("rsvp", {}), "nope", db)).status);
    expect(calls).toEqual([]);
    expect(db.prepare("select count(*) as n from event_waitlist").get()).toEqual({ n: 0 });
  });

  it("going back to public reopens it; setting it twice changes nothing", async () => {
    setMembersOnly(db, "leaky", true);
    setMembersOnly(db, "leaky", false);
    expect((await listPublicEvents(db, { tab: "all" })).events.map((e) => e.uid).sort()).toEqual(["leaky", "shown"]);
  });

  describe("saving who can see it", () => {
    const body = (visibility: string) => ({
      title: "Inner circle", ...at, timeZone: "America/New_York", visibility, showAttendees: false,
    });
    const marked = (uid: string) => ({ ...(db.prepare("select members_only from event_settings where event_uid = ?").get(uid) ?? { members_only: 0 }) });
    let hiddenInCal: boolean | undefined;
    // One time for the saves and for what Cal answers, so a save is never read as a move: a move would email.
    let at = { startTime: future(2), endTime: future(3) };
    let patchStatus = 200;
    beforeEach(() => {
      at = { startTime: future(2), endTime: future(3) };
      hiddenInCal = undefined;
      patchStatus = 200;
      answer = (c) => {
        if (c.method === "PATCH" && patchStatus !== 200) return new Response("down", { status: patchStatus });
        if (c.method !== "GET") hiddenInCal = (c.body as { hidden?: boolean }).hidden;
        const uid = /community-events\/([\w-]+)/.exec(c.url.pathname)?.[1] ?? "fresh";
        return ok(event(uid, { ...at, hidden: hiddenInCal ?? uid !== "shown" }));
      };
    });

    it.each([["link", true, 0], ["members", true, 1], ["public", false, 0]] as const)("a new %s event", async (visibility, hidden, members_only) => {
      const saved = await saveAdminEvent(as(ADMIN), { event: body(visibility) });
      expect(saved.visibility).toBe(visibility);
      expect(hiddenInCal).toBe(hidden);
      expect(marked("fresh")).toEqual({ members_only });
      expect(calls.every((c) => !c.body || !("visibility" in (c.body as object)))).toBe(true);
    });
    it("closes here first when an event becomes members-only, even if Cal then fails", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      patchStatus = 502;
      await expect(saveAdminEvent(as(ADMIN), { uid: "shown", version: 0, event: body("members") })).rejects.toMatchObject({ status: 503 });
      expect(marked("shown")).toEqual({ members_only: 1 });
    });
    it("stays members-only when Cal fails on the way to public", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      patchStatus = 502;
      await expect(saveAdminEvent(as(ADMIN), { uid: "inner", version: 0, event: body("public") })).rejects.toMatchObject({ status: 503 });
      expect(marked("inner")).toEqual({ members_only: 1 });
    });
    it("opens it once Cal has it public", async () => {
      expect((await saveAdminEvent(as(ADMIN), { uid: "inner", version: 0, event: body("public") })).visibility).toBe("public");
      expect(marked("inner")).toEqual({ members_only: 0 });
    });
    it("a new event needs one of the three", async () => {
      await expect(saveAdminEvent(as(ADMIN), { event: { ...body("public"), visibility: undefined, hidden: false } })).rejects.toThrow(/who can see it/i);
      expect(calls).toEqual([]);
    });
    it("a change that leaves it out keeps it, so an old form can't open an internal event that way", async () => {
      const saved = await saveAdminEvent(as(ADMIN), { uid: "inner", version: 0, event: { ...body("public"), visibility: undefined, hidden: false } });
      expect(saved.visibility).toBe("members");
      expect(hiddenInCal).toBe(true);
      expect(marked("inner")).toEqual({ members_only: 1 });
    });
    it("refuses members-only on another connected business", async () => {
      vi.stubEnv("CAL_ACCOUNTS", JSON.stringify({ Club: { apiKey: "k1", apiUrl: "http://cal.test" }, Shop: { apiKey: "k2", apiUrl: "http://cal.test" } }));
      vi.stubEnv("CAL_DEFAULT_ACCOUNT", "Club");
      await expect(saveAdminEvent(as(ADMIN), { business: "Shop", event: body("members") })).rejects.toThrow(/club.s own calendar/i);
      expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
    });
    it("tells the admin which it is", async () => {
      answer = eventsApi([shown, link, inner, leaky]);
      const rows = (await adminEvents(as(ADMIN), {})).events;
      expect(Object.fromEntries(rows.map((e) => [e.uid, e.visibility]))).toEqual({ shown: "public", link: "link", inner: "members", leaky: "members" });
    });
  });
});

describe("draft events (audit A-39, 0034)", () => {
  const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
  const [ADMIN, BEA, PIA] = ["a3", "b3", "c3"].map(id);
  let db: DB;
  const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
  const COVER = "https://images.example/draft.jpg";
  // `draft` is hidden in Cal as saved; `bare` is a draft here although someone cleared "hidden" inside Cal.
  const draft = event("draft", { hidden: true, category: "Draft", coverImageUrl: COVER, capacity: 1, spotsLeft: 0, goingCount: 1 });
  const bare = event("bare", { hidden: false, category: "Bare" });
  const shown = event("shown", { category: "Supper" });
  const link = event("link", { hidden: true, coverImageUrl: COVER });
  const nonAdmins = (): [string, Ctx][] => [["a visitor", as(null)], ["a pending account", as(PIA)], ["a member", as(BEA)]];
  let hiddenInCal: boolean | undefined;
  const written = new Set<string>();

  beforeEach(() => {
    vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-cal-draft-")));
    written.clear();
    db = openDb(":memory:");
    const now = new Date().toISOString();
    for (const who of [ADMIN, BEA, PIA]) {
      db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(who, `${who}@x.test`, now, now);
    }
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
    db.prepare("update profiles set status = 'approved' where id = ?").run(BEA);
    for (const uid of ["draft", "bare"]) setDraft(db, uid, true);
    hiddenInCal = undefined;
    const api = eventsApi([shown, link, draft, bare]);
    answer = (c) => {
      const uid = /community-events\/([\w-]+)/.exec(c.url.pathname)?.[1] ?? "fresh";
      // Cal as written: a read of an event this test saved gives back what was saved.
      if (c.method === "GET" && (hiddenInCal === undefined || !written.has(uid))) return api(c);
      if (c.method !== "GET") {
        hiddenInCal = (c.body as { hidden?: boolean }).hidden;
        written.add(uid);
      }
      return ok(event(uid, { hidden: hiddenInCal }));
    };
  });

  it("only an admin opens one, by slug or uid; to anyone else its page and cover are an unknown event's", async () => {
    const unknown = await getPublicEvent(as(null), "nope").catch((e: Error) => e);
    for (const [who, c] of nonAdmins()) {
      for (const uid of ["draft", "bare"]) {
        const refused = await getPublicEvent(c, uid).catch((e: Error) => e);
        expect(refused, `${who}: ${uid}`).toMatchObject({ message: (unknown as Error).message, status: 404 });
      }
      expect(await coverSource(c, "draft"), who).toBeNull();
      // A link-only event is still open to anyone with its link.
      expect((await getPublicEvent(c, "link")).uid, who).toBe("link");
    }
    expect(await getPublicEvent(as(ADMIN), "draft")).toMatchObject({ uid: "draft", unlisted: true, draft: true });
    expect(await coverSource(as(ADMIN), "draft")).toMatchObject({ url: COVER, unlisted: true, draft: true });
    expect(await getPublicEvent(as(ADMIN), "link")).not.toHaveProperty("draft");
  });

  it("is on no list, for anyone, even with hidden cleared in Cal", async () => {
    expect((await listPublicEvents(db, { tab: "all" })).events.map((e) => e.uid)).toEqual(["shown"]);
    expect((await listPublicEvents(db, { tab: "all", q: "bare" })).events).toEqual([]);
    expect((await sitemapEvents(db)).map((e) => e.slug)).toEqual(["shown"]);
    expect((await publicGatherings(db, new Date().toISOString())).map((g) => g.id)).toEqual(["shown"]);
    for (const c of [as(BEA), as(ADMIN)]) {
      expect((await listMemberEvents(c, { tab: "all" })).events.map((e) => e.uid)).toEqual(["shown"]);
      expect((await memberGatherings(c)).map((g) => g.id)).toEqual(["shown"]);
      expect((await memberFeedEvents(c)).map((e) => e.uid)).toEqual(["shown"]);
    }
  });

  it("takes no RSVP or waitlist place from a visitor or a member", async () => {
    const post = (path: string, body: unknown) => {
      const text = JSON.stringify(body);
      return new Request(`http://app.test/api/gatherings/draft/${path}`, {
        method: "POST", body: text, headers: { "content-type": "application/json", "content-length": String(text.length), "cf-connecting-ip": "198.51.100.232" },
      });
    };
    expect((await rsvpRequest(post("rsvp", { name: "Guest", email: "g@x.test", status: "GOING" }), "draft", db)).status).toBe(404);
    expect((await waitlistRequest(db, post("waitlist", { name: "Guest", email: "g@x.test" }), "draft")).status).toBe(404);
    await expect(setMemberRsvp(as(BEA), { eventId: "draft", status: "GOING" })).rejects.toMatchObject({ status: 404 });
    await expect(setMemberWaitlist(as(BEA), { eventId: "draft", on: true })).rejects.toMatchObject({ status: 404 });
    await expect(memberEventRsvp(as(BEA), { eventId: "draft" })).rejects.toMatchObject({ status: 404 });
    expect(calls.filter((c) => c.url.pathname.includes("/draft"))).toEqual([]);
    expect(db.prepare("select count(*) as n from event_waitlist").get()).toEqual({ n: 0 });
  });

  it("a new event saved as a draft is hidden in Cal and marked here; publishing opens it", async () => {
    const body = (visibility: string) => ({ title: "Supper", startTime: future(2), endTime: future(3), timeZone: "America/New_York", visibility, showAttendees: false });
    const row = (uid: string) => db.prepare("select draft, members_only from event_settings where event_uid = ?").get(uid);
    const saved = await saveAdminEvent(as(ADMIN), { event: body("draft") });
    expect(saved.visibility).toBe("draft");
    expect(hiddenInCal).toBe(true);
    expect(row("fresh")).toEqual({ draft: 1, members_only: 0 });
    expect((await saveAdminEvent(as(ADMIN), { uid: "draft", version: 0, event: body("public") })).visibility).toBe("public");
    expect(hiddenInCal).toBe(false);
    expect(row("draft")).toMatchObject({ draft: 0 });
    expect((await adminEvent(as(ADMIN), { uid: "bare" })).visibility).toBe("draft");
  });

  it("closes here first when an event becomes a draft, even if Cal then fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    answer = (c) => (c.method === "PATCH" ? new Response("down", { status: 502 }) : eventsApi([shown, link, draft, bare])(c));
    const body = { title: "Supper", startTime: future(2), endTime: future(3), timeZone: "America/New_York", visibility: "draft", showAttendees: false };
    await expect(saveAdminEvent(as(ADMIN), { uid: "shown", version: 0, event: body })).rejects.toMatchObject({ status: 503 });
    await expect(getPublicEvent(as(null), "shown")).rejects.toMatchObject({ status: 404 });
  });

  it("stays a draft when publishing fails in Cal", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    answer = (c) => (c.method === "PATCH" ? new Response("down", { status: 502 }) : eventsApi([shown, link, draft, bare])(c));
    const body = { title: "Supper", startTime: future(2), endTime: future(3), timeZone: "America/New_York", visibility: "public", showAttendees: false };
    await expect(saveAdminEvent(as(ADMIN), { uid: "draft", version: 0, event: body })).rejects.toMatchObject({ status: 503 });
    await expect(getPublicEvent(as(null), "draft")).rejects.toMatchObject({ status: 404 });
  });

  it("a create Cal refuses outright changes no event already there", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const start = future(4);
    const twin = event("twin", { title: "Supper", startTime: start });
    answer = (c) => (c.method === "POST" ? Response.json({ status: "error", error: { message: "slug taken" } }, { status: 400 }) : eventsApi([shown, twin])(c));
    const body = { title: "Supper", startTime: start, endTime: future(5), timeZone: "America/New_York", visibility: "draft", showAttendees: false };
    await expect(saveAdminEvent(as(ADMIN), { event: body })).rejects.toMatchObject({ status: 400 });
    expect((await getPublicEvent(as(null), "twin")).uid).toBe("twin");
  });

  it("a draft Cal made though its answer never came is taken up as the one just made, and marked as it was asked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const start = future(4);
    // Cal made it (hidden, as asked) and then the answer was lost. An event already there under the same title and start
    // (never saved here), and another hidden one with the same title, stay as they were.
    const lost = event("lost", { title: "Supper", startTime: start, hidden: true });
    const twin = event("twin", { title: "Supper", startTime: start });
    const other = event("other", { title: "Supper", startTime: future(5), hidden: true });
    let posted = false;
    answer = (c) => {
      if (c.method === "POST") { posted = true; return new Response("gone", { status: 502 }); }
      return eventsApi(posted ? [shown, link, draft, bare, twin, lost, other] : [shown, link, draft, bare, twin, other])(c);
    };
    const body = { title: "Supper", startTime: start, endTime: future(5), timeZone: "America/New_York", visibility: "draft", showAttendees: false };
    await expect(saveAdminEvent(as(ADMIN), { event: body })).resolves.toMatchObject({ uid: "lost" });
    for (const [, c] of nonAdmins()) await expect(getPublicEvent(c, "lost")).rejects.toMatchObject({ status: 404 });
    expect((await getPublicEvent(as(null), "twin")).uid).toBe("twin");
    expect((await getPublicEvent(as(null), "other")).uid).toBe("other");
    expect((await getPublicEvent(as(null), "link")).uid).toBe("link");
  });
});

describe("toAdminBooking", () => {
  it("shows a guest once, under guests, not again as an attendee", () => {
    const row = toAdminBooking({
      uid: "b", start: future(1), end: future(2), status: "accepted", guests: ["Guest@Example.com"],
      attendees: [{ name: "Ana", email: "ana@example.com" }, { name: "guest@example.com", email: "guest@example.com" }],
    });
    expect(row.attendees.map((a) => a.name)).toEqual(["Ana"]);
    expect(row.guests).toEqual(["Guest@Example.com"]);
  });
});

describe("toCalError", () => {
  it.each([
    [`Cal API 409: {"message":"RSVP exists"}`, 409, "RSVP_EXISTS"],
    [`Cal API 409: {"message":"Event is full"}`, 409, "EVENT_FULL"],
    [`Cal API 409: {"message":"conflict"}`, 409, "SLOT_TAKEN"],
    [`Cal API 400: {"message":"no_available_users_found"}`, 400, "SLOT_TAKEN"],
    [`Cal API 400: {"message":"nope"}`, 400, "BAD_REQUEST"],
    [`Cal API 401: {}`, 403, "FORBIDDEN"],
    [`Cal API 403: {}`, 403, "FORBIDDEN"],
    [`Cal API 404: {}`, 404, "NOT_FOUND"],
    [`Cal API 429: {}`, 429, "RATE_LIMITED"],
    [`Cal API 500: {}`, 503, "UNAVAILABLE"],
    ["socket hang up", 503, "UNAVAILABLE"],
  ])("%s", (message, status, code) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(toCalError(new Error(message))).toMatchObject({ status, code });
  });
  it("names a duplicate guest, and a dead seat as not found (real Cal's refusals)", () => {
    expect(toCalError(new Error(`Cal API 400: {"error":{"message":"emails_must_be_unique_valid"}}`)).message).toMatch(/already on this booking/);
    expect(toCalError(new Error(`Cal API 400: {"error":{"message":"Invalid seatUid: this seat does not exist"}}`))).toMatchObject({ status: 404 });
  });
  it("never repeats Cal's body, which can hold personal details", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(toCalError(new Error(`Cal API 500: {"email":"guest@x.test"}`)).message).not.toContain("guest@x.test");
    expect(toCalError(new Error(`Cal API 400: {"email":"guest@x.test"}`)).message).not.toContain("guest@x.test");
  });
});

describe("public events", () => {
  it("never lists a hidden event, in any tab, filter or page", async () => {
    answer = eventsApi([event("shown", { category: "Supper" }), event("secret", { hidden: true, category: "Secret" })]);
    const list = await listPublicEvents(plain.db, {});
    expect(list.events.map((e) => e.uid)).toEqual(["shown"]);
    expect(list.total).toBe(1);
    expect(list.categories).toEqual(["Supper"]);
    expect((await listPublicEvents(plain.db, { tab: "all", q: "secret" })).events).toEqual([]);
    expect(filterListed([event("x", { hidden: true })], { tab: "all" }, (e) => e.hidden !== true)).toEqual([]);
  });
  describe("what comes after a month (`after`, the empty month's link)", () => {
    const at = (day: string, hour = 23) => ({ startTime: `${day}T${hour}:00:00.000Z`, endTime: `${day}T${hour}:30:00.000Z` });
    // Past and future alike: September 2026 and March 2027 are empty, April 2027 holds only a cancelled event, May 2027 the last one.
    const events = [
      event("oct", { ...at("2026-10-06"), category: "Panel" }), event("jan", { ...at("2027-01-08"), category: "Coffee" }),
      event("feb", { ...at("2027-02-10"), category: "Panel" }), event("april-off", { ...at("2027-04-15"), category: "Coffee", status: "CANCELLED" }),
      event("may-late", { ...at("2027-05-20"), category: "Coffee" }), event("may", { ...at("2027-05-12"), category: "Coffee" }),
    ];
    const after = async (month: string, over: object = {}) => (await listPublicEvents(plain.db, { tab: "all", take: 1, after: month, ...over })).events.map((e) => e.uid);
    beforeEach(() => { answer = eventsApi(events); });

    it("a month lists an event that runs into it from the month before", async () => {
      const retreat = event("retreat", { startTime: "2027-01-30T15:00:00.000Z", endTime: "2027-02-01T20:00:00.000Z" });
      const inMonth = (month: string) => filterListed([retreat], { tab: "all", month }, () => true).length;
      expect([inMonth("2026-12"), inMonth("2027-01"), inMonth("2027-02"), inMonth("2027-03")]).toEqual([0, 1, 1, 0]);
    });

    it("is the first event in a later month, never one in the month itself or before it", async () => {
      expect(await after("2027-01")).toEqual(["feb"]);
      expect(await after("2027-02")).toEqual(["may"]);
      for (const e of filterListed(events, { tab: "all", after: "2027-01" }, () => true)) expect(e.startTime > "2027-02").toBe(true);
    });
    it("the month before the last event points at it; its own month and the month after it have nothing after", async () => {
      expect(await after("2027-04")).toEqual(["may"]);
      expect(await after("2027-05")).toEqual([]);
      expect(await after("2027-06")).toEqual([]);
    });
    it("skips a cancelled next event", async () => {
      expect(await after("2027-03")).toEqual(["may"]);
      expect(filterListed([event("off", { ...at("2027-04-15"), status: "CANCELLED" })], { tab: "all", after: "2027-03" }, () => true)).toEqual([]);
    });
    it("from a past month it is the next event after that month, ended or not, not the next upcoming one", async () => {
      expect(await after("2026-09")).toEqual(["oct"]);
      expect(await after("2026-10")).toEqual(["jan"]);
    });
    it("keeps to the category and the search", async () => {
      expect(await after("2027-01", { category: "Coffee" })).toEqual(["may"]);
      expect(await after("2026-09", { category: "Coffee" })).toEqual(["jan"]);
      expect(await after("2027-02", { category: "Panel" })).toEqual([]);
      expect(await after("2027-01", { q: "may-late" })).toEqual(["may-late"]);
    });
    it("reads the month in the event's own zone: 1 June in UTC is still May in New York", async () => {
      answer = eventsApi([event("edge", { startTime: "2027-06-01T02:00:00.000Z", endTime: "2027-06-01T03:00:00.000Z" })]);
      clearCalCache();
      expect(await after("2027-04")).toEqual(["edge"]);
      expect(await after("2027-05")).toEqual([]);
    });
    it("across zones, the nearest later month wins even when another month's event starts first", async () => {
      // 31 July 7 p.m. in New York (23:00 UTC) is after 1 August 7 a.m. in Tokyo (22:00 UTC on 31 July).
      answer = eventsApi([
        event("tokyo-august", { startTime: "2027-07-31T22:00:00.000Z", endTime: "2027-07-31T23:00:00.000Z", timeZone: "Asia/Tokyo" }),
        event("ny-july", { startTime: "2027-07-31T23:00:00.000Z", endTime: "2027-08-01T00:00:00.000Z" }),
      ]);
      clearCalCache();
      expect(await after("2027-06")).toEqual(["ny-july"]);
      expect(await after("2027-07")).toEqual(["tokyo-august"]);
    });
    it("anything that isn't a month finds nothing", async () => {
      for (const bad of ["", "2027", "2027-13", "2027-1", "0", null, 202701, {}]) expect(await after(bad as string), String(bad)).toEqual([]);
    });
  });

  it("reaches a hidden event only by direct link, marked unlisted", async () => {
    answer = eventsApi([event("secret", { hidden: true })]);
    expect(await getPublicEvent(plain, "secret")).toMatchObject({ uid: "secret", unlisted: true });
    await expect(getPublicEvent(plain, "nope")).rejects.toMatchObject({ status: 404 });
  });
  it("keeps hidden and cancelled events out of the sitemap, and survives an outage", async () => {
    answer = eventsApi([event("shown"), event("secret", { hidden: true }), event("off", { status: "CANCELLED" })]);
    expect((await sitemapEvents(plain.db)).map((e) => e.slug)).toEqual(["shown"]);
    clearCalCache();
    answer = () => new Response("down", { status: 502 });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await sitemapEvents(plain.db)).toEqual([]);
  });
  it("passes only allowlisted fields: no email, note or RSVP detail", () => {
    const raw = event("e", { attendees: ["Rosa Diaz", "  Mei  Lin "], ownerEmail: "owner@x.test", rsvps: [{ email: "guest@x.test", note: "private" }], hidden: false } as Partial<RawEvent>);
    const out = JSON.stringify(toPublicEvent(raw));
    for (const leak of ["owner@x.test", "guest@x.test", "private", "Diaz", "Lin", "hidden"]) expect(out).not.toContain(leak);
    expect(toPublicEvent(raw).attendees).toEqual(["Rosa", "Mei"]);
    expect(toPublicEvent({ ...raw, showAttendees: false }).attendees).toEqual([]);
  });
  it("searches accents-insensitively, before paging", async () => {
    answer = eventsApi([event("a", { title: "Café social" }), event("b", { title: "Book club" })]);
    expect((await listPublicEvents(plain.db, { q: "cafe" })).events.map((e) => e.uid)).toEqual(["a"]);
  });
});

/** Cal stops answering: every request from now on waits forever (the 10 s timeout ends it). */
const hang = () => vi.stubGlobal("fetch", vi.fn((input: string | URL) => {
  calls.push({ url: new URL(String(input)), method: "GET", body: undefined, headers: new Headers() });
  return new Promise<Response>(() => undefined);
}));
/** The clock moved past the list's minute, with Cal hung; returns the request a hung read takes 10 s to give up. */
async function hungRefresh<T>(read: () => Promise<T>, after = 61_000) {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(Date.now() + after);
  hang();
  const pending = read();
  pending.catch(() => undefined);
  await vi.advanceTimersByTimeAsync(10_000);
  return pending;
}

describe("Cal hung (audit A-32)", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("serves the last good list while Cal hangs, and asks it again only after a pause", async () => {
    answer = eventsApi([event("supper")]);
    expect((await listPublicEvents(plain.db, {})).events.map((e) => e.uid)).toEqual(["supper"]);
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(Date.now() + 61_000);
    hang();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const list = listPublicEvents(plain.db, {});
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await list).events.map((e) => e.uid)).toEqual(["supper"]);
    expect(error).toHaveBeenCalledWith("[cal] refresh failed; serving the last good copy");
    expect(error.mock.calls.filter(([line]) => line === "[cal] refresh failed; serving the last good copy")).toHaveLength(1);
    const asked = calls.length;
    expect((await listPublicEvents(plain.db, {})).events.map((e) => e.uid)).toEqual(["supper"]);
    expect(calls.length).toBe(asked);
    // After the pause, Cal is asked again.
    vi.setSystemTime(Date.now() + 10_001);
    const again = listPublicEvents(plain.db, {});
    expect(calls.length).toBeGreaterThan(asked);
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await again).events.map((e) => e.uid)).toEqual(["supper"]);
    error.mockRestore();
  });

  it("hands its readers the last good list after 1.5 s instead of holding them for the 10 s timeout (A-85)", async () => {
    answer = eventsApi([event("supper")]);
    expect((await listPublicEvents(plain.db, {})).events.map((e) => e.uid)).toEqual(["supper"]);
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(Date.now() + 61_000);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // Cal is slow, not gone: it answers with a new list after 5 s.
    let release: () => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      const call = { url: new URL(String(input)), method: init?.method ?? "GET", body: undefined, headers: new Headers(init?.headers) };
      calls.push(call);
      await new Promise<void>((resolve) => { release = resolve; setTimeout(resolve, 5_000); });
      return eventsApi([event("supper"), event("walk")])(call);
    }));
    let first: string[] | undefined, second: string[] | undefined;
    void listPublicEvents(plain.db, {}).then((l) => { first = l.events.map((e) => e.uid); });
    await vi.advanceTimersByTimeAsync(500);
    void listPublicEvents(plain.db, {}).then((l) => { second = l.events.map((e) => e.uid); });
    await vi.advanceTimersByTimeAsync(999);
    expect([first, second]).toEqual([undefined, undefined]);
    await vi.advanceTimersByTimeAsync(1);
    expect([first, second]).toEqual([["supper"], ["supper"]]);
    expect(error).toHaveBeenCalledWith("[cal] refresh is slow; serving the last good copy");
    // The refresh went on in the background; once Cal answers, the next reader gets the new list without asking again.
    await vi.advanceTimersByTimeAsync(5_000);
    release();
    const asked = calls.length;
    expect((await listPublicEvents(plain.db, {})).events.map((e) => e.uid)).toEqual(["supper", "walk"]);
    expect(calls.length).toBe(asked);
    error.mockRestore();
  });

  it("stops handing out a copy that aged past six hours while its refresh was out, once the refresh fails", async () => {
    answer = eventsApi([event("supper")]);
    expect((await listPublicEvents(plain.db, {})).events.map((e) => e.uid)).toEqual(["supper"]);
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(Date.now() + 6 * 60 * 60_000 - 5_000); // five seconds short of STALE_MAX
    hang();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const early = listPublicEvents(plain.db, {});
    early.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(10_000); // handed the copy at 1.5 s, still young enough; then the refresh gives up
    expect((await early).events.map((e) => e.uid)).toEqual(["supper"]);
    expect(error).toHaveBeenCalledWith("[cal] refresh is slow; serving the last good copy");
    // The copy is now past six hours: the readers behind the failed refresh get the failure, not it.
    await expect(listPublicEvents(plain.db, {})).rejects.toMatchObject({ status: 503 });
    error.mockRestore();
  });

  it("never hands out a copy from before a write, even to a refresh begun before it, nor to one after it", async () => {
    answer = eventsApi([event("supper")]);
    expect((await listPublicEvents(plain.db, {})).events.map((e) => e.uid)).toEqual(["supper"]);
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(Date.now() + 61_000);
    // Cal answers an RSVP at once and the list only after 5 s, with the event the write changed.
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      const call = { url: new URL(String(input)), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: new Headers(init?.headers) };
      calls.push(call);
      if (call.url.pathname.endsWith("/rsvp")) return ok({ uid: "r1", status: "GOING", plusOnes: 0 });
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      return eventsApi([event("supper", { goingCount: 1 })])(call);
    }));
    const going = (l: { events: { goingCount: number }[] }) => l.events.map((e) => e.goingCount);
    let before: number[] | undefined, after: number[] | undefined;
    void listPublicEvents(plain.db, {}).then((l) => { before = going(l); });
    await vi.advanceTimersByTimeAsync(500);
    await sendRsvp("supper", { name: "Rosa", email: "rosa@x.test", status: "GOING" }, "unknown");
    void listPublicEvents(plain.db, {}).then((l) => { after = going(l); });
    await vi.advanceTimersByTimeAsync(2_000);
    expect([before, after]).toEqual([undefined, undefined]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect([before, after]).toEqual([[1], [1]]);
  });

  it("with no good copy yet, one hung read fails the requests behind it at once", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    hang();
    const first = listPublicEvents(plain.db, {});
    first.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(first).rejects.toMatchObject({ status: 503, code: "UNAVAILABLE" });
    const asked = calls.length;
    await expect(listPublicEvents(plain.db, {})).rejects.toMatchObject({ status: 503, code: "UNAVAILABLE" });
    expect(calls.length).toBe(asked);
  });

  it("a good copy older than six hours is not served", async () => {
    answer = eventsApi([event("supper")]);
    await listPublicEvents(plain.db, {});
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(Date.now() + 6 * 60 * 60_000 + 61_000);
    hang();
    const list = listPublicEvents(plain.db, {});
    list.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(list).rejects.toMatchObject({ status: 503, code: "UNAVAILABLE" });
  });
});

describe("a call's link is never public (owner's decision, 2026-12-04)", () => {
  const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
  const [ADMIN, BEA, PIA] = ["a7", "b7", "c7"].map(id);
  const ZOOM = "https://zoom.us/j/5550001111?pwd=secret";
  let db: DB;
  const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
  const call = event("call", { title: "Money talk", location: ZOOM });
  const room = event("room", { location: "Astoria Park, Queens" });
  const post = (uid: string, body: unknown, ip = "198.51.100.77") => {
    const text = JSON.stringify(body);
    return new Request(`http://app.test/api/gatherings/${uid}/rsvp`, {
      method: "POST", body: text, headers: { "content-type": "application/json", "content-length": String(text.length), "cf-connecting-ip": ip },
    });
  };
  const cal = (events: RawEvent[]) => (c: Call) => {
    if (c.url.pathname.endsWith("/rsvp")) return Response.json({ data: { uid: "r1", status: (c.body as { status: string }).status, plusOnes: 0 } });
    const one = events.find((e) => c.url.pathname.endsWith(`/community-events/${e.uid}`));
    return one ? ok(one) : eventsApi(events)(c);
  };

  beforeEach(() => {
    vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-cal-link-")));
    db = openDb(":memory:");
    const now = new Date().toISOString();
    for (const who of [ADMIN, BEA, PIA]) {
      db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(who, `${who}@x.test`, now, now);
    }
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
    db.prepare("update profiles set status = 'approved' where id = ?").run(BEA);
    answer = cal([call, room]);
  });

  it("toPublicEvent sends Online instead, and leaves a physical place alone", () => {
    expect(toPublicEvent(call).location).toBe("Online");
    expect(JSON.stringify(toPublicEvent(call))).not.toContain("zoom.us");
    expect(toPublicEvent(room).location).toBe("Astoria Park, Queens");
    expect(toPublicEvent(event("x", { location: "meet.google.com/abc-defg-hij" })).location).toBe("Online");
    expect(toPublicEvent(call, null, null, true)).toMatchObject({ location: "Online", joinDetails: ZOOM });
  });

  it("no public read carries it: the list, a search for it, the event's page and the public cards", async () => {
    const reads = [
      await listPublicEvents(db, { tab: "all" }), await listPublicEvents(db, { q: "zoom" }),
      await getPublicEvent(as(null), "call"), await getPublicEvent(as(PIA), "call"), await publicGatherings(db, new Date().toISOString()),
    ];
    for (const read of reads) expect(JSON.stringify(read)).not.toContain("zoom.us");
    expect((await getPublicEvent(as(null), "call")).location).toBe("Online");
    expect((await publicGatherings(db, new Date().toISOString())).find((g) => g.id === "call")?.location).toBe("Online");
  });

  it("approved members and admins get it on the event's page and in their own lists; the admin's view is unchanged", async () => {
    // Since E-9 the link travels as the joining details, beside the place everyone is shown.
    for (const who of [BEA, ADMIN]) expect(await getPublicEvent(as(who), "call")).toMatchObject({ location: "Online", joinDetails: ZOOM });
    expect((await listMemberEvents(as(BEA), { tab: "all" })).events.find((e) => e.uid === "call")).toMatchObject({ location: "Online", joinDetails: ZOOM });
    // The members' cards show where, never how to join: they never drew the link.
    expect((await memberGatherings(as(BEA))).find((g) => g.id === "call")?.location).toBe("Online");
    expect((await adminEvents(as(ADMIN), { tab: "upcoming" })).events.find((e) => e.uid === "call")).toMatchObject({ location: ZOOM, placeKept: false });
  });

  it("with tickets sold here, only a ticket holder, someone coming and an admin get it", async () => {
    setPlace(db, "call", { mode: "online", joinDetails: ZOOM });
    db.prepare("update event_settings set access = 'ticketed', member_price = '$30', guest_price = '$45', member_cents = 3000, guest_cents = 4500, sell_online = 1 where event_uid = 'call'").run();
    let coming: object[] = [];
    answer = (c) => (c.url.pathname.endsWith("/rsvps") ? ok(coming) : cal([call, room])(c));
    const seen = async (who: string) => [
      (await getPublicEvent(as(who), "call")).joinDetails, (await listMemberEvents(as(who), { tab: "all" })).events.find((e) => e.uid === "call")?.joinDetails,
      (await memberFeedEvents(as(who))).find((e) => e.uid === "call")?.joinDetails, (await listMemberEvents(as(who), { tab: "all", q: "zoom.us" })).events.length > 0,
    ];
    const [none, all] = [[null, null, null, false], [ZOOM, ZOOM, ZOOM, true]];
    expect(await seen(BEA)).toEqual(none);
    expect(await getPublicEvent(as(BEA), "call")).toMatchObject({ location: "Online", mode: "online" });
    expect(await seen(ADMIN)).toEqual(all);
    db.prepare("insert into event_tickets (id, purpose, subject, event_uid, user_id, email, name, kind, cents, status, created_at, expires_at) values ('ticket-of-bea-0001', 'ticket', 'call', 'call', ?, 'b@x.test', 'B', 'member', 3000, 'paid', 1, 2)").run(BEA);
    expect(await seen(BEA)).toEqual(all);
    db.prepare("delete from event_tickets").run();
    coming = [{ uid: "r1", name: "Bea", email: `${BEA}@x.test`, status: "GOING", plusOnes: 0, note: null, createdAt: "", updatedAt: "" }];
    clearCalCache();
    expect(await seen(BEA)).toEqual(all);
  });

  /** Her confirmations waiting in the outbox (task E-15b), oldest first. */
  const mails = () => db.prepare("select recipient, subject, body from outbox where status = 'pending' order by id").all() as { recipient: string; subject: string; body: string }[];

  it("a guest gets it only by email, with her Going or Maybe: never in the answer, never with a Can't go or for a physical place", async () => {
    const answerTo = async (uid: string, status: string, ip: string) =>
      (await (await rsvpRequest(post(uid, { name: "Vi", email: "Vi@x.test", status }, ip), uid, db)).json()) as Record<string, unknown>;
    expect(await answerTo("call", "GOING", "198.51.100.71")).toEqual({ uid: "r1", status: "GOING", plusOnes: 0, emailed: true, joining: true });
    expect(mails()).toEqual([{ recipient: "vi@x.test", subject: "You’re going: Money talk", body: expect.stringContaining(`Join: ${ZOOM}`) }]);
    expect(mails()[0].body).toMatch(/\/rsvp#token=[\w-]{43}\n/);
    // A newer answer replaces the one not yet sent: she is told her latest once.
    expect(await answerTo("call", "MAYBE", "198.51.100.72")).toEqual({ uid: "r1", status: "MAYBE", plusOnes: 0, emailed: true, joining: true });
    expect(mails().map((m) => [m.subject, m.body.includes(ZOOM)])).toEqual([["You said maybe: Money talk", true]]);
    expect(await answerTo("call", "NOT_GOING", "198.51.100.73")).toEqual({ uid: "r1", status: "NOT_GOING", plusOnes: 0, emailed: true });
    expect(mails().map((m) => [m.subject, m.body.includes("zoom.us")])).toEqual([["You can’t make it: Money talk", false]]);
    expect(await answerTo("room", "GOING", "198.51.100.74")).toEqual({ uid: "r1", status: "GOING", plusOnes: 0, emailed: true });
    expect(mails()[1].body).toContain("Where: Astoria Park, Queens\n");
    expect(mails()[1].body).not.toContain("Join:");
  });

  it("tells the admins of a visitor's RSVP, once, with the event's title and never the call's link", async () => {
    vi.stubEnv("NOTIFY_NEW", "on");
    vi.stubEnv("ADMIN_ALERT_TO", "club@x.test");
    try {
      for (const status of ["GOING", "MAYBE"]) expect((await rsvpRequest(post("call", { name: "Vi", email: "Vi@x.test", status }, "198.51.100.79"), "call", db)).status).toBe(200);
      const told = mails().filter((m) => m.recipient === "club@x.test");
      expect(told.map((m) => m.subject)).toEqual(["Guest RSVP: Vi, Money talk"]);
      expect(told[0].body).not.toContain("zoom.us");
    } finally {
      vi.stubEnv("NOTIFY_NEW", "");
      vi.stubEnv("ADMIN_ALERT_TO", "");
    }
  });

  it("never mails a guest Cal's internal integrations value as if it were a link, and reads one event for it, not the lists", async () => {
    answer = cal([event("daily", { location: "integrations:daily" }), call]);
    const send = async (uid: string, ip: string) => (await rsvpRequest(post(uid, { name: "Vi", email: "vi@x.test", status: "GOING" }, ip), uid, db)).json();
    calls = [];
    expect(await send("daily", "198.51.100.78")).toEqual({ uid: "r1", status: "GOING", plusOnes: 0, emailed: true });
    expect(mails()[0].body).not.toMatch(/integrations|Join:/);
    expect(calls.filter((c) => c.url.searchParams.has("period"))).toEqual([]);
  });

  it("a visitor's search reads what she is shown, so it can't probe the link; a member's search still finds it", async () => {
    expect((await listPublicEvents(db, { q: "5550001111" })).events).toEqual([]);
    expect((await listPublicEvents(db, { q: "zoom" })).events).toEqual([]);
    expect((await listPublicEvents(db, { q: "online" })).events.map((e) => e.uid)).toEqual(["call"]);
    expect((await listMemberEvents(as(BEA), { q: "5550001111" })).events.map((e) => e.uid)).toEqual(["call"]);
  });

  it("the RSVP still stands when the event can't be read again for her confirmation, which then isn't sent", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    answer = (c) => (c.url.pathname.endsWith("/rsvp") ? Response.json({ data: { uid: "r1", status: "GOING", plusOnes: 0 } }) : new Response("down", { status: 502 }));
    const response = await rsvpRequest(post("call", { name: "Vi", email: "vi@x.test", status: "GOING" }, "198.51.100.75"), "call", db);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ uid: "r1", status: "GOING", plusOnes: 0, emailed: false });
    expect(mails()).toEqual([]);
  });

  it("the members' card marks a members-only event, and the public cards never say so", async () => {
    setMembersOnly(db, "room", true);
    expect((await memberGatherings(as(BEA))).map((g) => [g.id, g.membersOnly ?? false])).toEqual([["call", false], ["room", true]]);
    expect(JSON.stringify(await publicGatherings(db, new Date().toISOString()))).not.toContain("membersOnly");
  });

  describe("how people come is stored, never guessed (audit A-35, task E-9: C's samples)", () => {
    const ONLINE = { mode: "online", joinDetails: null } as const;
    const IN_PERSON = { mode: "in_person", joinDetails: null } as const;
    // C's samples: text the guess read wrong both ways.
    const VENUES = ["Brooklyn Workshop, 12 Main St (also on Zoom)", "The Virtual Lounge, 5 Bedford Ave", "Zoom Bar, 99 Wythe Ave", "Livestream from 12 Main St"];
    const CALLS = ["Teams meeting 261 334 221 81", "Dial in 646-555-0100 PIN 4411", "abc-defg-hij"];

    it("a venue saved in person is shown to everyone as its address, whatever its words", () => {
      for (const venue of VENUES) {
        const shown = toPublicEvent(event("v", { location: venue }), null, null, false, IN_PERSON);
        expect(shown).toMatchObject({ location: venue, mode: "in_person" });
      }
    });

    it("a call's details saved online never leave for a visitor; a member, an admin and a guest who answered get them", () => {
      for (const details of CALLS) {
        const raw = event("c", { location: "Online" });
        const visitor = toPublicEvent(raw, null, null, false, { ...ONLINE, joinDetails: details });
        expect(visitor).toMatchObject({ location: "Online", mode: "online" });
        expect(JSON.stringify(visitor)).not.toContain(details);
        expect(toPublicEvent(raw, null, null, true, { ...ONLINE, joinDetails: details }).joinDetails).toBe(details);
      }
    });

    it("a copy of Cal's text from before the save (a call's link) is never shown as the address of an event now kept in person or both", () => {
      for (const kept of [IN_PERSON, { mode: "hybrid", joinDetails: "https://zoom.us/j/2" } as const]) {
        const shown = toPublicEvent(event("x", { location: ZOOM }), null, null, false, kept);
        expect(shown.location).toBeNull();
        expect(JSON.stringify(shown)).not.toContain("5550001111");
      }
    });

    it("both: the address for everyone, the call's details only for insiders", () => {
      const raw = event("h", { location: "Zoom Bar, 99 Wythe Ave" });
      const kept = { mode: "hybrid", joinDetails: ZOOM } as const;
      expect(toPublicEvent(raw, null, null, false, kept)).toMatchObject({ location: "Zoom Bar, 99 Wythe Ave", mode: "hybrid" });
      expect(JSON.stringify(toPublicEvent(raw, null, null, false, kept))).not.toContain("zoom.us");
      expect(toPublicEvent(raw, null, null, true, kept)).toMatchObject({ location: "Zoom Bar, 99 Wythe Ave", joinDetails: ZOOM });
    });

    it("the reads take the stored answer: the list, the page, the cards and a guest's RSVP", async () => {
      const venue = event("venue", { location: "Zoom Bar, 99 Wythe Ave" });
      const dial = event("dial", { location: "Online" });
      answer = cal([venue, dial]);
      setPlace(db, "venue", IN_PERSON);
      setPlace(db, "dial", { mode: "online", joinDetails: CALLS[1] });
      expect((await getPublicEvent(as(null), "venue")).location).toBe("Zoom Bar, 99 Wythe Ave");
      expect((await publicGatherings(db, new Date().toISOString())).map((g) => [g.id, g.location, g.mode])).toEqual([["venue", "Zoom Bar, 99 Wythe Ave", "in_person"], ["dial", "Online", "online"]]);
      expect(JSON.stringify(await listPublicEvents(db, { tab: "all" }))).not.toContain("646-555");
      expect((await listPublicEvents(db, { q: "646-555" })).events).toEqual([]);
      expect((await listMemberEvents(as(BEA), { q: "646-555" })).events.map((e) => e.uid)).toEqual(["dial"]);
      const rsvp = await (await rsvpRequest(post("dial", { name: "Vi", email: "vi@x.test", status: "GOING" }, "198.51.100.90"), "dial", db)).json();
      expect(JSON.stringify(rsvp)).not.toContain("646-555");
      expect(mails()[0].body).toContain(`Join: ${CALLS[1]}\n`);
      await rsvpRequest(post("venue", { name: "Vi", email: "vi@x.test", status: "GOING" }, "198.51.100.91"), "venue", db);
      expect(mails()[1].body).toContain("Where: Zoom Bar, 99 Wythe Ave\n");
      expect(mails()[1].body).not.toContain("Join:");
    });

    it("the editor's rules: the address is never a link, both needs one, and in person carries no call", () => {
      const base = { title: "T", startTime: future(2), endTime: future(3), timeZone: "America/New_York", visibility: "public" };
      const errorsOf = (over: object) => { const r = checkEvent({ ...base, ...over }); return r.ok ? {} : r.errors; };
      expect(errorsOf({ mode: "in_person", location: "https://zoom.us/j/1" })).toHaveProperty("location");
      expect(errorsOf({ mode: "hybrid", location: "meet.google.com/abc-defg-hij" })).toHaveProperty("location");
      expect(errorsOf({ mode: "hybrid", location: "", joinDetails: ZOOM })).toHaveProperty("location");
      expect(errorsOf({ mode: "boat" })).toHaveProperty("mode");
      // A call's host with its code, no link: still the call, never an address.
      expect(errorsOf({ mode: "in_person", location: "meet.google.com, code 1234" })).toHaveProperty("location");
      expect(errorsOf({ mode: "hybrid", location: "zoom.us 555 000 1111 passcode 42" })).toHaveProperty("location");
      // /events/propose and /events/host are the site's own forms.
      for (const slug of ["propose", "Host"]) expect(errorsOf({ slug }).slug).toMatch(/already has a page/);
      expect(errorsOf({ slug: "host-a-table" }).slug).toBeUndefined();
      // A new event with no address gets the one Cal makes from its title; a change that names none keeps the stored one.
      const made = (over: object, creating?: boolean) => { const r = checkEvent({ ...base, ...over }, creating); return r.ok ? null : r.errors.slug; };
      for (const title of ["Host", " Propose! "]) expect(made({ title }, true)).toMatch(/this title makes/);
      expect([made({ title: "Host" }), made({ title: "Host", slug: "open-house" }, true), made({ title: "Host a table" }, true)]).toEqual([null, null, null]);
      expect(checkEvent({ ...base, mode: "in_person", location: "Zoom Bar, 99 Wythe Ave", joinDetails: ZOOM })).toMatchObject({ ok: true, value: { location: "Zoom Bar, 99 Wythe Ave", mode: "in_person", joinDetails: null } });
      expect(checkEvent({ ...base, mode: "online", location: "Astoria Park", joinDetails: ZOOM })).toMatchObject({ ok: true, value: { location: "Online", mode: "online", joinDetails: ZOOM } });
      // An older form sends no mode: its location goes to Cal as typed, and nothing about the place is decided here.
      const old = checkEvent({ ...base, location: "Astoria Park" });
      expect(old.ok && old.value).not.toHaveProperty("mode");
    });

    it("a save sends Cal only the address or Online, and keeps how people come and the call's details here", async () => {
      let sent: Record<string, unknown> | undefined;
      let stored = event("dial", { location: "https://zoom.us/j/1112223333" });
      answer = (c) => {
        if (c.url.pathname.endsWith("/rsvps")) return ok([]);
        if (c.method === "PATCH") { sent = c.body as Record<string, unknown>; stored = { ...stored, ...sent }; }
        return ok(stored);
      };
      const change = { startTime: stored.startTime, endTime: stored.endTime, mode: "online", location: "", joinDetails: CALLS[1] };
      const saved = await saveAdminEvent(as(ADMIN), { uid: "dial", version: 0, event: change });
      expect(sent).toMatchObject({ location: "Online" });
      expect(sent).not.toHaveProperty("mode");
      expect(JSON.stringify(sent)).not.toContain("646-555");
      expect(saved).toMatchObject({ location: "Online", mode: "online", joinDetails: CALLS[1], placeKept: true });
      expect(db.prepare("select mode, join_details from event_settings where event_uid = 'dial'").get()).toEqual({ mode: "online", join_details: CALLS[1] });
      // A later change that leaves the place out keeps it.
      await saveAdminEvent(as(ADMIN), { uid: "dial", version: 1, event: { title: "Renamed" } });
      expect(sent).toMatchObject({ location: "Online", title: "Renamed" });
      expect(db.prepare("select mode, join_details from event_settings where event_uid = 'dial'").get()).toEqual({ mode: "online", join_details: CALLS[1] });
    });
  });
});

describe("a guest's own link to her RSVP (audit A-34, task E-15b; owner's answer to question 10)", () => {
  const ZOOM = "https://zoom.us/j/5550001111?pwd=secret";
  let db: DB;
  let owner: { email: string; name: string; status: string; plusOnes: number; note: string | null }[] = [];
  let events: RawEvent[] = [];
  let ip = 0;
  const request = (path: string, body: unknown) => {
    const text = JSON.stringify(body);
    return new Request(`http://app.test${path}`, {
      method: "POST", body: text, headers: { "content-type": "application/json", "content-length": String(text.length), "cf-connecting-ip": `203.0.113.${++ip}` },
    });
  };
  const mails = () => db.prepare("select recipient, subject, body from outbox where status = 'pending' order by id").all() as { recipient: string; subject: string; body: string }[];
  const tokenIn = (body: string) => /\/rsvp#token=([\w-]+)/.exec(body)?.[1] ?? "";
  const manage = async (body: unknown) => {
    const response = await guestRsvpRequest(request("/api/gatherings/manage", body), db);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> & { event?: { title: string } } };
  };
  /** Vi answers Going on the call through the event's page, and her confirmation's link is returned. */
  const answered = async (status = "GOING") => {
    await rsvpRequest(request("/api/gatherings/call/rsvp", { name: "Vi", email: "Vi@x.test", status }), "call", db);
    owner = [{ email: "vi@x.test", name: "Vi", status, plusOnes: 0, note: "Gluten free" }];
    return tokenIn(mails().at(-1)!.body);
  };

  beforeEach(() => {
    db = openDb(":memory:");
    owner = [];
    events = [event("call", { title: "Money talk", location: ZOOM, capacity: 10, spotsLeft: 4 })];
    answer = (c) => {
      if (c.url.pathname.endsWith("/rsvp")) return ok({ uid: "r1", status: (c.body as { status: string }).status, plusOnes: 0 });
      if (c.url.pathname.endsWith("/rsvps")) {
        if (c.method === "POST") return ok({ uid: "r1", ...(c.body as object) });
        return ok(owner.map((r, n) => ({ uid: `r${n}`, createdAt: "", updatedAt: "", ...r })));
      }
      return eventsApi(events)(c);
    };
  });

  it("opens her answer and, while she is coming, how to join; reading it doesn't use it", async () => {
    const token = await answered();
    for (let i = 0; i < 2; i++) {
      const read = await manage({ token });
      expect(read.status).toBe(200);
      expect(read.body).toMatchObject({ business: null, rsvp: { name: "Vi", email: "vi@x.test", status: "GOING", plusOnes: 0 }, joinDetails: ZOOM });
      expect(read.body.event).toMatchObject({ uid: "call", title: "Money talk", location: "Online" });
    }
  });

  it("says nothing of the call to a guest who can't go, and opens nothing for a wrong or missing token", async () => {
    const token = await answered("NOT_GOING");
    expect((await manage({ token })).body).toMatchObject({ rsvp: { status: "NOT_GOING" }, joinDetails: null });
    for (const body of [{ token: `${token}x` }, {}, { token: 7 }]) expect((await manage(body)).status).toBe(404);
  });

  it("answers the same change sent again as the first, when its answer was lost", async () => {
    const token = await answered();
    calls = [];
    const first = await manage({ token, status: "NOT_GOING" });
    expect(await manage({ token, status: "NOT_GOING" })).toEqual(first);
    expect(first.status).toBe(200);
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect((await manage({ token, status: "MAYBE" })).status).toBe(404);
  });

  it("changes her answer once through Cal's owner endpoint, keeping her name and note, and emails her a fresh link", async () => {
    const token = await answered();
    calls = [];
    const changed = await manage({ token, status: "NOT_GOING" });
    expect(changed).toEqual({ status: 200, body: { status: "NOT_GOING", emailed: true, joinDetails: null } });
    expect(calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([{ name: "Vi", email: "vi@x.test", status: "NOT_GOING", plusOnes: 0, note: "Gluten free" }]);
    // Used: the old link opens nothing; the new mail replaces the unsent one and carries no call.
    expect((await manage({ token })).status).toBe(404);
    expect((await manage({ token, status: "GOING" })).status).toBe(404);
    expect(mails()).toHaveLength(1);
    expect(mails()[0]).toMatchObject({ recipient: "vi@x.test", subject: "You can’t make it: Money talk" });
    expect(mails()[0].body).not.toContain("zoom.us");
    owner = [{ email: "vi@x.test", name: "Vi", status: "NOT_GOING", plusOnes: 0, note: null }];
    const fresh = tokenIn(mails()[0].body);
    expect(fresh).not.toBe(token);
    expect((await manage({ token: fresh, status: "MAYBE" })).body).toEqual({ status: "MAYBE", emailed: true, joinDetails: ZOOM }); // for her calendar entry
    expect(mails()[0].body).toContain(`Join: ${ZOOM}`);
  });

  it("refuses Going when there's no room for her, and an answer that isn't one, without using the link", async () => {
    const token = await answered("NOT_GOING");
    events = [event("call", { title: "Money talk", location: ZOOM, capacity: 10, spotsLeft: 0 })];
    expect(await manage({ token, status: "GOING" })).toMatchObject({ status: 409, body: { code: "EVENT_FULL" } });
    expect((await manage({ token, status: "SOON" })).status).toBe(400);
    expect((await manage({ token, status: "MAYBE" })).status).toBe(200);
  });

  it("opens once its RSVPs have moved elsewhere, with that place's link, and refuses only a change", async () => {
    const token = await answered();
    setOutsideRsvp(db, "call", { place: "partiful", url: "https://partiful.com/e/abc", lumaId: null });
    expect(await manage({ token })).toMatchObject({ status: 200, body: { event: { rsvp: { place: "partiful" } }, rsvp: { status: "GOING" } } });
    expect(await manage({ token, status: "NOT_GOING" })).toMatchObject({ status: 409, body: { code: "RSVP_ELSEWHERE" } });
    expect((await manage({ token })).status).toBe(200);
  });

  it("a guest's own ticket takes her seat back only while nobody else is paying for it", async () => {
    const token = await answered("NOT_GOING");
    events = [event("call", { title: "Money talk", location: ZOOM, capacity: 10, spotsLeft: 1 })];
    setAccess(db, "call", { kind: "ticketed", memberPrice: "$15", guestPrice: "$30", memberCents: 1500, guestCents: 3000, online: true });
    const ticket = db.prepare("insert into event_tickets (id, purpose, subject, event_uid, email, name, kind, cents, status, created_at, expires_at) values (?, 'ticket', 'call', 'call', ?, 'X', 'guest', 3000, ?, 1, ?)");
    ticket.run("ticket-of-vi-00001", "vi@x.test", "seated", 2);
    ticket.run("ticket-of-bo-00001", "bo@x.test", "open", Date.now() + 600_000);
    expect(await manage({ token, status: "GOING" })).toMatchObject({ status: 409, body: { code: "EVENT_FULL" } });
    db.prepare("update event_tickets set status = 'expired' where id = 'ticket-of-bo-00001'").run();
    expect(await manage({ token, status: "GOING" })).toMatchObject({ status: 200, body: { status: "GOING" } });
  });

  it("changes nothing once the event is cancelled, and opens nothing once it is over, without using the link", async () => {
    const token = await answered();
    events = [event("call", { location: ZOOM, status: "CANCELLED" })];
    expect((await manage({ token, status: "NOT_GOING" })).status).toBe(400);
    events = [event("call", { location: ZOOM, startTime: future(-1), endTime: future(-0.5) })];
    for (const body of [{ token }, { token, status: "NOT_GOING" }]) expect(await manage(body)).toMatchObject({ status: 410, body: { code: "ENDED" } });
    expect(JSON.stringify((await manage({ token })).body)).not.toContain("zoom.us");
    expect(calls.filter((c) => c.method === "POST" && c.url.pathname.endsWith("/rsvps"))).toEqual([]);
    events = [event("call", { title: "Money talk", location: ZOOM })];
    expect((await manage({ token })).status).toBe(200);
  });

  it("a Going with guests who changes to Maybe has her guests cleared, as Cal keeps what isn't sent", async () => {
    const token = await answered();
    owner = [{ email: "vi@x.test", name: "Vi", status: "GOING", plusOnes: 2, note: null }];
    calls = [];
    await manage({ token, status: "MAYBE" });
    expect(calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([{ name: "Vi", email: "vi@x.test", status: "MAYBE", plusOnes: 0 }]);
  });

  it("brings the guests she says with a Going, within the room there is, and never a free one where seats are sold", async () => {
    let token = await answered();
    const send = async (plusOnes: number) => {
      const done = await manage({ token, status: "GOING", plusOnes });
      if (done.status === 200) token = tokenIn(mails().at(-1)!.body);
      return done;
    };
    owner = [{ email: "vi@x.test", name: "Vi", status: "MAYBE", plusOnes: 0, note: null }];
    calls = [];
    expect(await send(2)).toMatchObject({ status: 200, body: { status: "GOING", plusOnes: 2 } });
    expect(calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([{ name: "Vi", email: "vi@x.test", status: "GOING", plusOnes: 2 }]);
    expect(mails().at(-1)!.body).toContain("Bringing: 2 guests");
    for (const bad of [-1, 11, 1.5]) expect((await send(bad)).status).toBe(400);
    expect(await send(5)).toMatchObject({ status: 409, body: { code: "EVENT_FULL", error: "There isn’t room left for you and 5 guests." } });
    owner = [{ email: "vi@x.test", name: "Vi", status: "GOING", plusOnes: 1, note: null }];
    setAccess(db, "call", { kind: "ticketed", memberPrice: "$15", guestPrice: "$30", memberCents: 1500, guestCents: 3000, online: true });
    expect((await send(3)).body).toMatchObject({ plusOnes: 1 });
  });

  it("ticketed since: her Going stays hers to correct, no link takes a new free seat, and Can't go is never shut", async () => {
    const token = await answered();
    setAccess(db, "call", { kind: "ticketed", memberPrice: "$15", guestPrice: "$30", memberCents: 1500, guestCents: 3000, online: true });
    vi.stubEnv("PAYMENTS_ENABLED", "true");
    expect(await manage({ token, status: "MAYBE" })).toMatchObject({ status: 409, body: { error: expect.stringContaining("Get yours on the event’s page") } });
    expect((await manage({ token, status: "GOING" })).status).toBe(200);
    const next = tokenIn(mails().at(-1)!.body);
    expect((await manage({ token: next, status: "NOT_GOING" })).status).toBe(200);
    owner = [{ email: "vi@x.test", name: "Vi", status: "NOT_GOING", plusOnes: 0, note: null }];
    expect(await manage({ token: tokenIn(mails().at(-1)!.body), status: "GOING" })).toMatchObject({ status: 409, body: { code: "TICKETS_SOON" } });
    // A ticket whose refund in Stripe's dashboard failed is still paid for: her seat can be taken back up.
    db.prepare("insert into event_tickets (id, purpose, subject, event_uid, email, name, kind, cents, status, refund_reason, created_at, expires_at) values ('ticket-of-vi-00001', 'ticket', 'call', 'call', 'vi@x.test', 'Vi', 'guest', 3000, 'refund_failed', 'dashboard', 1, 2)").run();
    expect((await manage({ token: tokenIn(mails().at(-1)!.body), status: "GOING" })).status).toBe(200);
  });

  it("a member's event emails stop when she says she can't go through a guest's link, or an admin sets it", async () => {
    const [VI, ADMIN] = ["00000000-0000-4000-8000-0000000000b1", "00000000-0000-4000-8000-0000000000a1"];
    const now = new Date().toISOString();
    for (const [who, email] of [[VI, "vi@x.test"], [ADMIN, "a@x.test"]]) db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'V', ?, 1, ?, ?)`).run(who, email, now, now);
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
    db.prepare("update profiles set status = 'approved' where id = ?").run(VI);
    const admin = { db, actor: { id: ADMIN, email: "a@x.test" } };
    const { id } = createAutomation(admin, { name: "See you there" });
    const { version } = db.prepare("select version from automations where id = ?").get(id) as { version: number };
    saveAutomation(admin, { id, version, name: "See you there", graph: {
      nodes: [{ id: "t", kind: "trigger", x: 0, y: 0, config: { trigger: "event.going" } }, { id: "w", kind: "wait", x: 0, y: 0, config: { amount: 1, unit: "days" } }, { id: "e", kind: "email", x: 0, y: 0, config: { subject: "Soon", body: "See you." } }],
      edges: [{ from: "t", port: "next", to: "w" }, { from: "w", port: "next", to: "e" }] } as never });
    setAutomationStatus(admin, { id, on: true });
    const going = () => startRuns(db, "event.going", { userId: VI, subject: "call" });
    const waiting = () => (db.prepare("select count(*) as n from automation_runs where user_id = ? and status = 'waiting'").get(VI) as { n: number }).n;
    const token = await answered();
    going();
    expect(waiting()).toBe(1);
    await manage({ token, status: "NOT_GOING" });
    expect(waiting()).toBe(0);
    db.prepare("delete from automation_runs").run();
    going();
    expect(waiting()).toBe(1);
    await addAdminRsvp(admin, { uid: "call", rsvp: { name: "Vi", email: "vi@x.test", status: "NOT_GOING" } });
    expect(waiting()).toBe(0);
    // A refunded ticket's seat goes back the same way, whatever her answer in Cal is by then.
    db.prepare("delete from automation_runs").run();
    going();
    expect(waiting()).toBe(1);
    await releaseTicketSeat(db, "call", "vi@x.test");
    expect(waiting()).toBe(0);
  });

  it("gives the link back when Cal refuses the change, so she can try again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const token = await answered("MAYBE");
    const fake = answer;
    answer = (c) => (c.method === "POST" && c.url.pathname.endsWith("/rsvps") ? new Response("down", { status: 502 }) : fake(c));
    expect((await manage({ token, status: "NOT_GOING" })).status).toBeGreaterThanOrEqual(500);
    answer = fake;
    expect((await manage({ token, status: "NOT_GOING" })).body).toEqual({ status: "NOT_GOING", emailed: true, joinDetails: null });
  });

  it("a draft's guest is emailed nothing and its link opens nothing; a members-only event's link opens for her", async () => {
    const token = await answered();
    setDraft(db, "call", true);
    expect((await manage({ token })).status).toBe(404);
    const ADMIN = "00000000-0000-4000-8000-0000000000a2";
    const now = new Date().toISOString();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'A', 'a@x.test', 1, ?, ?)`).run(ADMIN, now, now);
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
    const before = mails().length;
    await addAdminRsvp({ db, actor: { id: ADMIN, email: "a@x.test" } }, { uid: "call", rsvp: { name: "Rosa", email: "rosa@x.test", status: "GOING" } });
    expect(mails()).toHaveLength(before);
    setDraft(db, "call", false);
    setMembersOnly(db, "call", true);
    expect((await manage({ token })).body).toMatchObject({ membersOnly: true, rsvp: { status: "GOING" }, joinDetails: ZOOM });
  });

  it("emails her link again to an address that has answered, and says the same to one that hasn't", async () => {
    owner = [{ email: "vi@x.test", name: "Vi", status: "MAYBE", plusOnes: 0, note: null }];
    for (const email of ["VI@x.test", "nobody@x.test"]) {
      const response = await guestLinkAgainRequest(request("/api/gatherings/call/rsvp-link", { email }), "call", db);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ sent: true });
    }
    // Sent after the answer, which doesn't wait for it.
    await vi.waitFor(() => expect(mails()).toHaveLength(1));
    expect(mails().map((m) => [m.recipient, m.subject])).toEqual([["vi@x.test", "You said maybe: Money talk"]]);
    expect((await manage({ token: tokenIn(mails()[0].body) })).body).toMatchObject({ rsvp: { status: "MAYBE" }, joinDetails: ZOOM });
    expect((await guestLinkAgainRequest(request("/api/gatherings/call/rsvp-link", { email: "not an address" }), "call", db)).status).toBe(400);
  });

  it("an admin's added guest is told too, with her own link", async () => {
    const ADMIN = "00000000-0000-4000-8000-0000000000a1";
    const now = new Date().toISOString();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'A', 'a@x.test', 1, ?, ?)`).run(ADMIN, now, now);
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
    await addAdminRsvp({ db, actor: { id: ADMIN, email: "a@x.test" } }, { uid: "call", rsvp: { name: "Rosa", email: "rosa@x.test", status: "GOING" } });
    expect(mails().map((m) => [m.recipient, m.subject, m.body.includes(ZOOM)])).toEqual([["rosa@x.test", "You’re going: Money talk", true]]);
  });
});

describe("event covers", () => {
  const COVER = "https://images.example/supper.jpg?w=1200";
  const ADMIN = "00000000-0000-4000-8000-0000000000ad";
  const adminCtx = () => {
    vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-cal-covers-")));
    const db = openDb(":memory:");
    const now = new Date().toISOString();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'A', 'a@x.test', 1, ?, ?)`).run(ADMIN, now, now);
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
    return { db, actor: { id: ADMIN, email: "a@x.test" } };
  };

  it("adds a same-origin coverSrc and leaves the real coverImageUrl alone", () => {
    const out = toPublicEvent(event("e1", { coverImageUrl: COVER }));
    expect(out.coverImageUrl).toBe(COVER);
    expect(out.coverSrc).toBe(`/media/covers/e1?v=${coverVersion(COVER)}`);
    expect(out.coverSrc).not.toContain("images.example");
    expect(toPublicEvent(event("e2", { coverImageUrl: "http://images.example/a.jpg" })).coverSrc).toBeNull();
    expect(toPublicEvent(event("e3")).coverSrc).toBeNull();
  });

  it("ignores a coverSrc sent by Cal", () => {
    const out = toPublicEvent(event("e1", { coverImageUrl: null, coverSrc: "https://evil.example/x.png" }));
    expect(out.coverSrc).toBeNull();
  });

  it("every list and detail read carries coverSrc", async () => {
    answer = eventsApi([event("e1", { coverImageUrl: COVER })]);
    expect((await listPublicEvents(plain.db)).events[0].coverSrc).toContain("/media/covers/e1?v=");
    expect((await getPublicEvent(plain, "e1")).coverSrc).toContain("/media/covers/e1?v=");
  });

  it("looks a cover up by uid only, with the event page's reach", async () => {
    answer = eventsApi([event("e1", { slug: "supper", coverImageUrl: COVER }), event("hid", { coverImageUrl: COVER, hidden: true }), event("none")]);
    expect(await coverSource(plain, "e1")).toEqual({ url: COVER, unlisted: false, membersOnly: false });
    expect(await coverSource(plain, "hid")).toEqual({ url: COVER, unlisted: true, membersOnly: false });
    expect(await coverSource(plain, "none")).toBeNull();
    expect(await coverSource(plain, "supper")).toBeNull(); // a slug is not a key
    expect(await coverSource(plain, "unknown")).toBeNull();
  });

  it("an admin save sends the original coverImageUrl back to Cal, and never coverSrc", async () => {
    const ctx = adminCtx();
    const stored = event("e1", { coverImageUrl: COVER, hidden: false, showAttendees: true });
    answer = (c) => ok(c.method === "PATCH" ? { ...stored, ...(c.body as object) } : stored);
    // What the form does: load the admin view, then send it back through the editor's own check.
    const loaded = await adminEvent(ctx, { uid: "e1" });
    expect(loaded.coverSrc).toContain("/media/covers/");
    const checked = checkEvent({ ...loaded, title: "New title" });
    if (!checked.ok) throw new Error("the loaded event should pass");
    calls = [];
    const saved = await saveAdminEvent(ctx, { uid: "e1", version: loaded.version, event: checked.value });
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect((patch.body as Record<string, unknown>).coverImageUrl).toBe(COVER);
    expect(patch.body).not.toHaveProperty("coverSrc");
    expect(saved.coverImageUrl).toBe(COVER);
  });

  it("refuses a coverSrc smuggled into a save", async () => {
    const ctx = adminCtx();
    const stored = event("e1", { coverImageUrl: COVER });
    answer = (c) => ok(c.method === "PATCH" ? { ...stored, ...(c.body as object) } : stored);
    await saveAdminEvent(ctx, { uid: "e1", version: 0, event: { ...stored, visibility: "public", coverSrc: "/media/covers/other?v=1" } });
    expect(calls.find((c) => c.method === "PATCH")!.body).not.toHaveProperty("coverSrc");
  });
});

describe("the RSVP proxy", () => {
  const rsvp = { name: "Rosa", email: "Rosa@X.test", status: "GOING" };
  it("posts to Cal's public endpoint with the visitor's IP and without the API key", async () => {
    answer = () => ok({ uid: "r1", status: "GOING", plusOnes: 0 });
    expect(await sendRsvp("evt1", rsvp, "203.0.113.9")).toEqual({ uid: "r1", status: "GOING", plusOnes: 0 });
    const [call] = calls;
    expect(call.url.href).toBe("http://cal-web.test/api/community-events/evt1/rsvp");
    expect(call.headers.get("cf-connecting-ip")).toBe("203.0.113.9");
    expect(call.headers.get("authorization")).toBeNull();
    expect(call.body).toEqual({ name: "Rosa", email: "rosa@x.test", status: "GOING" });
  });
  it("sends the stored uid on a change", async () => {
    answer = () => ok({ uid: "r1", status: "MAYBE", plusOnes: 0 });
    await sendRsvp("evt1", { ...rsvp, status: "MAYBE", rsvpUid: "r1" }, "unknown");
    expect(calls[0].body).toMatchObject({ rsvpUid: "r1", status: "MAYBE" });
    expect(calls[0].headers.get("cf-connecting-ip")).toBeNull();
  });
  it.each([
    [409, { error: "EVENT_FULL" }, "EVENT_FULL"],
    [409, { error: "RSVP_EXISTS" }, "RSVP_EXISTS"],
    [429, {}, "RATE_LIMITED"],
    [404, {}, "NOT_FOUND"],
    [400, {}, "BAD_REQUEST"],
    [500, {}, "UNAVAILABLE"],
  ])("maps %i %o", async (status, body, code) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    answer = () => Response.json(body, { status });
    await expect(sendRsvp("evt1", rsvp, "unknown")).rejects.toMatchObject({ code });
  });
  it("refuses bad input before any request", async () => {
    await expect(sendRsvp("evt1", { name: "", email: "no", status: "GOING" }, "unknown")).rejects.toBeInstanceOf(CalError);
    expect(calls).toEqual([]);
  });
});

describe("the seat-id rule", () => {
  const seated = {
    uid: "shared", title: "Group", start: future(2), end: future(3), status: "accepted", eventTypeId: 7,
    attendees: [
      { name: "Ann Seat", email: "ann@x.test", timeZone: "UTC", seatUid: "seat-a" },
      { name: "Bea Seat", email: "bea@x.test", timeZone: "UTC", seatUid: "seat-b" },
    ],
  };
  const api = (booking: object, more: (c: Call) => Response | undefined = () => undefined) => (c: Call) => {
    const extra = more(c);
    if (extra) return extra;
    if (c.url.pathname.endsWith("/me")) return ok({ username: "twc" });
    if (c.url.pathname.endsWith("/event-types")) return ok([{ id: 7, slug: "group", title: "Group", lengthInMinutes: 30, seats: { seatsPerTimeSlot: 3 } }]);
    return ok(booking);
  };
  it.each([[undefined], [null], ["wrong"], [""]])("a shared uid opens nothing with seat %s", async (seat) => {
    answer = api(seated);
    await expect(getPublicBooking("shared", seat)).rejects.toMatchObject({ status: 404 });
  });
  it("shows only that person's own details", async () => {
    answer = api(seated);
    const booking = await getPublicBooking("shared", "seat-b");
    expect(booking).toMatchObject({ seatUid: "seat-b", attendeeName: "Bea Seat", guestsAllowed: false });
    const out = JSON.stringify(booking);
    for (const leak of ["ann@x.test", "bea@x.test", "Ann", "seat-a"]) expect(out).not.toContain(leak);
  });
  it("a manage link's booking is read from Cal once a moment, and a client reading too many meets a 429 (audit A-13)", async () => {
    answer = api(seated);
    await getPublicBooking("shared", "seat-b", undefined, "198.51.100.40");
    await getPublicBooking("shared", "seat-b", undefined, "198.51.100.40");
    expect(calls.filter((c) => c.url.pathname.endsWith("/bookings/shared"))).toHaveLength(1);
    for (let n = 2; n < 60; n++) await getPublicBooking("shared", "seat-b", undefined, "198.51.100.40");
    await expect(getPublicBooking("shared", "seat-b", undefined, "198.51.100.40")).rejects.toMatchObject({ status: 429 });
    await expect(getPublicBooking("shared", "seat-b", undefined, "198.51.100.41")).resolves.toMatchObject({ seatUid: "seat-b" });
  });
  it("an old link names the booking that replaced it, never for a group session's seat", async () => {
    const old = { uid: "old", start: future(3), end: future(3), status: "cancelled", rescheduledToUid: "new", attendees: [{ name: "Solo", email: "solo@x.test", timeZone: "UTC" }] };
    answer = api(old);
    await expect(getPublicBooking("old")).resolves.toMatchObject({ status: "cancelled", movedTo: "new" });
    answer = api({ ...seated, rescheduledToUid: "new" });
    await expect(getPublicBooking("shared", "seat-a")).resolves.toMatchObject({ movedTo: null });
  });
  /** A booking whose guest list is Cal's: a POST of guests adds them, as Cal does. */
  const withGuests = (guests: string[]) => {
    const booking = { uid: "solo", start: future(3), end: future(3), status: "accepted", attendees: [{ name: "Solo", email: "solo@x.test", timeZone: "UTC" }], guests };
    return api(booking, (c) => {
      if (c.method !== "POST") return undefined;
      guests.push(...(c.body as { guests: { email: string }[] }).guests.map((g) => g.email));
      return ok({});
    });
  };
  it("a booking holds ten guests in all, however many times guests are added (audit A-19)", async () => {
    answer = withGuests(Array.from({ length: 9 }, (_, n) => `g${n}@x.test`));
    await expect(manageBooking("solo", { action: "guests", guests: ["a@x.test", "b@x.test"] })).rejects.toMatchObject({ status: 400, message: "This booking has room for 1 more guest." });
    // A guest already there, by case or by a +tag, is no new guest.
    await manageBooking("solo", { action: "guests", guests: ["G0@x.test", "g1+work@x.test", "a@x.test", "a@x.test"] });
    expect(calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([{ guests: [{ email: "a@x.test" }] }]);
    clearCalCache();
    await expect(manageBooking("solo", { action: "guests", guests: ["z@x.test"] })).rejects.toMatchObject({ status: 400, message: "This booking already has 10 guests." });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });
  it("two guest additions at once can't both fit under the cap", async () => {
    answer = withGuests(Array.from({ length: 8 }, (_, n) => `g${n}@x.test`));
    const both = await Promise.allSettled([
      manageBooking("solo", { action: "guests", guests: ["a@x.test", "b@x.test"] }),
      manageBooking("solo", { action: "guests", guests: ["c@x.test", "d@x.test"] }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });
  it("a seat id that isn't one opens nothing and asks Cal nothing", async () => {
    answer = api(seated);
    await expect(getPublicBooking("shared", "x".repeat(200))).rejects.toMatchObject({ status: 404 });
    expect(calls).toEqual([]);
  });
  it.each(["cancel", "reschedule", "guests"])("%s is refused without the person's seat", async (action) => {
    answer = api(seated);
    await expect(manageBooking("shared", { action, seatUid: "wrong", start: future(4), guests: ["g@x.test"] })).rejects.toMatchObject({ status: 404 });
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
  });
  it("cancels only her seat, with the reason Cal requires", async () => {
    answer = api(seated, (c) => (c.method === "POST" ? ok({ uid: "shared" }) : undefined));
    await manageBooking("shared", { action: "cancel", seatUid: "seat-a" });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url.pathname).toBe("/v2/bookings/shared/cancel");
    expect(post.body).toEqual({ seatUid: "seat-a", cancellationReason: "Cancelled by the attendee" });
  });
  it("reschedules her seat and returns the new uid and seat", async () => {
    answer = api(seated, (c) => (c.method === "POST" ? ok({ uid: "moved", seatUid: "seat-new" }) : undefined));
    const start = future(5);
    expect(await manageBooking("shared", { action: "reschedule", seatUid: "seat-a", start })).toEqual({ uid: "moved", seatUid: "seat-new" });
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ start, seatUid: "seat-a" });
  });
  it("answers a move sent again with where the first one went, though the old booking is over", async () => {
    let moves = 0;
    answer = (c) => (c.method === "POST" ? (moves++, ok({ uid: "moved", seatUid: "seat-new" })) : api(moves ? { ...seated, attendees: [] } : seated)(c));
    const move = { action: "reschedule", seatUid: "seat-a", start: future(5), attempt: "d".repeat(32) };
    expect(await manageBooking("shared", move)).toEqual({ uid: "moved", seatUid: "seat-new" });
    expect(await manageBooking("shared", move)).toEqual({ uid: "moved", seatUid: "seat-new" });
    expect(moves).toBe(1);
  });
  it("reads the booking from Cal again after a move that got no answer, since it may have gone through", async () => {
    let moved = false;
    answer = (c) => {
      if (c.method === "POST") { moved = true; return new Response("{}", { status: 502 }); }
      return api(moved ? { ...seated, status: "cancelled" } : seated)(c);
    };
    expect(await getPublicBooking("shared", "seat-a")).toMatchObject({ status: "accepted" });
    await expect(manageBooking("shared", { action: "reschedule", seatUid: "seat-a", start: future(5) })).rejects.toMatchObject({ status: expect.any(Number) });
    expect(await getPublicBooking("shared", "seat-a")).toMatchObject({ status: "cancelled" });
  });
  it("a group session takes no added guests", async () => {
    answer = api(seated);
    await expect(manageBooking("shared", { action: "guests", seatUid: "seat-a", guests: ["g@x.test"] })).rejects.toMatchObject({ status: 400 });
  });
  it("a one-to-one booking needs no seat", async () => {
    answer = api({ ...seated, attendees: [{ name: "Solo", email: "s@x.test", timeZone: "UTC" }] });
    expect(await getPublicBooking("shared")).toMatchObject({ seatUid: null, attendeeName: "Solo" });
  });
});

describe("slots and booking", () => {
  const types: { id: number; slug: string; title: string; lengthInMinutes: number; hidden?: boolean; bookingFields?: Record<string, unknown>[] }[] = [
    { id: 7, slug: "open", title: "Open", lengthInMinutes: 30, bookingFields: [{ slug: "topic", type: "text", label: "Topic", required: true }, { slug: "name", type: "name", isDefault: true }] },
    { id: 8, slug: "off", title: "Off", lengthInMinutes: 30, hidden: true },
  ];
  const api = (c: Call) => {
    if (c.url.pathname.endsWith("/me")) return ok({ username: "twc" });
    if (c.url.pathname.endsWith("/event-types")) return ok(types);
    if (c.url.pathname.endsWith("/slots")) return ok({ "2026-12-01": [{ start: "2026-12-01T15:00:00.000Z", bookingUid: "shared-key", seatsRemaining: 2, seatsBooked: 1, seatsTotal: 3 }] });
    return ok({ uid: "b1", seatUid: "s1" });
  };
  const range = { start: future(1), end: future(5), timeZone: "UTC" };
  it("drops a seated slot's shared booking uid", async () => {
    answer = api;
    const out = await getSlots({ eventTypeId: 7, ...range });
    expect(JSON.stringify(out)).not.toContain("shared-key");
    expect(out["2026-12-01"][0].seatsRemaining).toBe(2);
  });
  it("open times are read from Cal once a moment, and a client reading too many meets a 429 (audit A-13)", async () => {
    answer = api;
    await getSlots({ eventTypeId: 7, ...range }, "198.51.100.30");
    await getSlots({ eventTypeId: 7, ...range }, "198.51.100.30");
    expect(calls.filter((c) => c.url.pathname.endsWith("/slots"))).toHaveLength(1);
    for (let n = 2; n < 120; n++) await getSlots({ eventTypeId: 7, ...range }, "198.51.100.30");
    await expect(getSlots({ eventTypeId: 7, ...range }, "198.51.100.30")).rejects.toMatchObject({ status: 429 });
    await expect(getSlots({ eventTypeId: 7, ...range }, "198.51.100.31")).resolves.toBeTruthy();
  });
  it("the visitor cache, full of different reads, pushes out only its own oldest, never the event list (audit A-13)", async () => {
    answer = (c) => (c.url.searchParams.has("period") ? eventsApi([event("supper")])(c) : api(c));
    await listPublicEvents(plain.db, {});
    const lists = () => calls.filter((c) => c.url.searchParams.has("period")).length;
    const read = lists();
    const days = Array.from({ length: 520 }, (_, day) => ({ eventTypeId: 7, start: future(day + 1), end: future(day + 2), timeZone: "UTC" }));
    const slotsAt = (day: number) => days[day];
    const slotReads = () => calls.filter((c) => c.url.pathname.endsWith("/slots")).length;
    for (let day = 0; day < 520; day++) await getSlots(slotsAt(day));
    await listPublicEvents(plain.db, {});
    expect(lists()).toBe(read);
    // The oldest open times went (read from Cal again); the newest stayed.
    const before = slotReads();
    await getSlots(slotsAt(519));
    expect(slotReads()).toBe(before);
    await getSlots(slotsAt(0));
    expect(slotReads()).toBe(before + 1);
  });
  it("a time Cal just called taken is read again, not served from the cache", async () => {
    let taken = false;
    answer = (c) => (c.method === "POST" && c.url.pathname.endsWith("/bookings") ? (taken = true, Response.json({ status: "error", error: { message: "no_available_users_found_error" } }, { status: 400 })) : api(c));
    await getSlots({ eventTypeId: 7, ...range });
    await expect(createBooking({ ...form, responses: { topic: "Hi" } })).rejects.toMatchObject({ code: "SLOT_TAKEN" });
    expect(taken).toBe(true);
    await getSlots({ eventTypeId: 7, ...range });
    expect(calls.filter((c) => c.url.pathname.endsWith("/slots"))).toHaveLength(2);
  });
  it("won't show a hidden type's times", async () => {
    answer = api;
    await expect(getSlots({ eventTypeId: 8, ...range })).rejects.toMatchObject({ status: 404 });
  });
  const form = { eventTypeId: 7, start: future(2), name: "Rosa", email: "rosa@x.test", timeZone: "UTC", guests: [] };
  it("needs required answers, and sends only this type's own fields", async () => {
    answer = api;
    await expect(createBooking({ ...form, responses: {} })).rejects.toMatchObject({ status: 400 });
    expect(await createBooking({ ...form, responses: { topic: "Hello", injected: "x" } })).toEqual({ uid: "b1", seatUid: "s1" });
    expect((calls.find((c) => c.method === "POST")!.body as { bookingFieldsResponses: object }).bookingFieldsResponses).toEqual({ topic: "Hello" });
  });
  it("carries a number answer in the notes (this Cal refuses it as a field), and leaves blank answers out", async () => {
    types[0].bookingFields!.push({ slug: "count", type: "number", label: "Count", required: false }, { slug: "extra", type: "url", label: "Link", required: false });
    answer = api;
    await createBooking({ ...form, notes: "Hello", responses: { topic: "Hi", count: "7", extra: "" } });
    expect((calls.find((c) => c.method === "POST")!.body as { bookingFieldsResponses: object }).bookingFieldsResponses).toEqual({ topic: "Hi", notes: "Hello\nCount: 7" });
    await expect(createBooking({ ...form, responses: { topic: "Hi", count: "seven" } })).rejects.toThrow(/number for “Count”/);
    types[0].bookingFields!.splice(2);
  });
  it("answers a press sent again with the booking the first one made, only for the page that made it", async () => {
    let booked = false;
    answer = (c) => {
      if (c.method !== "POST") return api(c);
      if (booked) return Response.json({ status: "error", error: { message: "no_available_users_found_error" } }, { status: 400 });
      booked = true;
      return api(c);
    };
    const sent = { ...form, responses: { topic: "Hi" }, attempt: "a".repeat(32) };
    expect(await createBooking(sent)).toEqual({ uid: "b1", seatUid: "s1" });
    expect(await createBooking(sent)).toEqual({ uid: "b1", seatUid: "s1" });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    // Another page's mark, another address, or no mark at all: the time is simply taken.
    for (const other of [{ attempt: "b".repeat(32) }, { email: "bea@x.test" }, { attempt: undefined }]) {
      await expect(createBooking({ ...sent, ...other })).rejects.toMatchObject({ code: "SLOT_TAKEN" });
    }
  });
  it("says a changed press came too late, never that its changes were booked", async () => {
    answer = api;
    const sent = { ...form, responses: { topic: "Hi" }, attempt: "8".repeat(32) };
    await createBooking(sent);
    await expect(createBooking({ ...sent, notes: "Wheelchair access please" })).rejects.toMatchObject({ status: 409, code: "ALREADY_BOOKED" });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });
  it("asks Cal again for a press that was refused before", async () => {
    let taken = true;
    answer = (c) => (c.method === "POST" && taken ? Response.json({ status: "error", error: { message: "no_available_users_found_error" } }, { status: 400 }) : api(c));
    const sent = { ...form, responses: { topic: "Hi" }, attempt: "c".repeat(32) };
    await expect(createBooking(sent)).rejects.toMatchObject({ code: "SLOT_TAKEN" });
    taken = false;
    expect(await createBooking(sent)).toMatchObject({ uid: "b1" });
  });
  it("won't book a hidden type", async () => {
    answer = api;
    await expect(createBooking({ ...form, eventTypeId: 8, responses: {} })).rejects.toMatchObject({ status: 404 });
  });
});

describe("toPublicEventType", () => {
  it("never carries Cal’s price or currency out (the headshot price is PRICE.headshot, named only from plans.ts)", () => {
    const raw = { id: 7, slug: "headshot", title: "Headshot session", lengthInMinutes: 30, price: 15000, currency: "usd" };
    const type = toPublicEventType(raw as Parameters<typeof toPublicEventType>[0]);
    expect(type).not.toHaveProperty("price");
    expect(type).not.toHaveProperty("currency");
    expect(JSON.stringify(type)).not.toMatch(/15000|usd/);
  });
});

describe("members on the event page, and waitlists (0021)", () => {
  const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
  const [ADMIN, BEA, PIA] = ["a1", "b1", "c1"].map(id);
  let db: DB;
  const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
  const waiting = () => (db.prepare("select email, name, user_id from event_waitlist order by id").all() as object[]).map((r) => ({ ...r }));
  // Cal's owner RSVP list: Bea's own answer and someone else's, which must never reach her.
  let owner: { email: string; status: string; plusOnes: number; note: string | null }[] = [];
  const calWith = (events: RawEvent[]) => (c: Call) => {
    if (c.url.pathname.endsWith("/rsvps")) {
      if (c.method === "POST") return ok({ uid: "r9", ...(c.body as object) });
      return ok(owner.map((r, n) => ({ uid: `r${n}`, name: "X", createdAt: "", updatedAt: "", ...r })));
    }
    return eventsApi(events)(c);
  };
  const full = event("full", { capacity: 2, spotsLeft: 0, goingCount: 2 });
  const open = event("open", { capacity: 5, spotsLeft: 3 });
  // Each test gets its own IP, so the shared per-IP limit never decides a result here.
  let ip = 0;
  const post = (body: unknown) => {
    const text = JSON.stringify(body);
    return new Request("http://app.test/api/gatherings/full/waitlist", {
      method: "POST", body: text, headers: { "content-type": "application/json", "content-length": String(text.length), "cf-connecting-ip": `198.51.100.${ip}` },
    });
  };

  beforeEach(() => {
    ip++;
    vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-cal-")));
    db = openDb(":memory:");
    const now = new Date().toISOString();
    for (const [who, name] of [[ADMIN, "Ada"], [BEA, "Bea"], [PIA, "Pia"]]) {
      db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`).run(who, name, `${who}@x.test`, now, now);
    }
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
    db.prepare("update profiles set status = 'approved', full_name = 'Bea Baker' where id = ?").run(BEA);
    owner = [{ email: `${BEA}@X.test`, status: "GOING", plusOnes: 2, note: "Vegetarian" }, { email: "other@x.test", status: "MAYBE", plusOnes: 0, note: null }];
    answer = calWith([full, open]);
  });

  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => undefined);
  afterEach(() => { vi.useRealTimers(); });
  describe("with Cal hung (audit A-32)", () => {

    it("the members' feed answers 503 rather than a stale copy, so calendar apps keep theirs", async () => {
      expect((await memberFeedEvents(as(BEA))).map((e) => e.uid)).toContain("full");
      const error = quiet();
      await expect(hungRefresh(() => memberFeedEvents(as(BEA)))).rejects.toMatchObject({ status: 503 });
      expect(error).toHaveBeenCalledWith("[cal] refresh failed; serving the last good copy");
      error.mockRestore();
    });

    it("the public feed answers 503 rather than a stale copy too (A-33)", async () => {
      expect((await publicFeedEvents(db)).map((e) => e.uid)).toContain("full");
      const error = quiet();
      await expect(hungRefresh(() => publicFeedEvents(db))).rejects.toMatchObject({ status: 503 });
      error.mockRestore();
    });

    it("a copy from before a write is never served", async () => {
      expect((await listPublicEvents(db, {})).events.map((e) => e.uid)).toContain("full");
      await setMemberRsvp(as(BEA), { eventId: "open", status: "GOING" });
      const error = quiet();
      await expect(hungRefresh(() => listPublicEvents(db, {}))).rejects.toMatchObject({ status: 503 });
      error.mockRestore();
    });
  });

  it("a list read that a write overtook is never kept as the last good copy", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const before = calWith([full, open, event("gone")]);
    const after = answer;
    let held = true;
    answer = ((c: Call) => (held && c.url.searchParams.has("period") ? gate.then(() => before(c)) : after(c))) as unknown as typeof answer;
    const reading = listPublicEvents(db, {});
    await vi.waitFor(() => expect(calls.filter((c) => c.url.searchParams.has("period"))).toHaveLength(2));
    held = false;
    await setMemberRsvp(as(BEA), { eventId: "open", status: "GOING" });
    release();
    await reading;
    const error = quiet();
    const later = await hungRefresh(() => listPublicEvents(db, {})).then((list) => list.events.map((e) => e.uid), () => []);
    expect(later).not.toContain("gone");
    error.mockRestore();
  });

  it("a waitlist join that Cal fails leaves the pages' list where it was", async () => {
    await listPublicEvents(db, {});
    const lists = () => calls.filter((c) => c.url.searchParams.has("period")).length;
    const read = lists();
    const before = answer;
    answer = (c) => (c.url.pathname.endsWith("/community-events/full") ? Response.json({ status: "error" }, { status: 500 }) : before(c));
    const error = quiet();
    await expect(setMemberWaitlist(as(BEA), { eventId: "full", on: true })).rejects.toMatchObject({ status: 503 });
    error.mockRestore();
    await listPublicEvents(db, {});
    expect(lists()).toBe(read);
  });

  it("a cancelled appointment keeps the event list's last good copy: it changed no event", async () => {
    expect((await listPublicEvents(db, {})).events.map((e) => e.uid)).toContain("full");
    const before = answer;
    answer = (c) => {
      if (c.url.pathname.endsWith("/bookings/b9")) return ok({ uid: "b9", start: future(3), end: future(3), status: "accepted", attendees: [{ name: "Solo", email: "solo@x.test", timeZone: "UTC" }] });
      if (c.url.pathname.endsWith("/bookings/b9/cancel")) return ok({});
      return before(c);
    };
    await manageBooking("b9", { action: "cancel" });
    const error = quiet();
    expect((await hungRefresh(() => listPublicEvents(db, {}))).events.map((e) => e.uid)).toContain("full");
    error.mockRestore();
  });

  it("an unknown event's waitlist is Cal's 404, said as before, and the pages stop offering it", async () => {
    await listPublicEvents(db, {});
    const lists = () => calls.filter((c) => c.url.searchParams.has("period")).length;
    const read = lists();
    await expect(setMemberWaitlist(as(BEA), { eventId: "nope", on: true })).rejects.toMatchObject({ status: 404, message: "That event wasn’t found." });
    await listPublicEvents(db, {});
    expect(lists()).toBeGreaterThan(read);
  });

  it("reads only her own answer, matched by her account's email", async () => {
    expect(await memberEventRsvp(as(BEA), { eventId: "full" })).toEqual({ status: "GOING", plusOnes: 2, waitlisted: false });
    owner = [];
    clearCalCache();
    expect(await memberEventRsvp(as(BEA), { eventId: "full" })).toEqual({ status: null, plusOnes: 0, waitlisted: false });
  });

  it("a status change keeps her note, and her guests only while she is Going (the owner endpoint overwrites the whole RSVP)", async () => {
    await setMemberRsvp(as(BEA), { eventId: "full", status: "GOING" });
    expect(calls.at(-1)!.body).toEqual({ name: "Bea Baker", email: `${BEA}@x.test`, status: "GOING", plusOnes: 2, note: "Vegetarian" });
    await setMemberRsvp(as(BEA), { eventId: "full", status: "MAYBE" });
    expect(calls.at(-1)!.body).toEqual({ name: "Bea Baker", email: `${BEA}@x.test`, status: "MAYBE", plusOnes: 0, note: "Vegetarian" });
    await setMemberRsvp(as(BEA), { eventId: "full", going: false });
    expect(calls.at(-1)!.body).toMatchObject({ status: "NOT_GOING", plusOnes: 0 });
    await expect(setMemberRsvp(as(BEA), { eventId: "full", status: "WAITLIST" })).rejects.toThrow();
  });

  it("guests Cal kept from an answer that is no longer Going neither refuse her the last seat nor take one", async () => {
    answer = calWith([event("full", { capacity: 2, spotsLeft: 1, goingCount: 1 })]);
    owner = [{ email: `${BEA}@x.test`, status: "MAYBE", plusOnes: 2, note: null }];
    clearCalCache();
    await setMemberRsvp(as(BEA), { eventId: "full", status: "GOING" });
    expect(calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([{ name: "Bea Baker", email: `${BEA}@x.test`, status: "GOING", plusOnes: 0 }]);
  });

  it("a visitor's RSVP and a member's tap for the last seat take turns: one of them is refused", async () => {
    let left = 1;
    let visitor: Promise<string> | undefined;
    owner = [];
    clearCalCache();
    answer = (async (c: Call) => {
      if (c.method === "POST") {
        // The visitor's own endpoint counts the seats, as Cal does; the owner's takes any answer.
        if (c.url.pathname.endsWith("/rsvp") && left < 1) return Response.json({ status: "error", error: { code: "EVENT_FULL", message: "Full" } }, { status: 409 });
        left--;
        return ok({ uid: "r1", status: "GOING", plusOnes: 0 });
      }
      const read = calWith([event("full", { capacity: 2, spotsLeft: left, goingCount: 2 - left })])(c);
      if (!visitor && c.url.pathname.endsWith("/community-events/full")) {
        // The member has read one seat left; the visitor presses RSVP before the member's answer is written.
        visitor = rsvpRequest(post({ name: "Vi", email: "vi@x.test", status: "GOING" }), "full", db).then((r) => (r.ok ? "seated" : "refused"));
        for (let turn = 0; turn < 25; turn++) await new Promise((done) => setImmediate(done));
      }
      return read;
    }) as unknown as typeof answer;
    await setMemberRsvp(as(BEA), { eventId: "full", status: "GOING" });
    expect(await visitor).toBe("refused");
    expect(left).toBe(0);
  });

  it("a ticket bought signed out with her own address is hers, and her seat comes back only while nobody else is paying for it", async () => {
    answer = calWith([event("full", { capacity: 2, spotsLeft: 1, goingCount: 1 })]);
    owner = [{ email: `${BEA}@x.test`, status: "NOT_GOING", plusOnes: 0, note: null }];
    clearCalCache();
    setAccess(db, "full", { kind: "ticketed", memberPrice: "$15", guestPrice: "$30", memberCents: 1500, guestCents: 3000, online: true });
    const ticket = db.prepare("insert into event_tickets (id, purpose, subject, event_uid, email, name, kind, cents, status, created_at, expires_at) values (?, 'ticket', 'full', 'full', ?, 'X', 'guest', 3000, ?, 1, ?)");
    ticket.run("ticket-of-bea-0001", `${BEA}@x.test`, "seated", 2);
    expect(await memberEventRsvp(as(BEA), { eventId: "full" })).toMatchObject({ ticket: true });
    ticket.run("ticket-of-bo-00001", "bo@x.test", "open", Date.now() + 600_000);
    calls = [];
    await expect(setMemberRsvp(as(BEA), { eventId: "full", status: "GOING" })).rejects.toMatchObject({ status: 409, code: "EVENT_FULL" });
    db.prepare("update event_tickets set status = 'paid' where id = 'ticket-of-bo-00001'").run();
    await expect(setMemberRsvp(as(BEA), { eventId: "full", status: "GOING" })).rejects.toMatchObject({ code: "EVENT_FULL" });
    expect(calls.some((c) => c.body)).toBe(false);
    // A page left past its time holds nothing.
    db.prepare("update event_tickets set status = 'open', expires_at = 2 where id = 'ticket-of-bo-00001'").run();
    await setMemberRsvp(as(BEA), { eventId: "full", status: "GOING" });
    expect(calls.filter((c) => c.body)).toHaveLength(1);
  });

  it("the last seat goes to one of two asking at the same moment: a member's Going and a paid ticket", async () => {
    let going = 1;
    answer = (c) => {
      if (c.url.pathname.endsWith("/rsvps")) {
        if (c.method !== "POST") return ok([]);
        if ((c.body as { status: string }).status === "GOING") going++;
        return ok({ uid: "r1", status: "GOING" });
      }
      return eventsApi([event("last", { capacity: 2, spotsLeft: 2 - going, goingCount: going })])(c);
    };
    clearCalCache();
    const both = await Promise.allSettled([setMemberRsvp(as(BEA), { eventId: "last", status: "GOING" }), seatTicket(db, "last", { name: "New", email: "new@x.test" }, true)]);
    expect(both.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
    expect((both[1] as PromiseRejectedResult).reason).toMatchObject({ code: "EVENT_FULL" });
    expect(going).toBe(2);
  });

  it("takes Going on a full event only from someone who has her seat already", async () => {
    owner = [];
    clearCalCache();
    await expect(setMemberRsvp(as(BEA), { eventId: "full", status: "GOING" })).rejects.toMatchObject({ status: 409, code: "EVENT_FULL" });
    expect(calls.some((c) => c.body)).toBe(false);
    await setMemberRsvp(as(BEA), { eventId: "full", status: "MAYBE" });
    expect(calls.at(-1)!.body).toMatchObject({ status: "MAYBE" });
  });

  it("joins only a full, scheduled, upcoming event, once, and leaves it", async () => {
    await expect(setMemberWaitlist(as(BEA), { eventId: "open", on: true })).rejects.toMatchObject({ code: "SPOTS_OPEN" });
    calls = [];
    await setMemberWaitlist(as(BEA), { eventId: "full", on: true });
    // One event read fresh, not the whole list again.
    expect(calls.some((c) => c.url.pathname.endsWith("/community-events/full"))).toBe(true);
    expect(calls.some((c) => c.url.searchParams.has("period"))).toBe(false);
    await setMemberWaitlist(as(BEA), { eventId: "full", on: true });
    expect(waiting()).toEqual([{ email: `${BEA}@x.test`, name: "Bea Baker", user_id: BEA }]);
    expect((await memberEventRsvp(as(BEA), { eventId: "full" })).waitlisted).toBe(true);
    await setMemberWaitlist(as(BEA), { eventId: "full", on: false });
    expect(waiting()).toEqual([]);
    answer = calWith([{ ...full, status: "CANCELLED" }]);
    await expect(setMemberWaitlist(as(BEA), { eventId: "full", on: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("a full event paid at the door (SYE-69) takes a guest's and a member's waitlist place; ticketed without it, neither", async () => {
    setAccess(db, "full", { kind: "ticketed", memberPrice: "$15", guestPrice: "$30", atDoor: true });
    expect(await (await waitlistRequest(db, post({ name: "Rosa", email: "rosa@x.test" }), "full")).json()).toEqual({ waitlisted: true });
    await setMemberWaitlist(as(BEA), { eventId: "full", on: true });
    expect(waiting().map((w) => (w as { email: string }).email)).toEqual(["rosa@x.test", `${BEA}@x.test`]);
    db.prepare("delete from event_waitlist").run();
    setAccess(db, "full", { kind: "ticketed", memberPrice: "$15", guestPrice: "$30" });
    expect(await (await waitlistRequest(db, post({ name: "Rosa", email: "rosa@x.test" }), "full")).json()).toMatchObject({ code: "NOT_FOR_GUESTS" });
    await expect(setMemberWaitlist(as(BEA), { eventId: "full", on: true })).rejects.toMatchObject({ code: "TICKETS_SOON" });
    expect(waiting()).toEqual([]);
    setAccess(db, "full", null);
  });

  it("a guest joins with name and email only; a second join can't rename someone's place", async () => {
    const first = await waitlistRequest(db, post({ name: "Rosa", email: "Rosa@X.test", status: "GOING", note: "hi" }), "full");
    expect(await first.json()).toEqual({ waitlisted: true });
    await waitlistRequest(db, post({ name: "Mallory", email: "rosa@x.test" }), "full");
    expect(waiting()).toEqual([{ email: "rosa@x.test", name: "Rosa", user_id: null }]);
    const bad = await waitlistRequest(db, post({ name: "", email: "no" }), "full");
    expect(bad.status).toBe(400);
    expect((await waitlistRequest(db, post({ name: "Vi", email: "vi@x.test" }), "open")).status).toBe(409);
  });

  it("C's 40-id run meets a 429: a new event id earns one address no more tries (audit A-13)", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 40; i++) statuses.push((await waitlistRequest(db, post({ name: "Vi", email: "vi@x.test" }), `made-up-${i}`)).status);
    expect(statuses.slice(0, 30).every((s) => s !== 429)).toBe(true);
    expect(statuses.slice(30)).toEqual(Array(10).fill(429));
  });

  it("refuses a malformed event id before it is counted", async () => {
    for (let i = 0; i < 40; i++) expect((await waitlistRequest(db, post({ name: "Vi", email: "vi@x.test" }), "not/an id")).status).toBe(400);
    expect((await waitlistRequest(db, post({ name: "Vi", email: "vi@x.test" }), "full")).status).toBe(200);
  });

  it("Add as going from the waitlist is refused, before Cal hears of it, for someone who has left it", async () => {
    answer = calWith([full]);
    const rsvp = { name: "Rosa", email: "Rosa@x.test", status: "GOING" };
    await expect(addAdminRsvp(as(ADMIN), { uid: "full", rsvp, waitlisted: true })).rejects.toMatchObject({ status: 409, code: "NOT_WAITING" });
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
    await waitlistRequest(db, post({ name: "Rosa", email: "rosa@x.test" }), "full");
    // Full, and the admin's page didn't know: she is asked first, and nothing is written until she says so.
    calls = [];
    await expect(addAdminRsvp(as(ADMIN), { uid: "full", rsvp, waitlisted: true })).rejects.toMatchObject({ status: 409, code: "EVENT_FULL" });
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
    expect(waiting()).toHaveLength(1);
    await addAdminRsvp(as(ADMIN), { uid: "full", rsvp, waitlisted: true, over: true });
    expect(waiting()).toEqual([]);
  });

  it("a seat after all takes her off the waitlist, through any path", async () => {
    await waitlistRequest(db, post({ name: "Rosa", email: "rosa@x.test" }), "full");
    await waitlistRequest(db, post({ name: "Vi", email: "vi@x.test" }), "full");
    await setMemberWaitlist(as(BEA), { eventId: "full", on: true });
    expect(waiting()).toHaveLength(3);
    await addAdminRsvp(as(ADMIN), { uid: "full", rsvp: { name: "Rosa", email: "rosa@x.test", status: "GOING" } });
    await setMemberRsvp(as(BEA), { eventId: "full", status: "GOING" });
    answer = (c) => (c.url.pathname.endsWith("/rsvp") ? ok({ uid: "r1", status: "GOING", plusOnes: 0 }) : calWith([full])(c));
    const seat = post({ name: "Vi", email: "VI@x.test", status: "GOING" });
    expect((await rsvpRequest(seat, "full", db)).status).toBe(200);
    expect(waiting()).toEqual([]);
  });

  it("a visitor who can't come leaves the waitlist; Maybe keeps her place", async () => {
    await waitlistRequest(db, post({ name: "Vi", email: "vi@x.test" }), "full");
    let status = "MAYBE";
    answer = (c) => (c.url.pathname.endsWith("/rsvp") ? ok({ uid: "r1", status, plusOnes: 0 }) : calWith([full])(c));
    expect((await rsvpRequest(post({ name: "Vi", email: "vi@x.test", status }), "full", db)).status).toBe(200);
    expect(waiting()).toHaveLength(1);
    status = "NOT_GOING";
    expect((await rsvpRequest(post({ name: "Vi", email: "VI@x.test", status }), "full", db)).status).toBe(200);
    expect(waiting()).toEqual([]);
  });

  it("only an admin reads the waitlist, first come first", async () => {
    await waitlistRequest(db, post({ name: "Rosa", email: "rosa@x.test" }), "full");
    await setMemberWaitlist(as(BEA), { eventId: "full", on: true });
    expect(adminWaitlist(as(ADMIN), { uid: "full" }).map(({ name, email, member }) => ({ name, email, member }))).toEqual([
      { name: "Rosa", email: "rosa@x.test", member: false }, { name: "Bea Baker", email: `${BEA}@x.test`, member: true },
    ]);
    for (const who of [null, PIA, BEA]) expect(() => adminWaitlist(as(who), { uid: "full" })).toThrow();
    await expect(memberEventRsvp(as(PIA), { eventId: "full" })).rejects.toThrow(/members only/i);
    await expect(setMemberWaitlist(as(null), { eventId: "full", on: true })).rejects.toThrow();
  });

  it("the account cards carry each event's slug, for their link, and whether it is full", async () => {
    answer = calWith([event("e1", { slug: "supper-club" }), full, open]);
    expect((await memberGatherings(as(BEA))).map((g) => [g.id, g.slug, g.full]).sort()).toEqual([
      ["e1", "supper-club", false], ["full", "full", true], ["open", "open", false],
    ]);
  });

  it("her plans for the account card: Going and Maybe from Cal and her waitlist places, in one call, only her own", async () => {
    const going = event("going", { goingCount: 2 });
    const maybe = event("maybe", { maybeCount: 1 });
    const no = event("no", { goingCount: 1 });
    const quiet = event("quiet");
    // Each event's owner list: her row (by her account's email, any case) beside someone else's Going.
    const hers: Record<string, string> = { going: "GOING", maybe: "MAYBE", no: "NOT_GOING", full: "NOT_GOING" };
    answer = (c) => {
      if (c.url.pathname.endsWith("/rsvps")) {
        const uid = decodeURIComponent(c.url.pathname.split("/").at(-2)!);
        const rows = [{ email: "other@x.test", status: "GOING" }, ...(hers[uid] ? [{ email: `${BEA}@X.test`, status: hers[uid] }] : [])];
        return ok(rows.map((r, n) => ({ uid: `r${n}`, name: "X", plusOnes: 0, note: null, createdAt: "", updatedAt: "", ...r })));
      }
      return eventsApi([going, maybe, no, quiet, full, open])(c);
    };
    await setMemberWaitlist(as(BEA), { eventId: "full", on: true });
    await waitlistRequest(db, post({ name: "Rosa", email: "rosa@x.test" }), "full");
    calls = [];
    const plans = await memberPlans(as(BEA));
    expect([...plans].sort((a, b) => a.eventId.localeCompare(b.eventId))).toEqual([
      { eventId: "full", status: null, waitlisted: true },
      { eventId: "going", status: "GOING", waitlisted: false },
      { eventId: "maybe", status: "MAYBE", waitlisted: false },
    ]);
    // An event nobody has answered is never asked about.
    expect(calls.filter((c) => /\/(quiet|open)\/rsvps$/.test(c.url.pathname))).toEqual([]);
    expect(await memberRsvps(as(BEA))).toEqual(["going"]);
    await expect(memberPlans(as(PIA))).rejects.toThrow(/members only/i);
  });
});

describe("her event passport (My profile)", () => {
  const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
  const [BEA, PIA] = ["b5", "c5"].map(id);
  const as = (db: DB, who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });

  it("counts by kind the events that are over and that she said yes to, nothing else, and members only", async () => {
    const db = openDb(":memory:");
    const now = new Date().toISOString();
    for (const who of [BEA, PIA]) db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(who, `${who}@x.test`, now, now);
    db.prepare("update profiles set status = 'approved' where id = ?").run(BEA);
    const gone = (uid: string, over: Partial<RawEvent> = {}) => event(uid, { startTime: future(-3), endTime: future(-2), goingCount: 1, ...over });
    const past = [
      gone("c1", { category: "Coffee Connection" }), gone("c2", { title: "Sunday Coffee", category: "Astoria" }), gone("p1", { category: "Expert Panel" }), gone("o1", { title: "Book swap" }),
      gone("no", { category: "Coffee Connection" }), gone("off", { category: "Coffee Connection", status: "CANCELLED" }), gone("quiet", { category: "Coffee Connection", goingCount: 0 }),
      gone("moved", { category: "Coffee Connection" }),
    ];
    db.prepare("insert into event_settings (event_uid, rsvp_url) values ('moved', 'https://partiful.com/e/abc')").run();
    const soon = event("soon", { category: "Coffee Connection", goingCount: 1 });
    const asked: string[] = [];
    answer = (c) => {
      const uid = /community-events\/([^/]+)\/rsvps$/.exec(c.url.pathname)?.[1];
      if (uid) {
        asked.push(uid);
        return ok([{ uid: "r0", name: "X", email: "other@x.test", status: "GOING" }, { uid: "r1", name: "Bea", email: `${BEA}@X.test`, status: uid === "no" ? "NOT_GOING" : "GOING" }]);
      }
      return ok(c.url.searchParams.get("period") === "past" ? past : [soon]);
    };
    const passport = await memberPassport(as(db, BEA));
    expect(passport).toEqual({ kinds: [0, 2, 1, 0, 0, 0, 0, 0], other: 1 });
    expect(passportLine(passport)).toBe("2 coffees · 1 panel · 1 other event");
    // Never asked about: one still to come, one nobody said yes to, a cancelled one, one whose RSVPs are elsewhere.
    expect(asked.sort()).toEqual(["c1", "c2", "no", "o1", "p1"]);
    await expect(memberPassport(as(db, PIA))).rejects.toThrow(/members only/i);
    await expect(memberPassport(as(db, null))).rejects.toThrow();
  });

  it("says nothing before her first, and names events of no known kind plainly", () => {
    expect(passportLine({ kinds: [0, 0, 0, 0, 0, 0, 0, 0], other: 0 })).toBeNull();
    expect(passportLine({ kinds: [0, 0, 0, 0, 0, 0, 0, 0], other: 3 })).toBe("3 events");
    expect(passportLine({ kinds: [1, 6, 2, 1, 0, 0, 0, 1], other: 0 })).toBe("6 coffees · 2 panels · 1 Zoom · 1 market · 1 happy hour");
  });
});

describe("RSVPs on Partiful or Luma (0024)", () => {
  const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
  const [ADMIN, BEA] = ["a3", "b3"].map(id);
  const PARTIFUL: OutsideRsvp = { place: "partiful", url: "https://partiful.com/e/abc", lumaId: null };
  const LUMA: OutsideRsvp = { place: "luma", url: "https://luma.com/abc", lumaId: "evt-Ab12" };
  const busy = event("busy", { capacity: 5, spotsLeft: 0, goingCount: 5, maybeCount: 2, attendees: ["Rosa Diaz"] });
  let db: DB;
  let patchStatus = 200;
  const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
  const writes = () => calls.filter((c) => c.method !== "GET");
  let ip = 0;
  const post = (path: string, body: unknown) => {
    const text = JSON.stringify(body);
    return new Request(`http://app.test/api/gatherings/busy/${path}`, {
      method: "POST", body: text, headers: { "content-type": "application/json", "content-length": String(text.length), "cf-connecting-ip": `203.0.113.${ip}` },
    });
  };

  beforeEach(() => {
    ip++;
    patchStatus = 200;
    vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-cal-rsvp-")));
    db = openDb(":memory:");
    const now = new Date().toISOString();
    for (const who of [ADMIN, BEA]) db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(who, `${who}@x.test`, now, now);
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
    db.prepare("update profiles set status = 'approved' where id = ?").run(BEA);
    answer = (c) => {
      if (c.method === "PATCH" && patchStatus !== 200) return new Response("down", { status: patchStatus });
      if (c.url.pathname.endsWith("/rsvps")) return ok([{ uid: "r1", name: "Bea", email: `${BEA}@x.test`, status: "GOING", plusOnes: 0, note: null, createdAt: "", updatedAt: "" }]);
      if (c.url.searchParams.has("period") || c.url.pathname.endsWith("/me")) return eventsApi([busy])(c);
      return ok({ ...busy, uid: /community-events\/([\w-]+)/.exec(c.url.pathname)?.[1] ?? "fresh" });
    };
  });

  it.each([
    ["https://partiful.com/e/abc", "partiful", "https://partiful.com/e/abc"],
    ["https://www.partiful.com/e/abc?c=xyz#top", "partiful", "https://www.partiful.com/e/abc"],
    ["https://lu.ma/abc", "luma", "https://lu.ma/abc"],
    ["https://luma.com/event/evt-Ab12", "luma", "https://luma.com/event/evt-Ab12"],
    ["https://luma.com:443/abc?tk=secret&pk=g-1", "luma", "https://luma.com/abc"],
    ["  HTTPS://LUMA.COM/Abc ", "luma", "https://luma.com/Abc"],
  ])("takes %s as the page's address alone, without a guest's own key", (value, place, url) => {
    expect(outsideLink(value)).toEqual({ place, url });
  });
  it.each([
    "http://luma.com/abc", "https://luma.com", "https://luma.com/", "https://luma.com:8443/abc", "https://me:pw@luma.com/abc", "https://me@luma.com/abc",
    "https://luma.com.evil.test/abc", "https://evil.test/luma.com", "https://luma.com./abc", "https://notluma.com/abc", "https://constructor/abc",
    // Addresses only the host (or one guest) can open, the likeliest wrong paste among them: Luma's Manage page.
    "https://luma.com/event/manage/evt-abc/overview", "https://luma.com/join/g-abc", "https://luma.com/e/ticket/evt-abc", "https://luma.com/home", "https://luma.com/create",
    "https://partiful.com/events", "https://partiful.com/e/", "https://partiful.com/e/abc/edit",
    "javascript:alert(1)//luma.com/a", "//luma.com/abc", "luma.com/abc", "", `https://luma.com/${"a".repeat(500)}`,
  ])("refuses %s", (value) => {
    expect(outsideLink(value)).toBeNull();
  });

  it("tells the day-before reminder where an event's RSVPs moved, and nothing for one that takes its own", async () => {
    const start = Date.parse("2027-01-12T23:00:00Z"); // 6 pm in New York
    const at = { startTime: new Date(start).toISOString(), endTime: new Date(start + 7_200_000).toISOString() };
    answer = (c) => (c.url.pathname.endsWith("/rsvps") ? ok([]) : eventsApi([event("moved", at), event("ours", at)])(c));
    clearCalCache();
    setOutsideRsvp(db, "moved", { place: "partiful", url: "https://partiful.com/e/abc", lumaId: null });
    const due = await eventsTomorrow(db, start - 86_400_000);
    expect(due.map((e) => [e.uid, e.elsewhere])).toEqual([["moved", { name: "Partiful", url: "https://partiful.com/e/abc" }], ["ours", undefined]]);
  });

  it("the editor's check: the link must be that place's, and only Luma's id is kept from its embed code", () => {
    const check = (rsvp: unknown) => checkEvent({ ...busy, visibility: "public", rsvp });
    const value = (rsvp: unknown) => { const c = check(rsvp); if (!c.ok) throw new Error(JSON.stringify(c.errors)); return c.value; };
    const errors = (rsvp: unknown) => { const c = check(rsvp); return c.ok ? {} : c.errors; };
    expect(value(undefined)).not.toHaveProperty("rsvp");
    expect(value(null).rsvp).toBeNull();
    expect(value({ place: "partiful", url: PARTIFUL.url, lumaId: "evt-Ab12" }).rsvp).toEqual(PARTIFUL);
    expect(value({ place: "luma", url: LUMA.url, lumaId: "" }).rsvp).toEqual({ ...LUMA, lumaId: null });
    for (const lumaId of ["evt-Ab12", `<iframe src="https://luma.com/embed/event/evt-Ab12/simple" width="600"></iframe>`]) {
      expect(value({ place: "luma", url: LUMA.url, lumaId }).rsvp).toEqual(LUMA);
    }
    // What the form sends, checked again on the server, stays the same.
    expect(value(value(LUMA).rsvp).rsvp).toEqual(LUMA);
    expect(errors({ place: "partiful", url: LUMA.url, lumaId: null })).toHaveProperty("rsvpUrl");
    expect(errors({ place: "luma", url: "", lumaId: null })).toHaveProperty("rsvpUrl");
    expect(errors({ place: "luma", url: LUMA.url, lumaId: "<script>" })).toHaveProperty("lumaId");
    expect(errors({ place: "luma", url: LUMA.url, lumaId: `evt-${"a".repeat(80)}` })).toHaveProperty("lumaId");
    expect(errors({ place: "eventbrite", url: "https://eventbrite.com/e/1", lumaId: null })).toHaveProperty("rsvpUrl");
    expect(errors("partiful")).toHaveProperty("rsvpUrl");
  });

  it("no read for visitors or members carries our numbers or names; the admin's keeps them", async () => {
    setOutsideRsvp(db, "busy", PARTIFUL);
    const empty = { rsvp: PARTIFUL, capacity: null, spotsLeft: null, goingCount: 0, maybeCount: 0, attendees: [] };
    expect((await listPublicEvents(db)).events[0]).toMatchObject(empty);
    expect((await listMemberEvents(as(BEA))).events[0]).toMatchObject(empty);
    expect(await getPublicEvent(as(null), "busy")).toMatchObject(empty);
    expect((await memberGatherings(as(BEA)))[0]).toMatchObject({ full: false, rsvp: PARTIFUL });
    expect((await publicGatherings(db, ""))[0]).toMatchObject({ full: false, rsvp: PARTIFUL });
    const real = { rsvp: PARTIFUL, capacity: 5, goingCount: 5, maybeCount: 2 };
    expect((await adminEvents(as(ADMIN), {})).events[0]).toMatchObject(real);
    expect(await adminEvent(as(ADMIN), { uid: "busy" })).toMatchObject(real);
    expect(await memberPlans(as(BEA))).toEqual([]);
    expect(await memberRsvps(as(BEA))).toEqual([]);
  });

  it("an event without a link is as it was", async () => {
    expect((await listPublicEvents(db)).events[0]).toMatchObject({ rsvp: null, capacity: 5, goingCount: 5, attendees: ["Rosa"] });
    expect(await memberRsvps(as(BEA))).toEqual(["busy"]);
  });

  it("every RSVP and waitlist write is refused, naming the place, and Cal hears nothing", async () => {
    setOutsideRsvp(db, "busy", PARTIFUL);
    const refusal = { code: "RSVP_ELSEWHERE", status: 409, message: "RSVPs for this event are on Partiful." };
    const rsvp = { name: "Guest", email: "g@x.test", status: "GOING" };
    for (const response of [await rsvpRequest(post("rsvp", rsvp), "busy", db), await waitlistRequest(db, post("waitlist", rsvp), "busy")]) {
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: refusal.message, code: refusal.code });
    }
    await expect(setMemberRsvp(as(BEA), { eventId: "busy", status: "GOING" })).rejects.toMatchObject(refusal);
    await expect(setMemberRsvp(as(BEA), { eventId: "busy", going: false })).rejects.toMatchObject(refusal);
    for (const on of [true, false]) await expect(setMemberWaitlist(as(BEA), { eventId: "busy", on })).rejects.toMatchObject(refusal);
    await expect(addAdminRsvp(as(ADMIN), { uid: "busy", rsvp })).rejects.toMatchObject(refusal);
    expect(calls).toEqual([]);
    setOutsideRsvp(db, "busy", LUMA);
    await expect(setMemberRsvp(as(BEA), { eventId: "busy", status: "GOING" })).rejects.toThrow("RSVPs for this event are on Luma.");
  });

  it("a members-only event with a link still answers a visitor like an unknown one", async () => {
    setOutsideRsvp(db, "busy", PARTIFUL);
    setMembersOnly(db, "busy", true);
    const rsvp = { name: "Guest", email: "g@x.test", status: "GOING" };
    expect((await rsvpRequest(post("rsvp", rsvp), "busy", db)).status).toBe(404);
    expect((await waitlistRequest(db, post("waitlist", rsvp), "busy")).status).toBe(404);
    expect(await getPublicEvent(as(BEA), "busy")).toMatchObject({ membersOnly: true, rsvp: PARTIFUL });
    await expect(setMemberRsvp(as(BEA), { eventId: "busy", status: "GOING" })).rejects.toMatchObject({ code: "RSVP_ELSEWHERE" });
  });

  describe("saving it", () => {
    const body = (over: object) => ({ ...busy, visibility: "public", ...over });
    const stored = async (uid = "busy") => (await adminEvent(as(ADMIN), { uid })).rsvp;

    it("keeps it here, sends Cal the real capacity and nothing else, and goes back when cleared", async () => {
      const saved = await saveAdminEvent(as(ADMIN), { uid: "busy", version: 0, event: body({ rsvp: LUMA }) });
      expect(saved).toMatchObject({ rsvp: LUMA, capacity: 5 });
      expect(writes()[0].body).toMatchObject({ capacity: 5 });
      expect(writes()[0].body).not.toHaveProperty("rsvp");
      await saveAdminEvent(as(ADMIN), { uid: "busy", version: saved.version, event: body({ rsvp: null }) });
      expect(await stored()).toBeNull();
      expect((await listPublicEvents(db)).events[0]).toMatchObject({ capacity: 5, rsvp: null });
    });
    it("a save that says nothing about it changes nothing, and neither does changing who can see it", async () => {
      setOutsideRsvp(db, "busy", PARTIFUL);
      await saveAdminEvent(as(ADMIN), { uid: "busy", version: 0, event: body({ title: "New title", visibility: "members" }) });
      expect(await stored()).toEqual(PARTIFUL);
    });
    it("a new event can start with one", async () => {
      expect((await saveAdminEvent(as(ADMIN), { event: body({ rsvp: PARTIFUL }) })).rsvp).toEqual(PARTIFUL);
      expect(await stored("fresh")).toEqual(PARTIFUL);
    });
    it("changes nothing when Cal fails, or when the link is refused", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      setOutsideRsvp(db, "busy", PARTIFUL);
      patchStatus = 502;
      await expect(saveAdminEvent(as(ADMIN), { uid: "busy", version: 0, event: body({ rsvp: LUMA }) })).rejects.toMatchObject({ status: 503 });
      calls = [];
      await expect(saveAdminEvent(as(ADMIN), { uid: "busy", version: 1, event: body({ rsvp: { ...LUMA, url: "https://evil.test/a" } }) })).rejects.toThrow(/Luma/);
      // A change is checked as laid over the stored event, so Cal is read first; nothing is written.
      expect(writes()).toEqual([]);
      patchStatus = 200;
      expect(await stored()).toEqual(PARTIFUL);
    });
  });
});

describe("who an event is for (SYE-54)", () => {
  const ADMIN = "00000000-0000-4000-8000-0000000005a4";
  let db: DB;
  const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
  const post = (uid: string, path: string, body: unknown) => {
    const text = JSON.stringify(body);
    return new Request(`http://app.test/api/gatherings/${uid}/${path}`, {
      method: "POST", body: text, headers: { "content-type": "application/json", "content-length": String(text.length), "cf-connecting-ip": "198.51.100.54" },
    });
  };
  const access = (uid: string) => db.prepare("select access, member_price, guest_price from event_settings where event_uid = ?").get(uid);

  beforeEach(() => {
    vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-cal-access-")));
    db = openDb(":memory:");
    const now = new Date().toISOString();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(ADMIN, `${ADMIN}@x.test`, now, now);
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
    answer = eventsApi([event("nb"), event("panel"), event("coffee"), event("plain")]);
  });

  it("checks what an admin sets: a known kind, and a ticketed event names at least one price, as typed", () => {
    const base = { title: "Panel", startTime: future(2), endTime: future(3), timeZone: "America/New_York", visibility: "public" };
    expect(checkEvent({ ...base, access: { kind: "vip" } })).toMatchObject({ ok: false, errors: { access: expect.any(String) } });
    expect(checkEvent({ ...base, access: { kind: "ticketed", memberPrice: " ", guestPrice: "" } })).toMatchObject({ ok: false, errors: { memberPrice: expect.any(String) } });
    expect(checkEvent({ ...base, access: { kind: "ticketed", memberPrice: "x".repeat(41) } })).toMatchObject({ ok: false });
    expect(checkEvent({ ...base, access: { kind: "ticketed", memberPrice: " $30 ", guestPrice: "" } }))
      .toMatchObject({ ok: true, value: { access: { kind: "ticketed", memberPrice: "$30", guestPrice: null } } });
    // Prices belong to a ticketed event only.
    expect(checkEvent({ ...base, access: { kind: "members", memberPrice: "$30" } })).toMatchObject({ ok: true, value: { access: { kind: "members", memberPrice: null, guestPrice: null } } });
    expect(checkEvent({ ...base, access: null })).toMatchObject({ ok: true, value: { access: null } });
    expect(checkEvent(base)).toMatchObject({ ok: true });
    expect((checkEvent(base) as { value: object }).value).not.toHaveProperty("access");
  });

  it("the public list and page carry it; an event with none says nothing", async () => {
    setAccess(db, "nb", { kind: "members", memberPrice: null, guestPrice: null });
    setAccess(db, "panel", { kind: "ticketed", memberPrice: "$30", guestPrice: "$45" });
    const list = await listPublicEvents(db, { tab: "all" });
    expect(Object.fromEntries(list.events.map((e) => [e.uid, e.access]))).toEqual({
      nb: { kind: "members", memberPrice: null, guestPrice: null },
      panel: { kind: "ticketed", memberPrice: "$30", guestPrice: "$45" },
      coffee: null, plain: null,
    });
    expect((await getPublicEvent(as(null), "panel")).access).toEqual({ kind: "ticketed", memberPrice: "$30", guestPrice: "$45" });
  });

  it("a members' or ticketed event refuses a visitor's RSVP and waitlist before Cal hears of them; one open to guests or saying nothing takes it", async () => {
    setAccess(db, "nb", { kind: "members", memberPrice: null, guestPrice: null });
    setAccess(db, "panel", { kind: "ticketed", memberPrice: "$30", guestPrice: null });
    setAccess(db, "coffee", { kind: "guests", memberPrice: null, guestPrice: null });
    for (const uid of ["nb", "panel"]) {
      const refused = await rsvpRequest(post(uid, "rsvp", { name: "Guest", email: "g@x.test", status: "GOING" }), uid, db);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ code: "NOT_FOR_GUESTS" });
      const waitlist = await waitlistRequest(db, post(uid, "waitlist", { name: "Guest", email: "g@x.test" }), uid);
      expect(waitlist.status).toBe(409);
      expect(await waitlist.json()).toMatchObject({ code: "NOT_FOR_GUESTS" });
    }
    expect(calls).toEqual([]);
    expect(db.prepare("select count(*) as n from event_waitlist").get()).toEqual({ n: 0 });
    answer = (c) => (c.url.pathname.endsWith("/rsvp") ? ok({ uid: "r1", status: "GOING", plusOnes: 0 }) : eventsApi([event("coffee"), event("plain")])(c));
    for (const uid of ["coffee", "plain"]) {
      expect((await rsvpRequest(post(uid, "rsvp", { name: "Guest", email: `g-${uid}@x.test`, status: "GOING" }), uid, db)).status).toBe(200);
    }
  });

  it("shuts guests out before an outside RSVP link is named", async () => {
    setAccess(db, "nb", { kind: "members", memberPrice: null, guestPrice: null });
    setOutsideRsvp(db, "nb", { place: "partiful", url: "https://partiful.com/e/abc", lumaId: null });
    expect(await (await rsvpRequest(post("nb", "rsvp", { name: "Guest", email: "g@x.test", status: "GOING" }), "nb", db)).json()).toMatchObject({ code: "NOT_FOR_GUESTS" });
  });

  it("a guest who answered before can still have her link again", async () => {
    setAccess(db, "nb", { kind: "members", memberPrice: null, guestPrice: null });
    answer = (c) => (c.url.pathname.endsWith("/rsvps") ? ok([]) : eventsApi([event("nb")])(c));
    expect((await guestLinkAgainRequest(post("nb", "rsvp/link", { email: "g@x.test" }), "nb", db)).status).toBe(200);
  });

  it("the gatherings rows flag a ticketed event, for visitors and members alike, and no other", async () => {
    const MIA = "00000000-0000-4000-8000-0000000005c7";
    const now = new Date().toISOString();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Mia', ?, 1, ?, ?)`).run(MIA, `${MIA}@x.test`, now, now);
    db.prepare("update profiles set status = 'approved' where id = ?").run(MIA);
    setAccess(db, "panel", { kind: "ticketed", memberPrice: "$30", guestPrice: null });
    setAccess(db, "coffee", { kind: "guests", memberPrice: null, guestPrice: null });
    const flags = (rows: { id: string; ticketed?: boolean }[]) => Object.fromEntries(rows.map((g) => [g.id, !!g.ticketed]));
    for (const rows of [await publicGatherings(db, new Date(0).toISOString()), await memberGatherings(as(MIA))]) {
      expect(flags(rows)).toMatchObject({ panel: true, coffee: false, plain: false });
    }
  });

  it("a ticketed event takes no answer from a member, until tickets exist; a members' event takes hers", async () => {
    const BEA = "00000000-0000-4000-8000-0000000005b4";
    const now = new Date().toISOString();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Bea', ?, 1, ?, ?)`).run(BEA, `${BEA}@x.test`, now, now);
    db.prepare("update profiles set status = 'approved' where id = ?").run(BEA);
    setAccess(db, "panel", { kind: "ticketed", memberPrice: "$30", guestPrice: null });
    await expect(setMemberRsvp(as(BEA), { eventId: "panel", status: "GOING" })).rejects.toMatchObject({ status: 409, code: "TICKETS_SOON" });
    await expect(setMemberWaitlist(as(BEA), { eventId: "panel", on: true })).rejects.toMatchObject({ status: 409, code: "TICKETS_SOON" });
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
    // Her answers on the rest go to Cal: a members' event takes hers, and Can't go is never shut on a ticketed one.
    setAccess(db, "nb", { kind: "members", memberPrice: null, guestPrice: null });
    answer = (c) => (c.url.pathname.endsWith("/rsvps") ? ok([]) : c.method !== "GET" ? ok({ uid: "r1", status: "GOING", plusOnes: 0 }) : eventsApi([event("nb"), event("panel")])(c));
    await setMemberRsvp(as(BEA), { eventId: "nb", status: "GOING" });
    await setMemberRsvp(as(BEA), { eventId: "panel", status: "NOT_GOING" });
    expect(calls.filter((c) => c.method !== "GET").map((c) => [c.url.pathname.split("/")[3], (c.body as { status?: string })?.status])).toEqual([["nb", "GOING"], ["panel", "NOT_GOING"]]);
  });

  it("ticket amounts (SYE-79): an amount typed in either form is stored in cents with its label, other text stays a label", () => {
    expect(["30", "30.00", "$30", "$ 30", " $12.50 ", "0", "1000", "$1000.00"].map(priceCents)).toEqual([3000, 3000, 3000, 3000, 1250, 0, 100000, 100000]);
    expect(["", "$", "30.5", "$1,000", "1000.01", "10000", "$15, Zelle", "-5", "30 dollars"].map(priceCents)).toEqual(Array(9).fill(null));
    expect([3000, 1250, 5, 0].map(formatCents)).toEqual(["$30", "$12.50", "$0.05", "$0"]);
    const base = { title: "Workshop", startTime: future(2), endTime: future(3), timeZone: "America/New_York", visibility: "public", showAttendees: true };
    const accessOf = (access: object) => (checkEvent({ ...base, access }) as { ok: true; value: { access: object } }).value.access;
    // An amount is normalised to how it reads; a label that isn't one is kept as typed, with no cents.
    expect(accessOf({ kind: "ticketed", memberPrice: "30", guestPrice: "$15, Zelle" })).toEqual({ kind: "ticketed", memberPrice: "$30", guestPrice: "$15, Zelle", memberCents: 3000 });
    // Sold online: every price must be an amount, a missing one means that ticket isn't sold, and it excludes the door.
    expect(checkEvent({ ...base, access: { kind: "ticketed", memberPrice: "12.5", online: true } }))
      .toEqual({ ok: false, errors: { memberPrice: "For tickets sold online, write an amount of at least $0.50, such as 30 or 12.50." } });
    expect(checkEvent({ ...base, access: { kind: "ticketed", memberPrice: "$30", guestPrice: "$15, Zelle", online: true } }))
      .toEqual({ ok: false, errors: { guestPrice: "For tickets sold online, write an amount of at least $0.50, such as 30 or 12.50." } });
    expect(checkEvent({ ...base, access: { kind: "ticketed", memberPrice: "$30", online: true, atDoor: true } }))
      .toEqual({ ok: false, errors: { online: "Choose one: tickets sold online, or paid at the door." } });
    expect(checkEvent({ ...base, access: { kind: "ticketed", memberPrice: "0.49", guestPrice: "$45", online: true } }))
      .toEqual({ ok: false, errors: { memberPrice: "For tickets sold online, write an amount of at least $0.50, such as 30 or 12.50." } });
    expect(accessOf({ kind: "ticketed", memberPrice: "$30", online: true })).toEqual({ kind: "ticketed", memberPrice: "$30", guestPrice: null, memberCents: 3000, online: true });
    expect(accessOf({ kind: "guests", memberPrice: "$30", online: true })).toEqual({ kind: "guests", memberPrice: null, guestPrice: null });
    // Stored and read back; the database refuses online beside the door, online with no amount, and cents off a ticketed event.
    setAccess(db, "work", { kind: "ticketed", memberPrice: "$30", guestPrice: "$45", memberCents: 3000, guestCents: 4500, online: true });
    expect(eventAccess(db).get("work")).toEqual({ kind: "ticketed", memberPrice: "$30", guestPrice: "$45", memberCents: 3000, guestCents: 4500, online: true });
    expect(db.prepare("select member_cents, guest_cents, sell_online, pay_at_door from event_settings where event_uid = 'work'").get())
      .toEqual({ member_cents: 3000, guest_cents: 4500, sell_online: 1, pay_at_door: 0 });
    for (const bad of [
      "insert into event_settings (event_uid, access, member_cents, sell_online, pay_at_door) values ('b1', 'ticketed', 3000, 1, 1)",
      "insert into event_settings (event_uid, access, member_price, sell_online) values ('b2', 'ticketed', '$15, Zelle', 1)",
      "insert into event_settings (event_uid, access, member_cents) values ('b3', 'guests', 3000)",
      "insert into event_settings (event_uid, access, member_cents) values ('b4', 'ticketed', 100001)",
    ]) expect(() => db.prepare(bad).run(), bad).toThrow(/CHECK|event_settings: amounts/);
    setAccess(db, "work", { kind: "members", memberPrice: null, guestPrice: null });
    expect(db.prepare("select member_cents, guest_cents, sell_online from event_settings where event_uid = 'work'").get()).toEqual({ member_cents: null, guest_cents: null, sell_online: 0 });
  });

  it("tickets sold online (SYE-79): the event read fresh for a buyer it is open to, and a paid ticket's seat written as Going", async () => {
    const at = { startTime: future(2), endTime: future(3) };
    const events = [event("open", at), event("inner", at), event("gone", { ...at, status: "CANCELLED" }), event("draft", at)];
    const BEA = "00000000-0000-4000-8000-0000000005b5";
    const now = new Date().toISOString();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Bea', ?, 1, ?, ?)`).run(BEA, `${BEA}@x.test`, now, now);
    db.prepare("update profiles set status = 'approved' where id = ?").run(BEA);
    answer = (c) => (c.method === "POST" ? ok({ uid: "rsvp-1", status: "GOING" }) : eventsApi(events)(c));
    setMembersOnly(db, "inner", true);
    setDraft(db, "draft", true);
    expect((await ticketEvent(db, "open", null)).uid).toBe("open");
    await expect(ticketEvent(db, "inner", null)).rejects.toMatchObject({ status: 404 });
    expect((await ticketEvent(db, "inner", { id: BEA, email: `${BEA}@x.test` })).uid).toBe("inner");
    await expect(ticketEvent(db, "draft", { id: BEA, email: `${BEA}@x.test` })).rejects.toMatchObject({ status: 404 });
    await expect(ticketEvent(db, "gone", null)).rejects.toMatchObject({ status: 400, code: "BAD_REQUEST" });
    setOutsideRsvp(db, "open", { place: "luma", url: "https://lu.ma/x", lumaId: null });
    await expect(ticketEvent(db, "open", null)).rejects.toMatchObject({ code: "RSVP_ELSEWHERE" });
    setOutsideRsvp(db, "open", null);
    calls = [];
    await seatTicket(db, "open", { name: "Vera", email: "vera@x.test" }, true);
    expect(calls.filter((c) => c.method === "POST").map((c) => [c.url.pathname, c.body])).toEqual([["/v2/community-events/open/rsvps", { name: "Vera", email: "vera@x.test", status: "GOING", plusOnes: 0 }]]);
    expect((db.prepare("select count(*) as n from guest_rsvp_links where email = 'vera@x.test'").get() as { n: number }).n).toBe(1);
    await expect(seatTicket(db, "gone", { name: "Vera", email: "vera@x.test" }, true)).rejects.toMatchObject({ status: 400 });
    // A guest's typed address never overwrites an answer already there: Going is her seat, anything else is refused.
    const rsvpsOf = (status: string) => (c: { method: string; url: URL }) => c.method === "GET" && c.url.pathname.endsWith("/rsvps")
      ? ok([{ uid: "r1", name: "Owner", email: "Vera@X.test", status, plusOnes: 0, note: null, createdAt: now, updatedAt: now }]) : null;
    for (const [status, writes] of [["GOING", 0], ["NOT_GOING", 0]] as const) {
      answer = (c) => rsvpsOf(status)(c) ?? (c.method === "POST" ? ok({ uid: "rsvp-1", status: "GOING" }) : eventsApi(events)(c));
      calls = [];
      const seated = seatTicket(db, "open", { name: "Vera", email: "vera@x.test" }, true);
      if (status === "GOING") expect((await seated).uid).toBe("open");
      else await expect(seated).rejects.toMatchObject({ status: 409, code: "RSVP_TAKEN" });
      expect(calls.filter((c) => c.method === "POST")).toHaveLength(writes);
    }
    // Cal saying she has already answered is her seat already written; Cal refusing the key is not.
    answer = (c) => rsvpsOf("GOING")(c) ?? (c.method === "POST" ? new Response('{"message":"RSVP exists"}', { status: 409 }) : eventsApi(events)(c));
    expect((await seatTicket(db, "open", { name: "Vera", email: "vera@x.test" }, false)).uid).toBe("open");
    answer = (c) => rsvpsOf("MAYBE")(c) ?? (c.method === "POST" ? new Response('{"message":"RSVP exists"}', { status: 409 }) : eventsApi(events)(c));
    await expect(seatTicket(db, "open", { name: "Vera", email: "vera@x.test" }, false)).rejects.toMatchObject({ status: 409, code: "RSVP_TAKEN" });
    // A signed-in buyer's own answer: Going already is her seat, left as it is; Maybe turns Going with the organiser's note kept.
    const noted = (status: string) => (c: { method: string; url: URL }) => c.method === "GET" && c.url.pathname.endsWith("/rsvps")
      ? ok([{ uid: "r1", name: "Vera", email: "vera@x.test", status, plusOnes: 0, note: "needs step-free access", createdAt: now, updatedAt: now }]) : null;
    for (const [status, writes] of [["GOING", []], ["MAYBE", [{ name: "Vera", email: "vera@x.test", status: "GOING", plusOnes: 0, note: "needs step-free access" }]]] as const) {
      answer = (c) => noted(status)(c) ?? (c.method === "POST" ? ok({ uid: "rsvp-1", status: "GOING" }) : eventsApi(events)(c));
      calls = [];
      expect((await seatTicket(db, "open", { name: "Vera", email: "vera@x.test" }, true, false)).uid).toBe("open");
      expect(calls.filter((c) => c.method === "POST" && c.url.pathname.endsWith("/rsvps")).map((c) => c.body), status).toEqual(writes);
    }
    answer = (c) => (c.method === "POST" ? new Response("{}", { status: 403 }) : eventsApi(events)(c));
    const quietly = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(seatTicket(db, "open", { name: "Vera", email: "vera@x.test" }, false)).rejects.toMatchObject({ code: "FORBIDDEN" });
    quietly.mockRestore();
  });

  it("a paid ticket never seats anyone past the capacity: a last seat gone while she paid is refused, her own is kept", async () => {
    const list = [event("last", { capacity: 2, spotsLeft: 0, goingCount: 2 })];
    let status = "NOT_GOING";
    answer = (c) => (c.url.pathname.endsWith("/rsvps")
      ? (c.method === "POST" ? ok({ uid: "r1", status: "GOING" }) : ok([{ uid: "r1", name: "Vera", email: "vera@x.test", status, plusOnes: 0, note: null, createdAt: "", updatedAt: "" }]))
      : eventsApi(list)(c));
    calls = [];
    await expect(seatTicket(db, "last", { name: "Vera", email: "vera@x.test" }, false)).rejects.toMatchObject({ status: 409, code: "EVENT_FULL" });
    await expect(seatTicket(db, "last", { name: "New", email: "new@x.test" }, true)).rejects.toMatchObject({ status: 409, code: "EVENT_FULL" });
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
    status = "GOING";
    expect((await seatTicket(db, "last", { name: "Vera", email: "vera@x.test" }, false)).uid).toBe("last");
  });

  it("a refunded ticket's seat (SYE-79): her answer turns Can't go with its name and note kept; nothing to free, nothing written", async () => {
    const now = new Date().toISOString();
    const rsvps = (status: string | null) => (c: { method: string; url: URL }) => c.method === "GET" && c.url.pathname.endsWith("/rsvps")
      ? ok(status ? [{ uid: "r1", name: "Vera V", email: "Vera@X.test", status, plusOnes: 0, note: "step-free", createdAt: now, updatedAt: now }] : []) : null;
    answer = (c) => rsvps("GOING")(c) ?? (c.method === "POST" ? ok({ uid: "r1", status: "NOT_GOING" }) : ok({}));
    calls = [];
    // A move mail with the call's details not yet sent to her never goes, as after any Can't go; another's stays.
    enqueueEmail(db, { to: "vera@x.test", subject: "Moved", text: "join: https://call.test/x", topic: "event:open" });
    enqueueEmail(db, { to: "ana@x.test", subject: "Moved", text: "join: https://call.test/x", topic: "event:open" });
    await releaseTicketSeat(db, "open", "vera@x.test");
    expect(db.prepare("select recipient from outbox where topic = 'event:open'").all().map((r) => (r as { recipient: string }).recipient)).toEqual(["ana@x.test"]);
    expect(calls.filter((c) => c.method === "POST").map((c) => [c.url.pathname, c.body]))
      .toEqual([["/v2/community-events/open/rsvps", { name: "Vera V", email: "Vera@X.test", status: "NOT_GOING", plusOnes: 0, note: "step-free" }]]);
    for (const status of [null, "NOT_GOING"]) {
      answer = (c) => rsvps(status)(c) ?? ok({});
      calls = [];
      await releaseTicketSeat(db, "open", "vera@x.test");
      expect(calls.filter((c) => c.method === "POST")).toEqual([]);
    }
    // A cancelled or ended event has no seat to free; Cal down is tried again by the worker.
    answer = (c) => rsvps("GOING")(c) ?? (c.method === "POST" ? new Response('{"message":"cancelled"}', { status: 400 }) : ok({}));
    await expect(releaseTicketSeat(db, "open", "vera@x.test")).resolves.toBeUndefined();
    answer = (c) => rsvps("GOING")(c) ?? (c.method === "POST" ? new Response("{}", { status: 503 }) : ok({}));
    const quietly = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(releaseTicketSeat(db, "open", "vera@x.test")).rejects.toMatchObject({ status: 503 });
    quietly.mockRestore();
  });

  it("tickets on sale (SYE-79): the page says so only while card payments are on; the editor always sees the switch", async () => {
    setAccess(db, "panel", { kind: "ticketed", memberPrice: "$15", guestPrice: "$30", memberCents: 1500, guestCents: 3000, online: true });
    const stored = { kind: "ticketed", memberPrice: "$15", guestPrice: "$30", memberCents: 1500, guestCents: 3000 };
    vi.stubEnv("PAYMENTS_ENABLED", "");
    expect((await getPublicEvent(as(null), "panel")).access).toEqual(stored);
    expect((await adminEvent(as(ADMIN), { uid: "panel" })).access).toEqual({ ...stored, online: true });
    vi.stubEnv("PAYMENTS_ENABLED", "true");
    expect((await getPublicEvent(as(null), "panel")).access).toEqual({ ...stored, online: true });
    // RSVPs on Partiful or Luma: Get tickets would refuse it, so the page never offers it.
    setOutsideRsvp(db, "panel", { place: "luma", url: "https://lu.ma/x", lumaId: null });
    expect((await getPublicEvent(as(null), "panel")).access).toEqual(stored);
    vi.unstubAllEnvs();
  });

  it("a member who holds a ticket goes again after a Can't go without paying twice, and the cards say it is on sale", async () => {
    const DEE = "00000000-0000-4000-8000-0000000005de";
    const now = new Date().toISOString();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Dee', ?, 1, ?, ?)`).run(DEE, `${DEE}@x.test`, now, now);
    db.prepare("update profiles set status = 'approved' where id = ?").run(DEE);
    setAccess(db, "panel", { kind: "ticketed", memberPrice: "$15", guestPrice: null, memberCents: 1500, online: true });
    vi.stubEnv("PAYMENTS_ENABLED", "true");
    const row = async () => (await memberGatherings(as(DEE))).find((g) => g.id === "panel");
    expect(await row()).toMatchObject({ ticketed: true, onSale: true });
    vi.stubEnv("PAYMENTS_ENABLED", "");
    expect(await row()).not.toHaveProperty("onSale");
    vi.stubEnv("PAYMENTS_ENABLED", "true");
    const list = answer;
    answer = (c) => (c.url.pathname.endsWith("/rsvps") ? (c.method === "POST" ? ok({}) : ok([])) : list(c));
    await expect(setMemberRsvp(as(DEE), { eventId: "panel", status: "GOING" })).rejects.toMatchObject({ code: "TICKETS_SOON" });
    db.prepare("insert into event_tickets (id, purpose, subject, event_uid, user_id, email, name, kind, cents, status, created_at, expires_at) values ('ticket-of-dee-0001', 'ticket', 'panel', 'panel', ?, ?, 'Dee', 'member', 1500, 'seated', 1, 2)").run(DEE, `${DEE}@x.test`);
    expect(await memberEventRsvp(as(DEE), { eventId: "panel" })).toMatchObject({ ticket: true });
    // Her /account card knows too, though she is not on the list (she said she can't go); it is no answer of hers.
    expect((await memberPlans(as(DEE))).find((p) => p.eventId === "panel")).toEqual({ eventId: "panel", status: null, waitlisted: false, ticket: true });
    expect(await memberRsvps(as(DEE))).not.toContain("panel");
    calls = [];
    await setMemberRsvp(as(DEE), { eventId: "panel", status: "GOING" });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    await expect(setMemberRsvp(as(DEE), { eventId: "panel", status: "MAYBE" })).rejects.toMatchObject({ code: "TICKETS_SOON" });
    // While its refund is under way, or failed, the page says so, never that she came without a ticket.
    for (const [status, refund] of [["refunding", "under_way"], ["refund_failed", "failed"]]) {
      db.prepare("update event_tickets set status = ? where id = 'ticket-of-dee-0001'").run(status!);
      expect(await memberEventRsvp(as(DEE), { eventId: "panel" })).toMatchObject({ refund });
    }
    db.prepare("update event_tickets set status = 'refunded' where id = 'ticket-of-dee-0001'").run();
    expect(await memberEventRsvp(as(DEE), { eventId: "panel" })).not.toHaveProperty("refund");
    expect(await memberEventRsvp(as(DEE), { eventId: "panel" })).not.toHaveProperty("ticket");
    await expect(setMemberRsvp(as(DEE), { eventId: "panel", status: "GOING" })).rejects.toMatchObject({ code: "TICKETS_SOON" });
    vi.unstubAllEnvs();
  });

  it("paid at the door (SYE-69): ticketed, but members and guests answer, and the cards offer a seat", async () => {
    // The admin's check keeps it only on a ticketed event, as a plain flag.
    const base = { title: "Christmas", startTime: future(2), endTime: future(3), timeZone: "America/New_York", visibility: "public", showAttendees: true };
    expect(checkEvent({ ...base, access: { kind: "ticketed", memberPrice: "$15", guestPrice: "$30", atDoor: true } }))
      .toMatchObject({ ok: true, value: { access: { kind: "ticketed", memberPrice: "$15", guestPrice: "$30", atDoor: true } } });
    expect((checkEvent({ ...base, access: { kind: "guests", atDoor: true } }) as { value: { access: object } }).value.access).not.toHaveProperty("atDoor");
    expect(() => db.prepare("insert into event_settings (event_uid, access, pay_at_door) values ('x-door', 'guests', 1)").run()).toThrow(/CHECK/);
    setAccess(db, "panel", { kind: "ticketed", memberPrice: "$15", guestPrice: "$30", atDoor: true });
    expect((await getPublicEvent(as(null), "panel")).access).toEqual({ kind: "ticketed", memberPrice: "$15", guestPrice: "$30", atDoor: true });
    // A guest's RSVP reaches Cal (no NOT_FOR_GUESTS), and so does a member's (no TICKETS_SOON).
    const MAE = "00000000-0000-4000-8000-0000000005d9";
    const now = new Date().toISOString();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Mae', ?, 1, ?, ?)`).run(MAE, `${MAE}@x.test`, now, now);
    db.prepare("update profiles set status = 'approved' where id = ?").run(MAE);
    answer = (c) => (c.url.pathname.endsWith("/rsvps") ? ok([]) : c.method !== "GET" ? ok({ uid: "r1", status: "GOING", plusOnes: 0 }) : eventsApi([event("panel")])(c));
    expect((await rsvpRequest(post("panel", "rsvp", { name: "Guest", email: "door@x.test", status: "GOING" }), "panel", db)).status).toBe(200);
    await setMemberRsvp(as(MAE), { eventId: "panel", status: "GOING" });
    expect(calls.filter((c) => c.method !== "GET").map((c) => c.url.pathname.split("/")[3])).toEqual(["panel", "panel"]);
    const card = (await memberGatherings(as(MAE))).find((g) => g.id === "panel")!;
    expect(card).not.toHaveProperty("ticketed");
    // The card names what it costs, so a seat is never taken without knowing.
    expect(card.atDoor).toEqual({ memberPrice: "$15" });
    // Unticked, it is ticketed as before: closed to answers.
    setAccess(db, "panel", { kind: "ticketed", memberPrice: "$15", guestPrice: "$30" });
    expect((await (await rsvpRequest(post("panel", "rsvp", { name: "Guest", email: "door2@x.test", status: "GOING" }), "panel", db)).json())).toMatchObject({ code: "NOT_FOR_GUESTS" });
    await expect(setMemberRsvp(as(MAE), { eventId: "panel", status: "GOING" })).rejects.toMatchObject({ code: "TICKETS_SOON" });
    expect(db.prepare("select pay_at_door from event_settings where event_uid = 'panel'").get()).toEqual({ pay_at_door: 0 });
  });

  it("an admin's save stores paid at the door, a save that leaves access out keeps it, and a save without it clears it", async () => {
    const at = { startTime: future(2), endTime: future(3) };
    answer = (c) => ok(event(/community-events\/([\w-]+)/.exec(c.url.pathname)?.[1] ?? "door", { ...at, hidden: false }));
    const body = (over: object = {}) => ({ title: "Christmas", ...at, timeZone: "America/New_York", visibility: "public", showAttendees: true, ...over });
    const door = () => db.prepare("select pay_at_door from event_settings where event_uid = 'door'").get();
    const saved = await saveAdminEvent(as(ADMIN), { event: body({ access: { kind: "ticketed", memberPrice: "$15", guestPrice: "$30", atDoor: true } }) });
    expect(saved.access).toEqual({ kind: "ticketed", memberPrice: "$15", guestPrice: "$30", memberCents: 1500, guestCents: 3000, atDoor: true });
    expect(door()).toEqual({ pay_at_door: 1 });
    await saveAdminEvent(as(ADMIN), { uid: "door", version: 0, event: { title: "Christmas, again" } });
    expect(door()).toEqual({ pay_at_door: 1 });
    await saveAdminEvent(as(ADMIN), { uid: "door", version: 1, event: { access: { kind: "ticketed", memberPrice: "$15", guestPrice: "$30" } } });
    expect(door()).toEqual({ pay_at_door: 0 });
    await saveAdminEvent(as(ADMIN), { uid: "door", version: 2, event: { access: { kind: "guests", atDoor: true } } });
    expect(door()).toEqual({ pay_at_door: 0 });
  });

  it("an admin's save stores it, a save that leaves it out keeps it, and null clears it", async () => {
    const at = { startTime: future(2), endTime: future(3) };
    answer = (c) => ok(event(/community-events\/([\w-]+)/.exec(c.url.pathname)?.[1] ?? "fresh", { ...at, hidden: false }));
    const body = (over: object = {}) => ({ title: "Expert panel", ...at, timeZone: "America/New_York", visibility: "public", showAttendees: true, ...over });
    const saved = await saveAdminEvent(as(ADMIN), { event: body({ access: { kind: "ticketed", memberPrice: "$30", guestPrice: "$45" } }) });
    expect(saved.access).toEqual({ kind: "ticketed", memberPrice: "$30", guestPrice: "$45", memberCents: 3000, guestCents: 4500 });
    expect(access("fresh")).toEqual({ access: "ticketed", member_price: "$30", guest_price: "$45" });
    // Nothing Cal is sent carries it: it is kept here.
    expect(calls.every((c) => !c.body || !("access" in (c.body as object)))).toBe(true);
    await saveAdminEvent(as(ADMIN), { uid: "fresh", version: 0, event: { title: "Expert panel, again" } });
    expect(access("fresh")).toEqual({ access: "ticketed", member_price: "$30", guest_price: "$45" });
    await saveAdminEvent(as(ADMIN), { uid: "fresh", version: 1, event: { access: { kind: "members" } } });
    expect(access("fresh")).toEqual({ access: "members", member_price: null, guest_price: null });
    await saveAdminEvent(as(ADMIN), { uid: "fresh", version: 2, event: { access: null } });
    expect(access("fresh")).toEqual({ access: null, member_price: null, guest_price: null });
  });

  it("shuts guests out before Cal is asked, so a failed save leaves the event closed to them", async () => {
    const at = { startTime: future(2), endTime: future(3) };
    answer = (c) => (c.method === "PATCH" ? new Response("down", { status: 502 }) : ok(event("panel", { ...at, hidden: false })));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(saveAdminEvent(as(ADMIN), { uid: "panel", version: 0, event: { access: { kind: "ticketed", memberPrice: "$30" } } })).rejects.toBeTruthy();
    expect(access("panel")).toEqual({ access: "ticketed", member_price: "$30", guest_price: null });
  });

  it("is the club's own calendar's alone, apart from open to guests", async () => {
    vi.stubEnv("CAL_ACCOUNTS", JSON.stringify({ Club: { apiKey: "k1", apiUrl: "http://cal.test" }, Shop: { apiKey: "k2", apiUrl: "http://cal.test" } }));
    vi.stubEnv("CAL_DEFAULT_ACCOUNT", "Club");
    const body = { title: "Shop night", startTime: future(2), endTime: future(3), timeZone: "America/New_York", visibility: "public", showAttendees: true };
    for (const kind of ["members", "ticketed"]) {
      await expect(saveAdminEvent(as(ADMIN), { business: "Shop", event: { ...body, access: { kind, memberPrice: "$5" } } })).rejects.toThrow(/club.s own calendar/i);
    }
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("the database keeps prices only on a ticketed event", () => {
    for (const column of ["member_price", "guest_price"]) {
      expect(() => db.prepare(`insert into event_settings (event_uid, access, ${column}) values ('x', 'members', '$5')`).run()).toThrow(/CHECK/);
      expect(() => db.prepare(`insert into event_settings (event_uid, ${column}) values ('y', '$5')`).run()).toThrow(/CHECK/);
    }
  });
});
