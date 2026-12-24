import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { mediaFile } from "@/server/media";
import {
  addLoggedAction, addNote, adminActions, adminApplications, adminBookings, adminCounts, adminCsv, adminInbox, adminImportedMembers, adminLoggedActions, adminMembers, adminNeighborhoods,
  adminNewsletterSubscribers, adminNotes, archiveMessage, createNeighborhood, deleteNote, editLoggedAction, removeLoggedAction, restoreLoggedAction,
  reviewApplication, saveNeighborhoodLogo, setBookingStatus, setMemberNeighborhood, setMemberStatus, updateNeighborhood,
} from "./admin.server";
import { TINY } from "@/test/images";
import { adminReviews } from "@/features/member-links/member-links.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const { png: PNG, webp: WEBP } = TINY;
let db: DB;
const admin = () => ({ db, actor: { id: ADMIN, email: "a@x.test" } });

beforeAll(() => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-admin-")));
  db = openDb(":memory:");
  const now = new Date().toISOString();
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'A', 'a@x.test', 1, ?, ?)`).run(ADMIN, now, now);
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
});
afterAll(() => vi.unstubAllEnvs());

describe("neighborhood logos", () => {
  it("are stored as <slug>.<sniffed ext>; a logo under a new extension removes the old file", () => {
    expect(saveNeighborhoodLogo(admin(), "astoria", PNG)).toBe("astoria.png");
    expect(saveNeighborhoodLogo(admin(), "astoria", WEBP)).toBe("astoria.webp");
    expect(existsSync(mediaFile("neighborhood-logos", "astoria.png")!)).toBe(false);
    expect(existsSync(mediaFile("neighborhood-logos", "astoria.webp")!)).toBe(true);
    expect(adminNeighborhoods(admin()).find((n) => n.slug === "astoria")?.logoUrl).toMatch(/^\/media\/neighborhood-logos\/astoria\.webp\?v=\d+$/);
  });

  it("refuse an unknown neighborhood and non-images", () => {
    expect(() => saveNeighborhoodLogo(admin(), "atlantis", PNG)).toThrow(/Invalid neighborhood/);
    expect(() => saveNeighborhoodLogo(admin(), "astoria", new TextEncoder().encode("<svg/>"))).toThrow(/JPG, PNG or WebP/);
  });
});

// A-25: an update that matched no row used to return as if it had worked.
describe("a write to an id that matches no row says so (404) and changes nothing", () => {
  const refusal = (run: () => unknown) => {
    try { run(); } catch (error) { return { message: (error as Error).message, status: (error as { status?: number }).status }; }
    throw new Error("was not refused");
  };
  const missing = (what: string) => ({ message: `We couldn’t find that ${what}. It may have been removed; reload the page.`, status: 404 });

  it("archiveMessage", () => {
    const id = (db.prepare(`insert into inbox_messages (kind, name, email, topic, message) values ('contact', 'Vi', 'vi@x.test', 'Press', 'Hi') returning id`).get() as { id: string }).id;
    expect(refusal(() => archiveMessage(admin(), { id: "no-such-message" }))).toEqual(missing("message"));
    expect(db.prepare("select status from inbox_messages where id = ?").get(id)).toEqual({ status: "new" });
    archiveMessage(admin(), { id });
    // Archiving it again is the same end state, not a missing row.
    archiveMessage(admin(), { id });
    expect(db.prepare("select status from inbox_messages where id = ?").get(id)).toEqual({ status: "archived" });
    db.prepare("delete from inbox_messages where id = ?").run(id);
  });

  it("reviewApplication", () => {
    const before = db.prepare("select count(*) as n from admin_actions").get();
    expect(refusal(() => reviewApplication(admin(), { id: "no-such-application", status: "approved" }))).toEqual(missing("application"));
    expect(db.prepare("select count(*) as n from admin_actions").get()).toEqual(before);
  });

  it("setBookingStatus", () => {
    const id = (db.prepare("insert into headshot_bookings (user_id, preferred_date, preferred_time) values (?, '2027-01-05', '10:00') returning id").get(ADMIN) as { id: string }).id;
    expect(refusal(() => setBookingStatus(admin(), { id: "no-such-booking", status: "confirmed" }))).toEqual(missing("headshot request"));
    expect(db.prepare("select status from headshot_bookings where id = ?").get(id)).toEqual({ status: "requested" });
    // Decided on the day and time she had asked for before she changed them: refused, so nobody confirms a day unseen.
    expect(refusal(() => setBookingStatus(admin(), { id, status: "confirmed", date: "2027-01-05", time: "9:00" })))
      .toEqual({ message: "This request has changed since you opened it. Reload the page.", status: 409 });
    expect(refusal(() => setBookingStatus(admin(), { id, status: "confirmed", date: "2027-01-06", time: "10:00" }))).toMatchObject({ status: 409 });
    expect(db.prepare("select status from headshot_bookings where id = ?").get(id)).toEqual({ status: "requested" });
    setBookingStatus(admin(), { id, status: "confirmed", date: "2027-01-05", time: "10:00" });
    setBookingStatus(admin(), { id, status: "confirmed" });
    // Each decision is one row in the admins' log; saving the same one again is none.
    expect(db.prepare("select actor_id, subject_id, json_extract(detail, '$.status') as status from audit_log where kind = 'headshot.decided'").all())
      .toEqual([{ actor_id: ADMIN, subject_id: ADMIN, status: "confirmed" }]);
    // Another admin confirmed it while this page still showed it as waiting.
    expect(refusal(() => setBookingStatus(admin(), { id, status: "declined", was: "requested", date: "2027-01-05", time: "10:00" })))
      .toEqual({ message: "This request is now confirmed, so this decision wasn’t saved.", status: 409 });
    expect(db.prepare("select status from headshot_bookings where id = ?").get(id)).toEqual({ status: "confirmed" });
    db.prepare("delete from headshot_bookings where id = ?").run(id);
  });

  it("updateNeighborhood", () => {
    const before = db.prepare("select slug, name, color, sort_order, active from neighborhoods order by slug").all();
    expect(refusal(() => updateNeighborhood(admin(), { slug: "atlantis", name: "Atlantis", color: "#123456", sort_order: 9, active: true }))).toEqual(missing("neighborhood"));
    expect(db.prepare("select slug, name, color, sort_order, active from neighborhoods order by slug").all()).toEqual(before);
    createNeighborhood(admin(), { slug: "test-hood", name: "Test Hood", color: "#123456", sort_order: 90 });
    updateNeighborhood(admin(), { slug: "test-hood", name: "Test Hood", color: "#654321", sort_order: 90, active: false });
    // Saving the same values again matches the row, so it is not a missing one.
    updateNeighborhood(admin(), { slug: "test-hood", name: "Test Hood", color: "#654321", sort_order: 90, active: false });
    expect(db.prepare("select color, active from neighborhoods where slug = 'test-hood'").get()).toEqual({ color: "#654321", active: 0 });
    // A field left out stays as stored: no order back to 0, no "active" back to yes.
    updateNeighborhood(admin(), { slug: "test-hood", name: "Test Hood Renamed" });
    expect(db.prepare("select name, color, sort_order, active from neighborhoods where slug = 'test-hood'").get())
      .toEqual({ name: "Test Hood Renamed", color: "#654321", sort_order: 90, active: 0 });
    // Another's name in other capitals is that neighborhood; her own in other capitals is a rename.
    const taken = { message: "That already exists.", status: 400 };
    expect(refusal(() => createNeighborhood(admin(), { slug: "astoria-3", name: "astoria", color: "#123456", sort_order: 91 }))).toMatchObject(taken);
    expect(refusal(() => updateNeighborhood(admin(), { slug: "test-hood", name: "ASTORIA" }))).toMatchObject(taken);
    updateNeighborhood(admin(), { slug: "test-hood", name: "test hood renamed" });
    updateNeighborhood(admin(), { slug: "test-hood", name: "Test Hood Renamed" });
    // The map knows a neighborhood by its name: one that would leave its constellation keeps it, and still takes the rest.
    expect(refusal(() => updateNeighborhood(admin(), { slug: "astoria", name: "Astoria Village" }))).toMatchObject({ status: 409, message: expect.stringContaining("out of Western Queens") });
    expect(db.prepare("select name from neighborhoods where slug = 'astoria'").get()).toEqual({ name: "Astoria" });
    updateNeighborhood(admin(), { slug: "astoria", name: "Astoria", active: true });
    // One sent as the wrong type is refused, never read as its default.
    expect(refusal(() => updateNeighborhood(admin(), { slug: "test-hood", sort_order: "3" }))).toEqual({ message: "Invalid sort_order.", status: 400 });
    expect(refusal(() => updateNeighborhood(admin(), { slug: "test-hood", active: null }))).toEqual({ message: "Invalid active.", status: 400 });
    expect(db.prepare("select sort_order, active from neighborhoods where slug = 'test-hood'").get()).toEqual({ sort_order: 90, active: 0 });
    // Creating takes the same check: a non-integer order is refused, never stored as 0.
    for (const sort_order of [1.5, "3", null]) {
      expect(refusal(() => createNeighborhood(admin(), { slug: "bad-order", name: "Bad Order", color: "#123456", sort_order }))).toEqual({ message: "Invalid sort_order.", status: 400 });
    }
    expect(db.prepare("select count(*) as n from neighborhoods where slug = 'bad-order'").get()).toEqual({ n: 0 });
    // A create that says inactive is stored inactive; one that says nothing is active.
    createNeighborhood(admin(), { slug: "quiet-hood", name: "Quiet Hood", color: "#123456", sort_order: 91, active: false });
    createNeighborhood(admin(), { slug: "loud-hood", name: "Loud Hood", color: "#123456", sort_order: 92 });
    expect(db.prepare("select slug, active from neighborhoods where slug in ('quiet-hood', 'loud-hood') order by slug").all())
      .toEqual([{ slug: "loud-hood", active: 1 }, { slug: "quiet-hood", active: 0 }]);
    db.prepare("delete from neighborhoods where slug in ('quiet-hood', 'loud-hood')").run();
    db.prepare("delete from neighborhoods where slug = 'test-hood'").run();
  });
});

describe("notes", () => {
  it("sit on one application or member, trimmed, oldest first, with the author's name; delete removes one", () => {
    db.prepare("update profiles set full_name = 'Ada Admin' where id = ?").run(ADMIN);
    const appId = (db.prepare("insert into applications (email, full_name, neighborhood, answers) values ('n@x.test', 'Nia', '', '{}') returning id").get() as { id: string }).id;
    const first = addNote(admin(), { applicationId: appId, body: "  Called her  " });
    const second = addNote(admin(), { memberId: ADMIN, body: "Hosts in May" });
    expect(adminNotes(admin()).map(({ id, application_id, member_id, author_name, body }) => ({ id, application_id, member_id, author_name, body }))).toEqual([
      { id: first, application_id: appId, member_id: null, author_name: "Ada Admin", body: "Called her" },
      { id: second, application_id: null, member_id: ADMIN, author_name: "Ada Admin", body: "Hosts in May" },
    ]);
    deleteNote(admin(), { id: first });
    expect(adminNotes(admin()).map((n) => n.id)).toEqual([second]);
    // A note goes with its subject.
    db.prepare("delete from applications where id = ?").run(appId);
  });

  it("refuse an empty or too-long body and an unknown subject", () => {
    expect(() => addNote(admin(), { memberId: ADMIN, body: "   " })).toThrow(/Invalid note/);
    expect(() => addNote(admin(), { memberId: ADMIN, body: "x".repeat(5001) })).toThrow(/Invalid note/);
    expect(() => addNote(admin(), { applicationId: "nope", body: "hi" })).toThrow(/Invalid note/);
    expect(() => db.prepare("insert into admin_notes (body) values ('orphan')").run()).toThrow(/CHECK/);
  });
});

describe("CSV export", () => {
  it("applications: BOM, CRLF, the card's columns plus answers JSON, formula cells defused", () => {
    db.prepare("insert into applications (email, full_name, neighborhood, answers) values ('c@x.test', '=HYPERLINK(1)', 'Astoria', ?)").run(JSON.stringify({ business: "Bakery, Inc" }));
    const { filename, csv } = adminCsv(admin(), { kind: "applications" });
    expect(filename).toMatch(/^twc-applications-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(csv.startsWith("\uFEFF\"Submitted (UTC)\",\"Name\",\"Email\"")).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(1)","c@x.test","Astoria","Bakery, Inc","","pending"`);
    expect(csv).toContain(`"{""business"":""Bakery, Inc""}"\r\n`);
    // The plan she chose (Tiers spec §7 step 2) is its own column, by name.
    db.prepare("insert into applications (email, full_name, neighborhood, answers) values ('d@x.test', 'Dee', 'Astoria', ?)").run(JSON.stringify({ business: "Studio", plan: "business" }));
    expect(adminCsv(admin(), { kind: "applications" }).csv).toContain(`"Dee","d@x.test","Astoria","Studio","Business","pending"`);
  });

  it("members, and nothing else", () => {
    expect(adminCsv(admin(), { kind: "members" }).csv.split("\r\n")[0]).toBe(
      "\uFEFF\"Name\",\"Status\",\"Listed\",\"Catalogue\",\"Email\",\"Application email\",\"Business\",\"Neighborhood\",\"Member since\"");
    expect(() => adminCsv(admin(), { kind: "inbox" })).toThrow(/Invalid export/);
  });
});

