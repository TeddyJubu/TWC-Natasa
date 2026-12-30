// Draft accounts (migration 0095): made for approved applicants with no account, switched on only by their owner.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";

const sent = vi.hoisted(() => [] as { to: string; subject: string; text: string }[]);
vi.mock("@/server/email", async (orig) => ({
  ...(await orig<object>()),
  sendEmail: async (mail: { to: string; subject: string; text: string }) => (sent.push(mail), { sent: true }),
}));

import { createAuth } from "@/server/auth.server";
import { purgeUnverified } from "@/server/purge-unverified";
import { adminApplications, adminMembers, setMemberStatus, STILL_A_DRAFT } from "@/features/admin/admin.server";
import { directory } from "./members.server";
import { createDraftAccounts, draftIds, isDraft, removeDraftAccounts } from "./draft-accounts";

const APP = "https://club.test";
let db: DB;
let auth: ReturnType<typeof createAuth>;
let ip = 0;
const get = <T,>(sql: string, ...args: string[]) => db.prepare(sql).get(...args) as T;
const profile = (id: string) => get<Record<string, unknown>>("select * from profiles where id = ?", id);
const idOf = (email: string) => get<{ id: string }>(`select id from "user" where email = ?`, email).id;
const post = (path: string, body: object) => auth.handler(new Request(`${APP}/api/auth/${path}`, {
  method: "POST", headers: { "Content-Type": "application/json", Origin: APP, "cf-connecting-ip": `203.0.113.${ip}` }, body: JSON.stringify(body),
}));
const tokenIn = (text: string) => new URL(text.match(/https?:\/\/\S+/)![0]).pathname.split("/").pop()!;

