// An admin is a member who holds the admin role, signed in as any member is: her confirmed address and her password,
// with no second step (owner's decision, 2026-12-21, over audit A-23's emailed code). Accounts that turned the old
// code on keep their `twoFactorEnabled` mark and `twoFactor` row (0038, left unused): neither may block a sign-in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { viewer } from "@/features/auth/viewer.server";

const sent = vi.hoisted(() => [] as { to: string; subject: string; text: string }[]);
vi.mock("./email", async (orig) => ({
  ...(await orig<object>()),
  sendEmail: async (mail: { to: string; subject: string; text: string }) => (sent.push(mail), { sent: true }),
}));

import { createAuth } from "./auth.server";
import { confirmEmail } from "./confirm-email";
import { isAdmin, requireAdmin, requireMember, type Actor } from "./guard";

const APP = "https://club.test";
const PASSWORD = "correct horse";
let db: DB;
let auth: ReturnType<typeof createAuth>;
// Better Auth limits sign-ins per IP per 10 minutes: each call comes from its own address.
let ip = 0;
const nextIp = () => `192.0.2.${(ip = (ip % 250) + 1)}`;

const linkIn = (text: string) => text.match(/https?:\/\/\S+/)![0];
const tokenIn = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get("token")!;
const cookieOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !/=$/.test(c)).join("; ");

