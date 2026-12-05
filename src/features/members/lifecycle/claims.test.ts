// Lifecycle family: what a verified address is owed (audit A-08). The sign-up triggers link an application or an
// imported record only when an account is made or verified. A row that arrives afterwards (an application sent signed
// out, an import) stayed unlinked: approving it left her profile pending while the welcome email said she was in.
// claimForAccount is the same rule, run where the triggers cannot see: before an admin's decision, at sign-in and
// after an import.
import { beforeEach, describe, expect, it } from "vitest";
import { ALREADY_A_MEMBER, DECLINE_THE_MEMBER, adminImportedMembers } from "@/features/admin/admin.server";
import { importLegacy } from "@/server/legacy-import";
import { world } from "./world";

let w: ReturnType<typeof world>;
beforeEach(() => { w = world(); });

const NOTHING = { applications: 0, imported: 0, became: null };
/** The state code from before this left behind: a decision on an application that no account was linked to. */
const decidedBefore = (application: string, status: "approved" | "declined") =>
  w.db.prepare("update applications set status = ? where id = ?").run(status, application);
/** An imported record that no account claimed, as an import from before this left it. */
const importedBefore = (email: string) =>
  w.db.prepare("insert into legacy_members (legacy_id, email, full_name, business, member_since) values (?, ?, 'Old Member', 'Corner Shop', '2025-01-01T00:00:00.000Z')").run(`m-${email}`, email);

describe("an application sent signed out by someone who already has an account", () => {
  it("approving it approves her and links it", () => {
    const vera = w.signUp("vera@lifecycle.test");
    const application = w.apply("vera@lifecycle.test");
    expect(w.application(application).user_id).toBeNull();

    w.decide(application, "approved");
    expect(w.member(vera)).toBe("approved");
    expect(w.application(application)).toMatchObject({ status: "approved", user_id: vera });
  });

  it("is matched whatever the letter case of the address she typed", () => {
    const vera = w.signUp("vera@lifecycle.test");
    const application = w.apply("Vera@Lifecycle.test");
    w.decide(application, "approved");
    expect([w.member(vera), w.application(application).user_id]).toEqual(["approved", vera]);
  });

  it("declining it declines her while she is pending, and reopening it reopens her", () => {
    const vera = w.signUp("vera@lifecycle.test");
    const application = w.apply("vera@lifecycle.test");
    w.decide(application, "declined");
    expect([w.member(vera), w.application(application).user_id]).toEqual(["declined", vera]);
    w.decide(application, "pending");
    expect(w.member(vera)).toBe("pending");
  });

  it("a decision on her in All members claims nothing: it acts on what the admin sees, and her sign-in links it", () => {
    const vera = w.signUp("vera@lifecycle.test");
    const application = w.apply("vera@lifecycle.test");

    // Anyone can send an application under her address; a decision on her never approves one nobody looked at.
    expect(w.decideMember(vera, "approved")).toBeNull();
    expect(w.member(vera)).toBe("approved");
    expect(w.application(application)).toMatchObject({ status: "pending", user_id: null });
    w.signIn(vera);
    expect(w.application(application)).toMatchObject({ status: "pending", user_id: vera });
  });

  it("the status an admin chooses for her is the one saved, whatever her unlinked rows say", () => {
    const vera = w.signUp("vera@lifecycle.test");
    decidedBefore(w.apply("vera@lifecycle.test"), "approved");

    w.decideMember(vera, "pending");
    expect(w.member(vera)).toBe("pending");
    w.decideMember(vera, "declined");
    expect(w.member(vera)).toBe("declined");
  });

  it("is hers when she is already a member: it can't be declined or approved, and she stays approved", () => {
    const vera = w.signUp("vera@lifecycle.test");
    w.decideMember(vera, "approved");
    const again = w.apply("vera@lifecycle.test");

    expect(w.refused(() => w.decide(again, "declined"))).toEqual({ message: DECLINE_THE_MEMBER, status: 409 });
    expect(w.refused(() => w.decide(again, "approved"))).toEqual({ message: ALREADY_A_MEMBER, status: 409 });
    expect(w.member(vera)).toBe("approved");
    // The link is kept through the refusal, so the page shows whose application it is.
    expect(w.application(again)).toMatchObject({ status: "pending", user_id: vera, reviewed_at: null });
  });

  it("an unverified account is given nothing: the application stays unlinked until she confirms her email", () => {
    const una = w.signUp("una@lifecycle.test", { verified: false });
    const application = w.apply("una@lifecycle.test");

    w.decide(application, "approved");
    expect(w.signIn(una)).toEqual(NOTHING);
    expect([w.member(una), w.application(application).user_id]).toEqual(["pending", null]);
    w.verify(una);
    expect([w.member(una), w.application(application).user_id]).toEqual(["approved", una]);
  });
});

