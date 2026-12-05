// Server-only: the one way the app sends email (verification, password reset, approval welcome), through the
// Cloudflare Email Sending API. Without CF_EMAIL_ACCOUNT_ID / CF_EMAIL_API_TOKEN nothing is sent: in development
// the email (and its link) is printed to the server console instead; in production it is simply not-configured.

export type Email = { to: string; subject: string; text: string };
/** Fixed codes, never upstream text, so no secret or provider message reaches a browser. */
export type EmailResult = { sent: true } | { sent: false; reason: "not-configured" | "send-failed" };

const env = (name: string) => process.env[name] || undefined;
// Read by name at runtime: the bundler must not inline the build's NODE_ENV.
const isProduction = () => env("NODE_ENV") === "production";

/** The public origin for links in emails (server env APP_URL), without a trailing slash. */
export const appUrl = () => (env("APP_URL") ?? "http://localhost:8080").replace(/\/+$/, "");

/**
 * /auth opened on Create account with her address filled in, for the applicant's emails (most have no account yet).
 * `email` only prefills /auth's field; one who already has an account switches to Log in and the address stays.
 */
export const signupUrl = (email: string) => `${appUrl()}/auth?${new URLSearchParams({ mode: "signup", email })}`;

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

export async function sendEmail({ to, subject, text }: Email): Promise<EmailResult> {
  const accountId = env("CF_EMAIL_ACCOUNT_ID");
  const token = env("CF_EMAIL_API_TOKEN");
  if (!accountId || !token) {
    if (!isProduction()) console.info(`[email] not sent (Cloudflare email isn't set up)\nTo: ${to}\nSubject: ${subject}\n\n${text}`);
    return { sent: false, reason: "not-configured" };
  }
  const signal = AbortSignal.timeout(SEND_TIMEOUT_MS);
  try {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/email/sending/send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: env("EMAIL_FROM") ?? "info@thewomenscollective.club", to: [to], subject, text }),
      signal,
    });
    const result = (await response.json().catch(() => null)) as { success?: unknown; errors?: unknown } | null;
    if (result?.success === true) return { sent: true };
    if (signal.aborted) return failed(response.status, "timeout");
    const first: unknown = Array.isArray(result?.errors) ? result.errors[0] : undefined;
    return failed(response.status, code((first as { code?: unknown } | undefined)?.code));
  } catch (error) {
    if (signal.aborted) return failed("none", "timeout");
    return failed("none", code((error as { cause?: { code?: unknown } } | null)?.cause?.code) ?? "network");
  }
}
