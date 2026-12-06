// Removing an imported record nobody has claimed (audit A-28, task M-9b), through the lifecycle world's real moves.
import { beforeEach, describe, expect, it } from "vitest";
import { world } from "@/features/members/lifecycle/world";
import { IMPORT_CLAIMED, removeImportedMember } from "./remove-import.server";

let w: ReturnType<typeof world>;
beforeEach(() => { w = world(); });

const EMAIL = "nell@lifecycle.test";
const ID = `m-${EMAIL}`;
const count = (sql: string, ...args: string[]) => (w.db.prepare(sql).get(...args) as { n: number }).n;
const log = () => w.db.prepare("select actor_id, kind, subject_type, subject_id, detail from audit_log").all().map((r) => ({ ...r }));
const remove = (id = ID, confirm: unknown = true) => removeImportedMember(w.admin(), { id, confirm });

describe("removing an imported record", () => {
  it("removes it and its imported Spotlight answers, writes one log row, and a later sign-up with its address is not approved by it", () => {
    w.importMember(EMAIL);
    w.db.prepare(`insert into spotlight_answers (legacy_id, legacy_member_id, full_name, answers) values ('sa-1', ?, 'Nell', '{}')`).run(ID);
    const admin = w.db.prepare(`select id from "user" where email = 'admin@lifecycle.test'`).get() as { id: string };

    remove();
    expect([count("select count(*) as n from legacy_members"), count("select count(*) as n from spotlight_answers")]).toEqual([0, 0]);
    expect(log()).toEqual([{ actor_id: admin.id, kind: "import.removed", subject_type: "legacy_member", subject_id: ID, detail: JSON.stringify({ spotlight_answers: 1 }) }]);

    const nell = w.signUp(EMAIL);
    expect(w.member(nell)).toBe("pending");
  });

  it("is refused without the confirmation, for a record she has claimed or is about to, and for one that isn't there", () => {
    w.importMember(EMAIL);
    expect(() => remove(ID, "yes")).toThrow(expect.objectContaining({ status: 400 }));
    const nell = w.signUp(EMAIL, { verified: false });
    expect(() => remove()).toThrow(expect.objectContaining({ message: IMPORT_CLAIMED, status: 409 }));
    w.verify(nell);
    expect(w.member(nell)).toBe("approved");
    expect(() => remove()).toThrow(expect.objectContaining({ message: IMPORT_CLAIMED, status: 409 }));
    expect(() => remove("m-nobody")).toThrow(expect.objectContaining({ status: 404 }));
    expect([count("select count(*) as n from legacy_members"), log()]).toEqual([1, []]);
  });

  it("is an admin's command only", () => {
    w.importMember(EMAIL);
    const member = w.signUp("m@lifecycle.test");
    expect(() => removeImportedMember({ db: w.db, actor: { id: member, email: "m@lifecycle.test" } }, { id: ID, confirm: true }))
      .toThrow(expect.objectContaining({ status: 403 }));
    expect(count("select count(*) as n from legacy_members")).toBe(1);
  });
});