describe("member neighborhood (CRM-059)", () => {
  it("sets a listed one or clears it, and never touches her application's answer", () => {
    const appId = (db.prepare("insert into applications (user_id, email, full_name, neighborhood, answers) values (?, 'a@x.test', 'Ada', 'Ridgewood', '{}') returning id").get(ADMIN) as { id: string }).id;
    const hood = () => (db.prepare("select neighborhood from profiles where id = ?").get(ADMIN) as { neighborhood: string | null }).neighborhood;
    setMemberNeighborhood(admin(), { id: ADMIN, neighborhood: "Astoria" });
    expect(hood()).toBe("Astoria");
    setMemberNeighborhood(admin(), { id: ADMIN, neighborhood: "" });
    expect(hood()).toBeNull();
    setMemberNeighborhood(admin(), { id: ADMIN, neighborhood: "Sunnyside" });
    setMemberNeighborhood(admin(), { id: ADMIN, neighborhood: null });
    expect(hood()).toBeNull();
    expect((db.prepare("select neighborhood from applications where id = ?").get(appId) as { neighborhood: string }).neighborhood).toBe("Ridgewood");
    db.prepare("delete from applications where id = ?").run(appId);
  });

  it("refuses an unlisted neighborhood and an unknown member", () => {
    expect(() => setMemberNeighborhood(admin(), { id: ADMIN, neighborhood: "Atlantis" })).toThrow(/Invalid neighborhood/);
    expect(() => setMemberNeighborhood(admin(), { id: "nobody", neighborhood: "Astoria" })).toThrow(/Invalid member/);
  });
});

