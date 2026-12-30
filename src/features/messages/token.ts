// Server-only, node:crypto alone: the short signed notes the site gives a member for the messages service (messages/),
// read by both sides (docs/agents/messages.md). A compact JWT, HS256 only, with the shared MESSAGES_SECRET.
import { createHmac, timingSafeEqual } from "node:crypto";
import { GRANT_SECONDS, SITE_SECONDS, TOKEN_SECONDS } from "./wire.ts";

const AUDIENCE = "twc-messages";
/** member: she reads and writes as `sub`. open: `sub` may begin a conversation with `with`. site: the site's own server. */
export type Claims =
  | { scope: "member"; sub: string }
  | { scope: "open"; sub: string; with: string }
  | { scope: "site"; sub: "site" };

const SECONDS = { member: TOKEN_SECONDS, open: GRANT_SECONDS, site: SITE_SECONDS } as const;
const b64 = (s: string) => Buffer.from(s).toString("base64url");
const HEADER = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
const mac = (secret: string, text: string) => createHmac("sha256", secret).update(text).digest();

function strong(secret: string): string {
  if (secret.length < 32) throw new Error("MESSAGES_SECRET must be at least 32 characters");
  return secret;
}

export function sign(secret: string, claims: Claims, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const text = `${HEADER}.${b64(JSON.stringify({ ...claims, aud: AUDIENCE, iat, exp: iat + SECONDS[claims.scope] }))}`;
  return `${text}.${mac(strong(secret), text).toString("base64url")}`;
}

/** The claims of a token of this scope that is ours and still good, else null. The header must be exactly ours. */
export function verify<S extends Claims["scope"]>(secret: string, token: unknown, scope: S, now = Date.now()): (Extract<Claims, { scope: S }> & { exp: number }) | null {
  if (typeof token !== "string" || token.length > 2000) return null;
  const [header, payload, signature, ...rest] = token.split(".");
  if (header !== HEADER || !payload || !signature || rest.length) return null;
  const want = mac(strong(secret), `${header}.${payload}`), got = Buffer.from(signature, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  let c: Record<string, unknown>;
  try { c = JSON.parse(Buffer.from(payload, "base64url").toString()) as Record<string, unknown>; } catch { return null; }
  if (c.aud !== AUDIENCE || c.scope !== scope || typeof c.sub !== "string" || !c.sub || typeof c.exp !== "number" || c.exp * 1000 <= now) return null;
  if (scope === "open" && (typeof c.with !== "string" || !c.with || c.with === c.sub)) return null;
  return c as unknown as Extract<Claims, { scope: S }> & { exp: number };
}
