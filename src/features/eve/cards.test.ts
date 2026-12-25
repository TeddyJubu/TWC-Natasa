import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { storeUploadedCover } from "@/server/covers";
import { TINY } from "@/test/images";
import { openDb, type DB } from "@/server/db";
import { runOutbox } from "@/server/outbox";
import type { Ctx } from "@/server/context.server";
import { clearCalCache, saveAdminEvent } from "@/features/cal/cal.server";
import { saveAdminForm } from "@/features/forms/forms.server";
import { COPY_FIELDS } from "@/features/form-copy/manifest";
import { CARDS, refuseOtherKeys } from "./cards.server";
import { EVE_OPERATIONS } from "./catalog.server";
import { CARD_CHANGED, decideProposal, listProposals, propose, resetWriteLimits } from "./eve.server";

// Audit A-11: the confirm card showed the model's keys and one name guessed from them. Each write now has a card read
// from the database or the calendar: what it acts on, what is stored now and what it becomes, and whom it emails.

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/server/email", async (original) => ({ ...(await original<typeof import("@/server/email")>()), sendEmail: send }));

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ROSA = "00000000-0000-4000-8000-00000000000c";
const PIA = "00000000-0000-4000-8000-00000000000d";
const APP = "10000000-0000-4000-8000-000000000001";
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

let db: DB;
let event: Record<string, unknown>;
const ctx = (): Ctx => ({ db, actor: { id: ADMIN, email: "admin@x.test" } });
const insert = (sql: string, ...values: (string | number | null)[]) => (db.prepare(`${sql} returning id`).get(...values) as { id: string }).id;
/** The card an admin would see for one proposed change. */
const stored = () => JSON.stringify((db.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name <> 'eve_proposals' order by name").all() as { name: string }[])
  .map(({ name }) => [name, db.prepare(`select * from "${name}"`).all()]));
/** The card an admin would see for one proposed change. Making it, rehearsal included, leaves every table as it was. */
const cardFor = async (operation: string, input: unknown) => {
  const before = stored();
  await propose(ctx(), operation, input);
  const cards = await listProposals(ctx());
  expect(stored()).toBe(before);
  return cards[cards.length - 1];
};
/** The welcome as its card shows it: the address, subject and whole text the app will send. */
const WELCOME = (to: string, name: string) => [
  { label: "Email to", after: to }, { label: "Email subject", after: "Welcome to The Women’s Collective" },
  { label: "Email text", after: expect.stringMatching(new RegExp(`^Dear ${name},\n\nYour application to The Women’s Collective has been approved`)) },
];
const leftover = (operation: string, input: unknown) => {
  const id = crypto.randomUUID();
  db.prepare("insert into eve_proposals (id, actor_id, operation, input, expires_at) values (?, ?, ?, ?, ?)").run(id, ADMIN, operation, JSON.stringify(input), future(0.001));
  return id;
};

beforeEach(() => {
  send.mockReset().mockResolvedValue({ sent: true });
  vi.stubEnv("CAL_API_KEY", "secret-test-key");
  vi.stubEnv("CAL_API_URL", "http://cal.test");
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("EVE_ADMIN_WRITES", "on");
  resetWriteLimits();
  clearCalCache();
  db = openDb(":memory:");
  const now = new Date().toISOString();
  for (const [id, email] of [[ADMIN, "admin@x.test"], [ROSA, "rosa@x.test"], [PIA, "pia@x.test"]]) {
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(id, email, now, now);
  }
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  db.prepare("update profiles set full_name = 'Rosa Member', status = 'approved', neighborhood = null where id = ?").run(ROSA);
  db.prepare("update profiles set full_name = 'Pia Pending' where id = ?").run(PIA);
  db.prepare("insert into applications (id, user_id, email, full_name, answers, status) values (?, ?, 'pia.applies@x.test', 'Pia Applicant', '{}', 'pending')").run(APP, PIA);
  event = {
    uid: "e1", slug: "supper", title: "Supper club", description: null, category: null, coverImageUrl: null, startTime: "2099-03-05T23:00:00.000Z", endTime: "2099-03-06T01:00:00.000Z",
    timeZone: "America/New_York", location: "The loft", capacity: 10, status: "SCHEDULED", host: { name: "Host", username: "twc" }, goingCount: 2, maybeCount: 0, spotsLeft: 8, attendees: [], hidden: false,
  };
  db.prepare("insert into event_waitlist (event_uid, email, name) values ('e1', 'dee@x.test', 'Dee')").run();
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const url = new URL(String(input));
    const ok = (data: unknown) => Response.json({ status: "success", data });
    if (url.pathname.endsWith("/me")) return ok({ username: "twc", name: "TWC" });
    if (url.pathname.includes("event-types")) return ok([{ id: 7, slug: "intro-call", title: "Intro call", description: "A first chat", lengthInMinutes: 30, seats: { seatsPerTimeSlot: 4, showAttendeeInfo: true, showAvailabilityCount: true } }]);
    if (url.pathname.endsWith("/rsvps")) return ok([
      { uid: "r1", name: "Ana Diaz", email: "Ana@X.test", status: "GOING", plusOnes: 1, note: null, createdAt: "", updatedAt: "" },
      { uid: "r2", name: "Bea", email: "bea@x.test", status: "MAYBE", plusOnes: 0, note: "Nut allergy", createdAt: "", updatedAt: "" },
      { uid: "r3", name: "Cy", email: "cy@x.test", status: "NOT_GOING", plusOnes: 0, note: null, createdAt: "", updatedAt: "" },
    ]);
    if (url.pathname.endsWith("/nope")) return new Response("{}", { status: 404 });
    return ok(event);
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); clearCalCache(); });

describe("every write has a card", () => {
  it("one per write in the catalogue, and none for anything else", () => {
    const writes = Object.entries(EVE_OPERATIONS).filter(([, op]) => op.kind === "write").map(([name]) => name).sort();
    // An area module's write (ops/*.server.ts) carries its own card; every other write has one here.
    expect(Object.keys(CARDS).sort()).toEqual(writes.filter((name) => !EVE_OPERATIONS[name]!.card));
    for (const name of writes) expect(EVE_OPERATIONS[name]).toMatchObject({ keys: expect.any(Array), describe: expect.any(Function) });
  });
});