describe("admin activity (0007)", () => {
  it("records approvals, declines, notes and neighborhood changes, newest first, once per real change", () => {
    const before = adminActions(admin()).length;
    const appId = (db.prepare("insert into applications (email, full_name, neighborhood, answers) values ('log@x.test', 'Lou', '', '{}') returning id").get() as { id: string }).id;
    reviewApplication(admin(), { id: appId, status: "declined" });
    reviewApplication(admin(), { id: appId, status: "declined" }); // no change, no row
    const note = addNote(admin(), { applicationId: appId, body: "Private words" });
    deleteNote(admin(), { id: note });
    setMemberNeighborhood(admin(), { id: ADMIN, neighborhood: "Astoria" });
    setMemberNeighborhood(admin(), { id: ADMIN, neighborhood: "Astoria" }); // same value, no row
    setMemberNeighborhood(admin(), { id: ADMIN, neighborhood: null });
    setMemberStatus(admin(), { id: ADMIN, status: "declined" });
    setMemberStatus(admin(), { id: ADMIN, status: "approved" });
    expect(() => setMemberStatus(admin(), { id: "removed-meanwhile", status: "approved" })).toThrow(expect.objectContaining({ status: 404 }));
    const rows = adminActions(admin()).slice(0, adminActions(admin()).length - before);
    expect(rows.map(({ action, detail, subject_name, actor_name }) => ({ action, detail, subject_name, actor_name }))).toEqual([
      { action: "approved", detail: "", subject_name: "Ada Admin", actor_name: "Ada Admin" },
      { action: "declined", detail: "", subject_name: "Ada Admin", actor_name: "Ada Admin" },
      { action: "neighborhood", detail: "", subject_name: "Ada Admin", actor_name: "Ada Admin" },
      { action: "neighborhood", detail: "Astoria", subject_name: "Ada Admin", actor_name: "Ada Admin" },
      { action: "note_deleted", detail: "", subject_name: "Lou", actor_name: "Ada Admin" },
      { action: "note_added", detail: "", subject_name: "Lou", actor_name: "Ada Admin" },
      { action: "declined", detail: "", subject_name: "Lou", actor_name: "Ada Admin" },
    ]);
    expect(JSON.stringify(rows)).not.toContain("Private words");
    // A removed application keeps its history; nothing can rewrite or delete it.
    db.prepare("delete from applications where id = ?").run(appId);
    expect(adminActions(admin()).find((a) => a.application_id === appId)!.subject_name).toBeNull();
    expect(() => db.prepare("update admin_actions set detail = 'x'").run()).toThrow(/append-only/);
    expect(() => db.prepare("delete from admin_actions").run()).toThrow(/append-only/);
  });
});

