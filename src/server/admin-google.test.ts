// Google is the one social sign-in, and a Google-confirmed address on ADMIN_EMAILS is an admin's too (owner's decision,
// 2026-12-21, with the removal of the emailed second step). So what Google may make, link or sign in is pinned in
// auth.server.ts and read here through the real callback: an address Google hasn't verified makes no user, no link and
// no session, and a link needs a row whose address is confirmed here as well. Google itself is stood in for by the one
// request Better Auth makes to it, the code exchange, which answers with an ID token made for the test.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";

const sent = vi.hoisted(() => [] as { to: string; subject: string; text: string }[]);
vi.mock("./email", async (orig) => ({
  ...(await orig<object>()),
  sendEmail: async (mail: { to: string; subject: string; text: string }) => (sent.push(mail), { sent: true }),
}));

import { createDraftAccounts } from "@/features/members/draft-accounts";
import { createAuth } from "./auth.server";
import { confirmEmail } from "./confirm-email";
import { isAdmin, requireAdmin, type Actor } from "./guard";

const APP = "https://club.test";
const PASSWORD = "correct horse";
const OWNER = "owner@club.test";
let db: DB;
let auth: ReturnType<typeof createAuth>;
let ip = 0;
const nextIp = () => `198.51.100.${(ip = (ip % 250) + 1)}`;

const linkIn = (text: string) => text.match(/https?:\/\/\S+/)![0];
const tokenIn = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get("token")!;
const cookieOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !/=$/.test(c)).join("; ");
const rows = (sql: string, ...args: string[]) => db.prepare(sql).all(...args) as Record<string, unknown>[];
const count = (sql: string, ...args: string[]) => (db.prepare(sql).get(...args) as { n: number }).n;

const b64 = (value: object | string) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
/** What Google's token endpoint would answer: the ID token carries the profile the app reads (it is decoded, as Google's own is). */
const googleAnswer = (profile: { sub: string; email: string; verified: boolean; name?: string }) => ({
  access_token: "access", token_type: "Bearer", expires_in: 3600, scope: "openid email profile",
  id_token: [b64({ alg: "RS256", kid: "k" }), b64({
    iss: "https://accounts.google.com", aud: "google-client", sub: profile.sub, email: profile.email,
    email_verified: profile.verified, name: profile.name ?? "Ada", iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
  }), b64("signature")].join("."),
});

