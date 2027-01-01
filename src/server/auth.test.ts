import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb, type DB } from "./db";
import { mediaFile, writeMedia } from "./media";
import { TINY } from "@/test/images";

const sent = vi.hoisted(() => [] as { to: string; subject: string; text: string }[]);
vi.mock("./email", async (orig) => ({
  ...(await orig<object>()),
  sendEmail: async (mail: { to: string; subject: string; text: string }) => (sent.push(mail), { sent: true }),
}));

import { createAuth } from "./auth.server";
import { confirmEmail, confirmEmailRequest } from "./confirm-email";

const APP = "https://club.test";
let db: DB;
let auth: ReturnType<typeof createAuth>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const linkIn = (text: string) => text.match(/https?:\/\/\S+/)![0];
const tokenIn = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get("token") ?? new URL(url).searchParams.get("token") ?? new URL(url).pathname.split("/").pop()!;
// What /confirm-email sends: the emailed token and the password typed there (confirm-email.ts, audit A-09).
const confirm = (link: string, password = "correct horse") => confirmEmail(auth, tokenIn(link), { password });
const row = <T,>(sql: string, ...args: string[]) => db.prepare(sql).get(...args) as T;

// Rate limits count per IP across the run, so each test signs in from its own address.
let testIp = 0;
const signIn = (email: string, password: string, ip = `203.0.113.${testIp}`) =>
  auth.handler(new Request(`${APP}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: APP, "cf-connecting-ip": ip },
    body: JSON.stringify({ email, password }),
  }));

async function signUp(email: string, name = "Rosa Diaz", password = "correct horse") {
  await auth.api.signUpEmail({ body: { email, password, name, callbackURL: "/account" } });
  return row<{ id: string }>(`select id from "user" where email = ?`, email.toLowerCase()).id;
}

beforeEach(() => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret");
  vi.stubEnv("NODE_ENV", "production");
  db = openDb(":memory:");
  auth = createAuth(db);
  sent.length = 0;
  testIp++;
});
afterEach(() => vi.unstubAllEnvs());

describe("email + password", () => {
  it("signs up with a uuid id, a pending profile and the member role, and emails a verification link at APP_URL", async () => {
    const id = await signUp("Rosa@X.test");
    expect(id).toMatch(UUID);
    expect(row(`select full_name, status from profiles where id = ?`, id)).toEqual({ full_name: "Rosa Diaz", status: "pending" });
    expect(row(`select role from user_roles where user_id = ?`, id)).toEqual({ role: "member" });
    expect(sent).toHaveLength(1);
    expect(linkIn(sent[0].text).startsWith(`${APP}/confirm-email#token=`)).toBe(true);
  });

  it("cuts a name longer than the profile holds instead of failing the sign-up", async () => {
    const id = await signUp("rosa@x.test", `${"R".repeat(119)}🌹 Diaz`);
    expect(row<{ full_name: string }>(`select full_name from profiles where id = ?`, id).full_name).toBe(`${"R".repeat(119)}🌹`);
    expect(row<{ name: string }>(`select name from "user" where id = ?`, id).name).toBe(`${"R".repeat(119)}🌹`);
  });

  it("requires the email to be verified before signing in, then sets an httpOnly session cookie", async () => {
    await signUp("rosa@x.test");
    expect((await signIn("rosa@x.test", "correct horse")).status).toBe(403);
    await confirm(linkIn(sent[0].text));
    const res = await signIn("rosa@x.test", "correct horse");
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/session_token=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect((await signIn("rosa@x.test", "wrong password")).status).toBe(401);
  });

  it("a signed-out resend answers alike for a confirmed, an unconfirmed and an unknown address (/verified tells no stranger who has an account)", async () => {
    await signUp("known@x.test");
    await confirm(linkIn(sent[0].text));
    await signUp("waiting@x.test");
    const resend = async (email: string) => {
      const r = await auth.api.sendVerificationEmail({ body: { email, callbackURL: "/verified" }, asResponse: true });
      return [r.status, await r.json()];
    };
    for (const email of ["known@x.test", "waiting@x.test", "nobody@x.test"]) expect(await resend(email)).toEqual([200, { status: true }]);
  });

  it("refuses a sign-in whose fields are not text before it looks for an account", async () => {
    await signUp("rosa@x.test");
    const refused = await signIn(["rosa@x.test"] as never, { length: 40 } as never);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("verifying an email links that address's applications (any case) and applies an approved outcome", async () => {
    db.prepare(`insert into applications (email, full_name, status) values ('ROSA@x.test', 'Rosa', 'approved')`).run();
    const id = await signUp("rosa@x.test");
    expect(row<{ user_id: string | null }>(`select user_id from applications`).user_id).toBeNull();
    await confirm(linkIn(sent[0].text));
    expect(row<{ user_id: string }>(`select user_id from applications`).user_id).toBe(id);
    expect(row<{ status: string; n: number | null }>(`select status, catalogue_number as n from profiles where id = ?`, id))
      .toEqual({ status: "approved", n: 11 });
  });

  it("signing in gives a verified account an application that was approved after she confirmed her email", async () => {
    const id = await signUp("rosa@x.test");
    await confirm(linkIn(sent[0].text));
    db.prepare(`insert into applications (email, full_name, status) values ('Rosa@x.test', 'Rosa', 'approved')`).run();
    expect(row<{ status: string }>(`select status from profiles where id = ?`, id).status).toBe("pending");

    expect((await signIn("rosa@x.test", "correct horse")).status).toBe(200);
    expect(row<{ user_id: string }>(`select user_id from applications`).user_id).toBe(id);
    expect(row<{ status: string }>(`select status from profiles where id = ?`, id).status).toBe("approved");
  });

  describe("welcome automations for a member an approved application makes one at sign-up (0077)", () => {
    const welcome = JSON.stringify({
      nodes: [{ id: "t", kind: "trigger", x: 0, y: 0, config: { trigger: "member.approved" } }, { id: "e1", kind: "email", x: 0, y: 0, config: { subject: "Welcome", body: "Hi" } }],
      edges: [{ from: "t", port: "next", to: "e1" }],
    });
    const runs = () => db.prepare("select user_id, subject_ref, status from automation_runs").all();
    beforeEach(() => {
      db.prepare("insert into automations (id, name, status, trigger_kind, graph, version, switched_on_at, created_at, updated_at) values ('auto-1', 'Welcome', 'on', 'member.approved', ?, 1, 0, 0, 0)").run(welcome);
      db.prepare("insert into automation_versions (automation_id, version, graph, created_at) values ('auto-1', 1, ?, 0)").run(welcome);
    });

    it("start once when the application was approved before she had an account, and again for nothing at the next sign-in", async () => {
      db.prepare(`insert into applications (email, full_name, status) values ('rosa@x.test', 'Rosa', 'approved')`).run();
      const id = await signUp("rosa@x.test");
      expect(runs()).toEqual([]);
      await confirm(linkIn(sent[0].text));
      expect(row<{ status: string }>("select status from profiles where id = ?", id).status).toBe("approved");
      expect(runs()).toEqual([{ user_id: id, subject_ref: "approved", status: "waiting" }]);
      expect((await signIn("rosa@x.test", "correct horse")).status).toBe(200);
      expect(runs()).toHaveLength(1);
    });

    it("start none for a member approved while the automation was off, when it is switched on later and she signs in again that day", async () => {
      db.prepare("update automations set status = 'off'").run();
      db.prepare(`insert into applications (email, full_name, status) values ('rosa@x.test', 'Rosa', 'approved')`).run();
      const id = await signUp("rosa@x.test");
      await confirm(linkIn(sent[0].text));
      expect(row<{ status: string }>("select status from profiles where id = ?", id).status).toBe("approved");
      // Switched on after her approval (as setAutomationStatus stamps it).
      const since = Date.parse(row<{ s: string }>("select member_since as s from profiles where id = ?", id).s);
      db.prepare("update automations set status = 'on', switched_on_at = ?").run(since + 60_000);
      expect((await signIn("rosa@x.test", "correct horse")).status).toBe(200);
      expect(runs()).toEqual([]);
    });

    it("start for an application approved after she confirmed, at the sign-in whose claim approves her", async () => {
      const id = await signUp("rosa@x.test");
      await confirm(linkIn(sent[0].text));
      expect(runs()).toEqual([]);
      db.prepare(`insert into applications (email, full_name, status) values ('rosa@x.test', 'Rosa', 'approved')`).run();
      // Switched on after her account was confirmed but before this claim approves her: it was on when she became a member.
      db.prepare("update automations set switched_on_at = ?").run(Date.now());
      expect((await signIn("rosa@x.test", "correct horse")).status).toBe(200);
      expect(row<{ status: string }>("select status from profiles where id = ?", id).status).toBe("approved");
      expect(runs()).toEqual([{ user_id: id, subject_ref: "approved", status: "waiting" }]);
      expect((await signIn("rosa@x.test", "correct horse")).status).toBe(200);
      expect(runs()).toHaveLength(1);
    });

    it("start none for an imported member signing up at last, nor for one whose approval is older than a day", async () => {
      db.prepare("insert into legacy_members (legacy_id, email, full_name) values ('m-1', 'rosa@x.test', 'Rosa')").run();
      db.prepare(`insert into applications (email, full_name, status) values ('rosa@x.test', 'Rosa', 'approved')`).run();
      await signUp("rosa@x.test");
      await confirm(linkIn(sent[0].text));
      expect(runs()).toEqual([]);

      db.prepare(`insert into applications (email, full_name, status) values ('lena@x.test', 'Lena', 'approved')`).run();
      const lena = await signUp("lena@x.test", "Lena Ortiz");
      db.prepare("update automations set status = 'off'").run();
      await confirm(linkIn(sent.at(-1)!.text));
      db.prepare("update automations set status = 'on'").run();
      db.prepare("update profiles set member_since = '2020-01-01T00:00:00.000Z' where id = ?").run(lena);
      expect((await signIn("lena@x.test", "correct horse")).status).toBe(200);
      expect(runs()).toEqual([]);
    }, 30_000); // two sign-ups and a sign-in, each hashing a password: past 5 s when the gate runs everything at once
  });

  it("signing in leaves the photo waiting for her to answer about, and lets it go when she has a portrait of her own (0074, 0080)", async () => {
    vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-auth-photo-")));
    db.prepare("insert into legacy_members (legacy_id, email, full_name, photo_path) values ('m-1', 'rosa@x.test', 'Rosa', 'waiting-1/avatar-1.png')").run();
    writeMedia("avatars", "waiting-1/avatar-1.png", TINY.png);
    const id = await signUp("rosa@x.test");
    const photo = () => row<{ p: string | null }>("select avatar_path as p from profiles where id = ?", id).p;
    expect((await signIn("rosa@x.test", "correct horse")).status).toBe(403);
    expect(photo()).toBeNull();
    await confirm(linkIn(sent[0].text));
    expect((await signIn("rosa@x.test", "correct horse")).status).toBe(200);
    const waits = () => [row<{ p: string | null }>("select photo_path as p from legacy_members").p, existsSync(mediaFile("avatars", "waiting-1/avatar-1.png")!)];
    expect([photo(), ...waits()]).toEqual([null, "waiting-1/avatar-1.png", true]);
    db.prepare("update profiles set avatar_path = ? where id = ?").run(`${id}/avatar-1.png`, id);
    expect((await signIn("rosa@x.test", "correct horse")).status).toBe(200);
    expect([photo(), ...waits()]).toEqual([`${id}/avatar-1.png`, null, false]);
  });

  it("a claim that fails never fails the sign-in, and logs no address", async () => {
    const id = await signUp("rosa@x.test");
    await confirm(linkIn(sent[0].text));
    // With a portrait of her own, what waits for her is looked up to be let go.
    db.prepare("update profiles set avatar_path = ? where id = ?").run(`${id}/avatar-1.png`, id);
    db.exec("drop table legacy_members");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      expect((await signIn("rosa@x.test", "correct horse")).status).toBe(200);
      // Her records and her waiting portrait, each on its own.
      expect(logged.mock.calls.map(([line]) => line)).toEqual(["[claim] failed at sign-in:", "[claim] photo failed at sign-in:"]);
      expect(JSON.stringify(logged.mock.calls).toLowerCase()).not.toContain("rosa");
    } finally {
      logged.mockRestore();
    }
  });


  it("lands every confirmation link on /confirm-email, its token in the fragment; a link from before opens it and verifies nothing", async () => {
    const id = await signUp("rosa@x.test");
    await signIn("rosa@x.test", "correct horse"); // unverified: a second link, sent by sign-in
    expect(sent.map((m) => new URL(linkIn(m.text))).map((u) => `${u.origin}${u.pathname}${u.search}`)).toEqual([`${APP}/confirm-email`, `${APP}/confirm-email`]);
    const token = tokenIn(linkIn(sent[1].text));
    const old = await auth.handler(new Request(`${APP}/api/auth/verify-email?token=${token}&callbackURL=%2Fverified`));
    expect(old.status).toBe(302);
    expect(old.headers.get("location")).toBe(`${APP}/confirm-email#token=${token}`);
    expect(old.headers.get("set-cookie") ?? "").not.toMatch(/session_token=/);
    expect(row(`select emailVerified from "user" where id = ?`, id)).toEqual({ emailVerified: 0 });
  });

  it("resets a password through an emailed link at APP_URL", async () => {
    await signUp("rosa@x.test");
    await confirm(linkIn(sent[0].text));
    await auth.api.requestPasswordReset({ body: { email: "rosa@x.test", redirectTo: "/reset-password" } });
    const link = linkIn(sent[1].text);
    expect(link.startsWith(`${APP}/api/auth/reset-password/`)).toBe(true);
    await auth.api.requestPasswordReset({ body: { email: "rosa@x.test", redirectTo: "/reset-password" } });
    await auth.api.resetPassword({ body: { newPassword: "a new password", token: tokenIn(link) } });
    // The other link she was sent is dead with it: an older mail can't change the password again.
    await expect(auth.api.resetPassword({ body: { newPassword: "a third password", token: tokenIn(linkIn(sent[2].text)) } })).rejects.toMatchObject({ statusCode: 400 });
    expect((await signIn("rosa@x.test", "a new password")).status).toBe(200);
    expect((await signIn("rosa@x.test", "correct horse")).status).toBe(401);
  });

  it("allows 20 password sign-ins per IP per 10 minutes, then refuses until the window passes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const statuses: number[] = [];
      // A new address each time, so the per-account ceiling (ceilings.ts) is not what refuses.
      for (let i = 0; i < 21; i++) statuses.push((await signIn(`nobody${i}@x.test`, "wrong password", "198.51.100.7")).status);
      expect(statuses.slice(0, 20)).toEqual(Array(20).fill(401));
      expect(statuses[20]).toBe(429);
      vi.advanceTimersByTime(9 * 60_000);
      expect((await signIn("late1@x.test", "wrong password", "198.51.100.7")).status).toBe(429);
      vi.advanceTimersByTime(2 * 60_000);
      expect((await signIn("late2@x.test", "wrong password", "198.51.100.7")).status).toBe(401);
    } finally {
      vi.useRealTimers();
    }
  }, 30_000); // every refused attempt still hashes a password

  it("allows 10 sign-ups per IP per 10 minutes", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await auth.handler(new Request(`${APP}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: APP, "cf-connecting-ip": "198.51.100.8" },
        body: JSON.stringify({ email: `new${i}@x.test`, password: "correct horse", name: "New Member" }),
      }))).status);
    }
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(200));
    expect(statuses[10]).toBe(429);
  }, 30_000); // every refused attempt still hashes a password
});

// A-01: Better Auth shares the app's one connection. With adapter transactions on, a sign-up held one open across
// the password hash, another request's write joined it, and a failed sign-up rolled both back.
describe("one connection, two requests", () => {
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  const message = (n: number) =>
    db.prepare("insert into inbox_messages (kind, name, email, topic, message) values ('contact', 'Ada', 'ada@x.test', 'Membership', ?)").run(`message ${n}`);

  /** Stores a message on every turn of the event loop until the sign-up settles, as other requests would. */
  async function writeDuring(signUp: Promise<unknown>) {
    let settled = false;
    const outcome = signUp.then(() => "ok", () => "failed").finally(() => { settled = true; });
    let written = 0;
    let sawTransaction = false;
    while (!settled) {
      sawTransaction ||= db.isTransaction;
      message(written++);
      await tick();
    }
    return { outcome: await outcome, written, sawTransaction };
  }
  const stored = () => row<{ n: number }>("select count(*) as n from inbox_messages").n;

  it("a sign-up that fails after hashing the password takes no other request's write with it", async () => {
    db.exec(`create trigger test_no_account before insert on account begin select raise(abort, 'no account today'); end`);
    const { outcome, written, sawTransaction } = await writeDuring(
      auth.api.signUpEmail({ body: { email: "rosa@x.test", password: "correct horse", name: "Rosa Diaz" } }),
    );
    expect(outcome).toBe("failed");
    expect(written).toBeGreaterThan(1); // the hash takes several turns, so some writes fell inside the sign-up
    expect(stored()).toBe(written);
    expect(sawTransaction).toBe(false);
  });

  it("a sign-up that succeeds never holds a transaction another request could join", async () => {
    const { outcome, written, sawTransaction } = await writeDuring(
      auth.api.signUpEmail({ body: { email: "rosa@x.test", password: "correct horse", name: "Rosa Diaz" } }),
    );
    expect(outcome).toBe("ok");
    expect(sawTransaction).toBe(false);
    expect(stored()).toBe(written);
    expect(row(`select count(*) as n from "user" where email = 'rosa@x.test'`)).toEqual({ n: 1 });
  });
});

describe("rate-limit buckets behind Cloudflare → Caddy", () => {
  // Caddy's x-forwarded-for carries Cloudflare's edge address, shared by many members; cf-connecting-ip is theirs.
  // A new address each time, so the per-account ceiling (ceilings.ts) is not what refuses.
  let tried = 0;
  const attempt = (headers: Record<string, string>) =>
    auth.handler(new Request(`${APP}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: APP, ...headers },
      body: JSON.stringify({ email: `nobody${tried++}@x.test`, password: "wrong password" }),
    })).then((r) => r.status);
  const edge = "172.70.1.1";

  it("count per cf-connecting-ip, not per shared x-forwarded-for", async () => {
    const first: number[] = [];
    for (let i = 0; i < 21; i++) first.push(await attempt({ "cf-connecting-ip": "198.51.100.21", "x-forwarded-for": edge }));
    expect(first).toContain(429);
    expect(await attempt({ "cf-connecting-ip": "198.51.100.22", "x-forwarded-for": edge })).toBe(401);
    expect(await attempt({ "cf-connecting-ip": "198.51.100.21", "x-forwarded-for": "172.70.9.9" })).toBe(429);
  }, 30_000); // every refused attempt still hashes a password

  it("never read a sender's x-forwarded-for: a new value earns no new bucket (audit A-05)", async () => {
    for (let i = 0; i < 20; i++) await attempt({ "cf-connecting-ip": "198.51.100.31", "x-forwarded-for": `198.51.100.${100 + i}` });
    expect(await attempt({ "cf-connecting-ip": "198.51.100.31", "x-forwarded-for": "192.0.2.1" })).toBe(429);
  }, 30_000); // every refused attempt still hashes a password

  it("are configured to read only the header CLIENT_IP_HEADER names, cf-connecting-ip unless set", () => {
    expect(auth.options.advanced?.ipAddress?.ipAddressHeaders).toEqual(["cf-connecting-ip"]);
    vi.stubEnv("CLIENT_IP_HEADER", "x-real-ip");
    expect(createAuth(db).options.advanced?.ipAddress?.ipAddressHeaders).toEqual(["x-real-ip"]);
  });
});

