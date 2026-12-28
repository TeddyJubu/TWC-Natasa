// The admin side of a member's billing standing (payments design B7, SYE-63): admin only, checked against plans.ts,
// each change one audit_log row in the same transaction, and no Stripe call.
import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "@/server/db";
import { COHORT_SEATS, REGISTERED_BY } from "@/features/billing/plans";
import { adminRegistered2026, adminStandings, boughtBy, setFoundingCohort, setNonprofitVerified, setTierSource } from "./standing.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ROSA = "00000000-0000-4000-8000-000000000001";
const LATE = "00000000-0000-4000-8000-000000000002";
const BEFORE = "2026-06-01T12:00:00.000Z";
const AFTER = "2027-02-01T12:00:00.000Z";
let db: DB;
const as = (id: string) => ({ db, actor: { id, email: `${id}@x.test` } });
const user = (id: string, at: string, name = "N", status = "approved", verified = 1, email = `${id}@x.test`) => {
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, ?, ?, ?)`).run(id, name, email, verified, at, at);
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

  it("names the tickets and the headshot still ahead that she has paid for", () => {
    const now = Date.parse("2026-12-07T15:00:00Z");
    const pay = (id: string, over: Record<string, string | number | null> = {}) => {
      const row = { id: id.padEnd(16, "0"), event_uid: "panel", user_id: ROSA, email: null, kind: "member", cents: 3000, status: "seated", refund_reason: null, refunded_cents: 0, purpose: "ticket", created_at: now, expires_at: now, ...over };
      db.prepare(`insert into event_tickets (${Object.keys(row).join(", ")}) values (${Object.keys(row).map(() => "?").join(", ")})`).run(...Object.values(row));
      return row.id;
    };
    expect(boughtBy(db, ROSA, now)).toBeUndefined();
    pay("t1", { refunded_cents: 1000 });
    pay("t2", { user_id: null, email: `${ROSA}@x.test`, status: "refund_failed", refund_reason: "dashboard" });
    pay("t3", { status: "refunded" });
    pay("t4", { user_id: LATE });
    const headshot = pay("h1", { purpose: "headshot", cents: 2000 });
    db.prepare("insert into headshot_bookings (id, user_id, preferred_date, preferred_time, payment_id) values ('b', ?, '2026-12-20', 'Morning', ?)").run(ROSA, headshot);
    expect(boughtBy(db, ROSA, now)).toEqual({ tickets: 2, ticketCents: 5000, headshotCents: 2000 });
    expect(adminStandings(as(ADMIN))[ROSA]!.bought).toBeDefined();
    db.prepare("update headshot_bookings set preferred_date = '2026-12-01'").run();
    expect(boughtBy(db, ROSA, now)).toEqual({ tickets: 2, ticketCents: 5000, headshotCents: 0 });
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

  it("refuses a change made on a page that shows a cohort she is no longer in", () => {
    setFoundingCohort(as(ADMIN), { id: ROSA, cohort: "nb50", was: null });
    refused(() => setFoundingCohort(as(ADMIN), { id: ROSA, cohort: "registered_2026", was: null }), 409);
    refused(() => setFoundingCohort(as(ADMIN), { id: ROSA, cohort: null, was: "wq12" }), 409);
    expect(adminStandings(as(ADMIN))[ROSA]!.cohort).toBe("nb50");
    expect(audit()).toHaveLength(1);
    expect(setFoundingCohort(as(ADMIN), { id: ROSA, cohort: "wq12", was: "nb50" }).cohort).toBe("wq12");
  });

  it.each(["nb50", "wq12"] as const)("refuses %s once every seat is taken", (cohort) => {
    for (let i = 0; i < COHORT_SEATS[cohort]; i++) {
      const id = `00000000-0000-4000-8000-1000000000${String(i).padStart(2, "0")}`;
      user(id, BEFORE);
      setFoundingCohort(as(ADMIN), { id, cohort });
    }
    refused(() => setFoundingCohort(as(ADMIN), { id: ROSA, cohort }), 409);
    expect(db.prepare("select founding_cohort from profiles where id = ?").get(ROSA)).toEqual({ founding_cohort: null });
  });

  it("changes nothing on an account not yet confirmed, which the 30-day purge may remove", () => {
    const pia = "00000000-0000-4000-8000-000000000004";
    user(pia, BEFORE, "Pia", "pending", 0);
    refused(() => setFoundingCohort(as(ADMIN), { id: pia, cohort: "registered_2026" }), 409);
    refused(() => setNonprofitVerified(as(ADMIN), { id: pia, verified: true }), 409);
    refused(() => setTierSource(as(ADMIN), { id: pia, source: "payment" }), 409);
    expect(db.prepare("select tier_source, founding_cohort, nonprofit_verified_at, tier from profiles where id = ?").get(pia))
      .toEqual({ tier_source: "admin", founding_cohort: null, nonprofit_verified_at: null, tier: "member" });
    expect(adminStandings(as(ADMIN))[pia]).toMatchObject({ confirmed: false });
    expect(audit()).toEqual([]);
  });

  it("registered_2026 only for someone with an account or application from before the cutoff", () => {
    refused(() => setFoundingCohort(as(ADMIN), { id: LATE, cohort: "registered_2026" }), 409);
    db.prepare("insert into applications (full_name, email, neighborhood, answers, created_at) values ('Lena Late', ?, 'Astoria', '{}', ?)").run(`${LATE}@x.test`, BEFORE);
    expect(setFoundingCohort(as(ADMIN), { id: LATE, cohort: "registered_2026" }).registeredBy2026).toEqual({ account: null, application: BEFORE });
  });

  it("counts an application only when it is hers: linked to her, or unlinked with her address and no other account for it", () => {
    const app = (email: string, userId: string | null = null) =>
      db.prepare("insert into applications (full_name, email, neighborhood, answers, created_at, user_id) values ('A', ?, 'Astoria', '{}', ?, ?)").run(email, BEFORE, userId);
    const other = "00000000-0000-4000-8000-000000000005";
    user(other, BEFORE);
    app(`${LATE}@x.test`, other);
    refused(() => setFoundingCohort(as(ADMIN), { id: LATE, cohort: "registered_2026" }), 409);
    const twin = "00000000-0000-4000-8000-000000000006";
    user(twin, AFTER, "Twin", "approved", 1, `${LATE.toUpperCase()}@X.TEST`);
    app(`${LATE}@x.test`);
    refused(() => setFoundingCohort(as(ADMIN), { id: LATE, cohort: "registered_2026" }), 409);
    expect(adminRegistered2026(as(ADMIN)).map((r) => r.name)).not.toContain("Lena Late");
  });

  it("lists approved members who registered before 1 January 2027, with the dates that put them there", () => {
    expect(new Date(REGISTERED_BY).toISOString()).toBe("2027-01-01T05:00:00.000Z");
    user("00000000-0000-4000-8000-000000000003", BEFORE, "Pia Pending", "pending");
    db.prepare("insert into applications (full_name, email, neighborhood, answers, created_at) values ('Lena Late', ?, 'Astoria', '{}', ?)").run(`${LATE}@x.test`, BEFORE);
    expect(adminRegistered2026(as(ADMIN)).map((r) => [r.name, r.account, r.application, r.cohort])).toEqual([
      ["Admin", BEFORE, null, null], ["Lena Late", null, BEFORE, null], ["Rosa Diaz", BEFORE, null, null],
    ]);
  });

  it("handing back with no live subscription makes her a guest; with one, queues its sync and leaves the tier to it", () => {
    db.prepare("update profiles set tier = 'business' where id = ?").run(ROSA);
    expect(setTierSource(as(ADMIN), { id: ROSA, source: "payment" }).tierSource).toBe("payment");
    expect(db.prepare("select tier from profiles where id = ?").get(ROSA)).toEqual({ tier: "guest" });
    expect(audit().at(-1)).toMatchObject({ detail: JSON.stringify({ from: "admin", to: "payment", from_tier: "business", tier: "guest" }) });
    setTierSource(as(ADMIN), { id: ROSA, source: "admin" });
    db.prepare("update profiles set tier = 'business' where id = ?").run(ROSA);
    db.prepare("insert into subscriptions (user_id, stripe_subscription_id, stripe_customer_id, plan, status, created_at, updated_at) values (?, 'sub_1', 'cus_1', 'business_yearly', 'active', 1, 1)").run(ROSA);
    setTierSource(as(ADMIN), { id: ROSA, source: "payment" });
    expect(db.prepare("select tier from profiles where id = ?").get(ROSA)).toEqual({ tier: "business" });
    expect(db.prepare("select kind, user_id, payload from billing_jobs").all()).toEqual([{ kind: "sync_subscription", user_id: ROSA, payload: JSON.stringify({ subscription: "sub_1" }) }]);
    expect(adminStandings(as(ADMIN))[ROSA]).toMatchObject({ tierSource: "payment", syncPending: true });
    // A webhook's sync carries no member, only her subscription: it counts as hers too.
    db.prepare("update billing_jobs set user_id = null").run();
    expect(adminStandings(as(ADMIN))[ROSA]).toMatchObject({ syncPending: true });
    db.prepare("update billing_jobs set status = 'done'").run();
    expect(adminStandings(as(ADMIN))[ROSA]).toMatchObject({ syncPending: false });
  });

  it("hands her tier back to payment and takes it again, logged both ways", () => {
    expect(adminStandings(as(ADMIN))[ROSA]!.tierSource).toBe("admin");
    expect(setTierSource(as(ADMIN), { id: ROSA, source: "payment" }).tierSource).toBe("payment");
    expect(setTierSource(as(ADMIN), { id: ROSA, source: "admin" }).tierSource).toBe("admin");
    refused(() => setTierSource(as(ADMIN), { id: ROSA, source: "stripe" }), 400);
    expect(audit()).toEqual([
      { actor_id: ADMIN, kind: "member.tier-source", subject_id: ROSA, detail: JSON.stringify({ from: "admin", to: "payment", from_tier: "member", tier: "guest" }) },
      { actor_id: ADMIN, kind: "member.tier-source", subject_id: ROSA, detail: JSON.stringify({ from: "payment", to: "admin" }) },
    ]);
  });
});