describe("people", () => {
  it("a status change names the application or the member, the status now and after, and whom it emails", async () => {
    // An approval goes through the page's own command, which sends the welcome: the card names whom.
    expect(await cardFor("review_application", { id: APP, status: "approved" })).toMatchObject({
      target: "Application from Pia Applicant <pia.applies@x.test>", notifies: true,
      emails: "Pia Applicant <pia.applies@x.test>: the welcome email, with a link to create her account",
      // The decision reaches her profile too, while it is pending.
      rows: [{ label: "Status", before: "pending", after: "approved" }, { label: "Her membership, Pia Pending <pia@x.test>", before: "pending", after: "approved" }, ...WELCOME("pia.applies@x.test", "Pia Applicant")],
      notes: ["Her profile’s blank fields are filled from this application, as a private draft."],
    });
    expect(await cardFor("set_member_status", { id: PIA, status: "declined" })).toMatchObject({
      target: "Member: Pia Pending <pia@x.test>", emails: "",
      rows: [{ label: "Status", before: "pending", after: "declined" }, { label: "Her newest application, from Pia Applicant <pia.applies@x.test>", before: "pending", after: "declined" }],
      notes: ["No email is sent by this change."],
    });
    expect((await cardFor("set_member_status", { id: ROSA, status: "approved" })).notes).toEqual(["She already has this status: nothing changes."]);
  });

  it("an approval promises the profile draft only when the write makes one, and names where it comes from", async () => {
    const approve = async () => (await cardFor("review_application", { id: APP, status: "approved" })).notes;
    expect((await cardFor("set_member_status", { id: PIA, status: "approved" })).notes).toEqual(["Her profile’s blank fields are filled from her newest application, as a private draft."]);
    // A directory choice she saved while pending takes effect with the approval: what is copied is then not private.
    db.prepare("update profiles set directory_visible = 1 where id = ?").run(PIA);
    expect(await approve()).toEqual(["Her profile’s blank fields are filled from this application. She chose to be listed in the directory, so members see them once she is approved."]);
    db.prepare("update profiles set directory_visible = 0 where id = ?").run(PIA);
    // A newer application of hers that is already approved is the one the draft is read from.
    db.prepare("insert into applications (id, user_id, email, full_name, answers, status, created_at) values ('10000000-0000-4000-8000-000000000002', ?, 'pia.again@x.test', 'Pia Again', '{}', 'approved', ?)").run(PIA, future(1));
    expect(await approve()).toEqual(["Her profile’s blank fields are filled from her newest approved application, not this one, as a private draft."]);
    // The draft is made once: a profile that has had it gets nothing more, and the card says nothing of one.
    db.prepare("update profiles set application_draft_at = ? where id = ?").run(future(0), PIA);
    expect(await approve()).toEqual([]);
    expect(await cardFor("set_member_status", { id: PIA, status: "approved" })).toMatchObject({
      rows: [{ label: "Status", before: "pending", after: "approved" }, { label: "Her newest application, from Pia Again <pia.again@x.test>", before: "approved", after: "approved" }, ...WELCOME("pia.again@x.test", "Pia Again")],
      emails: "Pia Again <pia.again@x.test>: the welcome email, with a link to create her account", notes: [],
    });
    // Both, as the approval itself then behaves.
    const nameAfterApproval = () => {
      EVE_OPERATIONS.review_application.run(ctx(), { id: APP, status: "approved" });
      return (db.prepare("select full_name from profiles where id = ?").get(PIA) as { full_name: string }).full_name;
    };
    db.prepare("update profiles set full_name = '' where id = ?").run(PIA);
    expect(nameAfterApproval()).toBe("");
    db.prepare("update profiles set application_draft_at = null where id = ?").run(PIA);
    db.prepare("update applications set status = 'pending' where id = ?").run(APP);
    db.prepare("update profiles set status = 'pending' where id = ?").run(PIA);
    expect(nameAfterApproval()).toBe("Pia Again");
  });

  it("decline and email names the address the email really goes to", async () => {
    const forMember = await cardFor("decline_and_email", { kind: "member", id: PIA });
    expect(forMember).toMatchObject({ target: "Member: Pia Pending <pia@x.test>", emails: "Pia Applicant <pia.applies@x.test>: the decline email" });
    const forApplication = await cardFor("decline_and_email", { kind: "application", id: APP });
    expect(forApplication.emails).toBe("Pia Applicant <pia.applies@x.test>: the decline email");
    await decideProposal(ctx(), forMember.id, "confirm", forMember.seen);
    await runOutbox(db); // the decision mails are outbox rows (M-7b): its worker sends them
    expect(send.mock.calls.map((c) => c[0].to)).toEqual(["pia.applies@x.test"]);
    expect(await cardFor("decline_and_email", { kind: "member", id: PIA })).toMatchObject({ emails: "", notes: ["Already declined: nothing changes and nobody is emailed."] });
  });

  it("an approval through Eve sends the welcome, and Confirm reports what really happened", async () => {
    const shown = await cardFor("review_application", { id: APP, status: "approved" });
    expect(shown.emails).toBe("Pia Applicant <pia.applies@x.test>: the welcome email, with a link to create her account");
    expect(await decideProposal(ctx(), shown.id, "confirm", shown.seen)).toEqual({
      ok: true, label: "Set an application's status", outcome: { text: "Approved Pia Applicant. The welcome email is on its way; whether it went shows on the row.", ok: true },
      note: "I confirmed “Set an application's status”. It ran: Approved Pia Applicant. The welcome email is on its way; whether it went shows on the row.",
    });
    await runOutbox(db);
    expect(send.mock.calls.map((c) => [c[0].to, c[0].subject])).toEqual([["pia.applies@x.test", "Welcome to The Women’s Collective"]]);
    expect(db.prepare("select status from applications where id = ?").get(APP)).toEqual({ status: "approved" });

    // A member approved directly: the welcome goes to her newest application, queued like the page's.
    db.prepare("update profiles set status = 'pending' where id = ?").run(PIA);
    db.prepare("update applications set status = 'pending' where id = ?").run(APP);
    const direct = await cardFor("set_member_status", { id: PIA, status: "approved" });
    expect(direct.emails).toBe("Pia Applicant <pia.applies@x.test>: the welcome email, with a link to create her account");
    expect((await decideProposal(ctx(), direct.id, "confirm", direct.seen)).outcome).toEqual({
      text: "Approved Pia Pending. The welcome email is on its way; whether it went shows on the row.", ok: true,
    });
    expect(db.prepare("select status from profiles where id = ?").get(PIA)).toEqual({ status: "approved" });
    // Sending it again reports its own result too.
    const again = await cardFor("send_approval_email", { applicationId: APP });
    expect((await decideProposal(ctx(), again.id, "confirm", again.seen)).outcome).toEqual({ text: "The welcome email to Pia Applicant is on its way again.", ok: true });
  });

  it("while the welcome is paused, an approval's card and outcome say none is sent, and none is", async () => {
    vi.stubEnv("WELCOME_EMAIL", "off");
    const note = "The welcome email is paused, so none is sent.";
    expect(await cardFor("set_member_status", { id: PIA, status: "approved" })).toMatchObject({ emails: "", notes: expect.arrayContaining([note]) });
    const shown = await cardFor("review_application", { id: APP, status: "approved" });
    expect(shown).toMatchObject({ emails: "", notes: expect.arrayContaining([note]) });
    expect((await decideProposal(ctx(), shown.id, "confirm", shown.seen)).outcome).toEqual({
      text: "Approved Pia Applicant. The welcome email is paused, so this person hasn’t been emailed.", ok: true,
    });
    await runOutbox(db);
    expect(send).not.toHaveBeenCalled();
    expect(db.prepare("select status from applications where id = ?").get(APP)).toEqual({ status: "approved" });
  });

  it("a decline's email is queued and says where its state shows, and a status change without one says none was sent", async () => {
    const declined = await cardFor("decline_and_email", { kind: "application", id: APP });
    expect(await decideProposal(ctx(), declined.id, "confirm", declined.seen)).toMatchObject({
      ok: true, outcome: { text: "Declined Pia Applicant. The email is on its way; whether it went shows on the row.", ok: true },
    });
    const pending = await cardFor("review_application", { id: APP, status: "pending" });
    expect(pending).toMatchObject({ emails: "", notes: ["No email is sent by this change."] });
    expect((await decideProposal(ctx(), pending.id, "confirm", pending.seen)).outcome).toEqual({ text: "The application from Pia Applicant is now pending. No email was sent.", ok: true });
    // A member's own status names her membership; one she already has says nothing moved.
    const member = await cardFor("set_member_status", { id: ROSA, status: "declined" });
    expect((await decideProposal(ctx(), member.id, "confirm", member.seen)).outcome).toEqual({ text: "Rosa Member’s membership is now declined. No email was sent.", ok: true });
    const same = await cardFor("set_member_status", { id: ROSA, status: "declined" });
    expect((await decideProposal(ctx(), same.id, "confirm", same.seen)).outcome).toEqual({ text: "Rosa Member’s membership already was declined, so nothing changed. No email was sent.", ok: true });
  });

  it("an application sent signed out from a verified account's address shows her membership moving with it", async () => {
    const signedOut = "10000000-0000-4000-8000-000000000004";
    db.prepare("insert into applications (id, user_id, email, full_name, answers, status) values (?, null, 'PIA@x.test', 'Pia Signed Out', '{}', 'pending')").run(signedOut);
    const shown = await cardFor("review_application", { id: signedOut, status: "approved" });
    expect(shown).toMatchObject({
      rows: [{ label: "Status", before: "pending", after: "approved" }, { label: "Her membership, Pia Pending <pia@x.test>", before: "pending", after: "approved" }, ...WELCOME("pia@x.test", "Pia Signed Out")],
      notes: expect.arrayContaining(["It was sent signed out from her account’s address, so it is linked to her account first."]),
    });
    // The card was read with the claim rolled back: nothing is linked until Confirm.
    expect(db.prepare("select user_id from applications where id = ?").get(signedOut)).toEqual({ user_id: null });
    expect((await decideProposal(ctx(), shown.id, "confirm", shown.seen)).ok).toBe(true);
    expect(db.prepare("select status from profiles where id = ?").get(PIA)).toEqual({ status: "approved" });
  });

  it("a member's newest application is never one closed as a duplicate", async () => {
    db.prepare("insert into applications (id, user_id, email, full_name, answers, status, created_at, closed_as, closed_at) values ('10000000-0000-4000-8000-000000000003', ?, 'pia.dupe@x.test', 'Pia Dupe', '{}', 'pending', ?, 'duplicate', ?)").run(PIA, future(1), future(1));
    expect(await cardFor("set_member_status", { id: PIA, status: "approved" })).toMatchObject({
      rows: [{ label: "Status", before: "pending", after: "approved" }, { label: "Her newest application, from Pia Applicant <pia.applies@x.test>", before: "pending", after: "approved" }, ...WELCOME("pia.applies@x.test", "Pia Applicant")],
      emails: "Pia Applicant <pia.applies@x.test>: the welcome email, with a link to create her account",
    });
    expect((await cardFor("decline_and_email", { kind: "member", id: PIA })).emails).toBe("Pia Applicant <pia.applies@x.test>: the decline email");
  });

  it("a write that would change nothing is an error, never a quiet success", () => {
    expect(() => EVE_OPERATIONS.delete_note.run(ctx(), { id: "11111111-1111-4111-8111-111111111111" })).toThrow("That note wasn’t found.");
    expect(() => EVE_OPERATIONS.revoke_personal_link.run(ctx(), { member_id: ROSA })).toThrow("She has no unused link of this kind, so nothing changed.");
  });

  it("the welcome email names its reader, or says that nothing is sent", async () => {
    expect(await cardFor("send_approval_email", { applicationId: APP })).toMatchObject({ emails: "", notes: ["This application isn’t approved, so no email is sent."] });
    db.prepare("update applications set status = 'approved' where id = ?").run(APP);
    // The app sends no welcome while her membership isn't approved, so the card promises none.
    expect(await cardFor("send_approval_email", { applicationId: APP })).toMatchObject({ emails: "", notes: ["Her membership isn’t approved, so no email is sent."] });
    db.prepare("update profiles set status = 'approved' where id = ?").run(PIA);
    expect((await cardFor("send_approval_email", { applicationId: APP })).rows).toEqual(WELCOME("pia.applies@x.test", "Pia Applicant"));
    expect((await cardFor("send_approval_email", { applicationId: APP })).emails).toBe("Pia Applicant <pia.applies@x.test>: the welcome email, with a link to create her account");
  });

  it("a neighborhood change shows the one she has and the one she gets", async () => {
    const name = (db.prepare("select name from neighborhoods order by sort_order limit 1").get() as { name: string }).name;
    expect(await cardFor("set_member_neighborhood", { id: ROSA, neighborhood: name })).toMatchObject({ target: "Member: Rosa Member <rosa@x.test>", rows: [{ label: "Neighborhood", before: "None", after: name }] });
    await expect(propose(ctx(), "set_member_neighborhood", { id: ROSA, neighborhood: "Atlantis" })).rejects.toThrow(/neighborhood/);
  });

  it("the two-id note: a note sent with a member and an application is refused, never shown for one and stored on the other", async () => {
    await expect(propose(ctx(), "add_note", { memberId: ROSA, applicationId: APP, body: "About Rosa" })).rejects.toThrow("Name an application or a member, not both.");
    await expect(propose(ctx(), "add_logged_action", { memberId: ROSA, applicationId: APP, kind: "call", actionDate: "2026-12-01" })).rejects.toThrow("Name an application or a member, not both.");
    expect(await listProposals(ctx())).toEqual([]);
    // One left from before this rule can't be shown and can't be confirmed into the database.
    const old = leftover("add_note", { memberId: ROSA, applicationId: APP, body: "About Rosa" });
    expect((await listProposals(ctx()))[0]).toMatchObject({ id: old, target: null, rows: [], problem: "Name an application or a member, not both." });
    await expect(decideProposal(ctx(), old, "confirm")).rejects.toThrow("This change can’t be confirmed: Name an application or a member, not both.");
    expect(db.prepare("select count(*) as n from admin_notes").get()).toEqual({ n: 0 });
  });

  it("a note shows who it is about and its whole text; deleting one shows what goes", async () => {
    const long = "A long note. ".repeat(80).trim();
    expect(await cardFor("add_note", { applicationId: APP, body: long })).toMatchObject({ target: "Application from Pia Applicant <pia.applies@x.test>", rows: [{ label: "Note", after: long }] });
    expect((await cardFor("add_note", { memberId: ROSA, body: "Met at the salon" })).target).toBe("Member: Rosa Member <rosa@x.test>");
    const note = insert("insert into admin_notes (member_id, author_id, body) values (?, ?, 'Met at the salon')", ROSA, ADMIN);
    expect(await cardFor("delete_note", { id: note })).toMatchObject({ target: "Member: Rosa Member <rosa@x.test>", rows: [{ label: "Note", before: "Met at the salon", after: "Deleted" }], destructive: true });
    await expect(propose(ctx(), "delete_note", { id: "nope" })).rejects.toThrow("That note wasn’t found.");
  });

  it("logged actions: adding, editing, removing and restoring each show the action itself", async () => {
    expect(await cardFor("add_logged_action", { memberId: ROSA, kind: "headshot_done", actionDate: "2026-12-01", note: "At the studio" })).toMatchObject({
      target: "Member: Rosa Member <rosa@x.test>", rows: [{ label: "Action", after: "headshot done" }, { label: "Date", after: "2026-12-01" }, { label: "Note", after: "At the studio" }],
    });
    const id = insert("insert into logged_actions (application_id, author_id, kind, action_date, note) values (?, ?, 'call', '2026-11-20', 'Rang her')", APP, ADMIN);
    expect(await cardFor("edit_logged_action", { id, kind: "meeting", actionDate: "2026-11-21", note: "" })).toMatchObject({
      target: "Application from Pia Applicant <pia.applies@x.test>",
      rows: [{ label: "Action", before: "call", after: "meeting" }, { label: "Date", before: "2026-11-20", after: "2026-11-21" }, { label: "Note", before: "Rang her", after: "None" }],
    });
    expect((await cardFor("remove_logged_action", { id })).rows).toEqual([{ label: "Logged action", before: "call on 2026-11-20: Rang her", after: "Removed" }]);
    await expect(propose(ctx(), "restore_logged_action", { id })).rejects.toThrow("Nothing changed.");
    db.prepare("update logged_actions set removed_at = '2026-11-22T00:00:00.000Z' where id = ?").run(id);
    expect((await cardFor("restore_logged_action", { id })).rows).toEqual([{ label: "Logged action", before: "Removed", after: "call on 2026-11-20: Rang her" }]);
  });

  it("personal links: which kind, whose, and what happens to the one she has", async () => {
    expect(await cardFor("mint_personal_link", { member_id: ROSA, purpose: "spotlight" })).toMatchObject({
      target: "Member: Rosa Member <rosa@x.test>", rows: [{ label: "New link", after: "Weekly Spotlight form" }], notes: ["The link is shown to you once. Nothing is emailed: you send it to her."],
    });
    await expect(propose(ctx(), "mint_personal_link", { member_id: PIA })).rejects.toThrow("Personal links are for approved members.");
    // A revoke that would change nothing is refused, so it gets no card.
    await expect(propose(ctx(), "revoke_personal_link", { member_id: ROSA })).rejects.toThrow("She has no unused link of this kind, so nothing changed.");
    db.prepare("insert into member_links (member_id, purpose, token_hash, created_by, created_at, expires_at) values (?, 'review', ?, ?, ?, ?)").run(ROSA, "a".repeat(64), ADMIN, future(-1), future(5));
    expect((await cardFor("revoke_personal_link", { member_id: ROSA })).rows).toEqual([{ label: "Member review form", before: "1 unused link", after: "No unused link" }]);
    expect((await cardFor("mint_personal_link", { member_id: ROSA })).notes[0]).toBe("Her unused link of this kind stops working.");
  });

  it("a member review, an inbox message and a headshot request are named by whose they are", async () => {
    const link = insert("insert into member_links (member_id, purpose, token_hash, created_by, created_at, expires_at) values (?, 'review', ?, ?, ?, ?)", ROSA, "b".repeat(64), ADMIN, future(-1), future(5));
    const review = insert("insert into member_reviews (link_id, member_id, answers, form_version) values (?, ?, '{}', 1)", link, ROSA);
    expect(await cardFor("mark_review_done", { id: review })).toMatchObject({ target: "Member: Rosa Member <rosa@x.test>", notes: ["Her profile isn’t changed by this."], rows: [{ before: "new", after: "done" }] });
    const message = insert("insert into inbox_messages (kind, name, email, topic, message) values ('contact', 'Vera Visitor', 'vera@x.test', 'General', 'Do you have room in March?')");
    expect(await cardFor("archive_message", { id: message })).toMatchObject({
      target: expect.stringContaining("Message (contact) from Vera Visitor <vera@x.test>"), rows: [{ label: "Status", before: "new", after: "archived" }, { label: "Message", after: "Do you have room in March?" }],
    });
    const booking = insert("insert into headshot_bookings (user_id, preferred_date, preferred_time) values (?, '2026-12-20', 'morning')", ROSA);
    expect(await cardFor("set_headshot_request", { id: booking, status: "confirmed" })).toMatchObject({
      target: "Headshot request from Rosa Member <rosa@x.test>, 2026-12-20 morning", rows: [{ label: "Status", before: "requested", after: "confirmed" }, { label: "She paid", before: "Nothing on this site", after: "Nothing on this site" }],
      emails: "", notes: ["She isn’t told: this site doesn’t send news of a headshot decision yet. Tell her yourself."],
    });
  });
});