describe("confirming an address takes its password (audit A-09)", () => {
  const verified = (id: string) => row<{ emailVerified: number }>(`select emailVerified from "user" where id = ?`, id).emailVerified;
  const status = (id: string) => row<{ status: string }>(`select status from profiles where id = ?`, id).status;

  // B's reproduction: a stranger signs up first with an approved applicant's address and her own password.
  async function squatted() {
    db.prepare(`insert into applications (email, full_name, status) values ('rosa@x.test', 'Rosa', 'approved')`).run();
    const id = await signUp("rosa@x.test", "Not Rosa", "stranger's password");
    return { id, link: linkIn(sent[0].text) };
  }

  it("the member's click alone verifies nothing: the stranger's password doesn't sign in and the account stays pending", async () => {
    const { id, link } = await squatted();
    await expect(auth.api.verifyEmail({ query: { token: tokenIn(link) } })).rejects.toThrow();
    await expect(confirm(link, "rosa's own password")).rejects.toMatchObject({ status: 401, code: "WRONG_PASSWORD" });
    expect(verified(id)).toBe(0);
    expect(status(id)).toBe("pending");
    expect((await signIn("rosa@x.test", "stranger's password")).status).toBe(403);
  });

  it("\"I don't know it\" sends a reset; once she saves a password she is verified, approved and signs in, with no third email", async () => {
    const { id, link } = await squatted();
    expect(await confirmEmail(auth, tokenIn(link), { forgot: true })).toEqual({ status: "reset", cookies: [] });
    expect(verified(id)).toBe(0);
    expect(sent.map((m) => [m.to, m.subject])).toEqual([["rosa@x.test", "Confirm your email"], ["rosa@x.test", "Reset your password"]]);
    // As the reset page sends it: the answer itself signs her in.
    const reset = await auth.handler(new Request(`${APP}/api/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: APP, "cf-connecting-ip": `203.0.113.${testIp}` },
      body: JSON.stringify({ newPassword: "rosa's own password", token: tokenIn(linkIn(sent[1].text)) }),
    }));
    expect(reset.status).toBe(200);
    expect(reset.headers.getSetCookie().join("; ")).toMatch(/session_token=/);
    expect(verified(id)).toBe(1);
    expect(status(id)).toBe("approved");
    expect((await signIn("rosa@x.test", "rosa's own password")).status).toBe(200);
    expect((await signIn("rosa@x.test", "stranger's password")).status).toBe(401);
    expect(sent).toHaveLength(2);
  });

  it("the password chosen at sign-up confirms and signs her in; the link again changes nothing", async () => {
    const id = await signUp("rosa@x.test");
    const first = await confirm(linkIn(sent[0].text));
    expect(first.status).toBe("confirmed");
    expect(first.cookies.join("; ")).toMatch(/session_token=/);
    expect(verified(id)).toBe(1);
    expect(await confirm(linkIn(sent[0].text), "anything")).toEqual({ status: "already", cookies: [] });
  });

  it("a reset of an address already confirmed signs no one in: she logs in with the new password", async () => {
    await signUp("rosa@x.test");
    await confirm(linkIn(sent[0].text));
    await auth.api.requestPasswordReset({ body: { email: "rosa@x.test", redirectTo: "/reset-password" } });
    const reset = await auth.handler(new Request(`${APP}/api/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: APP, "cf-connecting-ip": `203.0.113.${testIp}` },
      body: JSON.stringify({ newPassword: "a new password", token: tokenIn(linkIn(sent[1].text)) }),
    }));
    expect(reset.status).toBe(200);
    expect(reset.headers.getSetCookie().join("; ")).not.toMatch(/session_token=[^;]/);
  });

  it("a reset that lands between the password check and the session leaves no session from the old password", async () => {
    const id = await signUp("rosa@x.test");
    const ctx = await auth.$context;
    const verify = ctx.password.verify;
    // The reset finishes while the typed password is being checked.
    ctx.password.verify = async (input) => {
      const ok = await verify(input);
      db.prepare("update account set password = 'replaced by a reset' where userId = ? and providerId = 'credential'").run(id);
      return ok;
    };
    try {
      await expect(confirm(linkIn(sent[0].text))).rejects.toMatchObject({ status: 409, code: "PASSWORD_CHANGED" });
    } finally {
      ctx.password.verify = verify;
    }
    expect(row(`select count(*) as n from session where userId = ?`, id)).toEqual({ n: 0 });
  });

  it("a wrong password counts against the account's sign-in ceiling", async () => {
    await signUp("rosa@x.test");
    const link = linkIn(sent[0].text);
    for (let i = 0; i < 10; i++) await expect(confirm(link, "wrong password")).rejects.toMatchObject({ code: "WRONG_PASSWORD" });
    await expect(confirm(link)).rejects.toMatchObject({ status: 429, code: "TOO_MANY_ATTEMPTS" });
  }, 60_000); // every attempt hashes a password

  it("POST /api/confirm-email answers { status } with the session cookie, or { error, code }", async () => {
    await signUp("rosa@x.test");
    const token = tokenIn(linkIn(sent[0].text));
    const post = (body: object) => {
      const text = JSON.stringify(body);
      return confirmEmailRequest(auth, new Request(`${APP}/api/confirm-email`, { method: "POST", body: text,
        headers: { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(text)), "cf-connecting-ip": `203.0.113.${testIp}` } }));
    };
    const answer = async (res: Response) => [res.status, await res.json()];
    expect(await answer(await post({ token }))).toEqual([400, { error: "Enter your password.", code: "PASSWORD_REQUIRED" }]);
    expect(await answer(await post({ token: "nope", password: "correct horse" }))).toEqual([400, { error: "This confirmation link isn’t valid.", code: "INVALID_TOKEN" }]);
    expect(await answer(await post({ token, password: "wrong password" }))).toMatchObject([401, { code: "WRONG_PASSWORD" }]);
    const ok = await post({ token, password: "correct horse" });
    expect(await answer(ok.clone())).toEqual([200, { status: "confirmed" }]);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(ok.headers.getSetCookie().join("; ")).toMatch(/session_token=/);
  });

  it("POST /api/confirm-email: 10 password tries per client IP per 10 minutes, and \"I don't know it\" stays open after them", async () => {
    await signUp("rosa@x.test");
    const token = tokenIn(linkIn(sent[0].text));
    const post = (body: object, ip: string) => {
      const text = JSON.stringify(body);
      return confirmEmailRequest(auth, new Request(`${APP}/api/confirm-email`, { method: "POST", body: text,
        headers: { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(text)), "cf-connecting-ip": ip } }));
    };
    const burst = `198.51.100.${testIp}`;
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await post({ token: "nope", password: "x" }, burst)).status);
    expect(statuses).toEqual([...Array(10).fill(400), 429]);
    expect((await post({ token: "nope", password: "x" }, `198.51.100.${testIp + 100}`)).status).toBe(400);
    const reset = await post({ token, forgot: true }, burst);
    expect([reset.status, await reset.json()]).toEqual([200, { status: "reset" }]);
  });
});