/** One Google sign-in through the real routes: the start, then the callback with the state and cookies the start gave. */
async function google(profile: { sub: string; email: string; verified: boolean }, cookie = "") {
  const start = await auth.handler(new Request(`${APP}/api/auth/sign-in/social`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: APP, "cf-connecting-ip": nextIp(), ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ provider: "google", callbackURL: "/account", errorCallbackURL: "/auth" }),
  }));
  const { url } = (await start.json()) as { url: string };
  const state = new URL(url).searchParams.get("state")!;
  vi.stubGlobal("fetch", async (input: unknown) => {
    expect(String(typeof input === "object" && input !== null && "url" in input ? (input as Request).url : input)).toBe("https://oauth2.googleapis.com/token");
    return new Response(JSON.stringify(googleAnswer(profile)), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  const back = await auth.handler(new Request(`${APP}/api/auth/callback/google?code=code&state=${state}`, {
    headers: { Origin: APP, "cf-connecting-ip": nextIp(), cookie: [cookie, cookieOf(start)].filter(Boolean).join("; ") },
  }));
  vi.unstubAllGlobals();
  const sessionCookie = cookieOf(back);
  return { back, location: back.headers.get("location") ?? "", cookie: sessionCookie, failed: new URL(back.headers.get("location") ?? "/", APP).searchParams.get("error") };
}

async function actorOf(cookie: string): Promise<Actor> {
  const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
  return session ? { id: session.user.id, email: session.user.email } : null;
}

/** An account made with a password; `confirmed` turns its address confirmed the way the club does (the link and the password). */
async function local(email: string, confirmed: boolean) {
  await auth.api.signUpEmail({ body: { email, password: PASSWORD, name: "Ada" } });
  const id = (db.prepare(`select id from "user" where email = ?`).get(email) as { id: string }).id;
  if (confirmed) await confirmEmail(auth, tokenIn(linkIn(sent.at(-1)!.text)), { password: PASSWORD });
  return id;
}

const googleLinks = (email: string) => count(`select count(*) as n from account a join "user" u on u.id = a.userId where a.providerId = 'google' and u.email = ?`, email);
const usersAt = (email: string) => count(`select count(*) as n from "user" where email = ?`, email);
const adminRoles = () => count("select count(*) as n from user_roles where role = 'admin'");

beforeEach(() => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("GOOGLE_CLIENT_ID", "google-client");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "google-secret");
  vi.stubEnv("ADMIN_EMAILS", OWNER);
  db = openDb(":memory:");
  auth = createAuth(db);
  sent.length = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("what Google may link is pinned, not left to defaults", () => {
  it("links only to a row confirmed here, trusts no provider's word, and asks Google's own verification of each address", () => {
    expect(auth.options.account?.accountLinking).toEqual({ enabled: true, requireLocalEmailVerified: true });
    expect(auth.options.account?.accountLinking).not.toHaveProperty("trustedProviders");
    expect(auth.options.socialProviders).toMatchObject({ google: { requireEmailVerification: true } });
  });
});

describe("a draft account (0095)", () => {
  const draft = () => {
    db.prepare("insert into applications (email, full_name, status) values ('rosa@club.test', 'Rosa', 'approved')").run();
    createDraftAccounts(db);
  };
  const state = () => rows(`select u.emailVerified as v, p.status, p.directory_visible as listed from "user" u join profiles p on p.id = u.id where u.email = 'rosa@club.test'`);

  it("is accepted by Google once Google verified its address, and stays unlisted", async () => {
    draft();
    const result = await google({ sub: "g-rosa", email: "Rosa@club.test", verified: true });
    expect(result.failed).toBeNull();
    expect((await actorOf(result.cookie))?.email).toBe("rosa@club.test");
    expect(state()).toEqual([{ v: 1, status: "approved", listed: 0 }]);
  });

  it("stays a draft when Google has not verified the address", async () => {
    draft();
    expect((await google({ sub: "g-rosa", email: "rosa@club.test", verified: false })).cookie).toBe("");
    expect(state()).toEqual([{ v: 0, status: "pending", listed: 0 }]);
    expect(googleLinks("rosa@club.test")).toBe(0);
  });

  it("changes nothing for an unconfirmed account somebody made with a password: still refused", async () => {
    await local("ana@club.test", false);
    expect((await google({ sub: "g-ana", email: "ana@club.test", verified: true })).failed).toBe("account_not_linked");
    expect(googleLinks("ana@club.test")).toBe(0);
  });
});

describe("an address Google has not verified", () => {
  it("on ADMIN_EMAILS makes no user, no link, no role and no session", async () => {
    const result = await google({ sub: "g-owner", email: OWNER, verified: false });
    expect(result.failed).toBe("email_not_verified");
    expect(result.cookie).toBe("");
    expect(usersAt(OWNER)).toBe(0);
    expect(count("select count(*) as n from account")).toBe(0);
    expect(count("select count(*) as n from session")).toBe(0);
    expect(adminRoles()).toBe(0);
  });

  it("leaves nothing for the owner's later proof of the mailbox to be taken over by", async () => {
    await google({ sub: "g-stranger", email: OWNER, verified: false });
    // The owner now signs up and confirms the address by mailbox, and is the admin.
    const id = await local(OWNER, true);
    const signIn = await auth.handler(new Request(`${APP}/api/auth/sign-in/email`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: APP, "cf-connecting-ip": nextIp() }, body: JSON.stringify({ email: OWNER, password: PASSWORD }),
    }));
    expect(signIn.status).toBe(200);
    expect(isAdmin(db, await actorOf(cookieOf(signIn)))).toBe(true);
    // Only her password is a way in: the stranger's Google profile, still unverified, gets no session as her.
    expect(googleLinks(OWNER)).toBe(0);
    expect(rows(`select providerId from account where userId = ?`, id)).toEqual([{ providerId: "credential" }]);
    const again = await google({ sub: "g-stranger", email: OWNER, verified: false });
    expect(again.failed).toBe("account_not_linked");
    expect(again.cookie).toBe("");
    expect(googleLinks(OWNER)).toBe(0);
  });

  it("is refused for a confirmed row too: no link and no session", async () => {
    const id = await local("ana@club.test", true);
    // The row exists, so the link rule refuses before the profile gate is asked: no provider is trusted on its word.
    const result = await google({ sub: "g-ana", email: "ana@club.test", verified: false });
    expect(result.failed).toBe("account_not_linked");
    expect(result.cookie).toBe("");
    expect(googleLinks("ana@club.test")).toBe(0);
    expect(rows(`select providerId from account where userId = ?`, id)).toEqual([{ providerId: "credential" }]);
  });

  it("stops a link made while Google said verified from signing in once Google says it is not", async () => {
    await local("ana@club.test", true);
    const linked = await google({ sub: "g-ana", email: "ana@club.test", verified: true });
    expect(linked.cookie).not.toBe("");
    expect(googleLinks("ana@club.test")).toBe(1);
    const later = await google({ sub: "g-ana", email: "ana@club.test", verified: false });
    expect(later.failed).toBe("email_not_verified");
    expect(later.cookie).toBe("");
  });
});