function apply(email: string, { status = "approved", at = "2026-11-01T10:00:00.000Z", name = "Rosa Diaz", closed = null as string | null } = {}) {
  db.prepare(`insert into applications (email, full_name, neighborhood, answers, status, created_at) values (?, ?, '', ?, ?, ?)`)
    .run(email, name, JSON.stringify({ role: "Potter", business: "Clay Co" }), status, at);
  if (closed) db.prepare("update applications set closed_as = ? where email = ? and created_at = ?").run(closed, email, at);
}
const admin = () => {
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('boss', 'Boss', 'boss@x.test', 1, '2026-01-01', '2026-01-01')`).run();
  db.prepare("insert into user_roles (user_id, role) values ('boss', 'admin')").run();
  return { db, actor: { id: "boss", email: "boss@x.test" } };
};

beforeEach(() => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret");
  vi.stubEnv("NODE_ENV", "production");
  db = openDb(":memory:");
  auth = createAuth(db);
  sent.length = 0;
  ip++;
});
afterEach(() => vi.unstubAllEnvs());

describe("making them", () => {
  it("makes one private, filled-in draft per person, sends nothing, and adds nobody twice", () => {
    apply("Rosa@x.test");
    apply("rosa@x.test", { at: "2026-12-01T10:00:00.000Z", name: "Rosa D." });
    expect(createDraftAccounts(db, { dryRun: true })).toEqual({ applications: 2, people: 1 });
    expect(get(`select count(*) as n from "user"`)).toEqual({ n: 0 });

    expect(createDraftAccounts(db)).toEqual({ applications: 2, people: 1 });
    const id = idOf("rosa@x.test");
    expect(profile(id)).toMatchObject({ full_name: "Rosa D.", role_title: "Potter", business: "Clay Co", status: "pending", directory_visible: 0, directory_public: 0, catalogue_number: null });
    expect(isDraft(db, id)).toBe(true);
    expect(get("select count(*) as n from applications where user_id is not null")).toEqual({ n: 0 });
    expect(get("select count(*) as n from outbox")).toEqual({ n: 0 });
    expect(sent).toEqual([]);
    expect(createDraftAccounts(db)).toEqual({ applications: 0, people: 0 });
    expect(db.prepare("select detail from audit_log where kind = 'account.drafts_made'").all().map((r) => ({ ...r }))).toEqual([{ detail: '{"accounts":1}' }]);
  });

  it("fills her imported record first, as her sign-up would", () => {
    apply("rosa@x.test");
    db.prepare("insert into legacy_members (legacy_id, email, business, member_since) values ('L1', 'rosa@x.test', 'Old Clay', '2025-05-01')").run();
    createDraftAccounts(db);
    expect(profile(idOf("rosa@x.test"))).toMatchObject({ business: "Old Clay", role_title: "Potter", member_since: "2025-05-01" });
    expect(get("select user_id from legacy_members")).toEqual({ user_id: null });
  });

  it("makes none for someone not approved, declined since, or who has an account", async () => {
    apply("pending@x.test", { status: "pending" });
    apply("since@x.test");
    apply("since@x.test", { status: "declined", at: "2026-12-01T10:00:00.000Z" });
    await auth.api.signUpEmail({ body: { email: "has@x.test", password: "correct horse", name: "Has" } });
    apply("Has@x.test");
    expect(createDraftAccounts(db).people).toBe(0);
  });
});

describe("staying a draft", () => {
  it("nobody else can approve or list it: not an admin, not a direct write", () => {
    apply("rosa@x.test");
    createDraftAccounts(db);
    const c = admin();
    const id = idOf("rosa@x.test");
    expect(() => setMemberStatus(c, { id, status: "approved", was: "pending" })).toThrow(STILL_A_DRAFT);
    for (const set of ["status = 'approved'", "directory_visible = 1", "public_profile = 1", "directory_public = 1"]) {
      expect(() => db.prepare(`update profiles set ${set} where id = ?`).run(id), set).toThrow(/only by its owner/);
    }
    expect(directory(c)).toEqual([]);
    expect(adminMembers(c).find((m) => m.id === id)).toMatchObject({ draft: true, status: "pending" });
    expect(adminMembers(c).find((m) => m.id === "boss")).not.toHaveProperty("draft");
    // Her application says so too, and doesn't promise that a saved card is charged "now".
    expect(adminApplications(c)[0]).toMatchObject({ has_draft: true, user_id: null });
    expect(adminApplications(c)[0]).not.toHaveProperty("has_account");
  });

  it("outlives the 30-day purge, and --remove takes back only what nobody accepted", async () => {
    apply("rosa@x.test");
    apply("lena@x.test");
    createDraftAccounts(db);
    expect(purgeUnverified(db, Date.now() + 90 * 86_400_000)).toBe(0);
    db.prepare(`update "user" set emailVerified = 1 where email = 'lena@x.test'`).run();
    expect(removeDraftAccounts(db, { dryRun: true })).toBe(1);
    expect(removeDraftAccounts(db)).toBe(1);
    expect(db.prepare(`select email from "user"`).all().map((r) => ({ ...r }))).toEqual([{ email: "lena@x.test" }]);
    expect(get("select count(*) as n from applications")).toEqual({ n: 2 });
  });
});

describe("taking them back", () => {
  it("keeps a draft an admin has worked on, with what was written on it", () => {
    for (const name of ["plain", "noted", "logged", "corrected", "pictured"]) apply(`${name}@x.test`);
    createDraftAccounts(db);
    db.prepare("insert into admin_notes (member_id, body) values (?, 'Called; will accept this week.')").run(idOf("noted@x.test"));
    db.prepare("insert into logged_actions (member_id, kind, action_date, note) values (?, 'call', '2026-12-28', 'Left a message.')").run(idOf("logged@x.test"));
    db.prepare("insert into admin_actions (action, member_id, detail) values ('neighborhood', ?, 'Harlem')").run(idOf("corrected@x.test"));
    db.prepare("update profiles set avatar_path = id || '/avatar-1.png' where id = ?").run(idOf("pictured@x.test"));
    expect(removeDraftAccounts(db)).toBe(1);
    expect(db.prepare(`select email from "user" order by email`).all().map((r) => r.email)).toEqual(["corrected@x.test", "logged@x.test", "noted@x.test", "pictured@x.test"]);
    expect(get("select count(*) as n from admin_notes")).toEqual({ n: 1 });
    expect(get("select count(*) as n from logged_actions")).toEqual({ n: 1 });
  });
});

describe("accepting it", () => {
  beforeEach(() => {
    apply("rosa@x.test");
    createDraftAccounts(db);
  });

  it("signing up sends her the link to choose a password; choosing it makes her a member whose card is still private", async () => {
    const id = idOf("rosa@x.test");
    expect((await post("sign-up/email", { email: "Rosa@x.test", password: "typed at sign-up", name: "Rosa" })).status).toBe(200);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ to: "rosa@x.test", subject: "Your Women’s Collective account is ready" });
    expect(isDraft(db, id)).toBe(true); // asking for the link accepts nothing

    const saved = await post("reset-password", { newPassword: "rosa's own password", token: tokenIn(sent[0].text) });
    expect(saved.status).toBe(200);
    expect(saved.headers.getSetCookie().join("; ")).toMatch(/session_token=/);
    expect(profile(id)).toMatchObject({ status: "approved", directory_visible: 0, directory_public: 0, business: "Clay Co" });
    expect(get("select user_id from applications")).toEqual({ user_id: id });
    expect(draftIds(db).size).toBe(0);
    expect((await post("sign-in/email", { email: "rosa@x.test", password: "typed at sign-up" })).status).toBe(401);
    expect((await post("sign-in/email", { email: "rosa@x.test", password: "rosa's own password" })).status).toBe(200);
    // Hers from here on: the guard is off and she may list her card.
    expect(db.prepare("update profiles set directory_visible = 1 where id = ?").run(id).changes).toBe(1);
  });

  it("a resend and a reset send that same link; no password signs in before", async () => {
    expect((await post("sign-in/email", { email: "rosa@x.test", password: "anything at all" })).status).toBe(401);
    await post("send-verification-email", { email: "rosa@x.test" });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await post("request-password-reset", { email: "rosa@x.test", redirectTo: "/reset-password" });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(new Set(sent.map((m) => m.subject))).toEqual(new Set(["Your Women’s Collective account is ready"]));
  });

  it("an ordinary account's sign-up again still sends nothing", async () => {
    await auth.api.signUpEmail({ body: { email: "other@x.test", password: "correct horse", name: "Other" } });
    sent.length = 0;
    expect((await post("sign-up/email", { email: "other@x.test", password: "another horse", name: "Other" })).status).toBe(200);
    expect(sent).toEqual([]);
  });
});
