// Lifecycle family: the welcome (audit A-12). Approving and queueing her welcome is one command; the welcome is an
// outbox row (task M-7b), sent by the worker (w.deliver), and one that did not go shows as failed, with Send it again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Email, EmailResult } from "@/server/email";

const mail = vi.hoisted(() => ({ sent: [] as Email[], failing: null as null | (() => Promise<EmailResult>) }));
vi.mock("@/server/email", async (orig) => ({
  ...(await orig<object>()),
  sendEmail: async (email: Email): Promise<EmailResult> => {
    if (mail.failing) return mail.failing();
    mail.sent.push(email);
    return { sent: true };
  },
}));
import { ALREADY_A_MEMBER } from "@/features/admin/admin.server";
import { world } from "./world";

let w: ReturnType<typeof world>;
beforeEach(() => { mail.sent = []; mail.failing = null; vi.stubEnv("APP_URL", "https://club.test"); w = world(); });

const WELCOME = "Welcome to The Women’s Collective";
const to = () => mail.sent.map((m) => [m.to, m.subject]);

describe("approving an application", () => {
  it("approves it and sends the welcome to its address, once", async () => {
    const application = w.apply("nora@lifecycle.test");

    expect(await w.approve("application", application)).toEqual({ applicationId: application, welcome: { queued: true } });
    expect(w.application(application).status).toBe("approved");
    expect(w.mails()).toEqual({ [`welcome:${application}`]: "waiting" });
    await w.deliver();
    expect(to()).toEqual([["nora@lifecycle.test", WELCOME]]);
    expect(w.mails()).toEqual({ [`welcome:${application}`]: "sent" });

    // A double click or a replay finds it approved and sends nothing.
    expect(await w.approve("application", application)).toEqual({ applicationId: application, welcome: { queued: false, reason: "already-approved" } });
    await w.deliver();
    expect(mail.sent).toHaveLength(1);
  });

  it("the welcome names a profile that is approved, also when she applied signed out with an account", async () => {
    const vera = w.signUp("vera@lifecycle.test");
    const application = w.apply("vera@lifecycle.test");

    expect((await w.approve("application", application)).welcome).toEqual({ queued: true });
    await w.deliver();
    expect(to()).toEqual([["vera@lifecycle.test", WELCOME]]);
    expect([w.member(vera), w.application(application).user_id]).toEqual(["approved", vera]);

    // A replay, now that the application is hers and she is a member, is the same fixed answer, not a refusal.
    expect(await w.approve("application", application)).toEqual({ applicationId: application, welcome: { queued: false, reason: "already-approved" } });
    expect(mail.sent).toHaveLength(1);
  });

  it("an approval that is refused sends nothing", async () => {
    const vera = w.signUp("vera@lifecycle.test");
    w.decideMember(vera, "approved");
    const again = w.apply("vera@lifecycle.test", vera);

    await expect(w.approve("application", again)).rejects.toMatchObject({ message: ALREADY_A_MEMBER, status: 409 });
    expect(mail.sent).toEqual([]);
    expect(w.application(again).status).toBe("pending");
  });

  it("an id that matches nothing is a 404, for an application and for a member", async () => {
    await expect(w.approve("application", "no-such-application")).rejects.toMatchObject({ status: 404 });
    await expect(w.approve("member", "no-such-member")).rejects.toMatchObject({ status: 404 });
    expect(mail.sent).toEqual([]);
  });
});

