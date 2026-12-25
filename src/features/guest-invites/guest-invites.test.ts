// Bring a guest on a real database (Cal is a stand-in): who may invite whom to which event, the limits (one guest per
// member per event, one invitation per guest per event, a guest's free first visit once), the email and its link,
// accepting the waiver as she read it, the feature off while the waiver is empty, withdrawing, and erasure.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import type { CalEvent } from "@/features/cal/types";

const cal = vi.hoisted(() => ({ invitedEvent: vi.fn(), rsvpInvitedGuest: vi.fn(), invitedGuestComing: vi.fn() }));
vi.mock("@/features/cal/cal.server", () => cal);

import { erasePerson } from "@/server/erase-person";
import {
  INVITES_PER_DAY, acceptGuestInvite, adminGuestWaiver, bringGuestView, inviteGuest, openGuestInvite, setGuestWaiver, withdrawGuest,
} from "./guest-invites.server";
import { kindWelcomesGuest } from "./guest-invites";
import { HttpError } from "@/server/request";
import { extendGuestInvitations } from "@/features/cal/guest-links.server";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [MAYA, BIZ, GUEST_TIER, PEN, ADMIN, OTHER] = ["71", "72", "73", "74", "75", "76"].map(id);
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const now = () => new Date().toISOString();
const user = (who: string, name: string) =>
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, now(), now());
function member(who: string, name: string, tier = "member") {
  user(who, name);
  run("update profiles set status = 'approved', full_name = ?, tier = ? where id = ?", name, tier, who);
}
const mails = () => db.prepare("select recipient, subject, body, topic from outbox order by id").all() as { recipient: string; subject: string; body: string; topic: string }[];
const tokenOf = (body: string) => /#token=([\w-]{43})/.exec(body)![1]!;
const WAIVER = "I come at my own risk.\nPhotos may be taken.";

const START = new Date(Date.now() + 7 * 86_400_000).toISOString();
const END = new Date(Date.parse(START) + 7_200_000).toISOString();
const event = (patch: Partial<CalEvent> = {}): CalEvent => ({
  uid: "ev-1", slug: "coffee", title: "Coffee Connection: Astoria", description: null, category: "Coffee Connection", coverImageUrl: null,
  startTime: START, endTime: END,
  timeZone: "America/New_York", location: "Kinship Coffee, Astoria", capacity: 20, status: "SCHEDULED", host: { name: null, username: null },
  goingCount: 3, maybeCount: 0, spotsLeft: 17, attendees: [], access: null, ...patch,
});
const invite = (who: string, email = "friend@x.test", uid = "ev-1") => inviteGuest(as(who), { eventUid: uid, name: "Fran Friend", email });

beforeAll(() => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-guest-")));
  vi.stubEnv("APP_URL", "https://twc.example");
});
beforeEach(() => {
  db = openDb(":memory:");
  member(MAYA, "Maya Morales");
  member(BIZ, "Bea Business", "business");
  member(GUEST_TIER, "Gina Guest", "guest");
  member(OTHER, "Olga Other");
  user(PEN, "Pen Pending");
  member(ADMIN, "Admin Person");
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  cal.invitedEvent.mockReset().mockImplementation(async (_db: DB, uid: string) => event({ uid }));
  cal.rsvpInvitedGuest.mockReset().mockResolvedValue({ emailed: true });
  cal.invitedGuestComing.mockReset().mockResolvedValue(false);
  run("insert into guest_waiver (id, body) values (1, ?)", WAIVER);
});
afterAll(() => vi.unstubAllEnvs());

describe("which events welcome a guest", () => {
  it("Member: a Coffee Connection or Happy Hour; Business: meetups too; by category, else title", () => {
    expect(kindWelcomesGuest("member", { category: "Coffee Connection", title: "x" })).toBe(true);
    expect(kindWelcomesGuest("member", { category: "Happy Hour", title: "x" })).toBe(true);
    expect(kindWelcomesGuest("member", { category: "Meetup", title: "x" })).toBe(false);
    expect(kindWelcomesGuest("business", { category: "Meetup", title: "x" })).toBe(true);
    expect(kindWelcomesGuest("business", { category: "Constellation Zoom", title: "Coffee chat" })).toBe(false);
    expect(kindWelcomesGuest("member", { category: null, title: "Happy hour in Ridgewood" })).toBe(true);
    expect(kindWelcomesGuest("guest", { category: "Coffee Connection", title: "x" })).toBe(false);
    // Plurals are their kind; a category is the first kind it names, as the calendar colours it.
    expect(kindWelcomesGuest("member", { category: "Happy Hours", title: "x" })).toBe(true);
    expect(kindWelcomesGuest("business", { category: "Constellation Meetups", title: "x" })).toBe(true);
    expect(kindWelcomesGuest("business", { category: "Panel and happy hour", title: "x" })).toBe(false);
  });
});

