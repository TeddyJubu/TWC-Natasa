// A second factor for admin accounts (audit A-23, task S-13): an admin's session is an admin's only when it was made
// by passing her second factor, and only for ADMIN_SESSION_MS (guard.ts sessionActor).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { openDb, type DB } from "./db";
import { viewer } from "@/features/auth/viewer.server";

const sent = vi.hoisted(() => [] as { to: string; subject: string; text: string }[]);
vi.mock("./email", async (orig) => ({
  ...(await orig<object>()),
  sendEmail: async (mail: { to: string; subject: string; text: string }) => (sent.push(mail), { sent: true }),
}));

import { createAuth } from "./auth.server";
import { confirmEmail } from "./confirm-email";
import { ADMIN_SESSION_MS, isAdmin, requireAdmin, requireMember, sessionActor, type Actor } from "./guard";

const APP = "https://club.test";
let db: DB;
let auth: ReturnType<typeof createAuth>;
// Better Auth allows 3 two-factor calls per IP per 10 s: each call comes from its own address.
let ip = 0;
const nextIp = () => `192.0.2.${(ip = (ip % 250) + 1)}`;

const linkIn = (text: string) => text.match(/https?:\/\/\S+/)![0];
const tokenIn = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get("token")!;
const cookieOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !/=$/.test(c)).join("; ");