describe("a headshot decision", () => {
  const paidBooking = (status = "seated") => {
    const t = Date.now();
    db.prepare(`insert into event_tickets (id, purpose, subject, event_uid, user_id, email, name, kind, cents, status, created_at, expires_at, paid_at)
      values ('pay_000000000001', 'headshot', ?, 'headshot:pay_000000000001', ?, 'rosa@x.test', 'Rosa Member', 'member', 15000, ?, ?, ?, ?)`).run(ROSA, ROSA, status, t, t, t);
    return insert("insert into headshot_bookings (user_id, preferred_date, preferred_time, payment_id) values (?, '2026-12-20', 'morning', 'pay_000000000001')", ROSA);
  };
  const REFUND = "Declining doesn’t refund it. To give the money back, refund the session instead (refund_headshot), which declines the request too.";

  it("names the member, what she paid, who is told, and that declining refunds nothing", async () => {
    vi.stubEnv("NOTIFY_NEW", "on");
    const id = paidBooking();
    const shown = await cardFor("set_headshot_request", { id, status: "declined" });
    expect(shown).toMatchObject({
      target: "Headshot request from Rosa Member <rosa@x.test>, 2026-12-20 morning", notifies: true,
      rows: [{ label: "Status", before: "requested", after: "declined" }, { label: "She paid", before: "$150", after: "$150" }],
      emails: "Rosa Member <rosa@x.test>: her headshot request is declined", notes: ["It shows on her bell too.", REFUND],
    });
    expect(await decideProposal(ctx(), shown.id, "confirm", shown.seen)).toMatchObject({ ok: true });
    await runOutbox(db);
    expect(send.mock.calls.map((c) => c[0].to)).toEqual(["rosa@x.test"]);
    expect(db.prepare("select status from event_tickets where id = 'pay_000000000001'").get()).toEqual({ status: "seated" });
    // Saved again, it tells her nothing new.
    expect(await cardFor("set_headshot_request", { id, status: "declined" })).toMatchObject({ emails: "", notes: ["It already has this status: nothing changes and she isn’t told again.", REFUND] });
  });

  it("follows her own notification choices and the site's switch, as the decision itself does", async () => {
    const id = paidBooking();
    const card = () => cardFor("set_headshot_request", { id, status: "confirmed" });
    expect(await card()).toMatchObject({ emails: "", notes: [expect.stringMatching(/^She isn’t told: this site doesn’t send/)] });
    vi.stubEnv("NOTIFY_NEW", "on");
    db.prepare("insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'events', 'off', 0)").run(ROSA);
    expect(await card()).toMatchObject({ emails: "", notes: ["She isn’t emailed, by her own choice for Events, but it shows on her bell."] });
    db.prepare("update notification_prefs set in_app = 0 where user_id = ?").run(ROSA);
    const silent = await card();
    expect(silent).toMatchObject({ emails: "", notes: ["She isn’t told, by her own choice for Events. Tell her yourself."] });
    expect(await decideProposal(ctx(), silent.id, "confirm", silent.seen)).toMatchObject({ ok: true });
    await runOutbox(db);
    expect(send).not.toHaveBeenCalled();
    expect(db.prepare("select count(*) as n from notifications").get()).toEqual({ n: 0 });
  });
});

describe("neighborhoods", () => {
  it("a new one shows what is created; a change shows each value now and after, and what was left out stays as stored", async () => {
    expect((await cardFor("create_neighborhood", { slug: "red-hook", name: "Red Hook", color: "#aa3311", sort_order: 9 })).rows).toEqual([
      { label: "Name", after: "Red Hook" }, { label: "Web address", after: "/neighborhoods/red-hook" }, { label: "Colour", after: "#aa3311" }, { label: "Order", after: "9" },
    ]);
    // One the constellation map doesn't know: those keep their names.
    const hood = { slug: "testville", name: "Testville", color: "#aa3311", sort_order: 9 };
    db.prepare("insert into neighborhoods (slug, name, color, sort_order) values (?, ?, ?, ?)").run(hood.slug, hood.name, hood.color, hood.sort_order);
    db.prepare("update profiles set neighborhood = ? where id = ?").run(hood.name, ROSA);
    db.prepare("update neighborhoods set active = 0 where slug = ?").run(hood.slug);
    // A rename that left out the colour, the order and "active": each stays as stored.
    expect(await cardFor("update_neighborhood", { slug: hood.slug, name: "Renamed" })).toMatchObject({
      target: `Neighborhood: ${hood.name} (/neighborhoods/${hood.slug})`,
      rows: [
        { label: "Name", before: hood.name, after: "Renamed" }, { label: "Colour", before: hood.color, after: hood.color },
        { label: "Order", before: String(hood.sort_order), after: String(hood.sort_order) }, { label: "Active", before: "No", after: "No" },
      ],
      notes: ["1 member profile and the events filed under it follow the new name."],
    });
    await expect(propose(ctx(), "update_neighborhood", { slug: "nowhere", name: "X", color: "#000000" })).rejects.toThrow("We couldn’t find that neighborhood.");
  });
});