describe("at sign-in", () => {
  it("a pending account whose application was approved while unlinked becomes approved", () => {
    const vera = w.signUp("vera@lifecycle.test");
    const application = w.apply("vera@lifecycle.test");
    decidedBefore(application, "approved");
    expect(w.member(vera)).toBe("pending");

    expect(w.signIn(vera)).toEqual({ applications: 1, imported: 0, became: "approved" });
    expect([w.member(vera), w.application(application).user_id]).toEqual(["approved", vera]);
  });

  it("an approved member with an unlinked declined application stays approved", () => {
    const vera = w.signUp("vera@lifecycle.test");
    w.decideMember(vera, "approved");
    const old = w.apply("vera@lifecycle.test");
    decidedBefore(old, "declined");

    expect(w.signIn(vera)).toEqual({ applications: 1, imported: 0, became: null });
    expect([w.member(vera), w.application(old).user_id]).toEqual(["approved", vera]);
  });

  it("a declined member is not approved by a record that turns up later", () => {
    const dana = w.signUp("dana@lifecycle.test");
    w.decideMember(dana, "declined");
    importedBefore("dana@lifecycle.test");
    decidedBefore(w.apply("dana@lifecycle.test"), "approved");

    expect(w.signIn(dana)).toEqual({ applications: 1, imported: 1, became: null });
    expect(w.member(dana)).toBe("declined");
    expect(w.importedOwner("dana@lifecycle.test")).toBe(dana);
  });

  it("a pending account takes a declined application's outcome, and an approved one wins over it", () => {
    const dana = w.signUp("dana@lifecycle.test");
    decidedBefore(w.apply("dana@lifecycle.test"), "declined");
    expect(w.signIn(dana).became).toBe("declined");

    const vera = w.signUp("vera@lifecycle.test");
    decidedBefore(w.apply("vera@lifecycle.test"), "declined");
    decidedBefore(w.apply("vera@lifecycle.test"), "approved");
    expect(w.signIn(vera)).toEqual({ applications: 2, imported: 0, became: "approved" });
  });

  it("a pending application alone links and leaves her pending; signing in again changes nothing", () => {
    const vera = w.signUp("vera@lifecycle.test");
    const application = w.apply("vera@lifecycle.test");

    expect(w.signIn(vera)).toEqual({ applications: 1, imported: 0, became: null });
    expect([w.member(vera), w.application(application).user_id]).toEqual(["pending", vera]);
    expect(w.signIn(vera)).toEqual(NOTHING);
  });

  it("takes nobody else's rows", () => {
    const vera = w.signUp("vera@lifecycle.test");
    const other = w.apply("someone.else@lifecycle.test");
    importedBefore("someone.else@lifecycle.test");

    expect(w.signIn(vera)).toEqual(NOTHING);
    expect([w.application(other).user_id, w.importedOwner("someone.else@lifecycle.test")]).toEqual([null, null]);
  });
});

