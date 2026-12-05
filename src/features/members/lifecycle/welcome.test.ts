// Lifecycle family: the welcome (audit A-12). Approving and telling her is one command; what it did comes back, and
// an approval whose email did not go says so.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Email, EmailResult } from "@/server/email";

const mail = vi.hoisted(() => ({ sent: [] as Email[], next: null as null | (() => Promise<EmailResult>) }));
vi.mock("@/server/email", async (orig) => ({
  ...(await orig<object>()),
  sendEmail: async (email: Email): Promise<EmailResult> => {
    if (mail.next) { const answer = mail.next; mail.next = null; return answer(); }
    mail.sent.push(email);
    return { sent: true };
  },
}));
import { ALREADY_A_MEMBER } from "@/features/admin/admin.server";
import { world } from "./world";

let w: ReturnType<typeof world>;
beforeEach(() => { mail.sent = []; mail.next = null; vi.stubEnv("APP_URL", "https://club.test"); w = world(); });

const WELCOME = "Welcome to The Women’s Collective";
const to = () => mail.sent.map((m) => [m.to, m.subject]);

describe("approving an application", () => {
  it("approves it and sends the welcome to its address, once", async () => {
    const application = w.apply("nora@lifecycle.test");

    expect(await w.approve("application", application)).toEqual({ applicationId: application, welcome: { sent: true } });
    expect(w.application(application).status).toBe("approved");
    expect(to()).toEqual([["nora@lifecycle.test", WELCOME]]);

    // A double click or a replay finds it approved and sends nothing.
    expect(await w.approve("application", application)).toEqual({ applicationId: application, welcome: { sent: false, reason: "already-approved" } });
    expect(mail.sent).toHaveLength(1);
  });

  it("the welcome names a profile that is approved, also when she applied signed out with an account", async () => {
    const vera = w.signUp("vera@lifecycle.test");
    const application = w.apply("vera@lifecycle.test");

    expect((await w.approve("application", application)).welcome).toEqual({ sent: true });
    expect(to()).toEqual([["vera@lifecycle.test", WELCOME]]);
    expect([w.member(vera), w.application(application).user_id]).toEqual(["approved", vera]);

    // A replay, now that the application is hers and she is a member, is the same fixed answer, not a refusal.
    expect(await w.approve("application", application)).toEqual({ applicationId: application, welcome: { sent: false, reason: "already-approved" } });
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

describe("an approval whose welcome did not go", () => {
  it("says so, with the reason, and the approval stands", async () => {
    const application = w.apply("nora@lifecycle.test");
    mail.next = async () => ({ sent: false, reason: "send-failed" });

    expect(await w.approve("application", application)).toEqual({ applicationId: application, welcome: { sent: false, reason: "send-failed" } });
    expect(w.application(application).status).toBe("approved");
    expect(mail.sent).toEqual([]);
  });

  it("says so when email isn't set up, and when the send throws", async () => {
    const first = w.apply("nora@lifecycle.test");
    mail.next = async () => ({ sent: false, reason: "not-configured" });
    expect((await w.approve("application", first)).welcome).toEqual({ sent: false, reason: "not-configured" });

    const second = w.apply("olive@lifecycle.test");
    mail.next = async () => { throw new Error("socket hang up"); };
    expect((await w.approve("application", second)).welcome).toEqual({ sent: false, reason: "send-failed" });
    expect(w.application(second).status).toBe("approved");
  });

  it("can be sent again on its own, to the same application", async () => {
    const application = w.apply("nora@lifecycle.test");
    mail.next = async () => ({ sent: false, reason: "send-failed" });
    const { applicationId } = await w.approve("application", application);

    expect(await w.resendWelcome(applicationId!)).toEqual({ sent: true });
    expect(to()).toEqual([["nora@lifecycle.test", WELCOME]]);
  });
});

describe("approving a member in All members", () => {
  it("approves her and her newest application, and welcomes her at that application's address", async () => {
    const vera = w.signUp("vera@lifecycle.test");
    const older = w.apply("vera.old@lifecycle.test", vera);
    w.db.prepare("update applications set created_at = '2025-01-01T00:00:00.000Z' where id = ?").run(older);
    const application = w.apply("vera@lifecycle.test", vera);

    expect(await w.approve("member", vera)).toEqual({ applicationId: application, welcome: { sent: true } });
    expect([w.member(vera), w.application(application).status, w.application(older).status]).toEqual(["approved", "approved", "pending"]);
    expect(to()).toEqual([["vera@lifecycle.test", WELCOME]]);

    expect((await w.approve("member", vera)).welcome).toEqual({ sent: false, reason: "already-approved" });
    expect(mail.sent).toHaveLength(1);
  });

  it("with no application on file she is approved and the answer says no welcome was sent", async () => {
    const vera = w.signUp("vera@lifecycle.test");

    expect(await w.approve("member", vera)).toEqual({ applicationId: null, welcome: { sent: false, reason: "no-application" } });
    expect(w.member(vera)).toBe("approved");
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
