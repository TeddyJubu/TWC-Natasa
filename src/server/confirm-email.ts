// Confirming an address proves two things (audit A-09): the mailbox, by the emailed link, and the password, typed on
// /confirm-email. Before, the link alone verified the account, so whoever signed up first with a member's address
// kept her password once she clicked. Now verification runs only inside `confirmEmail`, and Better Auth's
// beforeEmailVerification hook (`beforeVerification`) refuses it unless the password matches. "I don't know it"
// sends a password reset instead, which voids the stranger's password; a reset also verifies the address
// (auth.server.ts), so she ends verified and signed in without a third email.
import { AsyncLocalStorage } from "node:async_hooks";
import { APIError } from "better-auth/api";
import { release, reserve } from "./ceilings";
import type { DB } from "./db";
import { HttpError, checkSize, clientIp, rateLimit, refusal } from "./request";

/** What the one confirmation in progress was sent with, read by the hook; `verified` and `email` are its answers. */
type Proof = { password: string; verified?: { userId: string; hash: string } } | { forgot: true; email?: string };
const proofs = new AsyncLocalStorage<Proof>();

/** True inside `confirmEmail`: anything else that reaches Better Auth's verify-email is an old link. */
export const confirming = () => proofs.getStore() !== undefined;

export const credentialHash = (db: DB, userId: string) =>
  (db.prepare("select password from account where userId = ? and providerId = 'credential' and password is not null").get(userId) as { password: string } | undefined)?.password;

/**
 * Before Better Auth makes the confirmation's session: refuses it when the password checked has changed since (a
 * reset finished in between, revoking sessions, and this one would outlive it). Synchronous, so nothing runs between
 * the read and the insert that follows. Any other session is left alone.
 */
export function assertStillProven(db: DB, userId: string): void {
  const proof = proofs.getStore();
  const checked = proof && "password" in proof ? proof.verified : undefined;
  if (checked?.userId !== userId) return;
  if (credentialHash(db, userId) !== checked.hash) {
    throw new APIError("CONFLICT", { code: "PASSWORD_CHANGED", message: PASSWORD_CHANGED });
  }
}

export const WRONG_PASSWORD = "That isn’t the password this account was made with. If you don’t know it, choose “I don’t know it”.";
const PASSWORD_CHANGED = "Your password was just changed. Log in with the new one.";
const TOO_MANY = "Too many wrong passwords for this account. Please wait 15 minutes, or choose “I don’t know it”.";

/** The account's password check, as Better Auth's own context does it (`ctx.password.verify`). */
export type VerifyPassword = (hash: string, password: string) => Promise<boolean>;

/**
 * Better Auth's beforeEmailVerification: throws unless this verification carries the account's password. A wrong one
 * counts against the same ceiling as a wrong sign-in (ceilings.ts); "I don't know it" stops here with her address.
 */
export async function beforeVerification(db: DB, verify: VerifyPassword, user: { id: string; email: string }): Promise<void> {
  const proof = proofs.getStore();
  if (!proof) throw new APIError("FORBIDDEN", { code: "PASSWORD_REQUIRED", message: "Confirm your email from the link we sent, with your password." });
  if ("forgot" in proof) {
    proof.email = user.email;
    throw new APIError("BAD_REQUEST", { code: "RESET_INSTEAD", message: "A password reset was asked for instead." });
  }
  if (!reserve(db, "sign-in", user.email)) throw new APIError("TOO_MANY_REQUESTS", { code: "TOO_MANY_ATTEMPTS", message: TOO_MANY });
  const hash = credentialHash(db, user.id);
  if (!hash || !(await verify(hash, proof.password))) throw new APIError("UNAUTHORIZED", { code: "WRONG_PASSWORD", message: WRONG_PASSWORD });
  release(db, "sign-in", user.email);
  proof.verified = { userId: user.id, hash };
}