function call(path: string, body: object, cookie = "") {
  return auth.handler(new Request(`${APP}/api/auth${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: APP, "cf-connecting-ip": nextIp(), ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  }));
}

/** RFC 6238 with the authenticator app's defaults (SHA-1, 6 digits, 30 s), from the otpauth:// URI she scans. */
function totp(uri: string, now = Date.now()): string {
  const secret = new URL(uri).searchParams.get("secret")!.replace(/=+$/, "");
  const bits = [...secret].map((ch) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(ch).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const hash = createHmac("sha1", key).update(counter).digest();
  const at = hash[hash.length - 1] & 15;
  return String((hash.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** The actor a request with this cookie stands for, as context.server.ts makes it. */
async function actorOf(cookie: string): Promise<Actor> {
  const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
  return session ? sessionActor(db, session.user, session.session) : null;
}

/** A confirmed account with the admin role, and the cookie of a password sign-in. */
async function admin(email = "ada@x.test") {
  await auth.api.signUpEmail({ body: { email, password: "correct horse", name: "Ada" } });
  const id = (db.prepare(`select id from "user" where email = ?`).get(email) as { id: string }).id;
  await confirmEmail(auth, tokenIn(linkIn(sent.at(-1)!.text)), { password: "correct horse" });
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(id);
  return { id, signIn: async () => cookieOf(await call("/sign-in/email", { email, password: "correct horse" })) };
}

/** Turns her second factor on from this session; returns the URI, the backup codes and the new session's cookie. */
async function enroll(cookie: string) {
  const enabled = await call("/two-factor/enable", { password: "correct horse" }, cookie);
  expect(enabled.status).toBe(200);
  const { totpURI, backupCodes } = (await enabled.json()) as { totpURI: string; backupCodes: string[] };
  const verified = await call("/two-factor/verify-totp", { code: totp(totpURI) }, cookie);
  expect(verified.status).toBe(200);
  return { totpURI, backupCodes, cookie: cookieOf(verified) };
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

describe("admin second factor (audit A-23)", () => {
  it("an admin's password-only session is no admin's: admin functions refuse it, and nothing treats her as one", async () => {
    const ada = await admin();
    const actor = await actorOf(await ada.signIn());
    expect(actor).toMatchObject({ id: ada.id, unprovenAdmin: "second-factor" });
    expect(() => requireAdmin(db, actor)).toThrow(expect.objectContaining({ status: 403, code: "SECOND_FACTOR_REQUIRED" }));
    expect(() => requireMember(db, actor)).toThrow(/Members only/);
    expect(isAdmin(db, actor)).toBe(false);
    expect(viewer({ db, actor })).toMatchObject({ signedIn: true, admin: false, secondFactor: "set-up" });
  });

  it("turning it on with her password and a code makes that session an admin's", async () => {
    const ada = await admin();
    const { cookie } = await enroll(await ada.signIn());
    const actor = await actorOf(cookie);
    expect(actor).toEqual({ id: ada.id, email: "ada@x.test" });
    expect(requireAdmin(db, actor)).toEqual(actor);
    expect(viewer({ db, actor })).toMatchObject({ admin: true, secondFactor: "on" });
  });

  it("turning it on long after signing in still gives 12 hours from the code, not from the sign-in", async () => {
    const ada = await admin();
    const cookie = await ada.signIn();
    db.prepare("update session set createdAt = ? where userId = ?").run(new Date(Date.now() - ADMIN_SESSION_MS - 60_000).toISOString(), ada.id);
    const actor = await actorOf((await enroll(cookie)).cookie);
    expect(actor).toEqual({ id: ada.id, email: "ada@x.test" });
  });

  it("once it is on, a password sign-in makes no session until the code; a backup code works once", async () => {
    const ada = await admin();
    const { backupCodes } = await enroll(await ada.signIn());
    const first = await call("/sign-in/email", { email: "ada@x.test", password: "correct horse" });
    expect(await first.json()).toMatchObject({ twoFactorRedirect: true });
    expect(first.headers.getSetCookie().join("; ")).not.toMatch(/session_token=[^;]/);
    const pending = cookieOf(first);
    expect(await actorOf(pending)).toBeNull();
    const passed = await call("/two-factor/verify-backup-code", { code: backupCodes[0] }, pending);
    expect(passed.status).toBe(200);
    const actor = await actorOf(cookieOf(passed));
    expect(requireAdmin(db, actor)).toEqual({ id: ada.id, email: "ada@x.test" });
    const again = cookieOf(await call("/sign-in/email", { email: "ada@x.test", password: "correct horse" }));
    expect((await call("/two-factor/verify-backup-code", { code: backupCodes[0] }, again)).status).toBe(401);
  });

  const refusal = async (path: string, cookie: string) => {
    const res = await call(path, { password: "correct horse" }, cookie);
    return [path, res.status, ((await res.json()) as { code?: string }).code];
  };
  const MANAGED = ["/two-factor/get-totp-uri", "/two-factor/disable", "/two-factor/generate-backup-codes"];

  it("a session from before she turned it on stays no admin's, and can't read or change her second factor", async () => {
    const ada = await admin();
    const older = await ada.signIn();
    await enroll(await ada.signIn());
    const actor = await actorOf(older);
    expect(actor).toMatchObject({ unprovenAdmin: "second-factor" });
    expect(viewer({ db, actor })).toMatchObject({ admin: false, secondFactor: "sign-in-again" });
    for (const path of MANAGED) expect(await refusal(path, older)).toEqual([path, 403, "TWO_FACTOR_MANAGED"]);
    expect(await refusal("/two-factor/enable", older)).toEqual(["/two-factor/enable", 403, "SECOND_FACTOR_REQUIRED"]);
    expect(db.prepare(`select twoFactorEnabled from "user" where id = ?`).get(ada.id)).toEqual({ twoFactorEnabled: 1 });
  });

  it("even a session that passed it can't read the key, mint backup codes or turn it off; past 12 hours it can't turn it on again", async () => {
    const ada = await admin();
    const { cookie } = await enroll(await ada.signIn());
    for (const path of MANAGED) expect(await refusal(path, cookie)).toEqual([path, 403, "TWO_FACTOR_MANAGED"]);
    db.prepare("update session set createdAt = ? where userId = ?").run(new Date(Date.now() - ADMIN_SESSION_MS - 60_000).toISOString(), ada.id);
    expect(await refusal("/two-factor/enable", cookie)).toEqual(["/two-factor/enable", 403, "SECOND_FACTOR_REQUIRED"]);
    expect(await actorOf(cookie)).toMatchObject({ unprovenAdmin: "expired" });
    expect(db.prepare("select count(*) as n from twoFactor where userId = ?").get(ada.id)).toEqual({ n: 1 });
  });

  it("one factor per account (0038's unique index)", async () => {
    const ada = await admin();
    db.prepare("insert into twoFactor (id, secret, backupCodes, userId) values ('t1', 's', 'b', ?)").run(ada.id);
    expect(() => db.prepare("insert into twoFactor (id, secret, backupCodes, userId) values ('t2', 's', 'b', ?)").run(ada.id)).toThrow(/UNIQUE/);
  });

  it("an admin's session lasts 12 hours from her code; a member's is untouched", () => {
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('a1', 'A', 'a@x.test', 1, '2026-12-06', '2026-12-06'), ('m1', 'M', 'm@x.test', 1, '2026-12-06', '2026-12-06')`).run();
    db.prepare("insert into user_roles (user_id, role) values ('a1', 'admin')").run();
    const madeAt = Date.parse("2026-12-06T08:00:00Z");
    const admin = { id: "a1", email: "a@x.test" };
    expect(sessionActor(db, admin, { secondFactor: 1, createdAt: madeAt }, madeAt + ADMIN_SESSION_MS)).toEqual(admin);
    const later = sessionActor(db, admin, { secondFactor: true, createdAt: new Date(madeAt) }, madeAt + ADMIN_SESSION_MS + 1);
    expect(later).toMatchObject({ unprovenAdmin: "expired" });
    expect(() => requireAdmin(db, later)).toThrow(expect.objectContaining({ code: "SECOND_FACTOR_REQUIRED" }));
    expect(sessionActor(db, { id: "m1", email: "m@x.test" }, { secondFactor: 0, createdAt: 0 }, madeAt)).toEqual({ id: "m1", email: "m@x.test" });
    expect(ADMIN_SESSION_MS).toBe(12 * 60 * 60_000);
  });
});
