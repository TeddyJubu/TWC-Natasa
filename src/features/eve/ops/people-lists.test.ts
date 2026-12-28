// Eve's lists of people: filtered by the server before paging, in compact rows that name every field they carry.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { AREAS } from "@/features/applications/schema";
import { EVE_OPERATIONS } from "../catalog.server";
import { shapeRead } from "../eve.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ROSA = "00000000-0000-4000-8000-00000000000c";
const PIA = "00000000-0000-4000-8000-00000000000d";
const ZOE = "00000000-0000-4000-8000-00000000000e";
const NOW = "2026-12-20T15:00:00.000Z";

let db: DB;
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const ctx = (): Ctx => ({ db, actor: { id: ADMIN, email: "admin@x.test" } });
const read = (operation: string, input: unknown = {}) => EVE_OPERATIONS[operation]!.run(ctx(), input) as Record<string, unknown>[];
const ids = (operation: string, input: unknown) => read(operation, input).map((r) => r.id).sort();
const refused = (operation: string, input: unknown, words: string | RegExp) => expect(() => read(operation, input)).toThrow(words);
const application = (id: string, user: string | null, name: string, hood: string, answers: object, status = "pending", at = NOW) =>
  run("insert into applications (id, user_id, email, full_name, neighborhood, answers, status, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)", id, user, `${id}@x.test`, name, hood, JSON.stringify(answers), status, at);

