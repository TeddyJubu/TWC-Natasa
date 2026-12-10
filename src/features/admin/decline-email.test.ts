import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";

const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("@/server/email", async (orig) => ({ ...(await orig<object>()), sendEmail }));

import { runOutbox } from "@/server/outbox";
import { decisionMails, reviewApplication, setMemberStatus } from "./admin.server";
import { DECLINE_SUBJECT, declineText } from "./decline-email";
import { declineAndEmail } from "./decline-email.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const MEMBER = "00000000-0000-4000-8000-00000000000b";
let db: DB;
const as = (id: string) => ({ db, actor: { id, email: "x@x.test" } });
const addApp = (email = "rosa@x.test", userId: string | null = null) =>
  (db.prepare("insert into applications (email, full_name, user_id) values (?, 'Rosa Diaz', ?) returning id").get(email, userId) as { id: string }).id;
const appStatus = (id: string) => (db.prepare("select status from applications where id = ?").get(id) as { status: string }).status;
/** One pass of the outbox worker: the decline email is an outbox row (task M-7b), sent after the decision. */
const deliver = () => runOutbox(db, { now: () => Date.now() + 1000, production: true });
const memberStatus = () => (db.prepare("select status from profiles where id = ?").get(MEMBER) as { status: string }).status;

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://thewomenscollective.club/");
  sendEmail.mockReset().mockResolvedValue({ sent: true });
  db = openDb(":memory:");
  const now = new Date().toISOString();
  for (const [id, email] of [[ADMIN, "admin@x.test"], [MEMBER, "account@x.test"]]) {
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Lena Ortiz', ?, 1, ?, ?)`).run(id, email, now, now);
  }
  db.prepare("update profiles set full_name = 'Lena Ortiz' where id = ?").run(MEMBER);
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
});
afterEach(() => vi.unstubAllEnvs());

describe("the decline email", () => {
  it("keeps the wording the owner approved, with no reason and no later yes", () => {
    const text = declineText("Rosa Diaz", "https://x.test/contact");
    expect(DECLINE_SUBJECT).toBe("About your application to The Women’s Collective");
    expect(text).toBe(`Dear Rosa Diaz,

Thank you for applying to The Women’s Collective, and for telling us about yourself and your work.

We read every application, and we aren’t able to offer you a membership.

We know this isn’t the answer you were hoping for, and we’re sorry to disappoint you. If you have a question, you can write to us here:
https://x.test/contact

Wishing you all the best,
The Women’s Collective
`);
    expect(declineText("  ", "u").startsWith("Hello,\n")).toBe(true);
  });

  it("is for admins only: a member changes nothing and sends nothing", async () => {
    const app = addApp();
    await expect(declineAndEmail(as(MEMBER), { kind: "application", id: app })).rejects.toThrow(/admins only/i);
    expect(appStatus(app)).toBe("pending");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("refuses an unknown kind or id without sending", async () => {
    await expect(declineAndEmail(as(ADMIN), { kind: "booking", id: "x" })).rejects.toThrow(/invalid/i);
    await expect(declineAndEmail(as(ADMIN), { kind: "application", id: "missing" })).rejects.toThrow(/invalid/i);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("application: declines, then sends the approved email to the applicant", async () => {
    const app = addApp();
    expect(await declineAndEmail(as(ADMIN), { kind: "application", id: app })).toEqual({ queued: true, topic: `decline:application:${app}` });
    expect(appStatus(app)).toBe("declined");
    expect(sendEmail).not.toHaveBeenCalled();
    await deliver();
    expect(decisionMails(as(ADMIN))[`decline:application:${app}`]!.state).toBe("sent");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith({
      to: "rosa@x.test", subject: DECLINE_SUBJECT, text: declineText("Rosa Diaz", "https://thewomenscollective.club/contact"), look: { kind: "decision.decline" },
    });
  });

  it("sends at most once per decision; undo sends nothing, and declining again is a new decision", async () => {
    const app = addApp();
    const decline = () => declineAndEmail(as(ADMIN), { kind: "application", id: app });
    const [first, second] = await Promise.all([decline(), decline()]);
    expect([first, second]).toEqual([{ queued: true, topic: `decline:application:${app}` }, { queued: false, reason: "already-declined" }]);
    expect(await decline()).toEqual({ queued: false, reason: "already-declined" });
    await deliver();
    expect(sendEmail).toHaveBeenCalledTimes(1);

    reviewApplication(as(ADMIN), { id: app, status: "pending" });
    await deliver();
    expect(sendEmail).toHaveBeenCalledTimes(1);
    await decline();
    await deliver();
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it("declining the plain way, on either path, sends nothing", () => {
    reviewApplication(as(ADMIN), { id: addApp(), status: "declined" });
    setMemberStatus(as(ADMIN), { id: MEMBER, status: "declined" });
    expect(db.prepare("select count(*) as n from outbox").get()).toEqual({ n: 0 });
  });

  it.each([
    ["a refused send", () => sendEmail.mockResolvedValue({ sent: false, reason: "send-failed" })],
    ["email not being set up", () => sendEmail.mockResolvedValue({ sent: false, reason: "not-configured" })],
    ["a thrown send", () => sendEmail.mockRejectedValue(new Error("secret upstream detail"))],
  ] as const)("after %s the decline stands, and the email shows waiting, then failed once the outbox gives up", async (_name, arrange) => {
    arrange();
    const app = addApp();
    expect(await declineAndEmail(as(ADMIN), { kind: "application", id: app })).toEqual({ queued: true, topic: `decline:application:${app}` });
    await deliver();
    expect(appStatus(app)).toBe("declined");
    expect(decisionMails(as(ADMIN))[`decline:application:${app}`]!.state).toBe("waiting");
    db.prepare("update outbox set attempts = 5, next_at = 0").run();
    await deliver();
    expect(decisionMails(as(ADMIN))[`decline:application:${app}`]!.state).toBe("failed");
    expect(JSON.stringify(decisionMails(as(ADMIN)))).not.toContain("secret upstream detail");
  });

  it("member: declines her and her newest application, and writes to that application's address", async () => {
    addApp("older@x.test", MEMBER);
    db.prepare("update applications set created_at = '2020-01-01T00:00:00.000Z'").run();
    const newest = addApp("newest@x.test", MEMBER);
    expect(await declineAndEmail(as(ADMIN), { kind: "member", id: MEMBER })).toEqual({ queued: true, topic: `decline:application:${newest}` });
    expect(memberStatus()).toBe("declined");
    expect(appStatus(newest)).toBe("declined");
    await deliver();
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0].to).toBe("newest@x.test");
  });

  it("member with no application: writes to her account's address", async () => {
    expect(await declineAndEmail(as(ADMIN), { kind: "member", id: MEMBER })).toEqual({ queued: true, topic: `decline:member:${MEMBER}` });
    await deliver();
    expect(sendEmail.mock.calls[0][0]).toMatchObject({ to: "account@x.test", text: expect.stringContaining("Dear Lena Ortiz,") });
    expect(await declineAndEmail(as(ADMIN), { kind: "member", id: MEMBER })).toEqual({ queued: false, reason: "already-declined" });
    await deliver();
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});