describe("undo-decline (CRM-069 / CRM-174)", () => {
  it("puts a declined application back to pending, logs it, and restores a linked profile", () => {
    const uid = "00000000-0000-4000-8000-000000000099";
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Dee', 'dee@x.test', 1, datetime('now'), datetime('now'))`).run(uid);
    const appId = (db.prepare("insert into applications (user_id, email, full_name, neighborhood, answers) values (?, 'dee@x.test', 'Dee', '', '{}') returning id").get(uid) as { id: string }).id;
    reviewApplication(admin(), { id: appId, status: "declined" });
    expect((db.prepare("select status from profiles where id = ?").get(uid) as { status: string }).status).toBe("declined");
    reviewApplication(admin(), { id: appId, status: "pending" });
    expect((db.prepare("select status from applications where id = ?").get(appId) as { status: string }).status).toBe("pending");
    expect((db.prepare("select status from profiles where id = ?").get(uid) as { status: string }).status).toBe("pending");
    expect(adminActions(admin())[0]).toMatchObject({ action: "pending", application_id: appId, actor_name: "Ada Admin", subject_name: "Dee" });
    db.prepare("delete from applications where id = ?").run(appId);
    db.prepare(`delete from "user" where id = ?`).run(uid);
  });

  it("undoing a member decline restores her newest application too", () => {
    const uid = "00000000-0000-4000-8000-000000000098";
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Mo', 'mo@x.test', 1, datetime('now'), datetime('now'))`).run(uid);
    const appId = (db.prepare("insert into applications (user_id, email, full_name, neighborhood, answers) values (?, 'mo@x.test', 'Mo', '', '{}') returning id").get(uid) as { id: string }).id;
    setMemberStatus(admin(), { id: uid, status: "declined" });
    setMemberStatus(admin(), { id: uid, status: "pending" });
    expect((db.prepare("select status from profiles where id = ?").get(uid) as { status: string }).status).toBe("pending");
    expect((db.prepare("select status from applications where id = ?").get(appId) as { status: string }).status).toBe("pending");
    db.prepare("delete from applications where id = ?").run(appId);
    db.prepare(`delete from "user" where id = ?`).run(uid);
  });
});