describe("the event page's view", () => {
  it("says nothing to the signed out, a pending account, or anyone while the waiver is empty", async () => {
    expect(await bringGuestView(as(null), { eventUid: "ev-1" })).toEqual({ state: "off" });
    expect(await bringGuestView(as(PEN), { eventUid: "ev-1" })).toEqual({ state: "off" });
    expect(await bringGuestView(as(MAYA), { eventUid: "ev-1" })).toEqual({ state: "open", title: "Coffee Connection: Astoria" });
    setGuestWaiver(as(ADMIN), { body: "   " });
    expect(await bringGuestView(as(MAYA), { eventUid: "ev-1" })).toEqual({ state: "off" });
  });
  it("offers nothing on an event that takes no guest: another kind, ticketed, started, cancelled, full, RSVPs elsewhere", async () => {
    for (const patch of [
      { category: "Constellation Zoom" }, { access: { kind: "ticketed", memberPrice: "$30", guestPrice: "$45" } },
      { startTime: new Date(Date.now() - 60_000).toISOString() }, { status: "CANCELLED" }, { spotsLeft: 0 },
      { rsvp: { place: "luma", url: "https://lu.ma/x" } },
    ] as Partial<CalEvent>[]) {
      cal.invitedEvent.mockResolvedValueOnce(event(patch));
      expect(await bringGuestView(as(MAYA), { eventUid: "ev-1" })).toEqual({ state: "off" });
    }
    cal.invitedEvent.mockRejectedValueOnce(new Error("gone"));
    expect(await bringGuestView(as(MAYA), { eventUid: "ev-1" })).toEqual({ state: "off" });
  });
  it("tells a Guest-tier account which plan has it, and only where a Member could bring one", async () => {
    expect(await bringGuestView(as(GUEST_TIER), { eventUid: "ev-1" })).toMatchObject({ state: "locked", locked: expect.stringMatching(/Member/) });
    cal.invitedEvent.mockResolvedValueOnce(event({ category: "Meetup" }));
    expect(await bringGuestView(as(GUEST_TIER), { eventUid: "ev-1" })).toEqual({ state: "off" });
  });
});