const call = (path: string, body: object, cookie = "") =>
  auth.handler(new Request(`${APP}/api/auth${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: APP, "cf-connecting-ip": nextIp(), ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  }));

/** The actor a request with this cookie stands for, as context.server.ts makes it. */
async function actorOf(cookie: string): Promise<Actor> {
  const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
  return session ? { id: session.user.id, email: session.user.email } : null;
}

/** A confirmed account; `role` gives it the admin role the way the database holds it. */
async function account(email: string, role: "admin" | "member" = "member") {
  await auth.api.signUpEmail({ body: { email, password: PASSWORD, name: "Ada" } });
  const id = (db.prepare(`select id from "user" where email = ?`).get(email) as { id: string }).id;
  await confirmEmail(auth, tokenIn(linkIn(sent.at(-1)!.text)), { password: PASSWORD });
  if (role === "admin") db.prepare("insert or ignore into user_roles (user_id, role) values (?, 'admin')").run(id);
  return { id, signIn: () => call("/sign-in/email", { email, password: PASSWORD }) };
}

/** What an account that turned the old emailed code on left behind (0038): the mark and the row, never read now. */
function leaveOldEnrolment(id: string) {
  db.prepare(`update "user" set twoFactorEnabled = 1 where id = ?`).run(id);
  db.prepare("insert into twoFactor (id, secret, backupCodes, userId) values (?, 'sealed', 'sealed', ?)").run(`tf-${id}`, id);
}

beforeEach(() => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret");
  vi.stubEnv("NODE_ENV", "production");
  db = openDb(":memory:");
  auth = createAuth(db);
  sent.length = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("an admin signs in as a member does", () => {
  it("her password alone makes a session that is an admin's: no code, no second step anywhere", async () => {
    const ada = await account("ada@x.test", "admin");
    const res = await ada.signIn();
    expect(res.status).toBe(200);
    expect(await res.json()).not.toHaveProperty("twoFactorRedirect");
    expect(res.headers.getSetCookie().join("; ")).toMatch(/session_token=[^;]/);
    const actor = await actorOf(cookieOf(res));
    expect(actor).toEqual({ id: ada.id, email: "ada@x.test" });
    expect(requireAdmin(db, actor)).toEqual(actor);
    expect(isAdmin(db, actor)).toBe(true);
    expect(viewer({ db, actor })).toMatchObject({ signedIn: true, admin: true });
    expect(viewer({ db, actor })).not.toHaveProperty("secondFactor");
    expect(sent.some((m) => m.subject === "Your sign-in code")).toBe(false);
  });

  it("an account on ADMIN_EMAILS is an admin from its first sign-in, with its confirmed address and password", async () => {
    vi.stubEnv("ADMIN_EMAILS", "ada@x.test");
    const ada = await account("ada@x.test");
    const actor = await actorOf(cookieOf(await ada.signIn()));
    expect(requireAdmin(db, actor)).toEqual({ id: ada.id, email: "ada@x.test" });
  });

  it("an address on the list that was never confirmed is no admin's", async () => {
    vi.stubEnv("ADMIN_EMAILS", "eve@x.test");
    await auth.api.signUpEmail({ body: { email: "eve@x.test", password: PASSWORD, name: "Eve" } });
    expect(db.prepare(`select count(*) as n from user_roles where role = 'admin'`).get()).toEqual({ n: 0 });
    expect((await call("/sign-in/email", { email: "eve@x.test", password: PASSWORD })).status).toBe(403);
    expect(db.prepare(`select count(*) as n from user_roles where role = 'admin'`).get()).toEqual({ n: 0 });
  });

  it("a member's role is the database's alone: a session that proves nothing more stays a member's", async () => {
    const bea = await account("bea@x.test");
    const actor = await actorOf(cookieOf(await bea.signIn()));
    expect(isAdmin(db, actor)).toBe(false);
    expect(() => requireAdmin(db, actor)).toThrow(expect.objectContaining({ status: 403, message: "Admins only." }));
    expect(() => requireMember(db, actor)).toThrow(/Members only/);
  });

  it("an admin's session is no shorter than a member's: it is still hers a day, a week of use, after it was made", async () => {
    const ada = await account("ada@x.test", "admin");
    const cookie = cookieOf(await ada.signIn());
    db.prepare("update session set createdAt = ? where userId = ?").run(new Date(Date.now() - 3 * 86_400_000).toISOString(), ada.id);
    expect(requireAdmin(db, await actorOf(cookie))).toEqual({ id: ada.id, email: "ada@x.test" });
  });

  it("wrong passwords count against an admin's account like anyone's: ten in 15 minutes lock it, the right one too", async () => {
    const ada = await account("ada@x.test", "admin");
    for (let i = 0; i < 10; i++) expect((await call("/sign-in/email", { email: "ada@x.test", password: "wrong horse" })).status).toBe(401);
    const locked = await ada.signIn();
    expect([locked.status, ((await locked.json()) as { code?: string }).code]).toEqual([429, "TOO_MANY_ATTEMPTS"]);
  });
});

describe("accounts that turned the old emailed code on (migration 0038, left in place)", () => {
  it("an admin who enrolled signs in with just her password, and the session is an admin's", async () => {
    const ada = await account("ada@x.test", "admin");
    leaveOldEnrolment(ada.id);
    // Her sessions from the code step carried the mark; the column stays, and nothing reads it.
    db.prepare("update session set secondFactor = 1 where userId = ?").run(ada.id);
    const res = await ada.signIn();
    expect(res.status).toBe(200);
    expect(await res.json()).not.toHaveProperty("twoFactorRedirect");
    expect(res.headers.getSetCookie().join("; ")).toMatch(/session_token=[^;]/);
    const actor = await actorOf(cookieOf(res));
    expect(requireAdmin(db, actor)).toEqual({ id: ada.id, email: "ada@x.test" });
    expect(viewer({ db, actor })).toMatchObject({ signedIn: true, admin: true });
    // Nothing was written to the old row or mark either.
    expect(db.prepare(`select twoFactorEnabled from "user" where id = ?`).get(ada.id)).toEqual({ twoFactorEnabled: 1 });
    expect(db.prepare("select count(*) as n from twoFactor").get()).toEqual({ n: 1 });
  });

  it("a session she already had, from before the change, keeps working and is an admin's whatever its mark says", async () => {
    const ada = await account("ada@x.test", "admin");
    const older = cookieOf(await ada.signIn());
    leaveOldEnrolment(ada.id);
    db.prepare("update session set secondFactor = 0 where userId = ?").run(ada.id);
    expect(requireAdmin(db, await actorOf(older))).toEqual({ id: ada.id, email: "ada@x.test" });
    db.prepare("update session set secondFactor = 1 where userId = ?").run(ada.id);
    expect(requireAdmin(db, await actorOf(older))).toEqual({ id: ada.id, email: "ada@x.test" });
  });

  it("a member who enrolled signs in with just her password too, and can change her password and sign out", async () => {
    const bea = await account("bea@x.test");
    leaveOldEnrolment(bea.id);
    const res = await bea.signIn();
    expect(res.status).toBe(200);
    expect(await res.json()).not.toHaveProperty("twoFactorRedirect");
    const cookie = cookieOf(res);
    expect(await actorOf(cookie)).toEqual({ id: bea.id, email: "bea@x.test" });
    expect((await call("/change-password", { currentPassword: PASSWORD, newPassword: "another horse", revokeOtherSessions: true }, cookie)).status).toBe(200);
    expect((await call("/sign-out", {}, cookie)).status).toBe(200);
    expect(await actorOf(cookie)).toBeNull();
    expect((await call("/sign-in/email", { email: "bea@x.test", password: "another horse" })).status).toBe(200);
  });

  it("a reset password signs in as before, enrolled or not", async () => {
    const bea = await account("bea@x.test");
    leaveOldEnrolment(bea.id);
    await call("/request-password-reset", { email: "bea@x.test", redirectTo: "/reset-password" });
    const mail = sent.filter((m) => m.subject === "Reset your password").at(-1)!;
    const token = new URL(linkIn(mail.text)).pathname.split("/").pop()!;
    expect((await call("/reset-password", { token, newPassword: "a new horse" })).status).toBe(200);
    const res = await call("/sign-in/email", { email: "bea@x.test", password: "a new horse" });
    expect(res.status).toBe(200);
    expect(await res.json()).not.toHaveProperty("twoFactorRedirect");
  });

  it("the plugin's endpoints are gone: no code is sent, checked or asked for", async () => {
    const ada = await account("ada@x.test", "admin");
    const cookie = cookieOf(await ada.signIn());
    for (const path of ["/two-factor/send-otp", "/two-factor/verify-otp", "/two-factor/verify-backup-code", "/two-factor/enable", "/two-factor/disable", "/two-factor/generate-backup-codes"]) {
      expect([path, (await call(path, { password: PASSWORD, code: "123456" }, cookie)).status]).toEqual([path, 404]);
    }
    expect(sent.some((m) => m.subject === "Your sign-in code")).toBe(false);
  });
});