describe("an import after she signed up", () => {
  it("gives her the record: approved, linked, her blank fields and member-since filled", () => {
    const olga = w.signUp("olga@lifecycle.test");
    expect(w.importMember("olga@lifecycle.test").members.imported).toBe(1);

    expect(w.profile(olga)).toEqual({ status: "approved", business: "Corner Shop", member_since: "2025-01-01T00:00:00.000Z" });
    expect(w.importedOwner("olga@lifecycle.test")).toBe(olga);
    expect(adminImportedMembers(w.admin())).toEqual([]);
  });

  it("keeps what she wrote, and leaves an unverified account alone until she confirms", () => {
    const olga = w.signUp("olga@lifecycle.test");
    w.db.prepare("update profiles set business = 'Her Own Words' where id = ?").run(olga);
    const una = w.signUp("una@lifecycle.test", { verified: false });
    w.importMember("olga@lifecycle.test");
    w.importMember("una@lifecycle.test");

    expect(w.profile(olga)).toMatchObject({ status: "approved", business: "Her Own Words" });
    expect([w.member(una), w.importedOwner("una@lifecycle.test")]).toEqual(["pending", null]);
    w.verify(una);
    expect([w.member(una), w.importedOwner("una@lifecycle.test")]).toEqual(["approved", una]);
  });

  it("a dry run of the import changes nothing", () => {
    const olga = w.signUp("olga@lifecycle.test");
    w.importMember("olga@lifecycle.test", { dryRun: true });
    expect(w.member(olga)).toBe("pending");
    expect(w.db.prepare("select count(*) as n from legacy_members").get()).toEqual({ n: 0 });
  });

  it("her Spotlight answers in the same import are hers too", () => {
    const olga = w.signUp("olga@lifecycle.test");
    importLegacy(w.db, {
      members: [{ member_id: "m-olga", email: "olga@lifecycle.test", full_name: "Old Member", approved_at: "2025-01-01T00:00:00Z" }],
      spotlight: [{ record_id: "s-olga", member_id: "m-olga", full_name: "Old Member", answers: { "What do you do?": "Shop" } }],
    });
    expect(w.db.prepare("select member_id from spotlight_answers where legacy_id = 's-olga'").get()).toEqual({ member_id: olga });
  });
});

describe("two verified accounts whose addresses differ only by case", () => {
  it("neither is given what that address is owed", () => {
    const upper = w.signUp("Kim@lifecycle.test");
    const lower = w.signUp("kim@lifecycle.test");
    const application = w.apply("kim@lifecycle.test");
    decidedBefore(application, "approved");
    importedBefore("kim@lifecycle.test");

    expect([w.signIn(upper), w.signIn(lower)]).toEqual([NOTHING, NOTHING]);
    expect(w.repair({ apply: true })).toMatchObject({ applications: 0, imported: 0, approved: 0 });
    expect([w.member(upper), w.member(lower), w.application(application).user_id, w.importedOwner("kim@lifecycle.test")]).toEqual(["pending", "pending", null, null]);
  });
});

describe("the repair for rows left unlinked before this", () => {
  it("a dry run counts what it would do and writes nothing; applying does it once", () => {
    const vera = w.signUp("vera@lifecycle.test");
    const approved = w.apply("vera@lifecycle.test");
    decidedBefore(approved, "approved");
    const olga = w.signUp("olga@lifecycle.test");
    importedBefore("olga@lifecycle.test");
    const dana = w.signUp("dana@lifecycle.test");
    decidedBefore(w.apply("dana@lifecycle.test"), "declined");
    const pia = w.signUp("pia@lifecycle.test");
    w.apply("pia@lifecycle.test");
    w.signUp("una@lifecycle.test", { verified: false });
    decidedBefore(w.apply("una@lifecycle.test"), "approved");
    w.apply("no.account@lifecycle.test");

    const owed = { accounts: 4, applications: 3, imported: 1, approved: 2, declined: 1 };
    expect(w.repair()).toEqual(owed);
    expect([vera, olga, dana, pia].map(w.member)).toEqual(["pending", "pending", "pending", "pending"]);
    expect([w.application(approved).user_id, w.importedOwner("olga@lifecycle.test")]).toEqual([null, null]);

    expect(w.repair({ apply: true })).toEqual(owed);
    expect([vera, olga, dana, pia].map(w.member)).toEqual(["approved", "approved", "declined", "pending"]);
    expect([w.application(approved).user_id, w.importedOwner("olga@lifecycle.test")]).toEqual([vera, olga]);
    expect(w.repair({ apply: true })).toEqual({ accounts: 0, applications: 0, imported: 0, approved: 0, declined: 0 });
  });
});
