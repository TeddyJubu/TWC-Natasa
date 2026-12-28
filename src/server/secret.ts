import { anthropicOwnUrl } from "./ai";
import { FAKE_AI_MODEL } from "./ai-fake";
import { gmailPartial } from "./gmail";
import { pushPartial } from "./push";

/** BETTER_AUTH_SECRET, or a startup error: it signs every session and token, so a missing or short one is fatal. */
export function authSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET ?? "";
  if (secret.length < 32) {
    throw new Error("BETTER_AUTH_SECRET must be set to at least 32 characters (generate one with `openssl rand -base64 32`).");
  }
  return secret;
}

type Env = Record<string, string | undefined>;

/**
 * In production (NODE_ENV=production): a startup error unless APP_URL is an https:// origin and APP_OLD_URLS lists only
 * other https:// origins, since Better Auth
 * trusts only that origin and every email link uses it (the localhost fallback would fail every sign-in), and one
 * warning when Cloudflare email isn't set up, since then no verification email goes out and nobody can finish
 * signing up. With PAYMENTS_ENABLED, a startup error unless the Stripe key is a restricted live one, the webhook secret
 * is set; and, payments on or off, no test Stripe address. With AI_HELPER on, a startup error when ANTHROPIC_BASE_URL
 * points anywhere but Anthropic's own API (members' words go there and nowhere else) or AI_HELPER_MODEL names the local
 * stand-in. A warning when AI_HELPER is on without its key (the AI parts
 * stay off), and one when some of the GMAIL_* settings are set but they don't make a whole (admin Mail stays off; names
 * only), and one when some of the VAPID_* settings are set but they don't make a whole (browser push stays off). Outside
 * production it does nothing. Private messages (MESSAGES_URL, MESSAGES_SECRET): a startup error unless both or neither are
 * set, the address is an https origin with no path and the secret has at least 32 characters.
 */
export function checkProductionEnv(env: Env = process.env, warn: (message: string) => void = console.warn): void {
  if (env.NODE_ENV !== "production") return;
  let url: URL | null = null;
  try {
    url = new URL(env.APP_URL ?? "");
  } catch {
    url = null;
  }
  if (url?.protocol !== "https:") {
    throw new Error("APP_URL must be the site's https:// origin in production (e.g. https://thewomenscollective.club).");
  }
  // An old origin is trusted like APP_URL's own (config.ts): one that isn't an https origin is a typo, never a guess.
  for (const entry of (env.APP_OLD_URLS ?? "").split(/[\s,]+/).filter(Boolean)) {
    let old: URL | null = null;
    try {
      old = new URL(entry);
    } catch {
      old = null;
    }
    if (old?.protocol !== "https:" || old.origin === url.origin || old.href !== `${old.origin}/`) {
      throw new Error("APP_OLD_URLS must list only https:// origins other than APP_URL's (e.g. https://new.thewomenscollective.club).");
    }
  }
  // Membership payments take live money: on, they need the club's restricted live key and its webhook's secret.
  if (env.PAYMENTS_ENABLED === "true") {
    if (!env.MEMBERSHIP_STRIPE_SECRET_KEY?.trim().startsWith("rk_live_")) {
      throw new Error("PAYMENTS_ENABLED needs MEMBERSHIP_STRIPE_SECRET_KEY to be the club's restricted live key (rk_live_…) in production.");
    }
    if (!env.MEMBERSHIP_STRIPE_WEBHOOK_SECRET?.trim().startsWith("whsec_")) {
      throw new Error("PAYMENTS_ENABLED needs MEMBERSHIP_STRIPE_WEBHOOK_SECRET (whsec_…) in production.");
    }
  }
  if (env.AI_HELPER === "true" && !anthropicOwnUrl(env.ANTHROPIC_BASE_URL)) {
    throw new Error("AI_HELPER needs ANTHROPIC_BASE_URL unset (or Anthropic's own https://api.anthropic.com) in production: members' words go to Anthropic and nowhere else.");
  }
  if (env.AI_HELPER === "true" && env.AI_HELPER_MODEL?.trim() === FAKE_AI_MODEL) {
    throw new Error(`AI_HELPER_MODEL=${FAKE_AI_MODEL} is the local stand-in: unset it in production.`);
  }
  if (env.AI_HELPER === "true" && !env.ANTHROPIC_API_KEY?.trim()) {
    warn("[ai] AI_HELPER is true but ANTHROPIC_API_KEY isn't set: Help me write it and the You both summary stay off.");
  }
  // Private messages are all or nothing: the service's address and the key the site signs its notes with.
  const [messagesUrl, messagesSecret] = [env.MESSAGES_URL?.trim(), env.MESSAGES_SECRET ?? ""];
  if (messagesUrl || messagesSecret) {
    if (!messagesUrl || !messagesSecret) throw new Error("MESSAGES_URL and MESSAGES_SECRET must both be set, or neither (private messages).");
    let service: URL | null = null;
    try {
      service = new URL(messagesUrl);
    } catch {
      service = null;
    }
    if (service?.protocol !== "https:" || service.href !== `${service.origin}/`) {
      throw new Error("MESSAGES_URL must be the messages service's https:// origin with no path (e.g. https://twc-messages.vercel.app).");
    }
    if (messagesSecret.length < 32) throw new Error("MESSAGES_SECRET must be at least 32 characters (generate one with `openssl rand -base64 32`).");
  }
  if (env.MEMBERSHIP_STRIPE_API_URL?.trim()) throw new Error("MEMBERSHIP_STRIPE_API_URL is for tests only: unset it in production.");
  if (!env.CF_EMAIL_ACCOUNT_ID || !env.CF_EMAIL_API_TOKEN) {
    warn("[email] CF_EMAIL_ACCOUNT_ID / CF_EMAIL_API_TOKEN aren't set: no email is sent, so nobody can confirm a new account.");
  }
  if (gmailPartial(env)) {
    warn("[gmail] GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_ACCOUNT and GMAIL_TOKEN_KEY aren't all set and well formed (or CLUB_ADDRESSES isn't a list of addresses): admin Mail stays off.");
  }
  if (pushPartial(env)) {
    warn("[push] VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT aren't all set and well formed (or the private key isn't the public key's): browser push stays off.");
  }
}