describe("while the welcome is paused (WELCOME_EMAIL=off)", () => {
  beforeEach(() => { vi.stubEnv("WELCOME_EMAIL", "off"); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("approving an application or a member approves as ever and emails nobody, then or once the pause ends", async () => {
    const application = w.apply("nora@lifecycle.test");
    const vera = w.signUp("vera@lifecycle.test");
    const hers = w.apply("vera@lifecycle.test", vera);

    expect(await w.approve("application", application)).toEqual({ applicationId: application, welcome: { queued: false, reason: "paused" } });
    expect(await w.approve("member", vera)).toEqual({ applicationId: hers, welcome: { queued: false, reason: "paused" } });
    expect([w.application(application).status, w.member(vera), w.application(hers).status]).toEqual(["approved", "approved", "approved"]);
    expect(w.mails()).toEqual({});
    // Only the email is paused: the one with an account still reads it on her bell.
    expect(w.db.prepare("select user_id, kind from notifications").all()).toEqual([{ user_id: vera, kind: "decision.welcome" }]);

    // The pause lifted: nobody approved during it is written to by a replay or a sweep.
    vi.stubEnv("WELCOME_EMAIL", "");
    expect((await w.approve("application", application)).welcome).toEqual({ queued: false, reason: "already-approved" });
    await w.deliver();
    expect(mail.sent).toEqual([]);
  });

  it("rings the bell of the account she applied from, also when the application names another address", async () => {
    const vera = w.signUp("vera@lifecycle.test");
    const application = w.apply("vera.work@lifecycle.test", vera);
    expect((await w.approve("application", application)).welcome).toEqual({ queued: false, reason: "paused" });
    expect(w.db.prepare("select user_id, kind from notifications").all()).toEqual([{ user_id: vera, kind: "decision.welcome" }]);
    expect(w.mails()).toEqual({});
  });

  it("an admin's own send still goes, and an approval after the pause is welcomed again", async () => {
    const application = w.apply("nora@lifecycle.test");
    await w.approve("application", application);
    expect(await w.resendWelcome(application)).toEqual({ queued: true });
    vi.stubEnv("WELCOME_EMAIL", "");
    expect((await w.approve("application", w.apply("olive@lifecycle.test"))).welcome).toEqual({ queued: true });
    await w.deliver();
    expect(to()).toEqual([["nora@lifecycle.test", WELCOME], ["olive@lifecycle.test", WELCOME]]);
  });
});

describe("an approval whose welcome did not go", () => {
  it("shows as failed once the outbox gives up, and the approval stands", async () => {
    const application = w.apply("nora@lifecycle.test");
    mail.failing = async () => ({ sent: false, reason: "send-failed" });

    expect(await w.approve("application", application)).toEqual({ applicationId: application, welcome: { queued: true } });
    await w.deliver();
    expect(w.application(application).status).toBe("approved");
    expect(w.mails()).toEqual({ [`welcome:${application}`]: "failed" });
    expect(mail.sent).toEqual([]);
  });

  it("fails the same way when the send throws", async () => {
    const application = w.apply("olive@lifecycle.test");
    mail.failing = async () => { throw new Error("socket hang up"); };
    await w.approve("application", application);
    await w.deliver();
    expect(w.mails()).toEqual({ [`welcome:${application}`]: "failed" });
    expect(w.application(application).status).toBe("approved");
  });

  it("fails too when sending isn't configured, after the same retries", async () => {
    const application = w.apply("olive@lifecycle.test");
    mail.failing = async () => ({ sent: false, reason: "not-configured" });
    expect((await w.approve("application", application)).welcome).toEqual({ queued: true });
    await w.deliver();
    expect(w.mails()).toEqual({ [`welcome:${application}`]: "failed" });
  });

  it("can be sent again on its own, to the same application, and then shows as sent", async () => {
    const application = w.apply("nora@lifecycle.test");
    mail.failing = async () => ({ sent: false, reason: "send-failed" });
    const { applicationId } = await w.approve("application", application);
    await w.deliver();
    mail.failing = null;

    expect(await w.resendWelcome(applicationId!)).toEqual({ queued: true });
    expect(w.mails()).toEqual({ [`welcome:${application}`]: "waiting" });
    await w.deliver();
    expect(to()).toEqual([["nora@lifecycle.test", WELCOME]]);
    expect(w.mails()).toEqual({ [`welcome:${application}`]: "sent" });
  });

  it("asking again while one waits adds no second welcome", async () => {
    const application = w.apply("nora@lifecycle.test");
    await w.approve("application", application);
    expect(await w.resendWelcome(application)).toEqual({ queued: true });
    await w.deliver();
    expect(mail.sent).toHaveLength(1);
  });
});

describe("a decision and its email (task M-7b)", () => {
  it("land together: when the email can't be queued, the approval isn't saved either", async () => {
    const application = w.apply("nora@lifecycle.test");
    w.db.exec("alter table outbox rename to outbox_gone");
    await expect(w.approve("application", application)).rejects.toThrow(/no such table: outbox/);
    expect(w.application(application).status).toBe("pending");
    const vera = w.signUp("vera@lifecycle.test");
    await expect(w.declineWithEmail("member", vera)).rejects.toThrow(/no such table: outbox/);
    expect(w.member(vera)).toBe("pending");
  });

  it("an undone decline takes back its email while it waits, for an application and for a member", async () => {
    const application = w.apply("nora@lifecycle.test");
    expect(await w.declineWithEmail("application", application)).toEqual({ queued: true, topic: `decline:application:${application}` });
    w.decide(application, "pending");
    const vera = w.signUp("vera@lifecycle.test");
    expect(await w.declineWithEmail("member", vera)).toEqual({ queued: true, topic: `decline:member:${vera}` });
    w.decideMember(vera, "pending");
    expect(w.mails()).toEqual({});
    await w.deliver();
    expect(mail.sent).toEqual([]);
  });

  it("a decline after an approval takes back the welcome still waiting; a sent one stays on record", async () => {
    const first = w.apply("nora@lifecycle.test");
    await w.approve("application", first);
    w.decide(first, "declined");
    await w.deliver();
    expect(mail.sent).toEqual([]);

    const second = w.apply("olive@lifecycle.test");
    await w.approve("application", second);
    await w.deliver();
    w.decide(second, "declined");
    expect(w.mails()).toEqual({ [`welcome:${second}`]: "sent" });
  });
});

describe("a member declined after an approval", () => {
  it("an older application's waiting welcome is taken back, and none can be sent again", async () => {
    const vera = w.signUp("vera@lifecycle.test");
    const older = w.apply("vera.old@lifecycle.test", vera);
    w.db.prepare("update applications set created_at = '2025-01-01T00:00:00.000Z' where id = ?").run(older);
    await w.approve("application", older);
    w.apply("vera@lifecycle.test", vera);
    w.decideMember(vera, "declined");
    expect(w.application(older).status).toBe("approved");
    expect(w.mails()).toEqual({});
    expect(await w.resendWelcome(older)).toEqual({ queued: false, reason: "not-approved" });
    await w.deliver();
    expect(mail.sent).toEqual([]);
  });
});

describe("approving a member in All members", () => {
  it("approves her and her newest application, and welcomes her at that application's address", async () => {
    const vera = w.signUp("vera@lifecycle.test");
    const older = w.apply("vera.old@lifecycle.test", vera);
    w.db.prepare("update applications set created_at = '2025-01-01T00:00:00.000Z' where id = ?").run(older);
    const application = w.apply("vera@lifecycle.test", vera);

    expect(await w.approve("member", vera)).toEqual({ applicationId: application, welcome: { queued: true } });
    expect([w.member(vera), w.application(application).status, w.application(older).status]).toEqual(["approved", "approved", "pending"]);
    await w.deliver();
    expect(to()).toEqual([["vera@lifecycle.test", WELCOME]]);

    expect((await w.approve("member", vera)).welcome).toEqual({ queued: false, reason: "already-approved" });
    await w.deliver();
    expect(mail.sent).toHaveLength(1);
  });

  it("with no application on file she is approved and the answer says no welcome was sent", async () => {
    const vera = w.signUp("vera@lifecycle.test");

    expect(await w.approve("member", vera)).toEqual({ applicationId: null, welcome: { queued: false, reason: "no-application" } });
    expect(w.member(vera)).toBe("approved");
    await w.deliver();
    expect(mail.sent).toEqual([]);
  });
});

describe("who may", () => {
  it("only an admin: a member or a signed-out caller approves nobody and sends nothing", async () => {
    const vera = w.signUp("vera@lifecycle.test");
    const application = w.apply("nora@lifecycle.test");
    const { approveAndWelcome } = await import("@/features/admin/approve-welcome.server");

    for (const actor of [{ id: vera, email: "vera@lifecycle.test" }, null]) {
      await expect(approveAndWelcome({ db: w.db, actor }, { kind: "application", id: application })).rejects.toMatchObject({ status: actor ? 403 : 401 });
    }
    expect(w.application(application).status).toBe("pending");
    expect(mail.sent).toEqual([]);
  });
});
