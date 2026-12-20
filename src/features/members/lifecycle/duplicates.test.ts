// Lifecycle family: a duplicate application (audit A-07, second half). After 0027 an application from someone who is
// already a member can be neither approved nor declined, so it would wait in the pending list for good. It is closed
// instead: still on file, out of the list that waits on a decision, and nothing about her changes.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Email } from "@/server/email";

const sent = vi.hoisted(() => ({ mails: [] as Email[] }));
vi.mock("@/server/email", async (orig) => ({ ...(await orig<object>()), sendEmail: async (mail: Email) => (sent.mails.push(mail), { sent: true }) }));
import { ALREADY_A_MEMBER, CLOSED_APPLICATION, DECLINE_THE_MEMBER, NOT_A_DUPLICATE, ONLY_PENDING_CLOSES } from "@/features/admin/admin.server";
import { declineAndEmail } from "@/features/admin/decline-email.server";
import { world } from "./world";

let w: ReturnType<typeof world>;
beforeEach(() => { sent.mails = []; vi.stubEnv("APP_URL", "https://club.test"); w = world(); });

const OPEN = { closed_as: null, closed_at: null, closed_by: null };

describe("a member's second application", () => {
  it("can't be approved or declined, and is closed instead: she stays a member and nothing is sent", () => {
    const rosa = w.signUp("rosa@lifecycle.test");
    w.decide(w.apply("rosa@lifecycle.test", rosa), "approved");
    const again = w.apply("rosa@lifecycle.test", rosa);
    expect(w.refused(() => w.decide(again, "approved"))?.message).toBe(ALREADY_A_MEMBER);
    expect(w.refused(() => w.decide(again, "declined"))?.message).toBe(DECLINE_THE_MEMBER);
    expect(w.listed().find((a) => a.id === again)).toMatchObject({ status: "pending", duplicate: "member" });

    w.close(again);
    expect(w.application(again)).toMatchObject({ status: "pending", closed_as: "duplicate", closed_by: w.admin().actor!.id, reviewed_at: null });
    expect(w.application(again).closed_at).toMatch(/^20\d\d-/);
    expect(w.member(rosa)).toBe("approved");
    expect(sent.mails).toEqual([]);
    // Out of what waits: no longer flagged, and listed after the applications that still need a decision.
    const other = w.apply("someone@lifecycle.test");
    const listed = w.listed().map((a) => [a.id, a.duplicate]);
    expect(listed[0]).toEqual([other, null]);
    expect(listed.slice(1)).toEqual(expect.arrayContaining([[again, null], [expect.any(String), null]]));
    expect(listed).toHaveLength(3);
  });

  it("sent signed out, or by an imported member who hasn't signed up, closes the same way", () => {
    const rosa = w.signUp("rosa@lifecycle.test");
    w.decideMember(rosa, "approved");
    const loose = w.apply("Rosa@Lifecycle.test");
    w.db.prepare("insert into legacy_members (legacy_id, email, full_name) values ('L1', 'old@lifecycle.test', 'Old Member')").run();
    const fromOld = w.apply("old@lifecycle.test");

    for (const application of [loose, fromOld]) {
      expect(w.refused(() => w.close(application))).toBeNull();
      expect(w.application(application).closed_as).toBe("duplicate");
    }
  });
});

describe("two applications from one address", () => {
  it("closing one leaves the other waiting, and no longer flagged", () => {
    const first = w.apply("nora@lifecycle.test");
    const second = w.apply("nora@lifecycle.test");
    expect(w.listed().map((a) => a.duplicate)).toEqual(["applications", "applications"]);

    w.close(second);
    expect(w.listed().find((a) => a.id === first)).toMatchObject({ status: "pending", closed_as: null, duplicate: null });
    // The one left is the application now: it is not a duplicate of the closed one.
    expect(w.refused(() => w.close(first))).toEqual({ message: NOT_A_DUPLICATE, status: 409 });
    w.decide(first, "approved");
    expect(w.application(first).status).toBe("approved");
  });

  it("one sent again after an approval no account has claimed is flagged, and closes; the approval stands", () => {
    const first = w.apply("nora@lifecycle.test");
    w.decide(first, "approved");
    const again = w.apply("Nora@Lifecycle.test");
    expect(w.listed().find((a) => a.id === again)?.duplicate).toBe("approved");
    expect(w.refused(() => w.close(again))).toBeNull();
    expect(w.application(again)).toMatchObject({ status: "pending", closed_as: "duplicate" });
    expect(w.application(first)).toMatchObject({ status: "approved", closed_as: null });
  });

  it("closes exactly what the card flags: not a new application next to a declined one", () => {
    const first = w.apply("nora@lifecycle.test");
    w.decide(first, "declined");
    const again = w.apply("nora@lifecycle.test");
    expect(w.listed().find((a) => a.id === again)?.duplicate).toBeNull();
    expect(w.refused(() => w.close(again))).toEqual({ message: NOT_A_DUPLICATE, status: 409 });
    expect(w.application(again).closed_as).toBeNull();
  });

  it("the database refuses a decision on a closed one too, as code that doesn't know about closing would make it", () => {
    w.apply("nora@lifecycle.test");
    const second = w.apply("nora@lifecycle.test");
    w.close(second);
    expect(() => w.db.prepare("update applications set status = 'approved' where id = ?").run(second)).toThrow(/closed as a duplicate takes no decision/);
    expect(w.application(second)).toMatchObject({ status: "pending", closed_as: "duplicate" });
    w.reopen(second);
    w.decide(second, "declined");
    expect(w.application(second).status).toBe("declined");
  });
});