describe("a row whose address is not confirmed here", () => {
  it("on ADMIN_EMAILS gets no link and no session from a verified Google profile, and stays unconfirmed and no admin", async () => {
    // A stranger signed up with the owner's address and never confirmed it; the owner's real Google account then arrives.
    const id = await local(OWNER, false);
    const result = await google({ sub: "g-owner", email: OWNER, verified: true });
    expect(result.failed).toBe("account_not_linked");
    expect(result.cookie).toBe("");
    expect(googleLinks(OWNER)).toBe(0);
    expect(rows(`select providerId from account where userId = ?`, id)).toEqual([{ providerId: "credential" }]);
    expect(db.prepare(`select emailVerified from "user" where id = ?`).get(id)).toEqual({ emailVerified: 0 });
    expect(count("select count(*) as n from session")).toBe(0);
    expect(adminRoles()).toBe(0);
  });
});

describe("a verified Google profile", () => {
  it("on a confirmed admin's row is a normal admin session, linked once", async () => {
    const id = await local(OWNER, true);
    const result = await google({ sub: "g-owner", email: OWNER, verified: true });
    expect(result.failed).toBeNull();
    expect(result.location).toBe("/account");
    const actor = await actorOf(result.cookie);
    expect(actor).toEqual({ id, email: OWNER });
    expect(isAdmin(db, actor)).toBe(true);
    expect(() => requireAdmin(db, actor)).not.toThrow();
    expect(googleLinks(OWNER)).toBe(1);
    const again = await google({ sub: "g-owner", email: OWNER, verified: true });
    expect(again.failed).toBeNull();
    expect(googleLinks(OWNER)).toBe(1);
  });

  it("for a new address on ADMIN_EMAILS makes a confirmed account that is an admin from this sign-in", async () => {
    const result = await google({ sub: "g-owner", email: OWNER, verified: true });
    expect(result.failed).toBeNull();
    const actor = await actorOf(result.cookie);
    expect(actor?.email).toBe(OWNER);
    expect(db.prepare(`select emailVerified from "user" where email = ?`).get(OWNER)).toEqual({ emailVerified: 1 });
    expect(isAdmin(db, actor)).toBe(true);
  });

  it("for an address that is not listed makes a member's account, never an admin's", async () => {
    const result = await google({ sub: "g-ana", email: "ana@club.test", verified: true });
    expect(result.failed).toBeNull();
    expect(isAdmin(db, await actorOf(result.cookie))).toBe(false);
    expect(adminRoles()).toBe(0);
  });
});