describe("inviting", () => {
  it("sends one email with a personal link, keeps only its hash, and logs it", async () => {
    expect(await invite(MAYA)).toEqual({ state: "invited", title: "Coffee Connection: Astoria", guest: { name: "Fran Friend", email: "friend@x.test" }, acceptedAt: null });
    const [mail, ...rest] = mails();
    expect(rest).toEqual([]);
    expect(mail).toMatchObject({ recipient: "friend@x.test", subject: "Maya Morales invited you to Coffee Connection: Astoria" });
    expect(mail!.topic).toMatch(/^guest-invite:/);
    expect(mail!.body).toContain("read the guest waiver and accept it:\nhttps://twc.example/guest#token=");
    expect(JSON.parse((db.prepare("select look from outbox").get() as { look: string }).look)).toEqual({ kind: "guest.invitation", button: "Accept the invitation" });
    expect(mail!.body).toContain("Kinship Coffee, Astoria");
    expect(mail!.body).not.toContain(`${MAYA}@x.test`);
    const token = tokenOf(mail!.body);
    const link = db.prepare("select purpose, member_id, token_hash, expires_at from member_links").get() as Record<string, string>;
    expect(link).toMatchObject({ purpose: "guest", member_id: MAYA });
    expect(link.token_hash).not.toContain(token);
    expect(link.expires_at).toBe(START);
    expect(db.prepare("select kind, actor_id from audit_log where kind like 'guest.%'").all()).toEqual([{ kind: "guest.invited", actor_id: MAYA }]);
    expect(await bringGuestView(as(MAYA), { eventUid: "ev-1" })).toMatchObject({ state: "invited", guest: { name: "Fran Friend" } });
  });
  it("refuses the signed out, a pending account and the Guest tier", async () => {
    await expect(inviteGuest(as(null), { eventUid: "ev-1", name: "F", email: "f@x.test" })).rejects.toThrow(/sign in/i);
    await expect(invite(PEN)).rejects.toThrow(/Members only/);
    await expect(invite(GUEST_TIER)).rejects.toMatchObject({ code: "TIER_LOCKED" });
    expect(mails()).toEqual([]);
  });
  it("is off while the waiver is empty, and refuses events that take no guest", async () => {
    run("update guest_waiver set body = ''");
    await expect(invite(MAYA)).rejects.toMatchObject({ code: "NOT_FOR_GUESTS" });
    run("update guest_waiver set body = ?", WAIVER);
    cal.invitedEvent.mockResolvedValueOnce(event({ category: "Meetup" }));
    await expect(invite(MAYA)).rejects.toMatchObject({ code: "NOT_FOR_GUESTS" });
    cal.invitedEvent.mockResolvedValueOnce(event({ category: "Meetup" }));
    await expect(invite(BIZ)).resolves.toMatchObject({ state: "invited" });
    cal.invitedEvent.mockResolvedValueOnce(event({ spotsLeft: 0 }));
    await expect(invite(MAYA, "x@x.test")).rejects.toMatchObject({ code: "EVENT_FULL" });
  });
  it("checks her name and address", async () => {
    await expect(inviteGuest(as(MAYA), { eventUid: "ev-1", name: " ", email: "f@x.test" })).rejects.toThrow(/her name/);
    await expect(inviteGuest(as(MAYA), { eventUid: "ev-1", name: "F", email: "nope" })).rejects.toThrow(/valid email/);
    await expect(invite(MAYA, `${MAYA}@x.test`)).rejects.toThrow(/your own address/);
    await expect(invite(MAYA, `${OTHER}@x.test`)).rejects.toMatchObject({ code: "NOT_INVITABLE" });
    await expect(inviteGuest(as(MAYA), { eventUid: "../x", name: "F", email: "f@x.test" })).rejects.toThrow(/Invalid event/);
  });
  it("one guest per member per event, one invitation per guest per event", async () => {
    await invite(MAYA);
    await expect(invite(MAYA, "second@x.test")).rejects.toThrow(/already invited a guest/);
    await expect(invite(OTHER)).rejects.toMatchObject({ code: "NOT_INVITABLE" });
    await expect(invite(MAYA, "second@x.test", "ev-2")).resolves.toMatchObject({ state: "invited" });
  });
});

describe("an invitation that can't be used any more", () => {
  it("from a member no longer approved doesn't keep her friend from another's invitation", async () => {
    await invite(MAYA);
    run("update profiles set status = 'declined' where id = ?", MAYA);
    expect(await invite(BIZ)).toMatchObject({ state: "invited" });
    expect(db.prepare("select member_id from guest_invitations").all()).toEqual([{ member_id: BIZ }]);
    expect(mails()).toHaveLength(1);
  });
  it("says so on her page once the event is cancelled", async () => {
    await invite(MAYA);
    cal.invitedEvent.mockResolvedValueOnce(event({ status: "CANCELLED" }));
    expect(await bringGuestView(as(MAYA), { eventUid: "ev-1" })).toMatchObject({ state: "invited", cancelled: true });
  });
});