beforeEach(() => {
  vi.stubEnv("PAYMENTS_ENABLED", "true");
  db = openDb(":memory:");
  for (const [id, email] of [[ADMIN, "admin@x.test"], [ROSA, "rosa@x.test"], [PIA, "pia@x.test"], [ZOE, "zoe@x.test"]] as const) {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`, id, email, NOW, NOW);
  }
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  run("update profiles set full_name = 'Ada Admin' where id = ?", ADMIN);
  run("update profiles set full_name = 'Rosa Member', status = 'approved', tier = 'business', tier_source = 'payment', neighborhood = 'Greenpoint', directory_visible = 1, avatar_path = id || '/avatar-1.png', bio = 'I bake.' where id = ?", ROSA);
  run("update profiles set founding = 0 where id = ?", ROSA); // the badge of 2026 (0085) would follow today's date
  run("update profiles set full_name = 'Pia Pending', neighborhood = null where id = ?", PIA);
  run("update profiles set full_name = 'Zoe Former', status = 'declined', neighborhood = 'Astoria' where id = ?", ZOE);
  application("a-rosa", ROSA, "Rosa Member", "Greenpoint", { plan: "business", role: "Baker", business: "Crumb", story: "I bake at night." }, "approved");
  application("a-pia", PIA, "Pia Applicant", "Other", { plan: "member", area: AREAS.find((a) => a.id === "queens")!.name });
  application("a-none", null, "Nell None", "", {});
  application("a-closed", null, "Nell Again", "", {});
  run("update applications set closed_as = 'duplicate', closed_at = ?, closed_by = ? where id = 'a-closed'", NOW, ADMIN);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("list_applications", () => {
  it("filters by status, plan, neighborhood and constellation, as the Applications page does", () => {
    expect(ids("list_applications", {})).toHaveLength(4);
    expect(ids("list_applications", { status: "pending" })).toEqual(["a-none", "a-pia"]);
    expect(ids("list_applications", { status: "closed" })).toEqual(["a-closed"]);
    expect(ids("list_applications", { plan: "business" })).toEqual(["a-rosa"]);
    expect(ids("list_applications", { plan: "none", status: "pending" })).toEqual(["a-none"]);
    expect(ids("list_applications", { neighborhood: "greenpoint" })).toEqual(["a-rosa"]);
    expect(ids("list_applications", { neighborhood: "none" })).toEqual(["a-closed", "a-none"]);
    // The area she applied through decides, as on the page.
    expect(ids("list_applications", { constellation: "wq" })).toEqual(["a-pia"]);
    expect(ids("list_applications", { constellation: "North Brooklyn" })).toEqual(["a-rosa"]);
    expect(ids("list_applications", { constellation: "none" })).toEqual(["a-closed", "a-none"]);
  });

  it("gives compact rows, and get_application the whole of one", () => {
    const [row] = read("list_applications", { plan: "business" });
    expect(row).toEqual({
      id: "a-rosa", user_id: ROSA, full_name: "Rosa Member", email: "a-rosa@x.test", status: "approved", closed_as_duplicate: false, possible_duplicate: null,
      plan: "business", neighborhood: "Greenpoint", constellation: "North Brooklyn", business: "Crumb", role: "Baker", card: "none", has_photo: false, created_at: NOW, reviewed_at: null,
    });
    const whole = read("get_application", { id: "a-rosa" }) as unknown as Record<string, unknown>;
    expect(whole).toMatchObject({ ...row, answers: { story: "I bake at night.", plan: "business" }, reviewed_by: null, closed_at: null });
    refused("get_application", { id: "nope" }, "That application wasn’t found.");
    refused("get_application", {}, /application/);
  });

  it("filters before it pages", () => {
    for (let n = 0; n < 40; n++) application(`b-${n}`, null, `Bulk ${n}`, "", { plan: "member" });
    const shaped = shapeRead(EVE_OPERATIONS.list_applications!.run(ctx(), { plan: "business" })) as { total: number; items: { id: string }[] };
    expect(shaped).toMatchObject({ total: 1, offset: 0, items: [{ id: "a-rosa" }] });
  });

  it("refuses a filter it doesn't have, or a value that is none of its choices, never answering with the whole list", () => {
    refused("list_applications", { state: "pending" }, "This list has no “state” filter. It takes: status, plan, neighborhood, constellation.");
    refused("list_applications", { status: "waiting" }, "“status” is one of: pending, approved, declined, duplicate, closed.");
    refused("list_members", { constellation: "Staten Island" }, "“constellation” is one of:");
    refused("list_members", { listed: "yes" }, "“listed” is true or false.");
  });
});

describe("list_members", () => {
  it("filters by status, plan, place, tier, listing and photo", () => {
    expect(ids("list_members", { status: "approved" })).toEqual([ROSA]);
    expect(ids("list_members", { plan: "member" })).toEqual([PIA]);
    expect(ids("list_members", { plan: "none" })).toEqual([ADMIN, ZOE]);
    expect(ids("list_members", { neighborhood: "Astoria" })).toEqual([ZOE]);
    // Her neighborhood's, else the area on her newest application, as All members shows it.
    expect(ids("list_members", { constellation: "wq" })).toEqual([PIA, ZOE]);
    expect(ids("list_members", { tier: "business" })).toEqual([ROSA]);
    expect(ids("list_members", { listed: true })).toEqual([ROSA]);
    expect(ids("list_members", { hasPhoto: true })).toEqual([ROSA]);
    expect(ids("list_members", { hasPhoto: false, status: "declined" })).toEqual([ZOE]);
  });

  it("gives exactly the fields it names, her standing and constellation among them, and get_member the rest", () => {
    const [row] = read("list_members", { tier: "business" });
    expect(row).toEqual({
      id: ROSA, full_name: "Rosa Member", email: "rosa@x.test", application_email: "a-rosa@x.test", status: "approved", draft_account: false, tier: "business", tier_source: "payment", founding_cohort: null, nonprofit_verified_at: null,
      plan: "business", neighborhood: "Greenpoint", constellation: "North Brooklyn", business: "", role_title: "", specialty: "", listed: true, has_photo: true,
      founding: false, ambassador: false, awarded: [], admin: false, catalogue_number: expect.any(Number), member_since: expect.any(String), waiting_photos: [],
    });
    expect(read("get_member", { id: ROSA })).toMatchObject({ ...row, bio: "I bake.", newest_application: "a-rosa" });
    refused("get_member", { id: "nope" }, "That member wasn’t found.");
  });
});

describe("list_member_standings", () => {
  const subscribe = (user: string, plan: string, status: string, n: number) => run(`insert into subscriptions (user_id, stripe_subscription_id, stripe_customer_id, plan, status, price_cents, currency, current_period_end, created_at, updated_at)
    values (?, ?, ?, ?, ?, 8500, 'usd', ?, 1, 1)`, user, `sub_${n}`, `cus_${n}`, plan, status, Date.parse("2027-12-01T00:00:00Z"));

  it("filters by the plan she pays for, its status and a payment past due", () => {
    subscribe(ROSA, "business_yearly", "active", 1);
    subscribe(ZOE, "member_yearly", "past_due", 2);
    expect(ids("list_member_standings", {})).toHaveLength(4);
    expect(ids("list_member_standings", { plan: "business_yearly" })).toEqual([ROSA]);
    expect(ids("list_member_standings", { status: "none" })).toEqual([ADMIN, PIA]);
    expect(ids("list_member_standings", { pastDue: true })).toEqual([ZOE]);
    expect(read("list_member_standings", { pastDue: true })[0]).toMatchObject({
      full_name: "Zoe Former", email: "zoe@x.test", membership: "declined", plan: "member_yearly", status: "past_due", past_due: true, price: "$85 a year", period_end: "2027-12-01T00:00:00.000Z",
    });
    expect(JSON.stringify(read("list_member_standings"))).not.toMatch(/sub_|cus_/);
    refused("list_member_standings", { plan: "gold" }, "“plan” is one of: member_yearly, business_yearly, none.");
  });
});

describe("list_personal_link_states", () => {
  it("gives a row per member with her id, name and state, never the link or its hash", () => {
    const link = (member: string, purpose: string, hash: string, expires: string, used: string | null = null) =>
      run("insert into member_links (member_id, purpose, token_hash, created_by, created_at, expires_at, used_at) values (?, ?, ?, ?, ?, ?, ?)", member, purpose, hash.repeat(64), ADMIN, NOW, expires, used);
    link(ROSA, "review", "a", "2999-01-01T00:00:00.000Z");
    link(ZOE, "review", "b", "2000-01-01T00:00:00.000Z");
    link(PIA, "spotlight", "c", "2999-01-01T00:00:00.000Z", NOW);
    expect(read("list_personal_link_states")).toMatchObject([{ id: ROSA, full_name: "Rosa Member", purpose: "review", state: "active" }, { id: ZOE, full_name: "Zoe Former", state: "expired" }]);
    expect(ids("list_personal_link_states", { state: "active" })).toEqual([ROSA]);
    expect(read("list_personal_link_states", { purpose: "spotlight" })).toMatchObject([{ id: PIA, state: "used", used_at: NOW }]);
    expect(shapeRead(read("list_personal_link_states"), { query: "zoe" })).toMatchObject({ total: 1, items: [{ id: ZOE }] });
    expect(JSON.stringify(read("list_personal_link_states"))).not.toMatch(/aaaa|bbbb/);
    refused("list_personal_link_states", { purpose: "guest" }, "“purpose” is one of: review, spotlight.");
  });
});

describe("list_failed_billing_jobs", () => {
  it("lists only the jobs that gave up, newest first, with no Stripe id and nothing to retry", () => {
    const job = (key: string, kind: string, status: string, at: number, user: string | null = ROSA) => run(`insert into billing_jobs (kind, user_id, payload, idempotency_key, status, tries, next_at, last_error, created_at, updated_at)
      values (?, ?, '{"subscription":"sub_secret"}', ?, ?, 6, 0, ?, 0, ?)`, kind, user, key, status, status === "failed" ? "card-declined" : null, at);
    job("k1", "start_subscription", "failed", 1000);
    job("k2", "cancel_now", "failed", 2000, null);
    job("k3", "refund", "done", 3000);
    job("k4", "sync_subscription", "queued", 4000);
    expect(read("list_failed_billing_jobs")).toEqual([
      { id: expect.any(Number), kind: "cancel_now", member_id: null, full_name: null, code: "card-declined", tries: 6, created_at: "1970-01-01T00:00:00.000Z", failed_at: "1970-01-01T00:00:02.000Z" },
      { id: expect.any(Number), kind: "start_subscription", member_id: ROSA, full_name: "Rosa Member", code: "card-declined", tries: 6, created_at: "1970-01-01T00:00:00.000Z", failed_at: "1970-01-01T00:00:01.000Z" },
    ]);
    expect(Object.keys(EVE_OPERATIONS).filter((name) => /retry/.test(name))).toEqual([]);
  });
});