describe("events and appointments", () => {
  it("cancelling shows the event's title, date and place, and how many people are emailed", async () => {
    const shown = await cardFor("cancel_event", { uid: "e1" });
    expect(shown).toMatchObject({
      target: expect.stringMatching(/^Supper club, .*2099.*, The loft$/), rows: [{ label: "Status", before: "Scheduled", after: "Cancelled" }],
      emails: "3 people: everyone Going or Maybe, and everyone on its waitlist", notes: ["Its waitlist is cleared."], destructive: true,
    });
    // The count is the one the cancel then emails.
    expect(await decideProposal(ctx(), shown.id, "confirm", shown.seen)).toMatchObject({ ok: true });
    await runOutbox(db); // the event mails are outbox rows (E-15a): its worker sends them
    expect(send.mock.calls.map((c) => c[0].to).sort()).toEqual(["ana@x.test", "bea@x.test", "dee@x.test"]);
  });

  it("shows an event's cover as a picture from this site: the one it has, and a new one only when it was uploaded here", async () => {
    vi.stubEnv("APP_URL", "https://club.test");
    vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-cards-")));
    event = { ...event, coverImageUrl: "https://images.example/a.jpg" };
    const cover = async (coverImageUrl: string | null) => (await cardFor("update_event", { uid: "e1", version: 0, event: { coverImageUrl } })).rows.find((r) => r.label === "Cover image");
    const was = expect.stringMatching(/^\/media\/covers\/e1\?v=/) as string;
    expect(await cover(null)).toEqual({ label: "Cover image", before: "https://images.example/a.jpg", after: "None", beforeImage: was });
    expect(await cover("https://images.example/b.jpg")).toEqual({ label: "Cover image", before: "https://images.example/a.jpg", after: "https://images.example/b.jpg", beforeImage: was });
    const uploaded = storeUploadedCover(TINY.jpg);
    expect(await cover(uploaded)).toMatchObject({ beforeImage: was, afterImage: uploaded.slice("https://club.test".length) });
  });

  it("a cancel emails only the list its card showed: a guest who answers at the last moment stops it", async () => {
    const shown = await cardFor("cancel_event", { uid: "e1" });
    expect(shown.emails).toMatch(/^3 people/);
    // Confirm reads the card again (still three), then the cancel itself reads who is on the event: by then, four.
    const calls: string[] = [];
    const cal = globalThis.fetch;
    let reads = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
      if (url.pathname.endsWith("/rsvps") && ++reads > 1) {
        return Response.json({ status: "success", data: [
          { uid: "r1", name: "Ana Diaz", email: "ana@x.test", status: "GOING", plusOnes: 1, note: null, createdAt: "", updatedAt: "" },
          { uid: "r2", name: "Bea", email: "bea@x.test", status: "MAYBE", plusOnes: 0, note: null, createdAt: "", updatedAt: "" },
          { uid: "r4", name: "Flo", email: "flo@x.test", status: "GOING", plusOnes: 0, note: null, createdAt: "", updatedAt: "" },
        ] });
      }
      return cal(input, init);
    }));
    await expect(decideProposal(ctx(), shown.id, "confirm", shown.seen)).rejects.toThrow(CARD_CHANGED);
    expect(reads).toBe(2);
    expect(calls.filter((call) => call.startsWith("POST"))).toEqual([]);
    expect(send).not.toHaveBeenCalled();
    expect(db.prepare("select count(*) as n from event_waitlist").get()).toEqual({ n: 1 });
    // It waits with the card for four, and runs when she confirms that one.
    const again = (await listProposals(ctx()))[0];
    expect(again).toMatchObject({ id: shown.id, emails: expect.stringMatching(/^4 people/) });
    expect(await decideProposal(ctx(), shown.id, "confirm", again.seen)).toMatchObject({ ok: true });
    await runOutbox(db); // the event mails are outbox rows (E-15a): its worker sends them
    expect(send.mock.calls.map((c) => c[0].to).sort()).toEqual(["ana@x.test", "bea@x.test", "dee@x.test", "flo@x.test"]);
  });

  it("cancelling an ended or cancelled event says nobody is emailed, and an unknown one gets no card", async () => {
    event = { ...event, startTime: future(-2), endTime: future(-1.9) };
    expect(await cardFor("cancel_event", { uid: "e1" })).toMatchObject({ emails: "", notes: ["It has ended: nobody is emailed.", "Its waitlist is cleared."] });
    event = { ...event, status: "CANCELLED" };
    // Its page has no Cancel button then.
    await expect(propose(ctx(), "cancel_event", { uid: "e1" })).rejects.toThrow("This event is already cancelled.");
    await expect(propose(ctx(), "add_event_rsvp", { uid: "e1", rsvp: { name: "Ana", email: "ana@x.test", status: "GOING" } })).rejects.toThrow("nobody can be added");
    // One whose people were never told can be finished, as its page's Finish cancelling does.
    event = { ...event, startTime: future(2), endTime: future(2.1) };
    expect((await cardFor("cancel_event", { uid: "e1" })).rows).toContainEqual({ label: "Status", before: "Cancelled, its people not told", after: "Cancelled" });
    await expect(propose(ctx(), "cancel_event", { uid: "nope" })).rejects.toMatchObject({ status: 404 });
  });

  it("a cancel shows the admin's note word for word and the tickets it refunds, and says what it did", async () => {
    vi.stubEnv("PAYMENTS_ENABLED", "true");
    const t = Date.now();
    const ticket = (id: string, email: string, status: string, cents: number, refunded: number) => db.prepare(`insert into event_tickets (id, purpose, subject, event_uid, email, name, kind, cents, refunded_cents, status, created_at, expires_at, paid_at)
      values (?, 'ticket', 'e1', 'e1', ?, 'Buyer', 'guest', ?, ?, ?, ?, ?, ?)`).run(id, email, cents, refunded, status, t, t, t);
    ticket("tk_0000000000001", "ana@x.test", "seated", 3500, 0);
    ticket("tk_0000000000002", "gil@x.test", "paid", 3500, 1000);
    ticket("tk_0000000000003", "old@x.test", "refunded", 3500, 3500);
    const note = "The loft has a leak.\n\nWe’ll try again in May — Nataša";
    const shown = await cardFor("cancel_event", { uid: "e1", note });
    expect(shown.rows).toEqual([
      { label: "Status", before: "Scheduled", after: "Cancelled" }, { label: "Tickets paid online", after: "2 tickets" }, { label: "Refunded in full", after: "$60" }, { label: "Note in the email", after: note },
    ]);
    expect(shown.emails).toBe("4 people: everyone Going or Maybe, everyone on its waitlist, and everyone with a ticket paid online, whose email says it is refunded");
    expect(shown.notes).toEqual(["Stripe refunds every one of them. A refund can’t be taken back.", "Its waitlist is cleared."]);
    expect(await decideProposal(ctx(), shown.id, "confirm", shown.seen)).toMatchObject({ ok: true, outcome: { ok: true, text: "Cancelled the event. 2 tickets paid online are queued for a full refund, $60 in all. 4 guests are being emailed." } });
    await runOutbox(db);
    expect(send).toHaveBeenCalledTimes(4);
    for (const [mail] of send.mock.calls) expect(mail.text).toContain(note);
    expect((db.prepare("select id from event_tickets where status = 'refunding' order by id").all() as { id: string }[]).map((r) => r.id)).toEqual(["tk_0000000000001", "tk_0000000000002"]);
  });

  it("a ticket paid after the cancel's card was made changes the card", async () => {
    const shown = await cardFor("cancel_event", { uid: "e1" });
    const t = Date.now();
    db.prepare(`insert into event_tickets (id, purpose, subject, event_uid, email, name, kind, cents, status, created_at, expires_at, paid_at)
      values ('tk_0000000000009', 'ticket', 'e1', 'e1', 'ana@x.test', 'Ana', 'guest', 3500, 'seated', ?, ?, ?)`).run(t, t, t);
    await expect(decideProposal(ctx(), shown.id, "confirm", shown.seen)).rejects.toThrow(CARD_CHANGED);
  });

  it("a cancel refuses a note it would have to cut, and says when nobody reads one or guests are elsewhere", async () => {
    await expect(propose(ctx(), "cancel_event", { uid: "e1", note: "x".repeat(1001) })).rejects.toThrow("under 1,000 characters");
    await expect(propose(ctx(), "cancel_event", { uid: "e1", note: 5 })).rejects.toThrow("Invalid note.");
    db.prepare("insert into event_settings (event_uid, rsvp_url) values ('e1', 'https://luma.com/supper')").run();
    event = { ...event, startTime: future(-2), endTime: future(-1.9) };
    expect((await cardFor("cancel_event", { uid: "e1", note: "Sorry" })).notes).toEqual(["It has ended: nobody is emailed.", "So nobody reads the note.", "Guests on Luma must be told there.", "Its waitlist is cleared."]);
  });

  it("an RSVP's card names who is emailed, and nobody for a draft or an event that is over", async () => {
    const rsvp = { name: "New Guest", email: "new@x.test", status: "GOING" };
    const shown = await cardFor("add_event_rsvp", { uid: "e1", rsvp });
    expect(shown.emails).toBe("New Guest <new@x.test>: her answer, the event’s details and her link to change it");
    db.prepare("insert into event_settings (event_uid, mode, join_details) values ('e1', 'hybrid', 'https://zoom.us/j/1')").run();
    expect((await cardFor("add_event_rsvp", { uid: "e1", rsvp })).emails).toBe("New Guest <new@x.test>: her answer, the event’s details, how to join and her link to change it");
    expect((await cardFor("add_event_rsvp", { uid: "e1", rsvp: { ...rsvp, status: "NOT_GOING" } })).emails).not.toContain("how to join");
    db.prepare("update event_settings set draft = 1 where event_uid = 'e1'").run();
    const draft = await cardFor("add_event_rsvp", { uid: "e1", rsvp });
    expect(draft).toMatchObject({ emails: "", notes: expect.arrayContaining(["It is a draft: she isn’t emailed."]) });
    // As the card said: confirmed, the guest is sent nothing.
    expect(await decideProposal(ctx(), draft.id, "confirm", draft.seen)).toMatchObject({ ok: true });
    await runOutbox(db);
    expect(send.mock.calls.map((c) => c[0].to)).not.toContain("new@x.test");
    db.prepare("update event_settings set draft = 0 where event_uid = 'e1'").run();
    event = { ...event, startTime: future(-2), endTime: future(-1.9) };
    expect(await cardFor("add_event_rsvp", { uid: "e1", rsvp })).toMatchObject({ emails: "", notes: expect.arrayContaining(["It has ended: she isn’t emailed."]) });
  });

  it("an RSVP shows the event, the guest, and the answer she has now", async () => {
    expect(await cardFor("add_event_rsvp", { uid: "e1", rsvp: { name: "Ana Diaz", email: "ana@x.test", status: "NOT_GOING" } })).toMatchObject({
      target: expect.stringMatching(/^Supper club, /),
      rows: [{ label: "Guest", after: "Ana Diaz <ana@x.test>" }, { label: "Answer", before: "Going", after: "Can’t go" }, { label: "Plus-ones", before: "1", after: "0" }],
      notes: ["She has already answered: this replaces her whole answer, her note and plus-ones included.", "If this frees a place while people are waiting, the admins are emailed."], notifies: true,
    });
    // The calendar keeps only what is sent: an answer changed without her note loses it, and the card shows that.
    expect((await cardFor("add_event_rsvp", { uid: "e1", rsvp: { name: "Beatrice", email: "bea@x.test", status: "GOING" } })).rows).toEqual([
      { label: "Guest", before: "Bea <bea@x.test>", after: "Beatrice <bea@x.test>" }, { label: "Answer", before: "Maybe", after: "Going" }, { label: "Plus-ones", before: "0", after: "0" },
      { label: "Note", before: "Nut allergy", after: "None" },
    ]);
    expect((await cardFor("add_event_rsvp", { uid: "e1", rsvp: { name: "Bea", email: "bea@x.test", status: "GOING", note: "Nut allergy" } })).rows[3]).toEqual({ label: "Note", before: "Nut allergy", after: "Nut allergy" });
    const fresh = await cardFor("add_event_rsvp", { uid: "e1", rsvp: { name: "New Guest", email: "new@x.test", status: "GOING", plusOnes: 2, note: "Vegetarian" } });
    expect(fresh.rows).toEqual([{ label: "Guest", after: "New Guest <new@x.test>" }, { label: "Answer", after: "Going" }, { label: "Plus-ones", after: "2" }, { label: "Note", after: "Vegetarian" }]);
    expect(fresh.notes).toEqual(["She hasn’t answered yet.", "Going takes her off the waitlist.", "If this frees a place while people are waiting, the admins are emailed."]);
    await expect(propose(ctx(), "add_event_rsvp", { uid: "e1", rsvp: { name: "No Email", status: "GOING" } })).rejects.toThrow(/valid email/);
  });

  it("an appointment type shows each field now and after, and one that was left out stays as stored", async () => {
    const shown = await cardFor("save_appointment_type", { eventType: { id: 7, lengthInMinutes: 45 } });
    expect(shown.target).toBe("Appointment type: Intro call");
    expect(shown.rows).toEqual([
      { label: "Title", before: "Intro call", after: "Intro call" }, { label: "Web address", before: "/book/intro-call", after: "/book/intro-call" },
      { label: "Description", before: "A first chat", after: "A first chat" }, { label: "Length", before: "30 minutes", after: "45 minutes" },
      { label: "Seats", before: "4 seats per slot", after: "4 seats per slot" }, { label: "Shows who else booked", before: "Yes", after: "Yes" },
      { label: "Shows seats left", before: "Yes", after: "Yes" },
    ]);
    expect(shown.notes).toEqual(["A field that was left out stays as it is."]);
    await expect(propose(ctx(), "save_appointment_type", { eventType: { id: 7, description: 5 } })).rejects.toThrow("Invalid description.");
    // Sent as null, group seats do go off: only a field left out is kept.
    expect((await cardFor("save_appointment_type", { eventType: { id: 7, seatsPerSlot: null } })).rows.slice(4)).toEqual([
      { label: "Seats", before: "4 seats per slot", after: "One booking per slot" }, { label: "Shows who else booked", before: "Yes", after: "No" }, { label: "Shows seats left", before: "Yes", after: "No" },
    ]);
    expect((await cardFor("save_appointment_type", { eventType: { title: "Office hours", lengthInMinutes: 20 } })).rows[0]).toEqual({ label: "Title", after: "Office hours" });
    await expect(propose(ctx(), "save_appointment_type", { eventType: { id: 99, title: "Gone", lengthInMinutes: 20 } })).rejects.toThrow("That appointment type wasn’t found.");
  });

  it("a new event that wouldn't pass the form's own check gets no card", async () => {
    await expect(propose(ctx(), "create_event", { event: { title: "Supper" } })).rejects.toThrow(/start/i);
    await expect(propose(ctx(), "create_event", { event: { title: "Propose", startTime: "2099-01-01T18:00:00Z", endTime: "2099-01-01T20:00:00Z", timeZone: "America/New_York", visibility: "link" } })).rejects.toThrow(/site already has a page/);
    expect((await cardFor("create_event", { business: "Club", event: { title: "Supper", startTime: "2099-01-01T18:00:00Z", endTime: "2099-01-01T20:00:00Z", timeZone: "America/New_York", visibility: "link", capacity: 8 } })).rows)
      .toEqual(expect.arrayContaining([{ label: "Who can see it", after: "Only people with its link" }, { label: "Capacity", after: "8" }, { label: "Calendar", after: "Club" }, { label: "Place", after: "None" }]));
  });

  it("a new online or hybrid event's card shows how people come and its joining details (E-9)", async () => {
    const at = { title: "Call", startTime: "2099-01-01T18:00:00Z", endTime: "2099-01-01T20:00:00Z", timeZone: "America/New_York", visibility: "link" };
    expect((await cardFor("create_event", { event: { ...at, mode: "hybrid", location: "The loft", joinDetails: "Dial in 646-555-0100" } })).rows)
      .toEqual(expect.arrayContaining([{ label: "Place", after: "In person and online: The loft" }, { label: "Joining details", after: "Dial in 646-555-0100" }]));
    expect((await cardFor("create_event", { event: { ...at, mode: "online", joinDetails: "https://zoom.us/j/1" } })).rows)
      .toEqual(expect.arrayContaining([{ label: "Place", after: "Online" }, { label: "Joining details", after: "https://zoom.us/j/1" }]));
  });

  /** Every write the calendar is asked for, with its body; a PATCH is kept, as the calendar keeps it. */
  const writes = () => {
    const sent: { method: string; path: string; body: Record<string, unknown> }[] = [];
    const cal = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (init?.method && init.method !== "GET") {
        const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
        sent.push({ method: init.method, path: new URL(String(input)).pathname, body });
        if (init.method === "PATCH") event = { ...event, ...body };
      }
      return cal(input, init);
    }));
    return sent;
  };

  it("a new length through Eve leaves an appointment type's description and seats as stored", async () => {
    const shown = await cardFor("save_appointment_type", { eventType: { id: 7, lengthInMinutes: 45 } });
    const sent = writes();
    expect(await decideProposal(ctx(), shown.id, "confirm", shown.seen)).toMatchObject({ ok: true });
    expect(sent).toEqual([{
      method: "PATCH", path: expect.stringMatching(/\/event-types\/7$/),
      body: { title: "Intro call", slug: "intro-call", description: "A first chat", lengthInMinutes: 45, seats: { seatsPerTimeSlot: 4, showAttendeeInfo: true, showAvailabilityCount: true } },
    }]);
  });

  it("a description that wasn't sent is written back whole, and one changed in Cal after the card is never written over", async () => {
    const long = "A first chat. ".repeat(200).trim();
    let description = long;
    let length = 30;
    const fake = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (new URL(String(input)).pathname.includes("event-types") && (!init?.method || init.method === "GET")) {
        return Response.json({ status: "success", data: [{ id: 7, slug: "intro-call", title: "Intro call", description, lengthInMinutes: length, seats: { seatsPerTimeSlot: 4, showAttendeeInfo: true, showAvailabilityCount: true } }] });
      }
      return fake(input, init);
    }));
    const shown = await cardFor("save_appointment_type", { eventType: { id: 7, lengthInMinutes: 45 } });
    expect(shown.rows[2]).toEqual({ label: "Description", before: long, after: long });
    const sent = writes();
    expect(await decideProposal(ctx(), shown.id, "confirm", shown.seen)).toMatchObject({ ok: true });
    expect(sent[0].body).toMatchObject({ description: long, lengthInMinutes: 45 });
    length = 3;

    // A length saved in Cal outside what a new one may be is kept as it is on a change to another field.
    const titled = await cardFor("save_appointment_type", { eventType: { id: 7, title: "First call" } });
    expect(titled.rows[3]).toEqual({ label: "Length", before: "3 minutes", after: "3 minutes" });
    expect(await decideProposal(ctx(), titled.id, "confirm", titled.seen)).toMatchObject({ ok: true });
    expect(sent[1].body).toMatchObject({ title: "First call", description: long, lengthInMinutes: 3 });

    const next = await cardFor("save_appointment_type", { eventType: { id: 7, lengthInMinutes: 60 } });
    // Confirm reads the type twice: once to check the card, once in the save. Cal changes it in between.
    let reads = 0;
    const before = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (new URL(String(input)).pathname.includes("event-types") && (!init?.method || init.method === "GET") && ++reads === 2) description = "Changed in Cal";
      return before(input, init);
    }));
    await expect(decideProposal(ctx(), next.id, "confirm", next.seen)).rejects.toThrow("What this change would do is no longer what its card said.");
    expect(sent).toHaveLength(2);
    expect(db.prepare("select status from eve_proposals where id = ?").get(next.id)).toEqual({ status: "pending" });
  });

  it("a change to an event shows only what it changes, now and after, and a rename through Eve leaves every other field as stored", async () => {
    // The version it names is the one Eve reads.
    expect(await EVE_OPERATIONS.get_event.run(ctx(), { uid: "e1" })).toMatchObject({ uid: "e1", version: 0 });
    const shown = await cardFor("update_event", { uid: "e1", version: 0, event: { title: "Supper club, upstairs" } });
    expect(shown).toMatchObject({
      label: "Change an event", target: expect.stringMatching(/^Supper club, .*, The loft$/),
      rows: [{ label: "Title", before: "Supper club", after: "Supper club, upstairs" }], emails: "", notifies: true,
      notes: ["Only what is listed changes: everything else stays as it is.", "Its time and place stay as they are: no guest is emailed.", "If it then has a free place while people are waiting, the admins are emailed."],
    });
    const sent = writes();
    expect(await decideProposal(ctx(), shown.id, "confirm", shown.seen)).toMatchObject({ ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: "PATCH", path: expect.stringMatching(/\/e1$/) });
    expect(sent[0].body).toMatchObject({
      title: "Supper club, upstairs", startTime: event.startTime, endTime: event.endTime, timeZone: "America/New_York", location: "The loft", capacity: 10, slug: "supper", hidden: false,
    });
    await runOutbox(db); // the event mails are outbox rows (E-15a): its worker sends them
    // No guest; only the admins, about the free places and the waitlist, as the card said.
    expect(send.mock.calls.map((c) => c[0].to)).toEqual(["admin@x.test"]);
    expect(db.prepare("select version from event_settings where event_uid = 'e1'").get()).toEqual({ version: 1 });
  });

  it("a new time zone alone shows the same moment in that zone and says no guest is emailed", async () => {
    const zoned = await cardFor("update_event", { uid: "e1", version: 0, event: { timeZone: "Europe/London" } });
    expect(zoned).toMatchObject({
      rows: [{ label: "When", before: expect.stringMatching(/\(America\/New_York\)$/), after: expect.stringMatching(/\(Europe\/London\)$/) }],
      emails: "",
      notes: ["Only what is listed changes: everything else stays as it is.", "It starts and ends at the same moment as now, shown in another time zone: no guest is emailed.", "If it then has a free place while people are waiting, the admins are emailed."],
    });
  });

  it("a new place names everyone it emails, and a cleared field shows going to none", async () => {
    const moved = await cardFor("update_event", { uid: "e1", version: 0, event: { location: "The garden", capacity: null } });
    expect(moved).toMatchObject({
      rows: [{ label: "Place", before: "The loft", after: "The garden" }, { label: "Capacity", before: "10", after: "Unlimited" }],
      emails: "3 people: everyone Going or Maybe, and everyone on its waitlist, with the new time, place or joining details",
      notes: ["Only what is listed changes: everything else stays as it is.", "If it then has a free place while people are waiting, the admins are emailed."],
    });
    const sent = writes();
    expect(await decideProposal(ctx(), moved.id, "confirm", moved.seen)).toMatchObject({ ok: true });
    expect(sent[0].body).toMatchObject({ location: "The garden", capacity: null, title: "Supper club" });
    await runOutbox(db); // the event mails are outbox rows (E-15a): its worker sends them
    const guests = send.mock.calls.map((c) => c[0].to).filter((to) => to !== "admin@x.test").sort();
    expect(guests).toEqual(["ana@x.test", "bea@x.test", "dee@x.test"]);
  });

  it("a change made on an older version gets no card, and one overtaken while it waits runs nothing", async () => {
    db.prepare("insert into event_settings (event_uid, version) values ('e1', 2)").run();
    await expect(propose(ctx(), "update_event", { uid: "e1", version: 1, event: { title: "Old copy" } })).rejects.toThrow("This event has changed since it was read");
    const shown = await cardFor("update_event", { uid: "e1", version: 2, event: { title: "New title" } });
    // Someone saves the event on its page while the card waits.
    db.prepare("update event_settings set version = 3 where event_uid = 'e1'").run();
    const sent = writes();
    await expect(decideProposal(ctx(), shown.id, "confirm", shown.seen)).rejects.toThrow("This change can’t be confirmed: This event has changed since it was read");
    expect(sent).toEqual([]);
    expect(db.prepare("select status from eve_proposals where id = ?").get(shown.id)).toEqual({ status: "pending" });

    // The version moves on between Confirm's read of the card and the save's own read: still nothing runs, and it waits.
    const again = (await listProposals(ctx())).find((card) => card.id !== shown.id) ?? await cardFor("update_event", { uid: "e1", version: 3, event: { title: "Newer title" } });
    const cal = globalThis.fetch;
    let reads = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "GET" && new URL(String(input)).pathname.endsWith("/e1") && ++reads === 2) db.prepare("update event_settings set version = 4 where event_uid = 'e1'").run();
      return cal(input, init);
    }));
    await expect(decideProposal(ctx(), again.id, "confirm", again.seen)).rejects.toThrow("This change can’t be confirmed: This event has changed since it was read");
    expect(db.prepare("select status from eve_proposals where id = ?").get(again.id)).toEqual({ status: "pending" });
    expect(sent).toEqual([]);
  });

  it("sets who an event is for, paid at the door, through the editor's own save and its audit row (SYE-82)", async () => {
    const access = { kind: "ticketed", memberPrice: "$20", guestPrice: "$35", atDoor: true };
    const shown = await cardFor("update_event", { uid: "e1", version: 0, event: { access } });
    expect(shown.rows).toEqual([{ label: "Who it’s for", before: "Not said", after: "Ticketed: member price $20, guest price $35, paid at the door (members and guests RSVP here)" }, { label: "Sold online", before: "No", after: "No" }]);
    expect(await decideProposal(ctx(), shown.id, "confirm", shown.seen)).toMatchObject({ ok: true });
    expect(await EVE_OPERATIONS.get_event.run(ctx(), { uid: "e1" })).toMatchObject({ access, version: 1 });
    expect(db.prepare("select actor_id, kind, subject_id, detail from audit_log where kind like 'event.%'").all())
      .toEqual([{ actor_id: ADMIN, kind: "event.access_changed", subject_id: "e1", detail: JSON.stringify({ calendar: null, fields: "access", via: "eve", proposal: shown.id }) }]);
    // Ticketed with no way to pay yet: the card says nobody RSVPs.
    const soon = await cardFor("update_event", { uid: "e1", version: 1, event: { access: { kind: "ticketed", memberPrice: "$20", guestPrice: null } } });
    expect(soon.rows).toEqual([{ label: "Who it’s for", before: "Ticketed: member price $20, guest price $35, paid at the door (members and guests RSVP here)", after: "Ticketed: member price $20 (tickets open soon: nobody RSVPs)" }, { label: "Sold online", before: "No", after: "No" }]);
    await expect(propose(ctx(), "update_event", { uid: "e1", version: 1, event: { access: { kind: "ticketed", memberPrice: "", guestPrice: "" } } })).rejects.toThrow();
    // An event whose RSVPs are on Luma keeps them there when it is paid at the door: the card says so, never "here".
    const outside = await cardFor("update_event", { uid: "e1", version: 1, event: { rsvp: { place: "luma", url: "https://luma.com/supper", lumaId: null }, access } });
    expect(outside.rows).toContainEqual(expect.objectContaining({ label: "Who it’s for", after: "Ticketed: member price $20, guest price $35, paid at the door (RSVPs on Luma)" }));
  });

  it("a change to who it's for keeps selling tickets online unless it says otherwise, and the card says which", async () => {
    vi.stubEnv("PAYMENTS_ENABLED", "true");
    const change = async (access: unknown) => {
      const { version } = await EVE_OPERATIONS.get_event.run(ctx(), { uid: "e1" }) as { version: number };
      const shown = await cardFor("update_event", { uid: "e1", version, event: { access } });
      expect(await decideProposal(ctx(), shown.id, "confirm", shown.seen)).toMatchObject({ ok: true });
      return { shown, access: (await EVE_OPERATIONS.get_event.run(ctx(), { uid: "e1" }) as { access: { online?: true; atDoor?: true; guestPrice: string } }).access };
    };
    const sold = (before: string, after: string) => ({ label: "Sold online", before, after });
    const ticketed = { kind: "ticketed", memberPrice: "$20", guestPrice: "$35" };
    const on = await change({ ...ticketed, online: true });
    expect(on.shown.rows).toEqual([{ label: "Who it’s for", before: "Not said", after: "Ticketed: member price $20, guest price $35, sold online (buying a ticket is the RSVP)" }, sold("No", "Yes")]);
    expect(on.access).toMatchObject({ online: true });
    // The regression: a new price, with nothing said about online sales, used to stop them.
    const priced = await change({ ...ticketed, guestPrice: "$40" });
    expect(priced.shown.rows[1]).toEqual(sold("Yes", "Yes"));
    expect(priced.access).toMatchObject({ online: true, guestPrice: "$40" });
    // Kept on, the price must still be one a card can be charged.
    await expect(propose(ctx(), "update_event", { uid: "e1", version: 2, event: { access: { ...ticketed, guestPrice: "$15, Zelle" } } })).rejects.toThrow(/sold online/);
    const door = await change({ ...ticketed, atDoor: true });
    expect(door.shown.rows[1]).toEqual(sold("Yes", "No"));
    expect(door.access).toMatchObject({ atDoor: true });
    expect(door.access).not.toHaveProperty("online");
    await change({ ...ticketed, online: true });
    const off = await change({ ...ticketed, online: false });
    expect(off.shown.rows[1]).toEqual(sold("Yes", "No"));
    expect(off.access).not.toHaveProperty("online");
    await change({ ...ticketed, online: true });
    const free = await change({ kind: "guests", memberPrice: null, guestPrice: null });
    expect(free.shown.rows[1]).toEqual(sold("Yes", "No"));
  });

  it("the editor's own save still switches online sales off by leaving them out", async () => {
    const access = { kind: "ticketed", memberPrice: "$20", guestPrice: "$35" };
    await saveAdminEvent(ctx(), { uid: "e1", version: 0, event: { access: { ...access, online: true } } });
    expect((await saveAdminEvent(ctx(), { uid: "e1", version: 1, event: { access } })).access).not.toHaveProperty("online");
  });

  it("a new event can sell tickets online, and its card says so", async () => {
    const event = { title: "Supper", startTime: "2099-01-01T18:00:00Z", endTime: "2099-01-01T20:00:00Z", timeZone: "America/New_York", visibility: "link", access: { kind: "ticketed", memberPrice: "$20", guestPrice: null, online: true } };
    // Payments are off here: the page says "Tickets open soon" until they are on, and so does the card.
    expect((await cardFor("create_event", { event })).rows).toEqual(expect.arrayContaining([{ label: "Who it’s for", after: "Ticketed: member price $20, sold online (once payments are on; until then tickets open soon)" }, { label: "Sold online", after: "Yes" }]));
    await expect(propose(ctx(), "create_event", { event: { ...event, access: { ...event.access, atDoor: true } } })).rejects.toThrow("Choose one");
  });

  it("a guest who withdraws while a move is confirmed is not sent its new place", async () => {
    const moved = await cardFor("update_event", { uid: "e1", version: 0, event: { location: "The garden" } });
    expect(moved.emails).toMatch(/^3 people/);
    const cal = globalThis.fetch;
    let rsvpReads = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (init?.method === "PATCH") event = { ...event, ...JSON.parse(String(init.body)) };
      // Confirm reads the guests twice before the write (its card, then the save's own); after it, Bea has said no.
      if (url.pathname.endsWith("/rsvps") && ++rsvpReads > 2) {
        return Response.json({ status: "success", data: [{ uid: "r1", name: "Ana Diaz", email: "ana@x.test", status: "GOING", plusOnes: 1, note: null, createdAt: "", updatedAt: "" }] });
      }
      return cal(input, init);
    }));
    expect(await decideProposal(ctx(), moved.id, "confirm", moved.seen)).toMatchObject({ ok: true });
    await runOutbox(db); // the event mails are outbox rows (E-15a): its worker sends them
    expect(send.mock.calls.map((c) => c[0].to).filter((to) => to !== "admin@x.test").sort()).toEqual(["ana@x.test", "dee@x.test"]);
  });

  it("a question or choice that stops being what its answers are stored under shows, with what that does to them", async () => {
    const { id } = saveAdminForm(ctx(), {
      name: "Supper RSVP", slug: "supper-rsvp",
      questions: [{ key: "day", type: "radio", label: "Which day?", choices: [{ value: "mon", label: "Monday" }, { value: "fri", label: "Friday" }] }],
    });
    db.prepare("insert into custom_form_responses (form_id, form_version, answers, email) values (?, 1, '{\"day\":\"fri\"}', null)").run(id);
    // Only the wording, the key and a choice's value both changed too.
    const shown = await cardFor("update_form", { id, expected_version: 1, questions: [{ key: "preferred_day", type: "radio", label: "Which day works best?", choices: [{ value: "mon", label: "Monday" }, { value: "friday", label: "Friday" }] }], remove_questions: ["day"] });
    expect(shown.rows).toEqual([{ label: "Question 1", before: "Which day? (radio, optional; key day): Monday [mon] / Friday [fri]", after: "Which day works best? (radio, optional; key preferred_day): Monday [mon] / Friday [friday]" }]);
    expect(shown.notes).toEqual([
      "Only what is listed changes: everything else stays as it is.",
      "Removes 1 question: “Which day?”.",
      "The 1 answer already given is kept as stored.",
      "No question keeps “Which day?” (key day): answers to it show only under the old key, outside the form’s columns.",
    ]);
    // Keeping the key but dropping a value names the choice.
    const values = await cardFor("update_form", { id, expected_version: 1, questions: [{ key: "day", type: "radio", label: "Which day?", choices: [{ value: "mon", label: "Monday" }] }] });
    expect(values.notes).toContain("No choice keeps “Friday” [fri] of “Which day?”: answers that picked it still show its label.");
  });

  it("get_form gives update_form the form's version and questions without its answers", async () => {
    const { id } = saveAdminForm(ctx(), { name: "Supper RSVP", slug: "supper-rsvp", questions: [{ key: "name", type: "paragraph", label: "Tell us" }] });
    const insert = db.prepare("insert into custom_form_responses (form_id, form_version, answers, email) values (?, 1, ?, null)");
    for (let n = 0; n < 100; n++) insert.run(id, JSON.stringify({ name: "x".repeat(700) }));
    const form = EVE_OPERATIONS.get_form.run(ctx(), { id }) as Record<string, unknown>;
    expect(form).toMatchObject({ id, version: 1, total: 100, questions: [{ key: "name" }] });
    expect(form).not.toHaveProperty("responses");
    expect(JSON.stringify(form).length).toBeLessThan(2000);
    expect(() => EVE_OPERATIONS.get_form.run(ctx(), { id: "nothere" })).toThrow("That form wasn’t found.");
  });

  it("a change to a form shows only what it changes, and is the save itself, version and all", async () => {
    const { id } = saveAdminForm(ctx(), {
      name: "Supper RSVP", slug: "supper-rsvp", open: false, max_responses: 12,
      questions: [{ key: "name", type: "short", label: "Your name", required: true }, { key: "email", type: "email", label: "Email", required: true }],
    });
    const renamed = await cardFor("update_form", { id, expected_version: 1, name: "Supper RSVP (spring)", slug: "spring-supper" });
    expect(renamed).toMatchObject({
      label: "Change a custom form", target: "Form: Supper RSVP (/f/supper-rsvp), 0 answers",
      rows: [{ label: "Name", before: "Supper RSVP", after: "Supper RSVP (spring)" }, { label: "Web address", before: "/f/supper-rsvp", after: "/f/spring-supper" }],
      notes: ["Only what is listed changes: everything else stays as it is.", "Its old web address, /f/supper-rsvp, forwards to the new one."],
    });
    const asked = await cardFor("update_form", { id, expected_version: 1, confirm: true, questions: [{ key: "name", type: "short", label: "Your name", required: true, help: "As on your card." }], remove_questions: ["email"] });
    expect(asked.rows).toEqual([
      { label: "Emails a confirmation", before: "No", after: "Yes" },
      { label: "Question 1", before: "Your name (short, required; key name)", after: "Your name (short, required; key name)" },
      { label: "Question 1, help", before: "None", after: "As on your card." },
      { label: "Question 2", before: "Email (email, required; key email)", after: "Removed" },
    ]);
    expect(asked).toMatchObject({ emails: null, notes: ["Only what is listed changes: everything else stays as it is.", "Removes 1 question: “Email”.", "It asks for a confirmation email but has no email question, so nobody is sent one."] });
    await expect(propose(ctx(), "update_form", { id, expected_version: 0, name: "Old copy" })).rejects.toThrow("This form changed since you opened it");
    expect(await decideProposal(ctx(), renamed.id, "confirm", renamed.seen)).toMatchObject({ ok: true });
    expect(db.prepare("select name, slug, open, max_responses, version from custom_forms where id = ?").get(id)).toEqual({ name: "Supper RSVP (spring)", slug: "spring-supper", open: 0, max_responses: 12, version: 2 });
    // The other card was made on version 1: it can't be confirmed now.
    await expect(decideProposal(ctx(), asked.id, "confirm", asked.seen)).rejects.toThrow("This change can’t be confirmed: This form changed since you opened it");
  });
});