describe("logged actions (0009 / CRM-057 / CRM-058)", () => {
  it("belong to one application or member, keep an edit log, soft-remove and restore", () => {
    db.prepare("update profiles set full_name = 'Ada Admin' where id = ?").run(ADMIN);
    const appId = (db.prepare("insert into applications (email, full_name, neighborhood, answers) values ('act@x.test', 'Ava', '', '{}') returning id").get() as { id: string }).id;
    const id = addLoggedAction(admin(), { applicationId: appId, kind: "call", actionDate: "2026-11-01", note: "Intro call" });
    expect(adminLoggedActions(admin())[0]).toMatchObject({
      id, application_id: appId, member_id: null, kind: "call", action_date: "2026-11-01", note: "Intro call", removed_at: null, author_name: "Ada Admin",
    });
    editLoggedAction(admin(), { id, kind: "meeting", actionDate: "2026-11-02", note: "Coffee" });
    expect(adminLoggedActions(admin())[0]).toMatchObject({ kind: "meeting", action_date: "2026-11-02", note: "Coffee" });
    expect(() => editLoggedAction(admin(), { id, kind: "meeting", actionDate: "2026-11-02", note: "Coffee" })).toThrow(/Nothing changed/);
    removeLoggedAction(admin(), { id });
    expect(adminLoggedActions(admin())[0].removed_at).toBeTruthy();
    expect(() => removeLoggedAction(admin(), { id })).toThrow(/Already removed/);
    expect(() => editLoggedAction(admin(), { id, kind: "call", actionDate: "2026-11-03", note: "x" })).toThrow(/Already removed/);
    restoreLoggedAction(admin(), { id });
    expect(adminLoggedActions(admin())[0].removed_at).toBeNull();
    expect(() => restoreLoggedAction(admin(), { id })).toThrow(/Nothing changed/);
    const events = db.prepare("select event, kind, action_date, note from logged_action_events where action_id = ? order by id").all(id) as { event: string }[];
    expect(events.map((e) => e.event)).toEqual(["created", "edited", "removed", "restored"]);
    expect(() => db.prepare("update logged_action_events set note = 'x'").run()).toThrow(/append-only/);
    // Subject gone → action (and its event rows) cascade away; soft-remove is for the admin UI, not this path.
    db.prepare("delete from applications where id = ?").run(appId);
    expect(adminLoggedActions(admin()).find((a) => a.id === id)).toBeUndefined();
    expect(db.prepare("select 1 from logged_action_events where action_id = ?").get(id)).toBeUndefined();
  });

  it("refuse bad dates, other-without-note, and unknown subjects", () => {
    expect(() => addLoggedAction(admin(), { memberId: ADMIN, kind: "other", actionDate: "2026-11-09", note: "" })).toThrow(/Invalid note/);
    expect(() => addLoggedAction(admin(), { memberId: ADMIN, kind: "call", actionDate: "2026-02-30" })).toThrow(/Invalid date/);
    expect(() => addLoggedAction(admin(), { memberId: ADMIN, kind: "tea", actionDate: "2026-11-09" })).toThrow(/Invalid action/);
    expect(() => addLoggedAction(admin(), { applicationId: "nope", kind: "call", actionDate: "2026-11-09" })).toThrow(/Invalid action/);
    const id = addLoggedAction(admin(), { memberId: ADMIN, kind: "email_sent", actionDate: "2026-11-09", note: "Welcome" });
    removeLoggedAction(admin(), { id });
  });
});