type Auth = {
  api: {
    verifyEmail(input: { query: { token: string }; headers: Headers; asResponse: true }): Promise<Response>;
    requestPasswordReset(input: { body: { email: string; redirectTo: string } }): Promise<unknown>;
  };
};

/** Better Auth's refusal of a token, in the page's words. */
function linkRefused(code: string | undefined): HttpError {
  return code === "TOKEN_EXPIRED"
    ? new HttpError("This confirmation link has expired.", 400, "TOKEN_EXPIRED")
    : new HttpError("This confirmation link isn’t valid.", 400, "INVALID_TOKEN");
}

async function refused(res: Response): Promise<never> {
  const { code, message } = ((await res.json().catch(() => ({}))) ?? {}) as { code?: string; message?: string };
  if (code === "WRONG_PASSWORD") throw new HttpError(WRONG_PASSWORD, 401, code);
  if (code === "TOO_MANY_ATTEMPTS") throw new HttpError(TOO_MANY, 429, code);
  if (code === "PASSWORD_CHANGED") throw new HttpError(PASSWORD_CHANGED, 409, code);
  if (res.status === 401 || res.status === 400) throw linkRefused(code);
  console.error("[confirm-email] verify refused:", res.status, code ?? message ?? "");
  throw new HttpError("Something went wrong. Please try again.", 500);
}

/**
 * Confirms her address with the emailed token and her password, signing her in (Better Auth's session cookie comes
 * back on the answer), or with `forgot` sends a password reset to the address the token names. A token for an
 * address already confirmed answers `already`, changing nothing.
 */
export async function confirmEmail(auth: Auth, token: string, input: { password: string } | { forgot: true }, headers = new Headers()) {
  const proof: Proof = "forgot" in input ? { forgot: true } : { password: input.password };
  const res = await proofs.run(proof, () => auth.api.verifyEmail({ query: { token }, headers, asResponse: true }));
  if ("forgot" in proof) {
    if (!proof.email) return res.ok ? { status: "already" as const, cookies: [] } : refused(res);
    await auth.api.requestPasswordReset({ body: { email: proof.email, redirectTo: "/reset-password" } });
    return { status: "reset" as const, cookies: [] };
  }
  if (!res.ok) return refused(res);
  return { status: proof.verified ? ("confirmed" as const) : ("already" as const), cookies: res.headers.getSetCookie() };
}

// Per client IP, apart, so wrong passwords never shut the way out ("I don't know it"). Each wrong password also
// counts against the account's sign-in ceiling.
const perClientPassword = rateLimit(10, 10 * 60_000);
const perClientReset = rateLimit(5, 10 * 60_000);
const MAX_BODY = 4096;

/** POST /api/confirm-email: { token, password } or { token, forgot: true }. */
export async function confirmEmailRequest(auth: Auth, request: Request): Promise<Response> {
  try {
    checkSize(request, MAX_BODY);
    const body = (await request.json().catch(() => null)) as { token?: unknown; password?: unknown; forgot?: unknown } | null;
    if (!(body?.forgot === true ? perClientReset : perClientPassword)(clientIp(request.headers))) {
      throw new HttpError("Too many tries. Please wait a few minutes and try again.", 429);
    }
    const token = body?.token;
    if (typeof token !== "string" || !token || token.length > 2048) throw linkRefused(undefined);
    let input: { password: string } | { forgot: true };
    if (body?.forgot === true) input = { forgot: true };
    else if (typeof body?.password === "string" && body.password && body.password.length <= 256) input = { password: body.password };
    else throw new HttpError("Enter your password.", 400, "PASSWORD_REQUIRED");
    const { status, cookies } = await confirmEmail(auth, token, input, request.headers);
    const headers = new Headers({ "Cache-Control": "no-store" });
    for (const cookie of cookies) headers.append("Set-Cookie", cookie);
    return Response.json({ status }, { headers });
  } catch (error) {
    return refusal(error);
  }
}