describe("failed sign-ins per account (audit A-05, migration 0029)", () => {
  it("refuses an account after 10 wrong passwords from any addresses, the right one too, until 15 minutes have passed", async () => {
    await signUp("rosa@x.test");
    await confirm(linkIn(sent[0].text));
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      for (let i = 0; i < 10; i++) expect((await signIn("rosa@x.test", "wrong password", `192.0.2.${i + 1}`)).status).toBe(401);
      const refused = await signIn("ROSA@x.test", "correct horse", "192.0.2.50");
      expect(refused.status).toBe(429);
      expect(await refused.json()).toMatchObject({ code: "TOO_MANY_ATTEMPTS" });
      await signUp("ana@x.test", "Ana Ruiz");
      expect((await signIn("ana@x.test", "wrong password", "192.0.2.51")).status).toBe(401);
      vi.advanceTimersByTime(15 * 60_000 + 1);
      expect((await signIn("rosa@x.test", "correct horse", "192.0.2.52")).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  }, 60_000); // every attempt hashes a password

  it("keeps a hash of the address typed, never the address, and counts an unknown one the same way", async () => {
    expect((await signIn("nobody-here@x.test", "wrong password", "192.0.2.60")).status).toBe(401);
    const rows = db.prepare("select kind, target from failed_attempts").all() as { kind: string; target: string }[];
    expect(rows).toEqual([{ kind: "sign-in", target: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
    expect(db.prepare("select count(*) as n from failed_attempts where target like '%nobody%'").get()).toEqual({ n: 0 });
  });

  it("holds concurrent wrong passwords to the ceiling: they can't all pass the check before one is counted", async () => {
    await signUp("rosa@x.test");
    await confirm(linkIn(sent[0].text));
    const statuses = await Promise.all(Array.from({ length: 15 }, (_, i) => signIn("rosa@x.test", "wrong password", `192.0.2.${100 + i}`).then((r) => r.status)));
    expect(statuses.filter((s) => s === 401)).toHaveLength(10);
    expect(statuses.filter((s) => s === 429)).toHaveLength(5);
  }, 60_000); // every attempt hashes a password

  it("a password reset ends the lockout: the new password signs her in at once", async () => {
    await signUp("rosa@x.test");
    await confirm(linkIn(sent[0].text));
    for (let i = 0; i < 10; i++) await signIn("rosa@x.test", "wrong password", `192.0.2.${150 + i}`);
    expect((await signIn("rosa@x.test", "correct horse", "192.0.2.170")).status).toBe(429);
    await auth.api.requestPasswordReset({ body: { email: "rosa@x.test", redirectTo: "/reset-password" } });
    await auth.api.resetPassword({ body: { newPassword: "a new password", token: tokenIn(linkIn(sent.at(-1)!.text)) } });
    expect((await signIn("rosa@x.test", "a new password", "192.0.2.171")).status).toBe(200);
  }, 60_000); // every attempt hashes a password

  it("counts neither a right password nor an unverified account's refusal", async () => {
    await signUp("rosa@x.test");
    expect((await signIn("rosa@x.test", "correct horse", "192.0.2.70")).status).toBe(403);
    expect(db.prepare("select count(*) as n from failed_attempts").get()).toEqual({ n: 0 });
  });
});

describe("configuration", () => {
  it.each([["production"], ["development"], ["test"]])("refuses a missing or short BETTER_AUTH_SECRET (NODE_ENV=%s)", (mode) => {
    vi.stubEnv("NODE_ENV", mode);
    vi.stubEnv("BETTER_AUTH_SECRET", "");
    expect(() => createAuth(db)).toThrow(/BETTER_AUTH_SECRET/);
    vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(31));
    expect(() => createAuth(db)).toThrow(/at least 32/);
    vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(32));
    expect(() => createAuth(db)).not.toThrow();
  });

  it("is checked when the server starts, not on the first sign-in", () =>
    expect(readFileSync("src/server.ts", "utf8")).toMatch(/^authSecret\(\);$/m));

  it("trusts APP_URL, plus the dev server only outside production", async () => {
    expect(auth.options.trustedOrigins).toEqual([APP]);
    vi.stubEnv("NODE_ENV", "development");
    expect(createAuth(db).options.trustedOrigins).toEqual([APP, "http://localhost:8080"]);
    // A loopback APP_URL is trusted under both names, which a browser treats as different origins.
    vi.stubEnv("APP_URL", "http://127.0.0.1:5199");
    expect(createAuth(db).options.trustedOrigins).toEqual(["http://127.0.0.1:5199", "http://localhost:5199", "http://localhost:8080"]);
  });

  it("offers Google only when both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set", () => {
    expect(auth.options.socialProviders).toEqual({});
    vi.stubEnv("GOOGLE_CLIENT_ID", "id");
    expect(createAuth(db).options.socialProviders).toEqual({});
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
    expect(createAuth(db).options.socialProviders).toMatchObject({ google: { clientId: "id", clientSecret: "secret" } });
  });
});

describe("delete my account (POST /api/auth/delete-user)", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "twc-delete-"));
    vi.stubEnv("DATA_DIR", dir);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  async function signedIn(email: string) {
    const id = await signUp(email);
    await confirm(linkIn(sent.at(-1)!.text));
    const res = await signIn(email, "correct horse");
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    return { id, cookie };
  }
  const del = async (cookie: string, body: Record<string, unknown>) => {
    const res = await auth.handler(new Request(`${APP}/api/auth/delete-user`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: APP, Cookie: cookie, "cf-connecting-ip": `203.0.113.${testIp}` },
      body: JSON.stringify(body),
    }));
    return { status: res.status, body: (await res.json().catch(() => null)) as { code?: string } | null };
  };
  const users = (id: string) => (db.prepare(`select count(*) as n from "user" where id = ?`).get(id) as { n: number }).n;
  const put = (...parts: string[]) => {
    mkdirSync(join(dir, "uploads", ...parts.slice(0, -1)), { recursive: true });
    writeFileSync(join(dir, "uploads", ...parts), "x");
  };

  it("with her password: deletes her, her profile, her applications (by account or email) and her upload folders", async () => {
    const rosa = await signedIn("rosa@x.test");
    const lena = await signedIn("lena@x.test");
    const app = (email: string, user: string | null) =>
      db.prepare(`insert into applications (email, full_name, user_id) values (?, 'A', ?) returning id`).get(email, user) as { id: string };
    const mine = app("ROSA@x.test", null);
    app("rosa.old@x.test", rosa.id);
    app("lena@x.test", lena.id);
    db.prepare(`insert into admin_notes (application_id, body) values (?, 'note')`).run(mine.id);
    put("avatars", rosa.id, "portrait-1.webp"); put("feed", rosa.id, "p-1.webp"); put("avatars", lena.id, "portrait-1.webp");

    expect(await del(rosa.cookie, { password: "correct horse" })).toEqual({ status: 200, body: { success: true, message: "User deleted" } });
    expect(users(rosa.id)).toBe(0);
    expect(row(`select count(*) as n from profiles where id = ?`, rosa.id)).toEqual({ n: 0 });
    expect(row(`select count(*) as n from session where userId = ?`, rosa.id)).toEqual({ n: 0 });
    expect(db.prepare(`select email from applications`).all()).toEqual([{ email: "lena@x.test" }]);
    expect(row(`select count(*) as n from admin_notes`)).toEqual({ n: 0 });
    expect(existsSync(join(dir, "uploads", "avatars", rosa.id))).toBe(false);
    expect(existsSync(join(dir, "uploads", "feed", rosa.id))).toBe(false);
    expect(existsSync(join(dir, "uploads", "avatars", lena.id, "portrait-1.webp"))).toBe(true);
    expect(users(lena.id)).toBe(1);
  });

  it("deletes her imported record too, so a declined imported member can't come back approved by signing up again", async () => {
    db.prepare(`insert into legacy_members (legacy_id, email, full_name, bio, member_since) values ('m-1', 'rosa@x.test', 'Rosa', 'Old bio', '2020-01-01')`).run();
    db.prepare(`insert into legacy_members (legacy_id, email, full_name) values ('m-2', 'lena@x.test', 'Lena')`).run();
    const rosa = await signedIn("rosa@x.test");
    expect(row(`select status from profiles where id = ?`, rosa.id)).toEqual({ status: "approved" });
    db.prepare(`update profiles set status = 'declined' where id = ?`).run(rosa.id);

    expect((await del(rosa.cookie, { password: "correct horse" })).status).toBe(200);
    expect(db.prepare(`select legacy_id from legacy_members`).all()).toEqual([{ legacy_id: "m-2" }]);

    const again = await signedIn("rosa@x.test");
    expect(row(`select status, bio, member_since from profiles where id = ?`, again.id)).toEqual({ status: "pending", bio: "", member_since: null });
  });

  it("deletes her waitlist places, as a member and any she joined as a guest with her email (0021)", async () => {
    const rosa = await signedIn("rosa@x.test");
    const wait = (uid: string, email: string, user: string | null) =>
      db.prepare(`insert into event_waitlist (event_uid, email, name, user_id) values (?, ?, 'R', ?)`).run(uid, email, user);
    wait("evt1", "rosa@x.test", rosa.id);
    wait("evt2", "rosa@x.test", null);
    wait("evt1", "lena@x.test", null);
    expect((await del(rosa.cookie, { password: "correct horse" })).status).toBe(200);
    expect(db.prepare(`select event_uid, email from event_waitlist`).all().map((r) => ({ ...r }))).toEqual([{ event_uid: "evt1", email: "lena@x.test" }]);
  });

  it("deletes her members' calendar link with her (0025)", async () => {
    const rosa = await signedIn("rosa@x.test");
    const lena = await signedIn("lena@x.test");
    const feed = (user: string, hash: string) => db.prepare(`insert into calendar_feeds (user_id, token_hash) values (?, ?)`).run(user, hash);
    feed(rosa.id, "a".repeat(64));
    feed(lena.id, "b".repeat(64));
    expect((await del(rosa.cookie, { password: "correct horse" })).status).toBe(200);
    expect(db.prepare(`select user_id from calendar_feeds`).all().map((r) => ({ ...r }))).toEqual([{ user_id: lena.id }]);
  });

  it("erases her messages, form answers and tokens too, removing the account row itself before Better Auth's own delete, which finds nothing and doesn't fail (A-22)", async () => {
    const rosa = await signedIn("rosa@x.test");
    const lena = await signedIn("lena@x.test");
    db.prepare(`insert into custom_forms (id, slug, name, questions) values ('form0001', 'salon', 'F', '[]')`).run();
    for (const email of ["Rosa@x.test", "lena@x.test"]) {
      db.prepare(`insert into inbox_messages (kind, name, email, topic, message) values ('contact', 'N', ?, 'Press', 'hi')`).run(email);
      db.prepare(`insert into custom_form_responses (form_id, form_version, answers, email) values ('form0001', 1, '{}', ?)`).run(email);
    }
    db.prepare(`insert into verification (id, identifier, value, expiresAt, createdAt, updatedAt) values ('v1', 'reset-password:t', ?, ?, ?, ?)`)
      .run(rosa.id, "2099-01-01", "2026-01-01", "2026-01-01");
    // erasePerson removes the "user" row in beforeDelete (erase-person.test.ts); Better Auth then deletes it and her
    // sessions again, finds nothing, and still answers success.
    expect(await del(rosa.cookie, { password: "correct horse" })).toEqual({ status: 200, body: { success: true, message: "User deleted" } });
    expect(users(rosa.id)).toBe(0);
    expect(db.prepare("select lower(email) as email from inbox_messages").all().map((r) => ({ ...r }))).toEqual([{ email: "lena@x.test" }]);
    expect(db.prepare("select lower(email) as email from custom_form_responses").all().map((r) => ({ ...r }))).toEqual([{ email: "lena@x.test" }]);
    expect(row(`select count(*) as n from verification where value = ?`, rosa.id)).toEqual({ n: 0 });
    expect(users(lena.id)).toBe(1);
  });

  it("a password account needs its password: none or a wrong one deletes nothing", async () => {
    const rosa = await signedIn("rosa@x.test");
    db.prepare(`insert into applications (email, full_name) values ('rosa@x.test', 'Rosa')`).run();
    put("avatars", rosa.id, "portrait-1.webp");
    expect(await del(rosa.cookie, {})).toMatchObject({ status: 400, body: { code: "PASSWORD_REQUIRED" } });
    expect(await del(rosa.cookie, { password: "" })).toMatchObject({ status: 400, body: { code: "PASSWORD_REQUIRED" } });
    expect(await del(rosa.cookie, { password: "wrong password" })).toMatchObject({ status: 400, body: { code: "INVALID_PASSWORD" } });
    expect(users(rosa.id)).toBe(1);
    expect(row(`select count(*) as n from applications`)).toEqual({ n: 1 });
    expect(existsSync(join(dir, "uploads", "avatars", rosa.id, "portrait-1.webp"))).toBe(true);
  });

  it("allows 5 delete attempts per IP per 10 minutes, so it can't be used to guess her password", async () => {
    const rosa = await signedIn("rosa@x.test");
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await del(rosa.cookie, { password: `wrong ${i}` })).status);
    expect(statuses).toEqual([400, 400, 400, 400, 400, 429]);
    expect(users(rosa.id)).toBe(1);
  }, 30_000); // every attempt hashes a password

  it("signed out, or with a deletion token, deletes nothing", async () => {
    const rosa = await signedIn("rosa@x.test");
    expect((await del("", { password: "correct horse" })).status).toBe(401);
    expect(await del(rosa.cookie, { password: "correct horse", token: "abc" })).toMatchObject({ status: 400, body: { code: "TOKEN_NOT_SUPPORTED" } });
    expect(users(rosa.id)).toBe(1);
  });

  it("an admin can't delete herself this way, even with her password", async () => {
    const rosa = await signedIn("rosa@x.test");
    db.prepare(`insert into user_roles (user_id, role) values (?, 'admin')`).run(rosa.id);
    db.prepare(`insert into applications (email, full_name) values ('rosa@x.test', 'Rosa')`).run();
    put("avatars", rosa.id, "portrait-1.webp");
    expect(await del(rosa.cookie, { password: "correct horse" })).toMatchObject({ status: 403, body: { code: "ADMIN_CANNOT_DELETE" } });
    expect(users(rosa.id)).toBe(1);
    expect(row(`select count(*) as n from applications`)).toEqual({ n: 1 });
    expect(existsSync(join(dir, "uploads", "avatars", rosa.id, "portrait-1.webp"))).toBe(true);
  });

  it("a Google-only account (no password) needs a fresh session: within a day it deletes, after that it's refused", async () => {
    const rosa = await signedIn("rosa@x.test");
    db.prepare(`update account set providerId = 'google', password = null where userId = ?`).run(rosa.id);
    const created = row<{ createdAt: string | number }>(`select createdAt from session where userId = ?`, rosa.id).createdAt;
    const old = new Date(Date.now() - 2 * 86_400_000);
    db.prepare(`update session set createdAt = ? where userId = ?`).run(typeof created === "number" ? old.getTime() : old.toISOString(), rosa.id);
    expect(await del(rosa.cookie, {})).toMatchObject({ status: 400, body: { code: "SESSION_EXPIRED" } });
    expect(users(rosa.id)).toBe(1);
    db.prepare(`update session set createdAt = ? where userId = ?`).run(created, rosa.id);
    expect((await del(rosa.cookie, {})).status).toBe(200);
    expect(users(rosa.id)).toBe(0);
  });
});

