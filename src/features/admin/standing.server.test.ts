// The admin side of a member's billing standing (payments design B7, SYE-63): admin only, checked against plans.ts,
// each change one audit_log row in the same transaction, and no Stripe call.
import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "@/server/db";
import { COHORT_SEATS, REGISTERED_BY } from "@/features/billing/plans";
import { adminRegistered2026, adminStandings, setFoundingCohort, setNonprofitVerified, setTierSource } from "./standing.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ROSA = "00000000-0000-4000-8000-000000000001";
const LATE = "00000000-0000-4000-8000-000000000002";
const BEFORE = "2026-06-01T12:00:00.000Z";
const AFTER = "2027-02-01T12:00:00.000Z";
let db: DB;
const as = (id: string) => ({ db, actor: { id, email: `${id}@x.test` } });
const user = (id: string, at: string, name = "N", status = "approved") => {
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`).run(id, name, `${id}@x.test`, at, at);
  db.prepare("update profiles set status = ?, full_name = ? where id = ?").run(status, name, id);
};
const audit = () => db.prepare("select actor_id, kind, subject_id, detail from audit_log where kind like 'member.%' order by id").all();
const refused = (fn: () => unknown, status: number) => expect(fn).toThrow(expect.objectContaining({ status }));

beforeEach(() => {
  db = openDb(":memory:");
  user(ADMIN, BEFORE, "Admin");
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  user(ROSA, BEFORE, "Rosa Diaz");
  user(LATE, AFTER, "Lena Late");
});

describe("billing standing (B7, admin parts)", () => {
  it("is admin only, reads and writes alike", () => {
    for (const call of [
      () => adminStandings(as(ROSA)), () => adminRegistered2026(as(ROSA)),
      () => setNonprofitVerified(as(ROSA), { id: ROSA, verified: true }),
      () => setFoundingCohort(as(ROSA), { id: ROSA, cohort: "nb50" }),
      () => setTierSource(as(ROSA), { id: ROSA, source: "payment" }),
    ]) refused(call, 403);
    expect(audit()).toEqual([]);
  });

  it("verifies and clears nonprofit status with the server's date, logged both ways", () => {
    const at = Date.parse("2026-12-07T15:00:00Z");
    expect(setNonprofitVerified(as(ADMIN), { id: ROSA, verified: true }, at).nonprofitVerifiedAt).toBe("2026-12-07T15:00:00.000Z");
    expect(setNonprofitVerified(as(ADMIN), { id: ROSA, verified: true }, at + 1).nonprofitVerifiedAt).toBe("2026-12-07T15:00:00.000Z");
    expect(setNonprofitVerified(as(ADMIN), { id: ROSA, verified: false }).nonprofitVerifiedAt).toBeNull();
    expect(audit()).toEqual([
      { actor_id: ADMIN, kind: "member.nonprofit-verified", subject_id: ROSA, detail: "{}" },
      { actor_id: ADMIN, kind: "member.nonprofit-unverified", subject_id: ROSA, detail: "{}" },
    ]);
    refused(() => setNonprofitVerified(as(ADMIN), { id: ROSA, verified: "yes" }), 400);
    refused(() => setNonprofitVerified(as(ADMIN), { id: "nobody", verified: true }), 404);
  });

  it("sets and clears a cohort from plans.ts only, logged with from and to", () => {
    expect(setFoundingCohort(as(ADMIN), { id: ROSA, cohort: "wq12" }).cohort).toBe("wq12");
    expect(setFoundingCohort(as(ADMIN), { id: ROSA, cohort: null }).cohort).toBeNull();
    refused(() => setFoundingCohort(as(ADMIN), { id: ROSA, cohort: "vip" }), 400);
    expect(audit()).toEqual([
      { actor_id: ADMIN, kind: "member.cohort", subject_id: ROSA, detail: JSON.stringify({ from: null, to: "wq12" }) },
      { actor_id: ADMIN, kind: "member.cohort", subject_id: ROSA, detail: JSON.stringify({ from: "wq12", to: null }) },
    ]);
  });

  it("refuses a founding cohort with every seat taken", () => {
    const n = COHORT_SEATS.wq12;
    for (let i = 0; i < n; i++) {
      const id = `00000000-0000-4000-8000-1000000000${String(i).padStart(2, "0")}`;
      user(id, BEFORE);
      setFoundingCohort(as(ADMIN), { id, cohort: "wq12" });
    }
    refused(() => setFoundingCohort(as(ADMIN), { id: ROSA, cohort: "wq12" }), 409);
    expect(db.prepare("select founding_cohort from profiles where id = ?").get(ROSA)).toEqual({ founding_cohort: null });
  });

  it("registered_2026 only for someone with an account or application from before the cutoff", () => {
    refused(() => setFoundingCohort(as(ADMIN), { id: LATE, cohort: "registered_2026" }), 409);
    db.prepare("insert into applications (full_name, email, neighborhood, answers, created_at) values ('Lena Late', ?, 'Astoria', '{}', ?)").run(`${LATE}@x.test`, BEFORE);
    expect(setFoundingCohort(as(ADMIN), { id: LATE, cohort: "registered_2026" }).registeredBy2026).toEqual({ account: null, application: BEFORE });
  });

  it("lists approved members who registered before 1 January 2027, with the dates that put them there", () => {
    expect(new Date(REGISTERED_BY).toISOString()).toBe("2027-01-01T05:00:00.000Z");
    user("00000000-0000-4000-8000-000000000003", BEFORE, "Pia Pending", "pending");
    expect(adminRegistered2026(as(ADMIN)).map((r) => [r.name, r.account, r.application, r.cohort])).toEqual([
      ["Admin", BEFORE, null, null], ["Rosa Diaz", BEFORE, null, null],
    ]);
  });

  it("hands her tier back to payment and takes it again, logged both ways", () => {
    expect(adminStandings(as(ADMIN))[ROSA]!.tierSource).toBe("admin");
    expect(setTierSource(as(ADMIN), { id: ROSA, source: "payment" }).tierSource).toBe("payment");
    expect(setTierSource(as(ADMIN), { id: ROSA, source: "admin" }).tierSource).toBe("admin");
    refused(() => setTierSource(as(ADMIN), { id: ROSA, source: "stripe" }), 400);
    expect(audit()).toEqual([
      { actor_id: ADMIN, kind: "member.tier-source", subject_id: ROSA, detail: JSON.stringify({ from: "admin", to: "payment" }) },
      { actor_id: ADMIN, kind: "member.tier-source", subject_id: ROSA, detail: JSON.stringify({ from: "payment", to: "admin" }) },
    ]);
  });
});