describe("newsletter subscribers (CRM-093)", () => {
  it("lists newest first with consent and source", () => {
    db.prepare("delete from newsletter_subscribers").run();
    db.prepare("insert into newsletter_subscribers (email, source, consent, subscribed_at) values ('old@x.test', 'beehiiv', null, '2025-01-01T00:00:00Z')").run();
    db.prepare("insert into newsletter_subscribers (email, full_name, source, consent, subscribed_at) values ('new@x.test', 'New', 'website', 1, '2026-11-01T00:00:00Z')").run();
    expect(adminNewsletterSubscribers(admin()).map(({ email, source, consent }) => ({ email, source, consent }))).toEqual([
      { email: "new@x.test", source: "website", consent: 1 },
      { email: "old@x.test", source: "beehiiv", consent: null },
    ]);
  });
});

describe("duplicates and member summary (CRM-072/073, CRM-038/060)", () => {
  it("flag pending applications by a member's or an imported member's email, and repeats; members get newsletter + application count", () => {
    db.prepare("update profiles set status = 'approved' where id = ?").run(ADMIN);
    db.prepare("insert into legacy_members (legacy_id, email, full_name) values ('m-old', 'old@x.test', 'Olive')").run();
    const ins = (email: string, user: string | null = null) =>
      (db.prepare("insert into applications (user_id, email, full_name, neighborhood, answers) values (?, ?, 'Dup', '', '{}') returning id").get(user, email) as { id: string }).id;
    const [mine, imported, twiceA, twiceB, alone] = [ins("A@x.test"), ins("old@x.test"), ins("two@x.test"), ins("two@x.test"), ins("one@x.test")];
    const flags = new Map(adminApplications(admin()).map((a) => [a.id, a.duplicate]));
    expect([mine, imported, twiceA, twiceB, alone].map((id) => flags.get(id))).toEqual(["member", "member", "applications", "applications", null]);

    db.prepare("insert into newsletter_subscribers (email, source, consent) values ('a@x.test', 'beehiiv', null)").run();
    const me = adminMembers(admin()).find((m) => m.id === ADMIN)!;
    expect(me.newsletter).toEqual({ consent: null });
    expect(me.applications).toBe(1); // her account email; the others are someone else's
    for (const id of [mine, imported, twiceA, twiceB, alone]) db.prepare("delete from applications where id = ?").run(id);
  });
});

