// Server-only: Better Auth on the app's SQLite database. Served at /api/auth/* (src/routes/api/auth/$.ts);
// server functions read the session through src/server/context.server.ts.
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { NodeSqliteDialect } from "@better-auth/kysely-adapter/node-sqlite-dialect";
import { afterAccountDelete, beforeAccountDeleteEverywhere, hasPassword } from "./account-delete";
import { grantListedAdmin } from "./admin-emails";
import { getDb, type DB } from "./db";
import { appUrl } from "./email";
import { notifyNow } from "./notify";
import { acceptDraftText, resetText, verificationText } from "./auth-texts";
import { clearFailures, release, reserve } from "./ceilings";
import { assertStillProven, beforeVerification, confirming } from "./confirm-email";
import { clientIpHeader, trustedOrigins } from "./config";
import { authSecret } from "./secret";
import { startIfNewlyApproved, statusOf } from "@/features/automations/engine.server";
import { claimForAccount } from "@/features/members/claim";
import { guestUntilPaid } from "@/features/billing/guest-until-paid.server";
import { acceptDraftByGoogle, isDraft } from "@/features/members/draft-accounts";
import { settleWaitingPhotos } from "@/features/members/claim-photo";
import { NAME_MAX } from "@/features/members/profile-name";

const env = (name: string) => process.env[name] || undefined;

// Every confirmation link, whichever flow sent it (sign-up, an unverified sign-in, a resend), opens /confirm-email,
// which asks for the password before anything is verified (confirm-email.ts, audit A-09). The token rides in the
// fragment, which no request, log or Referer carries.
const confirmPage = (token: string) => `${appUrl()}/confirm-email#token=${encodeURIComponent(token)}`;

/** Every other password-reset link sent to her, unusable at once: Better Auth deletes only the one pressed. */
const forgetResetLinks = (db: DB, userId: string) => {
  db.prepare("delete from verification where identifier like 'reset-password:%' and value = ?").run(userId);
};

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
    // Approved before she had an account, so by no admin's decision: a Guest until she pays (owner, 2026-12-30).
    guestUntilPaid(db, userId);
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

export function createAuth(db: DB) {
  const base = appUrl();
  const googleId = env("GOOGLE_CLIENT_ID");
  const googleSecret = env("GOOGLE_CLIENT_SECRET");
  // Called only from hooks, once `auth` below exists.
  const context = (): Promise<Late> => auth.$context;
  // A reset that confirmed her address, by request, so the after-hook can sign her in on its answer.
  const confirmedByReset = new WeakMap<Request, string>();
  const sendDraftLink = async (email: string): Promise<void> => {
    await auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } });
  };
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
        forgetResetLinks(db, user.id);
        if (user.emailVerified) return;
        await (await context()).internalAdapter.updateUser(user.id, { emailVerified: true });
        if (request) confirmedByReset.set(request, user.id);
      },
      sendResetPassword: async ({ user, url }) => {
        const draft = isDraft(db, user.id);
        void notifyNow({
          kind: "account.reset_password", to: user.email,
          subject: draft ? "Your Women’s Collective account is ready" : "Reset your password", text: draft ? acceptDraftText(url) : resetText(url),
        });
      },
      // Signing up with an address that has an account answers as for a new one and sends nothing. A draft account
      // (draft-accounts.ts) is hers to accept, so its owner gets the link to choose a password; the one typed at this
      // sign-up is dropped, since nobody proved whose it is.
      onExistingUserSignUp: async ({ user }) => {
        if (isDraft(db, user.id)) await sendDraftLink(user.email);
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      // Verifying flips user.emailVerified; the user_verified trigger (0001_init.sql) then links applications.
      sendVerificationEmail: async ({ user, token }) => {
        // A draft has no password for /confirm-email to ask for: "send it again" sends its own link again.
        if (isDraft(db, user.id)) return sendDraftLink(user.email);
        void notifyNow({ kind: "account.confirm_email", to: user.email, subject: "Confirm your email", text: verificationText(confirmPage(token)) });
      },
      // Only with the account's password (confirm-email.ts); a bare link verifies nothing.
      beforeEmailVerification: async (user) => {
        const { password } = await context();
        await beforeVerification(db, (hash, typed) => password.verify({ hash, password: typed }), user);
      },
    },
    // Google, when set, is the only social sign-in, and an admin can come through it: a Google-confirmed address on
    // ADMIN_EMAILS is an admin from that sign-in on (admin-emails.ts), so what Google may link or create is pinned here
    // rather than left to Better Auth's defaults (owner's decision, 2026-12-21, with the removal of the second step):
    // - an address Google hasn't verified makes no user, no link and no session (`validateUserInfo` below, which runs
    //   before a row is written, so nothing is left for a later mailbox proof to be taken over; `requireEmailVerification`
    //   also refuses a session for a row whose own address isn't confirmed);
    // - Google links to an existing row only when that row's address is confirmed here (`requireLocalEmailVerified`)
    //   and Google verified it too; no `trustedProviders`, so a provider's word alone never skips either check;
    // - a draft account (draft-accounts.ts) is accepted by an address Google verified: it has no password a stranger
    //   could have set, so it is confirmed just before Better Auth looks the row up, and then links as any other.
    account: { accountLinking: { enabled: true, requireLocalEmailVerified: true } },
    socialProviders: googleId && googleSecret ? { google: { clientId: googleId, clientSecret: googleSecret, requireEmailVerification: true,
      mapProfileToUser: (profile) => {
        if (profile.email_verified === true) acceptDraftByGoogle(db, profile.email);
        return {};
      } } } : {},
    // No change-email (Better Auth's `changeEmail` stays off): an address is how the club links her applications, an
    // imported member's record (claimed and approved on verification, 0004), her Cal RSVPs and waitlist places and the
    // newsletter, so a new address needs its own design first. She asks the club instead (Account settings says so).
    // "Delete my account" on /account. A password account must re-enter its password (Better Auth checks it); a
    // Google-only one has none, so Better Auth's fresh-session rule applies (signed in within the last day).
    // No emailed confirmation, so no deletion tokens either. Admins are refused in beforeDelete.
    user: {
      // Runs for each way a social account is about to make a user, link to one or sign in again (`source.method` is
      // `oauth`, the provider's raw profile beside it); a refusal writes nothing and sends her back to /auth.
      validateUserInfo: ({ user, source }) => {
        if (source.method === "oauth" && user.emailVerified !== true) {
          return { error: "email_not_verified", errorDescription: "Google hasn’t confirmed this email address." };
        }
      },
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
          before: async (session) => {
            assertStillProven(db, session.userId);
          },
          after: async (session) => {
            // Before the claim: an account on ADMIN_EMAILS (admin-emails.ts) is an admin from this sign-in on.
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
        // A changed password ends any reset link still out, as a reset does: an old mail can't undo it.
        if (ctx.path === "/change-password" && !(returned instanceof APIError)) {
          const session = await getSessionFromCtx(ctx);
          if (session) forgetResetLinks(db, session.user.id);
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