describe("forms and the feed", () => {
  const form = () => saveAdminForm(ctx(), {
    name: "Supper RSVP", slug: "supper-rsvp", closed_message: "We’re full.", open: false,
    questions: [{ key: "name", type: "short", label: "Your name", required: true }, { key: "email", type: "email", label: "Email", required: true }],
  }).id;

  it("a new form shows its questions with their help and what its settings will be, with the defaults", async () => {
    const day = { key: "pick", type: "radio", label: "Which day?", help: "We meet at 8.", choices: [{ value: "a", label: "Monday" }, { value: "b", label: "Friday" }] };
    const shown = await cardFor("save_form", { name: "Coffee chat", slug: "coffee-chat", confirm: true, questions: [day, { key: "sure", type: "yesno", label: "Sure?", required: true }] });
    expect(shown.rows).toEqual(expect.arrayContaining([
      { label: "Name", after: "Coffee chat" }, { label: "Web address", after: "/f/coffee-chat" }, { label: "Open", after: "No" }, { label: "Answer limit", after: "No limit" },
      { label: "Question 1", after: "Which day? (radio, optional): Monday / Friday" }, { label: "Question 1, help", after: "We meet at 8." },
      { label: "Question 2", after: "Sure? (yesno, required): Yes / No" },
    ]));
    // Describing it stored nothing.
    expect(db.prepare("select count(*) as n from custom_forms").get()).toEqual({ n: 0 });
  });

  it("a new form is closed unless it was asked for open, and its card says which", async () => {
    const questions = [{ key: "name", type: "short", label: "Your name" }];
    const open = (slug: string) => db.prepare("select open from custom_forms where slug = ?").get(slug);
    const draft = await cardFor("save_form", { name: "Draft", slug: "draft", questions });
    expect(await decideProposal(ctx(), draft.id, "confirm", draft.seen)).toMatchObject({ ok: true });
    expect(open("draft")).toEqual({ open: 0 });
    const live = await cardFor("save_form", { name: "Live", slug: "live", open: true, questions });
    expect(live.rows).toContainEqual({ label: "Open", after: "Yes" });
    expect(await decideProposal(ctx(), live.id, "confirm", live.seen)).toMatchObject({ ok: true });
    expect(open("live")).toEqual({ open: 1 });
    await expect(propose(ctx(), "save_form", { name: "Odd", slug: "odd", open: null, questions })).rejects.toThrow("Invalid open.");
  });

  it("both form cards show the stored schedule in New York time, across the clock change", async () => {
    const shown = await cardFor("save_form", { name: "Spring", slug: "spring", opens_at: "2027-03-13T19:00", closes_at: "2027-03-14T19:00", questions: [{ key: "name", type: "short", label: "Your name" }] });
    expect(shown.rows).toEqual(expect.arrayContaining([
      { label: "Opens", after: "Sat, Mar 13, 2027 · 7:00 PM EST (New York time)" }, { label: "Closes", after: "Sun, Mar 14, 2027 · 7:00 PM EDT (New York time)" },
    ]));
    expect(await decideProposal(ctx(), shown.id, "confirm", shown.seen)).toMatchObject({ ok: true });
    const saved = db.prepare("select id, opens_at, closes_at from custom_forms where slug = 'spring'").get() as { id: string };
    expect(saved).toMatchObject({ opens_at: "2027-03-14T00:00:00.000Z", closes_at: "2027-03-14T23:00:00.000Z" });
    const moved = await cardFor("update_form", { id: saved.id, expected_version: 1, opens_at: null, closes_at: "2027-11-07T19:00" });
    expect(moved.rows).toEqual([
      { label: "Opens", before: "Sat, Mar 13, 2027 · 7:00 PM EST (New York time)", after: "No set time" },
      { label: "Closes", before: "Sun, Mar 14, 2027 · 7:00 PM EDT (New York time)", after: "Sun, Nov 7, 2027 · 7:00 PM EST (New York time)" },
    ]);
  });

  it("a question left out of update_form is refused unless it is named as removed", async () => {
    const id = form();
    const [name, email] = [{ key: "name", type: "short", label: "Your name", required: true }, { key: "email", type: "email", label: "Email", required: true }];
    const ask = (more: Record<string, unknown>) => propose(ctx(), "update_form", { id, expected_version: 1, ...more });
    await expect(ask({ questions: [name] })).rejects.toThrow(/This would drop “Email” \(key email\)/);
    await expect(ask({ questions: [name], remove_questions: ["name"] })).rejects.toThrow(/This would drop “Email”/);
    // Naming one that stays, or sending no questions at all, would be a removal that doesn't happen.
    await expect(ask({ questions: [name, email], remove_questions: ["email"] })).rejects.toThrow(/remove_questions names email/);
    await expect(ask({ name: "New name", remove_questions: ["email"] })).rejects.toThrow(/remove_questions names email/);
    await expect(ask({ questions: [name], remove_questions: "email" })).rejects.toThrow("Invalid remove_questions.");
    expect(await listProposals(ctx())).toEqual([]);
    expect((await cardFor("update_form", { id, expected_version: 1, questions: [email, name] })).notes).toEqual(["Only what is listed changes: everything else stays as it is."]);
    const removal = await cardFor("update_form", { id, expected_version: 1, questions: [name], remove_questions: ["email"] });
    expect(removal.notes).toContain("Removes 1 question: “Email”.");
    expect(await decideProposal(ctx(), removal.id, "confirm", removal.seen)).toMatchObject({ ok: true });
    expect(JSON.parse((db.prepare("select questions from custom_forms where id = ?").get(id) as { questions: string }).questions)).toEqual([name]);
  });

  it("a confirmation email is promised only to the people the form can write to", async () => {
    const base = { name: "Poll", slug: "poll", confirm: true };
    const anonymous = await cardFor("save_form", { ...base, questions: [{ key: "pick", type: "yesno", label: "Coming?" }] });
    expect(anonymous).toMatchObject({ emails: null, notes: ["It asks for a confirmation email but has no email question, so nobody is sent one."] });
    const optional = await cardFor("save_form", { ...base, questions: [{ key: "mail", type: "email", label: "Your email" }] });
    expect(optional.emails).toBe("Everyone who gives an address in “Your email”: a confirmation that names the form");
    const required = await cardFor("save_form", { ...base, questions: [{ key: "mail", type: "email", label: "Your email", required: true }] });
    expect(required.emails).toBe("Everyone who answers it: a confirmation that names the form");
    expect((await cardFor("save_form", { ...base, confirm: false, questions: [{ key: "mail", type: "email", label: "Your email" }] })).emails).toBeNull();
  });

  it("a new form the save would refuse gets no card", async () => {
    const ask = (more: Record<string, unknown>) => propose(ctx(), "save_form", { name: "Coffee chat", slug: "coffee-chat", questions: [{ key: "name", type: "short", label: "Your name" }], ...more });
    await expect(ask({ questions: [{ key: "pick", type: "choice", label: "Which day?", choices: [{ value: "a", label: "Monday" }] }] })).rejects.toThrow("Question 1 has an unknown type.");
    await expect(ask({ questions: [{ key: "pick", type: "radio", label: "Which day?" }] })).rejects.toThrow(/needs 1 to 40 choices/);
    await expect(ask({ opens_at: "2099-03-02T10:00:00.000Z", closes_at: "2099-03-01T10:00:00.000Z" })).rejects.toThrow("The closing time must come after the opening time.");
    form();
    await expect(ask({ slug: "supper-rsvp" })).rejects.toThrow("That slug is already taken.");
    expect(await listProposals(ctx())).toEqual([]);
    // One whose web address is taken while it waits can only be cancelled.
    await ask({});
    saveAdminForm(ctx(), { name: "Other", slug: "coffee-chat", questions: [{ key: "name", type: "short", label: "Your name" }] });
    expect(await listProposals(ctx())).toMatchObject([{ problem: "That slug is already taken.", rows: [] }]);
  });

  it("opening, closing and deleting a form name it, with its answers", async () => {
    const id = form();
    db.prepare("insert into custom_form_responses (form_id, form_version, answers, email) values (?, 1, '{}', 'a@x.test'), (?, 1, '{}', 'b@x.test')").run(id, id);
    expect(await cardFor("set_form_open", { id, open: true })).toMatchObject({
      target: "Form: Supper RSVP (/f/supper-rsvp), 2 answers", rows: [{ label: "Open", before: "No", after: "Yes" }, { label: "Closed message", before: "We’re full.", after: "We’re full." }],
    });
    expect((await cardFor("set_form_open", { id, open: false, message: "" })).rows[1]).toEqual({ label: "Closed message", before: "We’re full.", after: "The default words" });
    // Only a card whose rows are the whole write, none moving, is marked as changing nothing (ADM-17).
    expect((await cardFor("set_form_open", { id, open: false, message: "" })).nothing).toBeUndefined();
    expect((await cardFor("set_form_open", { id, open: false })).nothing).toBe(true);
    expect(await cardFor("delete_form", { id })).toMatchObject({ rows: [{ label: "Form", before: "Supper RSVP", after: "Deleted" }, { label: "Answers", before: "2", after: "Deleted" }], destructive: true });
    await expect(propose(ctx(), "delete_form", { id: "aaaaaaaa" })).rejects.toThrow("We couldn’t find that form.");
  });

  it("Join and Review, and a built-in form's wording, show what is there now", async () => {
    expect(await cardFor("set_membership_form_open", { kind: "application", open: false, message: "Back in spring." })).toMatchObject({
      target: "The Join form (/join)", rows: [{ label: "Open", before: "Yes", after: "No" }, { label: "Closed message", before: "The default words", after: "Back in spring." }],
    });
    const { COPY_FIELDS } = await import("@/features/form-copy/manifest");
    const [first, second] = COPY_FIELDS.contact.map((f) => f.text);
    db.prepare("insert into form_copy (form, original, value, updated_by, updated_at) values ('contact', ?, 'Say hello', ?, ?)").run(first, ADMIN, future(0));
    expect(await cardFor("save_form_wording", { form: "contact", values: { [first]: "", [second]: "New words" } })).toMatchObject({
      target: "The contact form", rows: [{ label: first, before: "Say hello", after: "The default words" }, { label: second, before: "The default words", after: "New words" }],
    });
    await expect(propose(ctx(), "save_form_wording", { form: "contact", values: { "Not a text on that page": "x" } })).rejects.toThrow(/wording/);
  });

  it("deleting a post or a reply shows its author, its words and what goes with it", async () => {
    db.prepare("insert into feed_posts (id, author_id, kind, body, photos) values ('p1', ?, 'update', 'Anyone for a walk on Sunday?', '[]')").run(ROSA);
    db.prepare("insert into feed_replies (id, post_id, author_id, body) values ('r1', 'p1', ?, 'Yes please')").run(ROSA);
    expect(await cardFor("delete_post", { id: "p1" })).toMatchObject({
      target: expect.stringMatching(/^Post by Rosa Member, \d{4}-\d{2}-\d{2}$/), rows: [{ label: "Post", before: "Anyone for a walk on Sunday?", after: "Deleted" }], notes: ["Deleted with it: 1 reply and 0 photos."],
    });
    expect((await cardFor("delete_reply", { id: "r1" })).rows).toEqual([{ label: "Reply", before: "Yes please", after: "Deleted" }]);
    await expect(propose(ctx(), "delete_post", { id: "gone" })).rejects.toThrow("That post wasn’t found.");
  });
});