describe("account settings: password, and no self-serve email change", () => {
  async function signedIn(email: string, ip = `203.0.113.${testIp}`) {
    await signUp(email);
    await confirm(linkIn(sent.at(-1)!.text));
    const res = await signIn(email, "correct horse", ip);
    return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  }
  const post = async (path: string, cookie: string, body: Record<string, unknown>) => {
    const res = await auth.handler(new Request(`${APP}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: APP, Cookie: cookie, "cf-connecting-ip": `203.0.113.${testIp}` },
      body: JSON.stringify(body),
    }));
    return { status: res.status, body: (await res.json().catch(() => null)) as { code?: string } | null };
  };
  const sessions = () => (db.prepare(`select count(*) as n from session`).get() as { n: number }).n;

  it("changes her password only with the current one, and signs her other devices out", async () => {
    const here = await signedIn("rosa@x.test");
    await signIn("rosa@x.test", "correct horse"); // a second device
    expect(sessions()).toBeGreaterThan(1); // verifying signs in too
    const change = (currentPassword: string) => post("/change-password", here, { currentPassword, newPassword: "a brand new one", revokeOtherSessions: true });
    expect(await change("wrong password")).toMatchObject({ status: 400, body: { code: "INVALID_PASSWORD" } });
    // A reset link still in her mailbox dies with the old password, and a refused change leaves it be.
    const links = () => (db.prepare("select count(*) as n from verification where identifier like 'reset-password:%'").get() as { n: number }).n;
    await auth.api.requestPasswordReset({ body: { email: "rosa@x.test", redirectTo: "/reset-password" } });
    expect(await change("wrong password")).toMatchObject({ status: 400 });
    expect(links()).toBe(1);
    expect((await change("correct horse")).status).toBe(200);
    expect(links()).toBe(0);
    expect(sessions()).toBe(1);
    expect((await signIn("rosa@x.test", "correct horse")).status).toBe(401);
    expect((await signIn("rosa@x.test", "a brand new one")).status).toBe(200);
  }, 30_000); // every attempt hashes a password

  it("allows 5 password changes per IP per 10 minutes, so it can't be used to guess her password", async () => {
    const here = await signedIn("rosa@x.test");
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await post("/change-password", here, { currentPassword: `wrong ${i}`, newPassword: "a brand new one" })).status);
    expect(statuses).toEqual([400, 400, 400, 400, 400, 429]);
  }, 30_000);

  it("has no change-email: an address links her applications, imported record, RSVPs and newsletter", async () => {
    const here = await signedIn("rosa@x.test");
    expect((await post("/change-email", here, { newEmail: "new@x.test" })).status).toBe(400);
    expect(db.prepare(`select email from "user"`).all().map((r) => ({ ...r }))).toEqual([{ email: "rosa@x.test" }]);
    expect(sent.filter((m) => m.to === "new@x.test")).toEqual([]);
  });
});
