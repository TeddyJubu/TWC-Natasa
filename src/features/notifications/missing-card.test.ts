// The admins' notice of an approved member who chose a paid plan and saved no card, on a real database: when, once, and for whom not.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { logAudit } from "@/server/audit-log";
import { erasePerson } from "@/server/erase-person";
import { reviewApplication } from "@/features/admin/admin.server";
import { submitApplication } from "@/features/applications/applications.server";
import { sampleApplication } from "@/features/applications/fixtures";
import { tellMissingCards } from "./missing-card.server";

const [ADMIN, ROSA] = ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-000000000001"];
const AT = "2026-01-01T00:00:00.000Z";
const DAY = 86_400_000;
let db: DB;
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const alerts = () => db.prepare("select recipient, subject, body from outbox where topic like 'card-missing:%' order by id").all() as { recipient: string; subject: string; body: string }[];
const inDays = (n: number) => new Date(Date.now() + n * DAY);

/** Rosa applied for `plan` and an admin approved her just now, with payments on. */
function approve(plan: "member" | "business") {
  const { id } = submitApplication({ db, actor: { id: ROSA, email: "rosa@x.test" } }, sampleApplication("rosa@x.test", { answers: { plan } }))!;
  reviewApplication({ db, actor: { id: ADMIN, email: "admin@x.test" } }, { id, status: "approved" });
  run("update profiles set full_name = 'Rosa Diaz' where id = ?", ROSA);
  return id!;
}

beforeEach(() => {
  for (const [k, v] of Object.entries({ APP_URL: "https://club.test", ADMIN_ALERT_TO: "club@x.test", NOTIFY_NEW: "on", PAYMENTS_ENABLED: "true" })) vi.stubEnv(k, v);
  db = openDb(":memory:");
  for (const [id, email] of [[ADMIN, "admin@x.test"], [ROSA, "rosa@x.test"]]) {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, ?, ?)`, id!, email!, AT, AT);
    run("insert into account (id, accountId, providerId, userId, createdAt, updatedAt) values (?, ?, 'credential', ?, ?, ?)", `acc-${id}`, id!, id!, AT, AT);
  }
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("an approved member with no card saved", () => {
  it("is told to the admins two days after her approval, once, by email and bell", () => {
    approve("member");
    expect(tellMissingCards(db, inDays(1.9))).toBe(0);
    expect(tellMissingCards(db, inDays(2.1))).toBe(1);
    expect(tellMissingCards(db, inDays(3))).toBe(0);
    expect(alerts()).toMatchObject([{ recipient: "club@x.test", subject: "No card saved yet: Rosa Diaz" }]);
    expect(alerts()[0]!.body).toContain("for the Member plan and hasn't saved a card yet");
    expect(alerts()[0]!.body).not.toContain("rosa@");
    expect(db.prepare("select kind from notifications where user_id = ? and kind = 'admin.card_missing'").all(ADMIN)).toHaveLength(1);
  });

  it("waits afresh from a plan she chose later, and from a draft account's first sign-in", () => {
    approve("member");
    run("update account set createdAt = ? where userId = ?", inDays(5).toISOString(), ROSA);
    expect(tellMissingCards(db, inDays(6))).toBe(0);
    run("delete from account where userId = ?", ROSA);
    expect(tellMissingCards(db, inDays(9))).toBe(0);
    run("insert into account (id, accountId, providerId, userId, createdAt, updatedAt) values ('a2', 'a2', 'google', ?, ?, ?)", ROSA, AT, AT);
    logAudit(db, { actor: null, kind: "billing.plan_chosen", subject: { type: "member", id: ROSA }, detail: {} });
    expect(tellMissingCards(db, inDays(1))).toBe(0);
    expect(tellMissingCards(db, inDays(2.1))).toBe(1);
  });

  it("never for one with a card, a subscription that ended, a tier an admin set, or while payments are off", () => {
    const application = approve("member");
    const later = inDays(3);
    expect(tellMissingCards(db, later, { PAYMENTS_ENABLED: "" })).toBe(0);
    run("update profiles set tier = 'member', tier_source = 'admin' where id = ?", ROSA);
    expect(tellMissingCards(db, later)).toBe(0);
    run("update profiles set tier = 'guest', tier_source = 'payment' where id = ?", ROSA);
    const now = Date.now();
    const customer = Number(run("insert into billing_customers (user_id, stripe_customer_id, created_at) values (?, 'cus_1', ?)", ROSA, now).lastInsertRowid);
    const card = run("insert into billing_setups (application_id, billing_customer_id, checkout_session_id, payment_method_id, plan, saved_at, created_at) values (?, ?, 'cs_1', 'pm_1', 'member_monthly', ?, ?)", application, customer, now, now).lastInsertRowid;
    expect(tellMissingCards(db, later)).toBe(0);
    run("delete from billing_setups where id = ?", Number(card));
    run("insert into subscriptions (user_id, stripe_customer_id, stripe_subscription_id, plan, status, created_at, updated_at) values (?, 'cus_1', 'sub_1', 'member_monthly', 'canceled', ?, ?)", ROSA, now, now);
    expect(tellMissingCards(db, later)).toBe(0);
    run("delete from subscriptions");
    expect(tellMissingCards(db, later)).toBe(1);
  });

  it("goes with her account", () => {
    approve("business");
    tellMissingCards(db, inDays(3));
    expect(alerts()).toHaveLength(1);
    erasePerson(db, { userId: ROSA, email: "rosa@x.test" });
    expect(alerts()).toEqual([]);
    expect(db.prepare("select 1 from notifications where kind = 'admin.card_missing'").all()).toEqual([]);
  });
});
