// Server-only: Better Auth on the app's SQLite database. Served at /api/auth/* (src/routes/api/auth/$.ts);
// server functions read the session through src/server/context.server.ts.
import { createHash } from "node:crypto";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { twoFactor } from "better-auth/plugins";
import { NodeSqliteDialect } from "@better-auth/kysely-adapter/node-sqlite-dialect";
import { afterAccountDelete, beforeAccountDeleteEverywhere, hasPassword } from "./account-delete";
import { grantListedAdmin } from "./admin-emails";
import { getDb, type DB } from "./db";
import { appUrl } from "./email";
import { notifyNow } from "./notify";
import { resetText, signInCodeText, verificationText } from "./auth-texts";
import { clearFailures, release, reserve } from "./ceilings";
import { assertStillProven, beforeVerification, confirming, credentialHash } from "./confirm-email";
import { rateLimit } from "./request";
import { clientIpHeader, trustedOrigins } from "./config";
import { authSecret } from "./secret";
import { startIfNewlyApproved, statusOf } from "@/features/automations/engine.server";
import { claimForAccount } from "@/features/members/claim";
import { settleWaitingPhotos } from "@/features/members/claim-photo";
import { NAME_MAX } from "@/features/members/profile-name";

const env = (name: string) => process.env[name] || undefined;

// Every confirmation link, whichever flow sent it (sign-up, an unverified sign-in, a resend), opens /confirm-email,
// which asks for the password before anything is verified (confirm-email.ts, audit A-09). The token rides in the
// fragment, which no request, log or Referer carries.
const confirmPage = (token: string) => `${appUrl()}/confirm-email#token=${encodeURIComponent(token)}`;

/** Better Auth's own context, for the hooks that need its adapter or password check after it is built. */
type Late = { internalAdapter: { updateUser(id: string, data: { emailVerified: boolean }): Promise<unknown> }; password: { verify(input: { hash: string; password: string }): Promise<boolean> } };


/** An address on ADMIN_EMAILS gets the admin role at sign-in; a failure never fails the sign-in (startup tries again). */
function grantAtSignIn(db: DB, userId: string): void {
  try {
    if (grantListedAdmin(db, userId)) console.info("[admins] an account on ADMIN_EMAILS is now an admin");
  } catch (error) {
    console.error("[admins] grant failed at sign-in:", error instanceof Error ? error.name : "error");
  }
}

/** A failed claim never fails the sign-in: she is signed in, and the next sign-in or an admin's decision tries again. */
function claimAtSignIn(db: DB, userId: string): void {
  try {
    const before = statusOf(db, userId);
    claimForAccount(db, userId);
    // The welcome automations of a member whom an approved application (not an imported record) has just made one: the
    // database's sign-up triggers and the claim approve her without passing reviewApplication. Only from the moment
    // she became one (her status before this claim, or the automations already on at her approval); once only.
    startIfNewlyApproved(db, userId, before);
    // A card saved under an application she had before her account (membership payments): her start, when owed.
    void import("@/features/billing/start.server").then(({ startIfOwed }) => startIfOwed(db, userId, "sign-in")).catch((error: unknown) => {
      console.error("[billing] start check failed at sign-in:", error instanceof Error ? error.name : "error");
    });
  } catch (error) {
    console.error("[claim] failed at sign-in:", error instanceof Error ? error.name : "error");
  }
  try {
    // A portrait an admin uploaded before she had an account (0074, 0080): with one of her own it is let go, else /account asks.
    settleWaitingPhotos(db, userId);
  } catch (error) {
    console.error("[claim] photo failed at sign-in:", error instanceof Error ? error.name : "error");
  }
}

/** The address a sign-in names, as the ceilings count it (ceilings.ts lower-cases and hashes it). */
const signInEmail = (body: unknown) => {
  const email = (body as { email?: unknown } | null)?.email;
  return typeof email === "string" ? email.slice(0, 320) : "";
};

/**
 * The endpoints that make a session by passing a second factor: the emailed code at sign-in and on turning it on
 * (verify-otp), and a backup code saved while the club used authenticator apps (verify-backup-code).
 */