describe("the guest's link", () => {
  it("answers Accept pressed again from the same page as the first press, and RSVPs her once", async () => {
    await invite(MAYA);
    const press = { token: tokenOf(mails()[0]!.body), waiver: WAIVER, attempt: "9".repeat(32) };
    cal.rsvpInvitedGuest.mockClear();
    expect(await acceptGuestInvite(as(null), press, "ip-21")).toEqual({ emailed: true });
    expect(await acceptGuestInvite(as(null), press, "ip-21")).toEqual({ emailed: true });
    expect(cal.rsvpInvitedGuest).toHaveBeenCalledTimes(1);
  });
  it("opens the invitation and the waiver, and accepting stores when and the words, then RSVPs her", async () => {
    await invite(MAYA);
    const token = tokenOf(mails()[0]!.body);
    const view = await openGuestInvite(as(null), { token }, "ip-1");
    expect(view).toMatchObject({ guestName: "Fran Friend", memberName: "Maya Morales", waiver: WAIVER, event: { title: "Coffee Connection: Astoria" } });
    expect(await acceptGuestInvite(as(null), { token, waiver: WAIVER }, "ip-1")).toEqual({ emailed: true });
    expect(cal.rsvpInvitedGuest).toHaveBeenCalledWith(db, "ev-1", { name: "Fran Friend", email: "friend@x.test" });
    const row = db.prepare("select accepted_at, waiver from guest_invitations").get() as { accepted_at: string; waiver: string };
    expect(row.waiver).toBe(WAIVER);
    expect(Date.parse(row.accepted_at)).toBeGreaterThan(Date.now() - 60_000);
    expect(db.prepare("select kind, actor_id from audit_log where kind = 'guest.accepted'").all()).toEqual([{ kind: "guest.accepted", actor_id: null }]);
    // Used: it opens nothing again, and her free first visit is spent.
    expect(await openGuestInvite(as(null), { token }, "ip-1")).toBeNull();
    await expect(acceptGuestInvite(as(null), { token, waiver: WAIVER }, "ip-1")).rejects.toMatchObject({ status: 404 });
    await expect(invite(OTHER, "friend@x.test", "ev-2")).rejects.toMatchObject({ code: "NOT_INVITABLE" });
    expect(await bringGuestView(as(MAYA), { eventUid: "ev-1" })).toMatchObject({ state: "invited", acceptedAt: row.accepted_at });
  });
  it("refuses a waiver she didn't read, an unticked one, and opens nothing while the waiver is empty", async () => {
    await invite(MAYA);
    const token = tokenOf(mails()[0]!.body);
    await expect(acceptGuestInvite(as(null), { token, waiver: "old words" }, "ip-2")).rejects.toMatchObject({ code: "WAIVER_CHANGED" });
    await expect(acceptGuestInvite(as(null), { token }, "ip-2")).rejects.toMatchObject({ code: "WAIVER_CHANGED" });
    run("update guest_waiver set body = ''");
    expect(await openGuestInvite(as(null), { token }, "ip-2")).toBeNull();
    await expect(acceptGuestInvite(as(null), { token, waiver: "" }, "ip-2")).rejects.toMatchObject({ status: 404 });
    expect(cal.rsvpInvitedGuest).not.toHaveBeenCalled();
  });
  it("gives the link back when Cal refuses, so she can try again", async () => {
    await invite(MAYA);
    const token = tokenOf(mails()[0]!.body);
    cal.rsvpInvitedGuest.mockRejectedValueOnce(new Error("Cal down"));
    await expect(acceptGuestInvite(as(null), { token, waiver: WAIVER }, "ip-3")).rejects.toThrow(/Cal down/);
    expect(db.prepare("select accepted_at, waiver from guest_invitations").get()).toEqual({ accepted_at: null, waiver: null });
    await expect(acceptGuestInvite(as(null), { token, waiver: WAIVER }, "ip-3")).resolves.toEqual({ emailed: true });
  });
  it("a full event takes her when she already holds a seat on it, and nobody else", async () => {
    await invite(MAYA);
    const token = tokenOf(mails()[0]!.body);
    cal.invitedEvent.mockResolvedValue(event({ spotsLeft: 0 }));
    await expect(acceptGuestInvite(as(null), { token, waiver: WAIVER }, "ip-21")).rejects.toMatchObject({ code: "EVENT_FULL" });
    cal.invitedGuestComing.mockResolvedValueOnce(true);
    await expect(acceptGuestInvite(as(null), { token, waiver: WAIVER }, "ip-21")).resolves.toEqual({ emailed: true });
  });
  it("keeps her acceptance when the RSVP failed but Cal has her after all (a timeout that landed)", async () => {
    await invite(MAYA);
    const token = tokenOf(mails()[0]!.body);
    cal.rsvpInvitedGuest.mockRejectedValueOnce(new Error("timeout"));
    cal.invitedGuestComing.mockResolvedValueOnce(true);
    await expect(acceptGuestInvite(as(null), { token, waiver: WAIVER }, "ip-8")).resolves.toEqual({ emailed: false });
    expect(db.prepare("select waiver from guest_invitations").get()).toEqual({ waiver: WAIVER });
    expect(db.prepare("select count(*) as n from audit_log where kind = 'guest.accepted'").get()).toEqual({ n: 1 });
  });
  it("a refusal from Cal (a 4xx) gives the link back even when an older answer of hers is on the list", async () => {
    await invite(MAYA);
    const token = tokenOf(mails()[0]!.body);
    cal.rsvpInvitedGuest.mockRejectedValueOnce(new HttpError("RSVPs for this event are on Luma.", 409));
    cal.invitedGuestComing.mockResolvedValueOnce(true);
    await expect(acceptGuestInvite(as(null), { token, waiver: WAIVER }, "ip-10")).rejects.toMatchObject({ status: 409 });
    expect(db.prepare("select accepted_at from guest_invitations").get()).toEqual({ accepted_at: null });
    expect(cal.invitedGuestComing).not.toHaveBeenCalled();
  });
  it("an event that has moved its RSVPs elsewhere opens and accepts nothing, and spends no free visit", async () => {
    await invite(MAYA);
    const token = tokenOf(mails()[0]!.body);
    cal.invitedEvent.mockResolvedValue(event({ rsvp: { place: "luma", url: "https://lu.ma/x" } as CalEvent["rsvp"] }));
    expect(await openGuestInvite(as(null), { token }, "ip-11")).toBeNull();
    await expect(acceptGuestInvite(as(null), { token, waiver: WAIVER }, "ip-11")).rejects.toMatchObject({ status: 404 });
    expect(cal.rsvpInvitedGuest).not.toHaveBeenCalled();
    expect(db.prepare("select accepted_at from guest_invitations").get()).toEqual({ accepted_at: null });
  });
  it("an event that moves later keeps a waiting link open until its new start; a withdrawn one stays shut", async () => {
    await invite(MAYA);
    await invite(OTHER, "olga-friend@x.test");
    const [kept, gone] = mails().map((m) => tokenOf(m.body));
    withdrawGuest(as(OTHER), { eventUid: "ev-1" });
    const later = new Date(Date.parse(START) + 2 * 86_400_000).toISOString();
    extendGuestInvitations(db, "ev-1", Date.parse(later));
    expect((db.prepare("select expires_at from member_links where id = (select link_id from guest_invitations)").get() as { expires_at: string }).expires_at).toBe(later);
    expect(await openGuestInvite(as(null), { token: kept }, "ip-9")).not.toBeNull();
    expect(await openGuestInvite(as(null), { token: gone }, "ip-9")).toBeNull();
  });
  it("an admin whose own profile isn't approved can't invite (her guest's link would never open)", async () => {
    run("update profiles set status = 'pending' where id = ?", ADMIN);
    expect(await bringGuestView(as(ADMIN), { eventUid: "ev-1" })).toEqual({ state: "off" });
    await expect(invite(ADMIN)).rejects.toMatchObject({ code: "NOT_APPROVED" });
  });
  it("opens nothing once her member is no longer approved, the event has started, or for a bad token", async () => {
    await invite(MAYA);
    const token = tokenOf(mails()[0]!.body);
    expect(await openGuestInvite(as(null), { token: "x".repeat(43) }, "ip-4")).toBeNull();
    cal.invitedEvent.mockResolvedValueOnce(event({ startTime: new Date(Date.now() - 1000).toISOString() }));
    expect(await openGuestInvite(as(null), { token }, "ip-4")).toBeNull();
    run("update profiles set status = 'declined' where id = ?", MAYA);
    expect(await openGuestInvite(as(null), { token }, "ip-4")).toBeNull();
  });
  it("says the calendar isn't answering, never that the link is no good, when Cal is down", async () => {
    await invite(MAYA);
    const token = tokenOf(mails()[0]!.body);
    const down = new HttpError("The calendar isn’t responding right now.", 503);
    cal.invitedEvent.mockRejectedValueOnce(down);
    await expect(openGuestInvite(as(null), { token }, "ip-down")).rejects.toBe(down);
    cal.invitedEvent.mockRejectedValueOnce(new HttpError("That event wasn’t found.", 404));
    expect(await openGuestInvite(as(null), { token }, "ip-down")).toBeNull();
  });
  it("limits tries per client", async () => {
    for (let i = 0; i < 30; i++) await openGuestInvite(as(null), { token: "nope" }, "ip-burst");
    await expect(openGuestInvite(as(null), { token: "nope" }, "ip-burst")).rejects.toMatchObject({ status: 429 });
  });
});

