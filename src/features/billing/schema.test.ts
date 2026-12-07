// The billing tables' integrity (migration 0044_billing, slice B1): one live subscription per member is the database's
// rule, so two starts racing can't both claim; a deleted account leaves rows that name no one.
import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "@/server/db";

const ROSA = "00000000-0000-4000-8000-000000000001";
const AT = "2026-01-01T00:00:00.000Z";
let db: DB;
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);

function subscription(status: string, sub: string | null = null, user: string | null = ROSA) {
  return run(`insert into subscriptions (user_id, stripe_subscription_id, stripe_customer_id, plan, status, claimed_at, created_at, updated_at)
    values (?, ?, 'cus_1', 'member_yearly', ?, ?, 0, 0)`, user, sub, status, status === "starting" ? 0 : null);
}

beforeEach(() => {
  db = openDb(":memory:");
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', 'rosa@x.test', 1, ?, ?)`, ROSA, AT, AT);
});

describe("billing tables", () => {
  it("give a member at most one live subscription, the start's claim included", () => {
    subscription("starting");
    expect(() => subscription("starting")).toThrow(/UNIQUE/);
    expect(() => subscription("active", "sub_2")).toThrow(/UNIQUE/);
    run("update subscriptions set status = 'start_failed', claimed_at = null");
    subscription("active", "sub_3");
    subscription("canceled", "sub_4");
    expect(() => subscription("past_due", "sub_5")).toThrow(/UNIQUE/);
  });

  it("refuse a subscription from Stripe with no Stripe id, a claim without its lease, and a plan that isn't one", () => {
    expect(() => subscription("active")).toThrow(/CHECK/);
    expect(() => run(`insert into subscriptions (user_id, stripe_customer_id, plan, status, created_at, updated_at) values (?, 'cus_1', 'member_yearly', 'starting', 0, 0)`, ROSA)).toThrow(/CHECK/);
    expect(() => run(`insert into subscriptions (stripe_subscription_id, stripe_customer_id, plan, status, created_at, updated_at) values ('sub_1', 'cus_1', 'gold', 'active', 0, 0)`)).toThrow(/CHECK/);
  });

  it("keep a job's error to a fixed code and its payload to a JSON object", () => {
    const job = (payload: string, error: string | null) => run(`insert into billing_jobs (kind, payload, idempotency_key, status, next_at, last_error, created_at, updated_at)
      values ('sync_subscription', ?, ?, 'queued', 0, ?, 0, 0)`, payload, `k-${Math.random()}`, error);
    job('{"subscription":"sub_1"}', "unavailable");
    expect(() => job("[]", null)).toThrow(/CHECK/);
    expect(() => job("{}", "No such customer: cus_1")).toThrow(/CHECK/);
  });

  it("leave a deleted member's subscriptions and customer as rows that name no one", () => {
    run("insert into billing_customers (user_id, stripe_customer_id, created_at) values (?, 'cus_1', 0)", ROSA);
    subscription("active", "sub_1");
    subscription("canceled", "sub_0");
    run(`delete from "user" where id = ?`, ROSA);
    expect(db.prepare("select count(*) as n from subscriptions where user_id is null").get()).toEqual({ n: 2 });
    expect(db.prepare("select user_id from billing_customers").get()).toEqual({ user_id: null });
    expect(db.prepare("pragma foreign_key_check").all()).toEqual([]);
  });

  it("tie a saved card to its application and pair it with its saved time, and refuse a bare Stripe id", () => {
    const application = (db.prepare("insert into applications (email, full_name) values ('rosa@x.test', 'N') returning id").get() as { id: string }).id;
    const customer = Number(run("insert into billing_customers (application_id, stripe_customer_id, created_at) values (?, 'cus_1', 0)", application).lastInsertRowid);
    const setup = (app: string | null, pm: string | null, saved: number | null, session = `cs_${Math.random()}`) =>
      run("insert into billing_setups (application_id, billing_customer_id, checkout_session_id, payment_method_id, plan, saved_at, created_at) values (?, ?, ?, ?, 'member_yearly', ?, 0)", app, customer, session, pm, saved);
    setup(application, "pm_1", 5);
    setup(application, null, null);
    expect(() => setup(null, null, null)).toThrow(/NOT NULL/);
    expect(() => setup(application, "pm_1", null)).toThrow(/CHECK/);
    expect(() => setup(application, null, 5)).toThrow(/CHECK/);
    expect(() => setup(application, "pm_", 5)).toThrow(/CHECK/);
    expect(() => setup(application, null, null, "cs_")).toThrow(/CHECK/);
    expect(() => run("insert into billing_customers (stripe_customer_id, created_at) values ('cus_', 0)")).toThrow(/CHECK/);
    run("delete from applications where id = ?", application);
    expect(db.prepare("select count(*) as n from billing_setups").get()).toEqual({ n: 0 });
  });

  it("store each Stripe event once by its id", () => {
    const event = (id: string) => run("insert into billing_events (stripe_event_id, type, received_at) values (?, 'invoice.paid', 0)", id);
    event("evt_1");
    expect(() => event("evt_1")).toThrow(/UNIQUE|PRIMARY/);
    expect(() => event("evt_")).toThrow(/CHECK/);
    expect(() => run("insert into billing_events (stripe_event_id, type, received_at) values ('evt_2', '', 0)")).toThrow(/CHECK/);
  });

  it("send one renewal reminder per subscription and period end", () => {
    subscription("active", "sub_1");
    const remind = () => run("insert into billing_reminders (subscription_id, period_end, sent_at) values (1, 100, 0) on conflict do nothing").changes;
    expect(remind()).toBe(1);
    expect(remind()).toBe(0);
  });

  it("add the server-set fields to the member, paid standing off by default", () => {
    const row = db.prepare("select tier_source, founding_cohort, nonprofit_verified_at, first_year_used_at from profiles where id = ?").get(ROSA);
    expect(row).toEqual({ tier_source: "admin", founding_cohort: null, nonprofit_verified_at: null, first_year_used_at: null });
    expect(() => run("update profiles set founding_cohort = 'everyone' where id = ?", ROSA)).toThrow(/CHECK/);
  });
});
