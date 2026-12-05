// Lifecycle family: decisions on applications. The invariant (audit A-07): a decision on an application never moves
// an approved member. Declining a member's second application used to end her membership; approving it sent her a
// second welcome email.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Email } from "@/server/email";

const sent = vi.hoisted(() => ({ mails: [] as Email[] }));
vi.mock("@/server/email", async (orig) => ({ ...(await orig<object>()), sendEmail: async (mail: Email) => (sent.mails.push(mail), { sent: true }) }));
import { ALREADY_A_MEMBER, DECLINE_THE_MEMBER } from "@/features/admin/admin.server";
import { declineAndEmail } from "@/features/admin/decline-email.server";
import { world } from "./world";

let w: ReturnType<typeof world>;
beforeEach(() => { sent.mails = []; w = world(); });

describe("two applications from one account", () => {
  it("approve the first, then decline the second: she stays a member and the second is not declined", () => {
    const rosa = w.signUp("rosa@lifecycle.test");
    const first = w.apply("rosa@lifecycle.test", rosa);
    w.decide(first, "approved");
    expect(w.member(rosa)).toBe("approved");
    const second = w.apply("rosa@lifecycle.test", rosa);

    expect(w.refused(() => w.decide(second, "declined"))).toEqual({ message: DECLINE_THE_MEMBER, status: 409 });
    expect(w.member(rosa)).toBe("approved");
    expect(w.application(second)).toMatchObject({ status: "pending", reviewed_at: null });
    expect(w.application(first).status).toBe("approved");
  });

  it("decline the second, then approve the first: the approval wins", () => {
    const rosa = w.signUp("rosa@lifecycle.test");
    const first = w.apply("rosa@lifecycle.test", rosa);
    const second = w.apply("rosa@lifecycle.test", rosa);
    w.decide(second, "declined");
    expect(w.member(rosa)).toBe("declined");

    w.decide(first, "approved");
    expect(w.member(rosa)).toBe("approved");
    expect([w.application(first).status, w.application(second).status]).toEqual(["approved", "declined"]);
    // And from here the declined one can be reopened or declined again without touching her.
    w.decide(second, "pending");
    expect(w.refused(() => w.decide(second, "declined"))?.status).toBe(409);
    expect(w.member(rosa)).toBe("approved");
  });

  it("Decline and send email on a member's second application sends nothing and changes nothing", async () => {
    const rosa = w.signUp("rosa@lifecycle.test");
    w.decide(w.apply("rosa@lifecycle.test", rosa), "approved");
    const second = w.apply("rosa@lifecycle.test", rosa);

    await expect(declineAndEmail(w.admin(), { kind: "application", id: second })).rejects.toThrow(DECLINE_THE_MEMBER);
    expect(sent.mails).toEqual([]);
    expect([w.member(rosa), w.application(second).status]).toEqual(["approved", "pending"]);
  });
});

describe("approving an application from someone who is already a member", () => {
  it("is refused when her account is linked, so no second welcome can follow", () => {
    const rosa = w.signUp("rosa@lifecycle.test");
    const first = w.apply("rosa@lifecycle.test", rosa);
    w.decide(first, "approved");
    const second = w.apply("rosa@lifecycle.test", rosa);

    expect(w.refused(() => w.decide(second, "approved"))).toEqual({ message: ALREADY_A_MEMBER, status: 409 });
    expect(w.application(second)).toMatchObject({ status: "pending", reviewed_at: null });
    // The application that made her a member can't be approved a second time either.
    expect(w.refused(() => w.decide(first, "approved"))?.message).toBe(ALREADY_A_MEMBER);
  });

  it("is refused when only the email is hers (sent signed out, whatever the letter case)", () => {
    const rosa = w.signUp("rosa@lifecycle.test");
    w.decideMember(rosa, "approved");
    const loose = w.apply("Rosa@Lifecycle.test");
    expect(w.application(loose).user_id).toBeNull();

    expect(w.refused(() => w.decide(loose, "approved"))?.message).toBe(ALREADY_A_MEMBER);
    expect(w.application(loose).status).toBe("pending");
  });

  it("is allowed for an imported member who has no account yet: the welcome is her first", () => {
    w.db.prepare("insert into legacy_members (legacy_id, email, full_name) values ('L1', 'old@lifecycle.test', 'Old Member')").run();
    const application = w.apply("old@lifecycle.test");
    expect(w.refused(() => w.decide(application, "approved"))).toBeNull();
    expect(w.application(application).status).toBe("approved");
  });
});

describe("what a decision still does", () => {
  it("moves a pending or declined profile: approve, decline, undo, approve after a decline", () => {
    const ana = w.signUp("ana@lifecycle.test");
    const application = w.apply("ana@lifecycle.test", ana);
    w.decide(application, "declined");
    expect(w.member(ana)).toBe("declined");
    w.decide(application, "pending");
    expect(w.member(ana)).toBe("pending");
    w.decide(application, "declined");
    w.decide(application, "approved");
    expect(w.member(ana)).toBe("approved");
    expect(w.application(application).reviewed_at).not.toBeNull();
  });

  it("an approved application of a member can't be declined; ending her membership is a decision on her", () => {
    const ana = w.signUp("ana@lifecycle.test");
    const application = w.apply("ana@lifecycle.test", ana);
    w.decide(application, "approved");

    expect(w.refused(() => w.decide(application, "declined"))).toEqual({ message: DECLINE_THE_MEMBER, status: 409 });
    expect([w.member(ana), w.application(application).status]).toEqual(["approved", "approved"]);
    w.decideMember(ana, "declined");
    expect([w.member(ana), w.application(application).status]).toEqual(["declined", "declined"]);
  });

  it("reopening a declined application of a member leaves her approved", () => {
    const ana = w.signUp("ana@lifecycle.test");
    const old = w.apply("ana@lifecycle.test", ana);
    w.decide(old, "declined");
    w.decide(w.apply("ana@lifecycle.test", ana), "approved");

    w.decide(old, "pending");
    expect([w.member(ana), w.application(old).status]).toEqual(["approved", "pending"]);
  });
});

// The trigger of migration 0027 on its own: what code from before it gets on this database.
describe("the applications_review trigger", () => {
  const set = (application: string, status: string) => w.db.prepare("update applications set status = ? where id = ?").run(status, application);

  it("never moves an approved profile", () => {
    const rosa = w.signUp("rosa@lifecycle.test");
    const first = w.apply("rosa@lifecycle.test", rosa);
    const second = w.apply("rosa@lifecycle.test", rosa);
    set(first, "approved");
    expect(w.member(rosa)).toBe("approved");
    set(second, "declined");
    set(first, "declined");
    set(first, "pending");
    expect(w.member(rosa)).toBe("approved");
    expect(w.application(second).reviewed_at).not.toBeNull();
  });

  it("still moves a pending or declined one", () => {
    const ana = w.signUp("ana@lifecycle.test");
    const application = w.apply("ana@lifecycle.test", ana);
    set(application, "declined");
    expect(w.member(ana)).toBe("declined");
    set(application, "pending");
    expect(w.member(ana)).toBe("pending");
    set(application, "declined");
    set(application, "approved");
    expect(w.member(ana)).toBe("approved");
  });
});