describe("one free visit, whichever link she uses", () => {
  it("refuses a second acceptance for the same address, by another member's link to another event", async () => {
    await invite(MAYA, "fran@x.test", "ev-1");
    await invite(OTHER, "fran@x.test", "ev-2");
    const [one, two] = mails().map((m) => tokenOf(m.body));
    await acceptGuestInvite(as(null), { token: one, waiver: WAIVER }, "ip-7");
    expect(await openGuestInvite(as(null), { token: two }, "ip-7")).not.toBeNull();
    await expect(acceptGuestInvite(as(null), { token: two, waiver: WAIVER }, "ip-7")).rejects.toMatchObject({ status: 404 });
    expect(cal.rsvpInvitedGuest).toHaveBeenCalledTimes(1);
  });
});

describe("the daily limit", () => {
  it("counts every invitation she sent in 24 hours, withdrawn ones too", async () => {
    for (let i = 0; i < INVITES_PER_DAY; i++) {
      await invite(MAYA, `f${i}@x.test`);
      withdrawGuest(as(MAYA), { eventUid: "ev-1" });
    }
    await expect(invite(MAYA, "one-more@x.test")).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(invite(OTHER, "one-more@x.test")).resolves.toMatchObject({ state: "invited" });
  });
});

describe("withdrawing", () => {
  it("retires the link and an unsent email, frees her place, and logs it", async () => {
    await invite(MAYA);
    const token = tokenOf(mails()[0]!.body);
    run("update outbox set status = 'sent'");
    withdrawGuest(as(MAYA), { eventUid: "ev-1" });
    expect(mails()).toEqual([]);
    expect(await openGuestInvite(as(null), { token }, "ip-5")).toBeNull();
    expect(db.prepare("select kind from audit_log where kind = 'guest.withdrawn'").all()).toHaveLength(1);
    await expect(invite(MAYA, "next@x.test")).resolves.toMatchObject({ state: "invited" });
  });
  it("refuses another member's, an accepted one, and anyone not a member", async () => {
    await invite(MAYA);
    expect(() => withdrawGuest(as(OTHER), { eventUid: "ev-1" })).toThrow(/no waiting invitation/);
    expect(() => withdrawGuest(as(PEN), { eventUid: "ev-1" })).toThrow(/Members only/);
    await acceptGuestInvite(as(null), { token: tokenOf(mails()[0]!.body), waiver: WAIVER }, "ip-6");
    expect(() => withdrawGuest(as(MAYA), { eventUid: "ev-1" })).toThrow(/no waiting invitation/);
  });
});

