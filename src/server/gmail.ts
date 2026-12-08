// Server-only: the site's one client of the Gmail API, for admin Mail on Nataša's Gmail (task TWCN-17,
// docs/superpowers/specs/2026-12-08-gmail-admin-mail-design.md, docs/GMAIL-MAIL-SETUP.md). Off unless GMAIL_CLIENT_ID,
// GMAIL_CLIENT_SECRET, GMAIL_ACCOUNT and GMAIL_TOKEN_KEY all parse; while off nothing here calls Google. One scope,
// gmail.modify: read, labels and inserting a copy into Sent. Sending is never Gmail's (the site's own sender sends, §1).
// The refresh token lives only encrypted in gmail_state (AES-256-GCM, key from the settings); the access token only in
// memory. Neither is ever logged or part of an error. A failure reaches the browser as a fixed refusal, the journal as
// one `[gmail]` line of the status and a fixed code, never an address, a subject or Google's own text.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { appUrl } from "./config";
import { HttpError } from "./request";

type Env = Record<string, string | undefined>;
export type GmailConfig = { clientId: string; clientSecret: string; account: string; key: Buffer; club: string[] };

/** How long one call to Google may take, answer and body together, like an email send. */
export const GMAIL_TIMEOUT_MS = 10_000;
export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
export const DEFAULT_CLUB = ["info@thewomenscollective.club", "support@thewomenscollective.club", "hello@thewomenscollective.club"];

const ADDRESS = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const CLIENT_ID = /^[\w.-]{3,200}\.apps\.googleusercontent\.com$/;
const SECRET = /^[\x21-\x7e]{10,200}$/;

function addressList(raw: string | undefined): string[] | null {
  if (!raw?.trim()) return DEFAULT_CLUB;
  const list = [...new Set(raw.split(",").map((a) => a.trim().toLowerCase()).filter(Boolean))];
  return list.length && list.every((a) => ADDRESS.test(a) && a.length <= 254) ? list : null;
}

/** The settings, or null (off) unless all four are set and well formed. Read at each call, so a restart flips it. */
export function gmailConfig(env: Env = process.env): GmailConfig | null {
  const clientId = env.GMAIL_CLIENT_ID?.trim();
  const clientSecret = env.GMAIL_CLIENT_SECRET?.trim();
  const account = env.GMAIL_ACCOUNT?.trim().toLowerCase();
  const key = env.GMAIL_TOKEN_KEY?.trim();
  if (!clientId || !clientSecret || !account || !key) return null;
  if (!CLIENT_ID.test(clientId) || !SECRET.test(clientSecret) || !ADDRESS.test(account)) return null;
  const bytes = /^[A-Za-z0-9+/_-]{43,44}=?$/.test(key) ? Buffer.from(key, "base64") : Buffer.alloc(0);
  const club = addressList(env.CLUB_ADDRESSES);
  return bytes.length === 32 && club ? { clientId, clientSecret, account, key: bytes, club } : null;
}

export const gmailOn = (env: Env = process.env) => gmailConfig(env) !== null;

const NAMES = ["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_ACCOUNT", "GMAIL_TOKEN_KEY"];
/** None of the four connection settings (CLUB_ADDRESSES alone doesn't count): the site is as before, and whatever a
 *  past connection kept is dropped at start. */
export const gmailUnset = (env: Env = process.env) => !NAMES.some((name) => env[name]?.trim());
/** Some set but not a whole: the start-up log says so (names only), and Mail stays off. */
export const gmailPartial = (env: Env = process.env) => !gmailUnset(env) && !gmailOn(env);

// ---------- the stored token ----------

const b64u = (buf: Buffer) => buf.toString("base64url");

/** `v1.<iv>.<ciphertext+tag>`, AES-256-GCM. */
export function sealToken(token: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `v1.${b64u(iv)}.${b64u(body)}`;
}