describe("a change the write itself would refuse", () => {
  it("gets no card: the write is rehearsed and rolled back, so its own rules are the card's", async () => {
    const refused = (operation: string, input: unknown, why: string) => expect(propose(ctx(), operation, input)).rejects.toThrow(why);
    await refused("add_logged_action", { memberId: ROSA, kind: "other", actionDate: "2026-03-01" }, "Invalid note.");
    await refused("add_logged_action", { memberId: ROSA, kind: "call", actionDate: "2026-02-31" }, "Invalid date.");
    await refused("add_logged_action", { memberId: ROSA, kind: "call", actionDate: "2026-03-01", note: "x".repeat(1001) }, "Invalid note.");
    await refused("set_membership_form_open", { kind: "application", open: false, message: "x".repeat(1001) }, "Invalid message.");
    await refused("set_membership_form_open", { kind: "application", open: false, message: 5 }, "Invalid message.");
    await refused("save_form_wording", { form: "contact", values: { [COPY_FIELDS.contact[0].text]: "x".repeat(2001) } }, "Invalid wording.");
    await refused("archive_message", { id: "no-such-message" }, "We couldn’t find that message.");
    expect(await listProposals(ctx())).toEqual([]);
  });

  it("only writes that touch nothing but the database are rehearsed", () => {
    // The catalogue's own writes; an area module's are counted in its own test.
    const rehearsed = Object.entries(EVE_OPERATIONS).filter(([, op]) => op.rehearse && !op.card).map(([name]) => name);
    for (const name of ["send_approval_email", "create_event", "cancel_event", "add_event_rsvp", "save_appointment_type", "delete_post"]) expect(rehearsed).not.toContain(name);
    expect(rehearsed).toHaveLength(23);
  });
});