describe("the admin's waiver", () => {
  it("refuses a save made over words another admin has changed since", () => {
    setGuestWaiver(as(ADMIN), { body: "Theirs", was: WAIVER });
    expect(() => setGuestWaiver(as(ADMIN), { body: "Mine", was: WAIVER })).toThrow(expect.objectContaining({ status: 409, code: "STALE" }));
    expect(setGuestWaiver(as(ADMIN), { body: "Mine", was: "Theirs" }).body).toBe("Mine");
  });
  it("only an admin reads or saves it; saving is logged and line breaks kept", () => {
    expect(() => adminGuestWaiver(as(MAYA))).toThrow();
    expect(() => setGuestWaiver(as(MAYA), { body: "x" })).toThrow();
    const saved = setGuestWaiver(as(ADMIN), { body: "  Line one\r\nLine two  " });
    expect(saved).toMatchObject({ body: "Line one\nLine two", invited: 0, accepted: 0 });
    expect(() => setGuestWaiver(as(ADMIN), { body: "x".repeat(20_001) })).toThrow(/under 20,000/);
    expect(db.prepare("select detail from audit_log where kind = 'guest-waiver.saved'").all()).toEqual([{ detail: '{"on":true}' }]);
  });
});

describe("erasure", () => {
  it("the guest's address takes her invitation and its email; the member's account takes hers", async () => {
    await invite(MAYA);
    await invite(OTHER, "other-friend@x.test");
    erasePerson(db, { userId: null, email: "friend@x.test" });
    expect(db.prepare("select guest_email from guest_invitations").all()).toEqual([{ guest_email: "other-friend@x.test" }]);
    erasePerson(db, { userId: OTHER, email: `${OTHER}@x.test` });
    expect(db.prepare("select count(*) as n from guest_invitations").get()).toEqual({ n: 0 });
    expect(mails()).toEqual([]);
  });
});