/** The token, or null when it was sealed with another key or changed. */
export function openToken(sealed: string, key: Buffer): string | null {
  const [v, iv, body] = sealed.split(".");
  if (v !== "v1" || !iv || !body) return null;
  try {
    const bytes = Buffer.from(body, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(bytes.subarray(bytes.length - 16));
    return Buffer.concat([decipher.update(bytes.subarray(0, bytes.length - 16)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

// ---------- refusals ----------

export const gmailUnavailable = () => new HttpError("Gmail didn’t answer. Try again in a minute.", 502, "GMAIL_UNAVAILABLE");
export const gmailDisconnected = () => new HttpError("Gmail is disconnected. Connect it again on this page.", 409, "GMAIL_DISCONNECTED");
export const gmailRefused = () => new HttpError("Gmail refused that. Try again, or open the message in Gmail.", 502, "GMAIL_REFUSED");

const CODE = /^[\w.-]{1,40}$/;
export function gmailFailed(status: number | "none", why: string): void {
  console.error(`[gmail] request failed (status ${status}, code ${CODE.test(why) ? why : "other"})`);
}

async function request(url: string, init: RequestInit, timeoutWhy = "timeout"): Promise<Response> {
  const signal = AbortSignal.timeout(GMAIL_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, redirect: "error", signal });
  } catch {
    gmailFailed("none", signal.aborted ? timeoutWhy : "network");
    throw gmailUnavailable();
  }
}

async function json(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    gmailFailed(response.status, "body");
    throw gmailUnavailable();
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  gmailFailed(200, "shape");
  throw gmailUnavailable();
}

// ---------- OAuth ----------

export const redirectUri = () => `${appUrl()}/api/gmail/callback`;
export const challengeOf = (verifier: string) => b64u(createHash("sha256").update(verifier).digest());

/** Google's consent page for the one scope, offline (a refresh token), always asking (so a reconnect gets a new one). */
export function consentUrl(config: GmailConfig, state: string, verifier: string): string {
  const params = new URLSearchParams({
    client_id: config.clientId, redirect_uri: redirectUri(), response_type: "code", scope: GMAIL_SCOPE, access_type: "offline",
    prompt: "consent", include_granted_scopes: "false", login_hint: config.account, state,
    code_challenge: challengeOf(verifier), code_challenge_method: "S256",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

const TokenAnswer = z.object({ access_token: z.string().min(1), expires_in: z.number().optional(), refresh_token: z.string().optional(), scope: z.string().optional() });

async function tokenCall(body: Record<string, string>): Promise<z.infer<typeof TokenAnswer>> {
  const response = await request("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: new URLSearchParams(body).toString(),
  });
  if (!response.ok) {
    const answer = (await response.json().catch(() => null)) as { error?: unknown } | null;
    gmailFailed(response.status, typeof answer?.error === "string" ? answer.error : "status");
    if (answer?.error === "invalid_grant") throw gmailDisconnected();
    throw response.status >= 500 ? gmailUnavailable() : gmailRefused();
  }
  return parse(TokenAnswer, await json(response));
}

/** The code from Google's redirect for a refresh token (and a first access token). */
export async function exchangeCode(config: GmailConfig, code: string, verifier: string): Promise<{ refresh: string; access: string; scope: string }> {
  const answer = await tokenCall({ client_id: config.clientId, client_secret: config.clientSecret, code, code_verifier: verifier, grant_type: "authorization_code", redirect_uri: redirectUri() });
  if (!answer.refresh_token) {
    gmailFailed(200, "no-refresh-token");
    throw gmailRefused();
  }
  return { refresh: answer.refresh_token, access: answer.access_token, scope: answer.scope ?? "" };
}

let cached: { refresh: string; access: string; until: number } | null = null;

/** An access token for the stored refresh token, kept in memory until a minute before it ends. */
export async function accessToken(config: GmailConfig, refresh: string, now = Date.now()): Promise<string> {
  if (cached && cached.refresh === refresh && cached.until > now) return cached.access;
  const answer = await tokenCall({ client_id: config.clientId, client_secret: config.clientSecret, refresh_token: refresh, grant_type: "refresh_token" });
  cached = { refresh, access: answer.access_token, until: now + Math.max(0, (answer.expires_in ?? 3600) - 60) * 1000 };
  return answer.access_token;
}

/** Forgets the access token in memory (a disconnect, or tests). */
export const forgetAccess = () => { cached = null; };

/** Revokes a token at Google; best effort (a token already gone is fine). */
export async function revokeToken(token: string): Promise<void> {
  const response = await request("https://oauth2.googleapis.com/revoke", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }).toString(),
  }).catch(() => null);
  if (response && !response.ok && response.status !== 400) gmailFailed(response.status, "revoke");
}

// ---------- the API ----------

const API = "https://gmail.googleapis.com/gmail/v1/users/me";
type Call = { method?: "GET" | "POST"; query?: Record<string, string | string[] | undefined>; body?: unknown; raw?: string };

/** One call to the Gmail API with the access token; 404 is answered as null for the callers that expect it. */
export async function gmailApi(access: string, path: string, { method = "GET", query, body }: Call = {}): Promise<unknown> {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query ?? {})) {
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) params.append(name, v);
  }
  const qs = params.size ? `?${params}` : "";
  const response = await request(`${API}${path}${qs}`, {
    method,
    headers: { Authorization: `Bearer ${access}`, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    gmailFailed(response.status, "status");
    if (response.status === 401) {
      forgetAccess();
      throw gmailDisconnected();
    }
    throw response.status >= 500 || response.status === 429 ? gmailUnavailable() : gmailRefused();
  }
  return json(response);
}

export const Header = z.object({ name: z.string(), value: z.string() });
export type Part = { partId?: string; mimeType?: string; filename?: string; headers?: z.infer<typeof Header>[]; body?: { size?: number; data?: string; attachmentId?: string }; parts?: Part[] };
export const PartSchema: z.ZodType<Part> = z.lazy(() => z.object({
  partId: z.string().optional(), mimeType: z.string().optional(), filename: z.string().optional(),
  headers: z.array(Header).optional(),
  body: z.object({ size: z.number().optional(), data: z.string().optional(), attachmentId: z.string().optional() }).optional(),
  parts: z.array(PartSchema).optional(),
}));
export const MessageSchema = z.object({
  id: z.string().min(1).max(64),
  threadId: z.string().min(1).max(64),
  labelIds: z.array(z.string()).optional(),
  internalDate: z.string().regex(/^\d{1,16}$/).optional(),
  payload: PartSchema.optional(),
});
export type GmailMessage = z.infer<typeof MessageSchema>;

/** The headers the site keeps or checks (the club rule reads the last four). */
export const METADATA_HEADERS = ["From", "To", "Cc", "Reply-To", "Subject", "Message-ID", "References", "Content-Type", "Delivered-To", "X-Forwarded-To", "X-Original-To"];

export const parseMessage = (value: unknown) => parse(MessageSchema, value);
export const parseOr = <T,>(schema: z.ZodType<T>, value: unknown) => parse(schema, value);