describe("what waits on an admin, counted (the sidebar's badges, audit A-44)", () => {
  it("counts by the lists' own rules: new messages, open pending applications, new reviews, requested bookings", () => {
    const base = adminCounts(admin());
    const msg = db.prepare("insert into inbox_messages (kind, name, email, topic, message, status) values ('contact', 'Vi', 'vi@x.test', 'Hi', 'Hi', ?)");
    const app = db.prepare("insert into applications (email, full_name, neighborhood, answers, status, closed_as) values (?, 'C', '', '{}', ?, ?)");
    try {
      msg.run("new"); msg.run("archived");
      app.run("c1@x.test", "pending", null); app.run("c2@x.test", "pending", "duplicate"); app.run("c3@x.test", "declined", null);
      const counts = adminCounts(admin());
      expect(counts.inbox - base.inbox).toBe(1);
      expect(counts.applications - base.applications).toBe(1);
      expect(counts).toEqual({
        inbox: adminInbox(admin()).filter((m) => m.status === "new").length,
        applications: adminApplications(admin()).filter((a) => a.status === "pending" && !a.closed_as).length,
        reviews: adminReviews(admin()).length,
        bookings: adminBookings(admin()).filter((b) => b.status === "requested").length,
        zoom: 0,
        mail: false,
        welcomePaused: false,
      });
    } finally {
      db.prepare("delete from inbox_messages where email = 'vi@x.test'").run();
      db.prepare("delete from applications where email in ('c1@x.test', 'c2@x.test', 'c3@x.test')").run();
    }
    expect(adminCounts(admin())).toEqual(base);
  });

  it("is an admin's only", () => {
    expect(() => adminCounts({ db, actor: { id: "00000000-0000-4000-8000-0000000000ff", email: "x@x.test" } })).toThrow();
  });

  it("says Mail is on only while the four Gmail settings are set and well formed (design TWCN-17 §8)", () => {
    expect(adminCounts(admin()).mail).toBe(false);
    vi.stubEnv("GMAIL_CLIENT_ID", "123-abc.apps.googleusercontent.com");
    vi.stubEnv("GMAIL_CLIENT_SECRET", "<test-secret>");
    vi.stubEnv("GMAIL_ACCOUNT", "Club.Owner@gmail.test");
    expect(adminCounts(admin()).mail).toBe(false);
    vi.stubEnv("GMAIL_TOKEN_KEY", Buffer.alloc(32, 7).toString("base64"));
    try {
      expect(adminCounts(admin()).mail).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

// Audit A-27 (MEMBERSHIP-7): the list and the CSV showed her first linked application's address, and none at all for a
// member with no application, so an admin could neither find nor write to the address she signs in with.
describe("a member's address is her account's (A-27)", () => {
  const WREN = "00000000-0000-4000-8000-0000000000c1";
  const JUNE = "00000000-0000-4000-8000-0000000000c2";
  const IVY = "00000000-0000-4000-8000-0000000000c3";
  beforeAll(() => {
    const now = new Date().toISOString();
    const user = db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`);
    for (const [id, name, email] of [[WREN, "Wren", "Wren@x.test"], [JUNE, "June", "june@x.test"], [IVY, "Ivy", "ivy@x.test"]]) user.run(id, name, email, now, now);
    db.prepare("update profiles set status = 'approved', full_name = 'Wren Approved' where id = ?").run(WREN); // approved directly: no application
    const apply = db.prepare("insert into applications (user_id, email, full_name, neighborhood, answers) values (?, ?, ?, '', '{}')");
    apply.run(JUNE, "june.old@x.test", "June");
    apply.run(IVY, "IVY@x.test", "Ivy");
  });

  it("is shown for a member with no application, and the application's beside it only when it is another address", () => {
    const members = new Map(adminMembers(admin()).map((m) => [m.id, m]));
    expect(members.get(WREN)).toMatchObject({ email: "Wren@x.test", applicationEmail: null });
    expect(members.get(JUNE)).toMatchObject({ email: "june@x.test", applicationEmail: "june.old@x.test" });
    expect(members.get(IVY)).toMatchObject({ email: "ivy@x.test", applicationEmail: null }); // the same address in other case
  });

  it("is the CSV's Email, with Application email filled only when it differs", () => {
    const csv = adminCsv(admin(), { kind: "members" }).csv;
    expect(csv).toMatch(/"Wren Approved","approved","No","\d+","Wren@x\.test","",/);
    expect(csv).toMatch(/"june@x\.test","june\.old@x\.test",/);
    expect(csv).toMatch(/"ivy@x\.test","",/);
  });
});

describe("imported members who haven't signed up (legacy_members, 0004)", () => {
  beforeAll(() => {
    const now = new Date().toISOString();
    const add = db.prepare("insert into legacy_members (legacy_id, email, full_name, business, member_since, data, user_id) values (?, ?, ?, ?, ?, ?, ?)");
    add.run("m-waiting", "waiting@x.test", "Nell", "Bakery", "2024-03-01T00:00:00.000Z", JSON.stringify({ neighborhood_city: " Astoria " }), null);
    add.run("m-claimed", "claimed@x.test", "Cora", "", null, "{}", ADMIN);
    add.run("m-started", "started@x.test", "Sia", "", null, "{}", null);
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('00000000-0000-4000-8000-0000000000b1', 'Sia', 'Started@x.test', 0, ?, ?)`).run(now, now);
  });

  it("lists only people with no account, with the neighborhood from their old record", () => {
    const rows = adminImportedMembers(admin());
    expect(rows.find((m) => m.id === "m-waiting")).toEqual({
      id: "m-waiting", email: "waiting@x.test", full_name: "Nell", avatar_path: null, business: "Bakery", neighborhood: "Astoria", member_since: "2024-03-01T00:00:00.000Z",
    });
    expect(rows.map((m) => m.id)).not.toContain("m-claimed");
    expect(rows.map((m) => m.id)).not.toContain("m-started"); // already a row in All members under that account
  });

  it("are in the members CSV, marked as not signed up", () => {
    expect(adminCsv(admin(), { kind: "members" }).csv).toContain(
      `"Nell","not signed up yet","No","","waiting@x.test","","Bakery","Astoria","2024-03-01T00:00:00.000Z"`);
  });
});
