// Server-only: the one way the app sends email (verification, password reset, approval welcome), through the
// Cloudflare Email Sending API. Without CF_EMAIL_ACCOUNT_ID / CF_EMAIL_API_TOKEN nothing is sent: in development
// the email (and its link) is printed to the server console instead; in production it is simply not-configured.


import { appUrl } from "./config";

/**
 * `headers`, each on Cloudflare's allowlist: threading for a reply from admin Mail (design TWCN-17 §1), and an optional
 * notification's one-click unsubscribe (RFC 8058, TWCN-19: an https List-Unsubscribe and List-Unsubscribe-Post).
 */
export type EmailHeaders = { "In-Reply-To"?: string; References?: string; "List-Unsubscribe"?: string; "List-Unsubscribe-Post"?: "List-Unsubscribe=One-Click" };
/** A file sent with the mail (admin Mail's forward), its content in base64, as Cloudflare's send takes it. */
export type EmailAttachment = { filename: string; type: string; content: string };
/** `moreTo`, `cc` and `attachments` are admin Mail's alone: a new message or forward to several, Reply all, a forward's files. */
export type Email = { to: string; moreTo?: string[]; cc?: string[]; subject: string; text: string; headers?: EmailHeaders; attachments?: EmailAttachment[] };
/** Fixed codes, never upstream text, so no secret or provider message reaches a browser. */
/** `missed`: the addresses Cloudflare took the mail for but never delivered to (a permanent bounce, or suppressed), lower case, when any. */
export type EmailResult = { sent: true; missed?: string[] } | { sent: false; reason: "not-configured" | "send-failed" };

const env = (name: string) => process.env[name] || undefined;

/** The From line of the site's own mail (EMAIL_FROM), which admin Mail's replies go out under too. */
export const siteFrom = () => env("EMAIL_FROM") ?? "info@thewomenscollective.club";

// Read by name at runtime: the bundler must not inline the build's NODE_ENV.
const isProduction = () => env("NODE_ENV") === "production";

/** The public origin for links in emails (server env APP_URL), without a trailing slash. */
export { appUrl };

/**
 * /auth opened on Create account, for the applicant's emails (most have no account yet). It carries no address (audit
 * A-61): a link sits in mail logs, browser history and the Referer, so she types her email there herself.
 */
export const signupUrl = () => `${appUrl()}/auth?mode=signup`;

/** How long one send may take, answer and body together; a request that waits on it never waits longer. */
export const SEND_TIMEOUT_MS = 10_000;

const CODE = /^[\w.-]{1,40}$/;
const code = (value: unknown) => (typeof value === "number" || (typeof value === "string" && CODE.test(value)) ? String(value) : undefined);

// One line per failed send, of fixed words, the HTTP status and the provider's or Node's error code: never the
// address, the subject, the provider's message (it can quote either) or anything from the request.
function failed(status: number | "none", why: string | undefined): EmailResult {
  console.error(`[email] send failed (status ${status}, code ${why ?? "none"})`);
  return { sent: false, reason: "send-failed" };
}

export async function sendEmail({ to, moreTo, cc, subject, text, headers, attachments }: Email): Promise<EmailResult> {
  const accountId = env("CF_EMAIL_ACCOUNT_ID");
  const token = env("CF_EMAIL_API_TOKEN");
  if (!accountId || !token) {
    if (!isProduction()) console.info(`[email] not sent (Cloudflare email isn't set up)\nTo: ${[to, ...(moreTo ?? [])].join(", ")}\nSubject: ${subject}\n\n${text}`);
    return { sent: false, reason: "not-configured" };
  }
  const signal = AbortSignal.timeout(SEND_TIMEOUT_MS);
  try {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/email/sending/send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: siteFrom(), to: [to, ...(moreTo ?? [])], ...(cc?.length ? { cc } : {}), subject, text,
        ...(headers && Object.keys(headers).length ? { headers } : {}),
        ...(attachments?.length ? { attachments: attachments.map((a) => ({ ...a, disposition: "attachment" })) } : {}),
      }),
      signal,
    });
    const result = (await response.json().catch(() => null)) as { success?: unknown; errors?: unknown; result?: { permanent_bounces?: unknown; suppressed_recipients?: unknown } | null } | null;
    if (result?.success === true) {
      const missed = [result.result?.permanent_bounces, result.result?.suppressed_recipients]
        .flatMap((list) => (Array.isArray(list) ? list.filter((a): a is string => typeof a === "string").map((a) => a.toLowerCase()) : []));
      return missed.length ? { sent: true, missed: [...new Set(missed)] } : { sent: true };
    }
    if (signal.aborted) return failed(response.status, "timeout");
    const first: unknown = Array.isArray(result?.errors) ? result.errors[0] : undefined;
    return failed(response.status, code((first as { code?: unknown } | undefined)?.code));
  } catch (error) {
    if (signal.aborted) return failed("none", "timeout");
    return failed("none", code((error as { cause?: { code?: unknown } } | null)?.cause?.code) ?? "network");
  }
}