const SECOND_FACTOR_PATHS = new Set(["/two-factor/verify-otp", "/two-factor/verify-backup-code"]);
/** The plugin's endpoints anyone may call; every other one (the authenticator's, turning it off, new backup codes) is refused. */
const OPEN_TWO_FACTOR_PATHS = new Set([...SECOND_FACTOR_PATHS, "/two-factor/send-otp"]);
/** How long an emailed code works, in minutes, and how many a single account is sent at most per window. */
export const SIGN_IN_CODE_MINUTES = 10;
const CODES_PER_ACCOUNT = { max: 5, windowMs: 15 * 60_000 };
/**
 * How long the step after her password lasts (Better Auth's two-factor cookie and its record), in seconds. A code is
 * sent only while at least a code's lifetime is left of it, so a code always works as long as its email says.
 */
const CHALLENGE_SECONDS = 30 * 60;
/** How Better Auth stores a code (storeOTP "hashed"), so a code that was never delivered can be taken back. */
const hashedCode = (code: string) => createHash("sha256").update(code).digest("base64url");

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/** The account in the step after her password (Better Auth's signed two-factor cookie), and when that step ends. */
async function pendingSignIn(ctx: HookContext): Promise<{ id: string; email: string; endsAt: number } | null> {
  const id = await ctx.getSignedCookie(ctx.context.createAuthCookie("two_factor").name, ctx.context.secret);
  if (!id) return null;
  const step = await ctx.context.internalAdapter.findVerificationValue(id);
  const endsAt = step ? new Date(step.expiresAt).getTime() : 0;
  if (!step || endsAt <= Date.now()) return null;
  const user = await ctx.context.internalAdapter.findUserById(step.value);
  return user ? { id: user.id, email: user.email, endsAt } : null;
}

