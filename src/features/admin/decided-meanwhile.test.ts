// Two admins, one application: a decision made on a page that shows an old status is refused, names who decided, and
// changes nothing and emails nobody. Before this, an approval from an old page took back another admin's decline unseen.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { DECIDED_MEANWHILE, reviewApplication, setMemberStatus } from "./admin.server";
import { approveAndWelcome } from "./approve-welcome.server";
import { declineAndEmail } from "./decline-email.server";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ADA, MAYA, ROSA] = [id(1), id(2), id(3)];
let db: DB;
const as = (actor: string) => ({ db, actor: { id: actor, email: "x@x.test" } });
const account = (who: string, name: string) => {
  const now = new Date().toISOString();
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`).run(who, name, `${name.toLowerCase().replace(" ", ".")}@x.test`, now, now);
  db.prepare("update profiles set full_name = ? where id = ?").run(name, who);
};
/** An application sent signed out, by someone with no account. */
const apply = () => (db.prepare("insert into applications (email, full_name) values ('pia@x.test', 'Pia Baker') returning id").get() as { id: string }).id;
const status = (app: string) => (db.prepare("select status from applications where id = ?").get(app) as { status: string }).status;
const membership = () => (db.prepare("select status from profiles where id = ?").get(ROSA) as { status: string }).status;
/** What is on its way, by topic, and every decision on record. */
const mails = () => (db.prepare("select topic, status from outbox order by id").all() as { topic: string; status: string }[]).map((m) => `${m.topic.split(":")[0]} ${m.status}`);
const decisions = () => (db.prepare("select action from admin_actions order by id").all() as { action: string }[]).map((a) => a.action);
const refusal = async (run: () => unknown) => {
  try { await run(); } catch (error) { const { message, status, code } = error as { message: string; status: number; code: string }; return { message, status, code }; }
  throw new Error("was not refused");
};
const conflict = (message: string) => ({ message, status: 409, code: DECIDED_MEANWHILE });

beforeEach(() => {
  vi.stubEnv("WELCOME_EMAIL", "");
  db = openDb(":memory:");
  account(ADA, "Ada Admin");
  account(MAYA, "Maya Chen");
  account(ROSA, "Rosa Diaz");
  for (const admin of [ADA, MAYA]) db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("an application another admin decided since the page was read", () => {
  it("is not approved over her decline: the decline and its email stand, and no welcome is queued", async () => {
    const app = apply();
    await declineAndEmail(as(MAYA), { kind: "application", id: app, was: "pending" });
    const before = [mails(), decisions()];
    expect(await refusal(() => approveAndWelcome(as(ADA), { kind: "application", id: app, was: "pending" })))
      .toEqual(conflict("Maya Chen has already declined this application, so this decision wasn’t saved."));
    expect(status(app)).toBe("declined");
    expect([mails(), decisions()]).toEqual(before);
    expect(before[0]).toHaveLength(1);
  });

  it("is not declined over her approval, with or without the email", async () => {
    const app = apply();
    await approveAndWelcome(as(MAYA), { kind: "application", id: app, was: "pending" });
    const before = [mails(), decisions()];
    const said = conflict("Maya Chen has already approved this application, so this decision wasn’t saved.");
    expect(await refusal(() => declineAndEmail(as(ADA), { kind: "application", id: app, was: "pending" }))).toEqual(said);
    expect(await refusal(() => reviewApplication(as(ADA), { id: app, status: "declined", was: "pending" }))).toEqual(said);
    expect(status(app)).toBe("approved");
    expect([mails(), decisions()]).toEqual(before);
  });

  it("is decided on once the page shows what stands, so a change of mind is still hers to make", async () => {
    const app = apply();
    reviewApplication(as(MAYA), { id: app, status: "declined", was: "pending" });
    expect(await approveAndWelcome(as(ADA), { kind: "application", id: app, was: "declined" })).toEqual({ applicationId: app, welcome: { queued: true } });
    expect(status(app)).toBe("approved");
  });

  it("says so too when both chose the same, unless the answer already does", async () => {
    const app = apply();
    await declineAndEmail(as(MAYA), { kind: "application", id: app, was: "pending" });
    // "Declined. No email was sent." would be untrue here: Maya's was.
    expect(await refusal(() => reviewApplication(as(ADA), { id: app, status: "declined", was: "pending" })))
      .toEqual(conflict("Maya Chen has already declined this application, so this decision wasn’t saved."));
    expect(await declineAndEmail(as(ADA), { kind: "application", id: app, was: "pending" })).toEqual({ queued: false, reason: "already-declined" });
    const other = apply();
    await approveAndWelcome(as(MAYA), { kind: "application", id: other, was: "pending" });
    expect(await approveAndWelcome(as(ADA), { kind: "application", id: other, was: "pending" })).toEqual({ applicationId: other, welcome: { queued: false, reason: "already-approved" } });
  });

  it("speaks of her own decision in another tab as hers, and of an undone decline as one", async () => {
    const app = apply();
    reviewApplication(as(ADA), { id: app, status: "declined", was: "pending" });
    expect((await refusal(() => approveAndWelcome(as(ADA), { kind: "application", id: app, was: "pending" }))).message)
      .toBe("You have already declined this application, so this decision wasn’t saved.");
    reviewApplication(as(MAYA), { id: app, status: "pending", was: "declined" });
    expect((await refusal(() => approveAndWelcome(as(ADA), { kind: "application", id: app, was: "declined" }))).message)
      .toBe("Maya Chen has put this application back to pending, so this decision wasn’t saved.");
  });

  it("still takes a decision from a caller with no page in front of it, and refuses a status that is none", async () => {
    const app = apply();
    reviewApplication(as(MAYA), { id: app, status: "declined" });
    expect((await refusal(() => reviewApplication(as(ADA), { id: app, status: "pending", was: "maybe" }))).status).toBe(400);
    reviewApplication(as(ADA), { id: app, status: "pending" });
    expect(status(app)).toBe("pending");
  });
});

describe("a member another admin decided on since the page was read", () => {
  it("is not approved over her decline, whether it was made on the member or on her application", async () => {
    setMemberStatus(as(MAYA), { id: ROSA, status: "declined", was: "pending" });
    const said = conflict("Maya Chen has already declined this membership, so this decision wasn’t saved.");
    expect(await refusal(() => approveAndWelcome(as(ADA), { kind: "member", id: ROSA, was: "pending" }))).toEqual(said);
    setMemberStatus(as(ADA), { id: ROSA, status: "pending", was: "declined" });
    const app = (db.prepare("insert into applications (email, full_name, user_id) values ('rosa.diaz@x.test', 'Rosa Diaz', ?) returning id").get(ROSA) as { id: string }).id;
    reviewApplication(as(MAYA), { id: app, status: "declined", was: "pending" });
    expect(await refusal(() => approveAndWelcome(as(ADA), { kind: "member", id: ROSA, was: "pending" }))).toEqual(said);
    expect(membership()).toBe("declined");
    expect(mails()).toEqual([]);
  });

  it("is not declined over her approval, and nobody is emailed", async () => {
    await approveAndWelcome(as(MAYA), { kind: "member", id: ROSA, was: "pending" });
    const said = conflict("Maya Chen has already approved this membership, so this decision wasn’t saved.");
    expect(await refusal(() => declineAndEmail(as(ADA), { kind: "member", id: ROSA, was: "pending" }))).toEqual(said);
    expect(await refusal(() => setMemberStatus(as(ADA), { id: ROSA, status: "declined", was: "pending" }))).toEqual(said);
    expect(await approveAndWelcome(as(ADA), { kind: "member", id: ROSA, was: "pending" })).toMatchObject({ welcome: { queued: false, reason: "already-approved" } });
    expect(membership()).toBe("approved");
    expect(mails()).toEqual([]);
  });

  it("names nobody when no admin decided: her sign-up took its application's outcome", async () => {
    db.prepare("update profiles set status = 'declined' where id = ?").run(ROSA);
    expect((await refusal(() => setMemberStatus(as(ADA), { id: ROSA, status: "approved", was: "pending" }))).message)
      .toBe("This membership is now declined, so this decision wasn’t saved.");
  });
});

describe("approving every waiting application at once", () => {
  it("approves the open ones, leaves closed duplicates and queues no welcome, even with the welcome on", async () => {
    const { approveAllPending } = await import("./approve-welcome.server");
    const a = apply();
    const b = (db.prepare("insert into applications (email, full_name) values ('quinn@x.test', 'Quinn Lee') returning id").get() as { id: string }).id;
    const done = (db.prepare("insert into applications (email, full_name, status) values ('dee@x.test', 'Dee Fox', 'declined') returning id").get() as { id: string }).id;
    db.prepare("update applications set closed_as = 'duplicate' where id = ?").run(b);
    expect(approveAllPending(as(ADA))).toEqual({ approved: 1, skipped: 0 });
    expect([status(a), status(b), status(done)]).toEqual(["approved", "pending", "declined"]);
    expect(mails()).toEqual([]);
    expect((db.prepare("select kind from audit_log").all() as { kind: string }[]).map((r) => r.kind)).toContain("application.bulk_approved");
    expect(() => approveAllPending(as(ROSA))).toThrow();
  });

  it("leaves out someone declined since she applied, and approves one who applied again after a decline", async () => {
    const { approveAllPending } = await import("./approve-welcome.server");
    const add = (email: string, state: string, at: string, reviewed: string | null) =>
      (db.prepare("insert into applications (email, full_name, status, created_at, reviewed_at) values (?, 'Tess', ?, ?, ?) returning id").get(email, state, at, reviewed) as { id: string }).id;
    const older = add("tess@x.test", "pending", "2026-12-01T10:00:00.000Z", null);
    add("Tess@x.test", "declined", "2026-12-02T10:00:00.000Z", "2026-12-03T10:00:00.000Z");
    add("una@x.test", "declined", "2026-12-01T10:00:00.000Z", "2026-12-02T10:00:00.000Z");
    const again = add("una@x.test", "pending", "2026-12-05T10:00:00.000Z", null);
    expect(approveAllPending(as(ADA))).toEqual({ approved: 1, skipped: 1 });
    expect([status(older), status(again)]).toEqual(["pending", "approved"]);
  });
});
