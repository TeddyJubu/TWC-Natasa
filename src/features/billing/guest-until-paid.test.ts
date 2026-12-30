// Approved before she had an account, she starts as a Guest until she pays (owner's decision, 2026-12-30): through real
// sign-ins, and never for a member from before it, an admin, or a tier an admin chose.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";

const sent = vi.hoisted(() => [] as { text: string }[]);
vi.mock("@/server/email", async (orig) => ({
  ...(await orig<object>()),
  sendEmail: async (mail: { text: string }) => (sent.push(mail), { sent: true }),
}));

import { createAuth } from "@/server/auth.server";
import { createDraftAccounts } from "@/features/members/draft-accounts";
import { choosePlan } from "./account.server";
import { GUESTS_FROM, guestUntilPaid } from "./guest-until-paid.server";

const APP = "https://club.test";
const PASSWORD = "correct horse";
let db: DB;
let auth: ReturnType<typeof createAuth>;
let ip = 0;
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const idOf = (email: string) => (db.prepare(`select id from "user" where email = ?`).get(email) as { id: string }).id;
const tier = (id: string) => ({ ...(db.prepare("select status, tier, tier_source from profiles where id = ?").get(id) as object) });
const post = (path: string, body: object) => auth.handler(new Request(`${APP}/api/auth/${path}`, {
  method: "POST", headers: { "Content-Type": "application/json", Origin: APP, "cf-connecting-ip": `203.0.113.${ip}` }, body: JSON.stringify(body),
}));
const apply = (email: string, answers: object = {}) =>
  run("insert into applications (email, full_name, neighborhood, answers, status) values (?, 'Rosa Diaz', '', ?, 'approved')", email, JSON.stringify(answers));
/** An account already approved, on the default tier, made on `at`. */
function member(id: string, at: string) {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'M', ?, 1, ?, ?)`, id, `${id}@x.test`, at, at);
  run("update profiles set status = 'approved' where id = ?", id);
  run("insert into applications (email, full_name, neighborhood, answers, status, user_id) values (?, 'M', '', '{}', 'approved', ?)", `${id}@x.test`, id);
}
async function acceptDraft(email: string) {
  createDraftAccounts(db);
  await post("request-password-reset", { email, redirectTo: "/reset-password" });
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  const token = new URL(sent[0].text.match(/https?:\/\/\S+/)![0]).pathname.split("/").pop()!;
  expect((await post("reset-password", { newPassword: PASSWORD, token })).status).toBe(200);
}
const MEMBER = { status: "approved", tier: "member", tier_source: "admin" };
const GUEST = { status: "approved", tier: "guest", tier_source: "payment" };
const LATER = `${GUESTS_FROM}T12:00:00.000Z`;

beforeEach(() => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("PAYMENTS_ENABLED", "true");
  db = openDb(":memory:");
  auth = createAuth(db);
  sent.length = 0;
  ip++;
});
afterEach(() => vi.unstubAllEnvs());

describe("approved before her account", () => {
  it("a draft she accepts is a Guest, though her application names no plan, and she can choose one", async () => {
    apply("rosa@x.test");
    await acceptDraft("rosa@x.test");
    const id = idOf("rosa@x.test");
    expect(tier(id)).toEqual(GUEST);
    expect((await post("sign-in/email", { email: "rosa@x.test", password: PASSWORD })).status).toBe(200);
    expect(tier(id)).toEqual(GUEST);
    expect(choosePlan({ db, actor: { id, email: "rosa@x.test" } }, { plan: "member" }).url).toMatch(/^\/join/);
  });

  it("so is an application approved after the drafts were made, once she signs up", async () => {
    apply("lena@x.test", { plan: "business" });
    await auth.api.signUpEmail({ body: { email: "lena@x.test", password: PASSWORD, name: "Lena" } });
    run(`update "user" set emailVerified = 1, createdAt = ? where email = 'lena@x.test'`, LATER);
    expect(tier(idOf("lena@x.test"))).toEqual(MEMBER); // the trigger alone
    expect((await post("sign-in/email", { email: "lena@x.test", password: PASSWORD })).status).toBe(200);
    expect(tier(idOf("lena@x.test"))).toEqual(GUEST);
  });

  it("nothing changes while payments are off", async () => {
    vi.stubEnv("PAYMENTS_ENABLED", "false");
    apply("rosa@x.test");
    await acceptDraft("rosa@x.test");
    expect(tier(idOf("rosa@x.test"))).toEqual(MEMBER);
  });
});

describe("who keeps the tier she has", () => {
  it("a member from before it, but not one made from that day", () => {
    member("before", "2026-12-29T23:59:59.000Z");
    member("after", LATER);
    expect([guestUntilPaid(db, "before"), guestUntilPaid(db, "after")]).toEqual([false, true]);
    expect([tier("before"), tier("after")]).toEqual([MEMBER, GUEST]);
    // Said once on Activity, however often she signs in.
    expect(guestUntilPaid(db, "after")).toBe(false);
    expect(db.prepare("select subject_id from audit_log where kind = 'billing.guest_until_paid'").all().map((r) => r.subject_id)).toEqual(["after"]);
  });

  it("an imported member with no application: she would have no plan to choose", () => {
    member("imported", LATER);
    run("delete from applications where user_id = 'imported'");
    expect(guestUntilPaid(db, "imported")).toBe(false);
  });

  it("an admin, a tier an admin chose, a subscriber, and someone still waiting", () => {
    for (const id of ["boss", "chosen", "sourced", "business", "paying", "waiting"]) member(id, LATER);
    run("insert into user_roles (user_id, role) values ('boss', 'admin')");
    run(`insert into audit_log (kind, subject_type, subject_id, detail) values ('member.tier', 'member', 'chosen', '{"from_tier":"guest","tier":"member"}')`);
    run(`insert into audit_log (kind, subject_type, subject_id, detail) values ('member.tier-source', 'member', 'sourced', '{"from":"payment","to":"admin"}')`);
    run("update profiles set tier = 'business' where id = 'business'");
    run("insert into subscriptions (user_id, stripe_customer_id, plan, status, claimed_at, created_at, updated_at) values ('paying', 'cus_1', 'member_yearly', 'starting', 0, 0, 0)");
    run("update profiles set status = 'pending' where id = 'waiting'");
    for (const id of ["boss", "chosen", "sourced", "business", "paying", "waiting"]) expect(guestUntilPaid(db, id), id).toBe(false);
  });
});