export function createAuth(db: DB) {
  const base = appUrl();
  const googleId = env("GOOGLE_CLIENT_ID");
  const googleSecret = env("GOOGLE_CLIENT_SECRET");
  // Called only from hooks, once `auth` below exists.
  const context = (): Promise<Late> => auth.$context;
  // A reset that confirmed her address, by request, so the after-hook can sign her in on its answer.
  const confirmedByReset = new WeakMap<Request, string>();
  // Per account, on top of the per-address limit (rateLimit below), checked before a code is made.
  const codesSent = rateLimit(CODES_PER_ACCOUNT.max, CODES_PER_ACCOUNT.windowMs);
  // A send-otp whose email didn't go, by request, so the after-hook answers with an error instead of the plugin's ok.
  const undelivered = new WeakSet<Request>();
  // A code checked against her account's sign-in ceiling, by request, so the after-hook can give the count back.
  const codeTries = new WeakMap<Request, string>();
  const auth = betterAuth({
    // Better Auth shares the app's one connection, so it must never hold a transaction across an `await` (it would
    // across a password hash): another request's write would join it and be rolled back with a failed sign-up.
    // Handed the connection itself, the adapter turns transactions on with no way to say no, so it gets the same
    // dialect it would build, with them off.
    database: { dialect: new NodeSqliteDialect({ database: db }), type: "sqlite", transaction: false },
    baseURL: base,
    secret: authSecret(),
    trustedOrigins: trustedOrigins(),
    advanced: {
      // UUIDs, so ids imported from Supabase and new ones look alike.
      database: { generateId: "uuid" },
      // Behind Cloudflare → Caddy the socket address is Caddy's, so the visitor is the one header the proxy sets
      // (config.ts), never another a sender could write.
      ipAddress: { ipAddressHeaders: [clientIpHeader()] },
    },
    // ponytail: in-memory counters, one server process; use Better Auth's database storage if that changes.
    // Per client IP: 20 password sign-ins and 10 sign-ups per 10 minutes, not the default 3 per 10 s (~1,000 an hour).
    // Room for a gathering on one venue Wi-Fi (one cf-connecting-ip); the page shows a 429 as a failed sign-in.
    rateLimit: {
      enabled: true,
      // /delete-user and /change-password (Account settings on /account) check her password, so neither can be a
      // faster password oracle than sign-in.
      customRules: {
        "/sign-in/email": { window: 600, max: 20 }, "/sign-up/email": { window: 600, max: 10 },
        "/delete-user": { window: 600, max: 5 }, "/change-password": { window: 600, max: 5 },
        // Each emailed sign-in code is a mail: 5 per address per 10 minutes.
        "/two-factor/send-otp": { window: 600, max: 5 },
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 8,
      revokeSessionsOnPasswordReset: true,
      // A new password ends a lockout (ceilings.ts) and confirms the address: the link came to her mailbox, and the
      // password is now hers, whoever signed up with it ("I don't know it" on /confirm-email, audit A-09).
      // Such a reset also signs her in (the after-hook), so "I don't know it" needs no third email.
      onPasswordReset: async ({ user }, request) => {
        clearFailures(db, "sign-in", user.email);
        if (user.emailVerified) return;
        await (await context()).internalAdapter.updateUser(user.id, { emailVerified: true });
        if (request) confirmedByReset.set(request, user.id);
      },
      sendResetPassword: async ({ user, url }) => {
        void notifyNow({ kind: "account.reset_password", to: user.email, subject: "Reset your password", text: resetText(url) });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      // Verifying flips user.emailVerified; the user_verified trigger (0001_init.sql) then links applications.
      sendVerificationEmail: async ({ user, token }) => {
        void notifyNow({ kind: "account.confirm_email", to: user.email, subject: "Confirm your email", text: verificationText(confirmPage(token)) });
      },
      // Only with the account's password (confirm-email.ts); a bare link verifies nothing.
      beforeEmailVerification: async (user) => {
        const { password } = await context();
        await beforeVerification(db, (hash, typed) => password.verify({ hash, password: typed }), user);
      },
    },
    // A second factor (audit A-23): a 6-digit code emailed at each password sign-in (owner's decision, 2026-12-15:
    // email instead of an authenticator app). Required for admin tools (guard.ts); any account may turn it on. The
    // plugin asks for it on password sign-ins only, so a session is marked by how it was made (databaseHooks), and a
    // Google sign-in is never an admin's. Codes are stored hashed, work for SIGN_IN_CODE_MINUTES and 5 tries; backup
    // codes saved before the change still work once each.
    plugins: [twoFactor({
      issuer: "The Women’s Collective",
      totpOptions: { disable: true },
      twoFactorCookieMaxAge: CHALLENGE_SECONDS,
      otpOptions: {
        storeOTP: "hashed",
        period: SIGN_IN_CODE_MINUTES,
        allowedAttempts: 5,
        // Better Auth stores the new code before calling this, and answers ok whatever happens here: a code whose
        // email didn't go is deleted, so the last delivered one still works, and the after-hook says it failed.
        sendOTP: async ({ user, otp }, ctx) => {
          const result = await notifyNow({ kind: "account.sign_in_code", to: user.email, subject: "Your sign-in code", text: signInCodeText(otp, SIGN_IN_CODE_MINUTES) });
          if (result.sent) return;
          db.prepare("delete from verification where identifier like '2fa-otp-%' and value = ?").run(`${hashedCode(otp)}:0`);
          // sendEmail has logged the failure (its status and code only).
          if (ctx?.request) undelivered.add(ctx.request);
        },
      },
    })],
    session: { additionalFields: { secondFactor: { type: "boolean", required: false, defaultValue: false, input: false } } },
    socialProviders: googleId && googleSecret ? { google: { clientId: googleId, clientSecret: googleSecret } } : {},
    // No change-email (Better Auth's `changeEmail` stays off): an address is how the club links her applications, an
    // imported member's record (claimed and approved on verification, 0004), her Cal RSVPs and waitlist places and the
    // newsletter, so a new address needs its own design first. She asks the club instead (Account settings says so).
    // "Delete my account" on /account. A password account must re-enter its password (Better Auth checks it); a
    // Google-only one has none, so Better Auth's fresh-session rule applies (signed in within the last day).
    // No emailed confirmation, so no deletion tokens either. Admins are refused in beforeDelete.
    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: async (user) => beforeAccountDeleteEverywhere(db, user),
        afterDelete: async (user) => afterAccountDelete(user),
      },
    },
    // profiles.full_name holds 120 characters (0001_init.sql) and user_created copies the name there, so a longer one
    // from the form or from Google would fail the whole sign-up. Cut by code point, as SQLite's length() counts.
    databaseHooks: {
      user: { create: { before: async (user) => ({ data: { ...user, name: [...(user.name ?? "")].slice(0, NAME_MAX).join("") } }) } },
      // Each sign-in gives a verified account the applications and imported record that reached the database after
      // it was made (audit A-08); the sign-up triggers only see an account being made or verified.
      // A confirmation's session is refused if a reset changed the password after it was checked (confirm-email.ts).
      session: {
        create: {
          // Marked only when made by passing a second factor, at sign-in or on turning it on (guard.ts sessionActor),
          // and then dated now: the admin limit counts from her code, and turning it on replaces the session with one
          // that keeps the old session's createdAt (Better Auth 1.7.29).
          before: async (session, endpoint) => {
            assertStillProven(db, session.userId);
            const secondFactor = SECOND_FACTOR_PATHS.has(endpoint?.path ?? "");
            return { data: { ...session, secondFactor, ...(secondFactor ? { createdAt: new Date() } : {}) } };
          },
          after: async (session) => {
            // Before the claim: an account on ADMIN_EMAILS (admin-emails.ts) is an admin from this sign-in on, which
            // this session, made without a second factor, doesn't prove yet (guard.ts asks her to set it up).
            grantAtSignIn(db, session.userId);
            claimAtSignIn(db, session.userId);
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Counted before the password is checked, in one synchronous step, so concurrent tries can't all slip under
        // the ceiling; the after-hook gives the count back unless the answer was a wrong password.
        if (ctx.path === "/sign-in/email" && !reserve(db, "sign-in", signInEmail(ctx.body))) {
          throw new APIError("TOO_MANY_REQUESTS", { code: "TOO_MANY_ATTEMPTS", message: "Too many wrong passwords for this account. Please wait 15 minutes, or reset your password." });
        }
        // A link sent before /confirm-email existed opens it, with its token; nothing is verified here.
        if (ctx.path === "/verify-email" && !confirming()) {
          const token = (ctx.query as { token?: unknown } | undefined)?.token;
          throw ctx.redirect(confirmPage(typeof token === "string" ? token : ""));
        }
        // Of the plugin's endpoints only sending and checking an emailed code, and a saved backup code, are open:
        // turning it off or minting backup codes would let a session that holds her password take it over, so losing
        // her mailbox goes through the club (scripts/reset-second-factor.ts).
        if (ctx.path.startsWith("/two-factor/")) {
          if (!OPEN_TWO_FACTOR_PATHS.has(ctx.path)) {
            throw new APIError("FORBIDDEN", { code: "TWO_FACTOR_MANAGED", message: "Ask the club to reset two-step sign-in." });
          }
          // A code asked for or checked with a session is her turning it on from Account settings (without one it is
          // a sign-in, after her password). Only while it is off, and the code is sent only for her password, so a
          // Google session can't turn it on by itself and become an admin's: the password proves the person, the code
          // her mailbox. The plugin ties the code to the session that asked for it, so checking it asks nothing more.
          const session = ctx.path === "/two-factor/verify-backup-code" ? null : await getSessionFromCtx(ctx);
          if (session) {
            if ((session.user as { twoFactorEnabled?: unknown }).twoFactorEnabled) {
              throw new APIError("FORBIDDEN", { code: "ALREADY_ON", message: "Two-step sign-in is already on." });
            }
            if (ctx.path === "/two-factor/send-otp") {
              const typed = (ctx.body as { password?: unknown } | null)?.password;
              const hash = credentialHash(db, session.user.id);
              const wrong = new APIError("BAD_REQUEST", { code: "INVALID_PASSWORD", message: "That password didn’t match." });
              if (typeof typed !== "string" || !typed || !hash) throw wrong;
              // The same ceiling as signing in, so this is no faster password oracle.
              if (!reserve(db, "sign-in", session.user.email)) {
                throw new APIError("TOO_MANY_REQUESTS", { code: "TOO_MANY_ATTEMPTS", message: "Too many wrong passwords for this account. Please wait 15 minutes." });
              }
              if (!(await (await context()).password.verify({ hash, password: typed }))) throw wrong;
              release(db, "sign-in", session.user.email);
            }
          }
          // Whose code it is: her session's (setting it up) or the step after her password's. Without either the plugin
          // answers for itself.
          const who = session ? { id: session.user.id, email: session.user.email, endsAt: Infinity } : await pendingSignIn(ctx);
          if (!who) return;
          if (ctx.path === "/two-factor/send-otp") {
            if (who.endsAt - Date.now() < SIGN_IN_CODE_MINUTES * 60_000) {
              throw new APIError("UNAUTHORIZED", { code: "SIGN_IN_ENDING", message: "This sign-in is about to time out. Enter your password again." });
            }
            if (!codesSent(who.id)) {
              throw new APIError("TOO_MANY_REQUESTS", { code: "TOO_MANY_CODES", message: "We’ve sent several codes. Use the newest, or wait a few minutes." });
            }
          } else {
            // A wrong code counts against her account like a wrong password, across sign-ins (the plugin counts only
            // within one, or for an account with an authenticator record, which an emailed code never makes).
            if (!reserve(db, "sign-in", who.email)) {
              throw new APIError("TOO_MANY_REQUESTS", { code: "TOO_MANY_ATTEMPTS", message: "Too many wrong codes for this account. Please wait 15 minutes." });
            }
            if (ctx.request) codeTries.set(ctx.request, who.email);
            else release(db, "sign-in", who.email);
          }
        }
        if (ctx.path !== "/delete-user") return;
        const body = (ctx.body ?? {}) as { password?: unknown; token?: unknown };
        if (body.token !== undefined) throw new APIError("BAD_REQUEST", { code: "TOKEN_NOT_SUPPORTED", message: "Deletion links aren’t used here." });
        if (typeof body.password === "string" && body.password) return;
        const session = await getSessionFromCtx(ctx);
        if (session && hasPassword(db, session.user.id)) {
          throw new APIError("BAD_REQUEST", { code: "PASSWORD_REQUIRED", message: "Enter your password to delete your account." });
        }
      }),
      // A wrong password (or no such account: the same 401) keeps its count against the address typed, from any
      // client; any other answer gives it back.
      after: createAuthMiddleware(async (ctx) => {
        const returned = ctx.context.returned;
        if (ctx.path === "/sign-in/email" && !(returned instanceof APIError && returned.statusCode === 401)) release(db, "sign-in", signInEmail(ctx.body));
        // A wrong code (401) keeps its count; any other answer gives it back.
        const tried = ctx.request ? codeTries.get(ctx.request) : undefined;
        if (tried !== undefined && !(returned instanceof APIError && returned.statusCode === 401)) release(db, "sign-in", tried);
        if (ctx.path === "/two-factor/send-otp" && ctx.request && undelivered.has(ctx.request)) {
          throw new APIError("SERVICE_UNAVAILABLE", { code: "CODE_NOT_SENT", message: "We couldn’t send the code just now. Please try again in a minute." });
        }
        const confirmedId = ctx.path === "/reset-password" && ctx.request ? confirmedByReset.get(ctx.request) : undefined;
        if (confirmedId && !(returned instanceof APIError)) {
          const session = await ctx.context.internalAdapter.createSession(confirmedId);
          const user = await ctx.context.internalAdapter.findUserById(confirmedId);
          if (session && user) await setSessionCookie(ctx, { session, user });
        }
      }),
    },
  });
  return auth;
}

let shared: ReturnType<typeof createAuth> | undefined;
export const getAuth = () => (shared ??= createAuth(getDb()));