describe("what closing refuses", () => {
  it("an application nothing else duplicates", () => {
    const only = w.apply("solo@lifecycle.test");
    expect(w.refused(() => w.close(only))).toEqual({ message: NOT_A_DUPLICATE, status: 409 });
    expect(w.application(only)).toMatchObject(OPEN);
  });

  it("an application that already has a decision", () => {
    const first = w.apply("nora@lifecycle.test");
    const second = w.apply("nora@lifecycle.test");
    w.decide(second, "declined");
    expect(w.refused(() => w.close(second))).toEqual({ message: ONLY_PENDING_CLOSES, status: 409 });
    w.decide(first, "approved");
    expect(w.refused(() => w.close(first))?.message).toBe(ONLY_PENDING_CLOSES);
    expect([w.application(first), w.application(second)].map((a) => a.closed_as)).toEqual([null, null]);
  });

  it("an id that matches nothing (404), and a caller who isn't an admin", async () => {
    expect(w.refused(() => w.close("no-such-application"))?.status).toBe(404);
    expect(w.refused(() => w.reopen("no-such-application"))?.status).toBe(404);
    const vera = w.signUp("vera@lifecycle.test");
    const { closeAsDuplicate } = await import("@/features/admin/admin.server");
    const first = w.apply("nora@lifecycle.test");
    w.apply("nora@lifecycle.test");
    expect(w.refused(() => closeAsDuplicate({ db: w.db, actor: { id: vera, email: "vera@lifecycle.test" } }, { id: first, closed: true }))?.status).toBe(403);
    expect(w.refused(() => closeAsDuplicate({ db: w.db, actor: null }, { id: first, closed: true }))?.status).toBe(401);
    expect(w.refused(() => closeAsDuplicate(w.admin(), { id: first }))?.status).toBe(400);
    expect(w.application(first)).toMatchObject(OPEN);
  });
});

describe("a closed application takes no decision", () => {
  const closed = () => {
    const rosa = w.signUp("rosa@lifecycle.test");
    w.decide(w.apply("rosa@lifecycle.test", rosa), "approved");
    const again = w.apply("rosa@lifecycle.test", rosa);
    w.close(again);
    return { rosa, again };
  };

  it("approve, decline, undo and Decline and send email are all refused, and nothing is sent", async () => {
    const { rosa, again } = closed();
    for (const status of ["approved", "declined", "pending"] as const) {
      expect(w.refused(() => w.decide(again, status))).toEqual({ message: CLOSED_APPLICATION, status: 409 });
    }
    await expect(w.approve("application", again)).rejects.toThrow(CLOSED_APPLICATION);
    await expect(declineAndEmail(w.admin(), { kind: "application", id: again })).rejects.toThrow(CLOSED_APPLICATION);
    expect([w.member(rosa), w.application(again).status, sent.mails.length]).toEqual(["approved", "pending", 0]);
  });

  it("a decision on her in All members passes it by: her real application takes it", () => {
    const { rosa, again } = closed();
    const first = w.listed().find((a) => a.status === "approved")!.id;

    expect(w.decideMember(rosa, "declined")).toBe(first);
    expect([w.application(first).status, w.application(again).status]).toEqual(["declined", "pending"]);
  });

  it("closing it again changes nothing; Reopen puts it back in the list, flagged as before", () => {
    const { again } = closed();
    const before = w.application(again);
    w.close(again);
    expect(w.application(again)).toEqual(before);

    w.reopen(again);
    expect(w.application(again)).toMatchObject({ status: "pending", ...OPEN });
    expect(w.listed().find((a) => a.id === again)?.duplicate).toBe("member");
    w.reopen(again);
    expect(w.application(again)).toMatchObject(OPEN);
  });
});