describe("keys an operation doesn't take", () => {
  it("are refused when the change is proposed, at any depth, and again at Confirm", async () => {
    await expect(propose(ctx(), "set_member_status", { id: ROSA, status: "declined", memberId: PIA })).rejects.toThrow("This change doesn’t take “memberId”.");
    await expect(propose(ctx(), "add_event_rsvp", { uid: "e1", rsvp: { name: "Ana", email: "ana@x.test", status: "GOING", rsvpUid: "r3" } })).rejects.toThrow("This change doesn’t take “rsvp.rsvpUid”.");
    await expect(propose(ctx(), "cancel_event", { uid: "e1", refund: false })).rejects.toThrow("This change doesn’t take “refund”.");
    expect(await listProposals(ctx())).toEqual([]);
    const old = leftover("set_member_status", { id: ROSA, status: "declined", memberId: PIA });
    await expect(decideProposal(ctx(), old, "confirm")).rejects.toThrow("This change can’t be confirmed: This change doesn’t take “memberId”.");
    expect(db.prepare("select status from profiles where id = ?").get(ROSA)).toEqual({ status: "approved" });
  });

  it("refuseOtherKeys lets through exactly the keys named", () => {
    const keys = ["uid", "event.title", "event.rsvp", "event.rsvp.url"];
    expect(() => refuseOtherKeys({ uid: "e", event: { title: "T", rsvp: null } }, keys)).not.toThrow();
    expect(() => refuseOtherKeys({ uid: "e", event: { title: "T", rsvp: { url: "u" } } }, keys)).not.toThrow();
    expect(() => refuseOtherKeys({ event: { rsvp: { url: "u", place: "luma" } } }, keys)).toThrow("event.rsvp.place");
    expect(() => refuseOtherKeys({ event: { hidden: false } }, keys)).toThrow("event.hidden");
  });
});

describe("a change that can no longer be described", () => {
  it("stays on the list with the reason and no details, so it can be cancelled", async () => {
    const note = insert("insert into admin_notes (member_id, author_id, body) values (?, ?, 'x')", ROSA, ADMIN);
    const shown = await cardFor("delete_note", { id: note });
    db.prepare("delete from admin_notes where id = ?").run(note);
    expect((await listProposals(ctx()))[0]).toMatchObject({ id: shown.id, label: "Delete a private note", target: null, rows: [], problem: "That note wasn’t found." });
    expect(await decideProposal(ctx(), shown.id, "cancel")).toMatchObject({ ok: false });
  });
});
