import { Refusal, canRetry } from "@/app/refusal";
import { codeFor } from "@/server/errors";

/** What a post that never got an answer (offline, the connection dropped) says, as the `NETWORK` refusal. */
export const UNREACHABLE = "We couldn’t reach the server. Check your connection and try again.";

/**
 * POSTs to one of our body-carrying routes (/api/images, /api/applications, Cal's /api/gatherings/…): FormData as
 * multipart, anything else as JSON, with any `headers` added. Resolves the JSON result (undefined for 204). Every
 * failure is a `Refusal` (audit A-25): the server's `{ error, code }` with its status, a generic sentence when the
 * answer carries none (a proxy's page) with its status's own code (`codeFor`), and status 0 with code `NETWORK` when there was no answer at all.
 */
export async function postApi<T>(path: string, body: FormData | object, headers?: Record<string, string>): Promise<T> {
  const type = body instanceof FormData ? undefined : { "Content-Type": "application/json" };
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      body: body instanceof FormData ? body : JSON.stringify(body),
      headers: headers ? { ...type, ...headers } : type,
    });
  } catch {
    throw new Refusal(UNREACHABLE, 0, "NETWORK");
  }
  const data = response.status === 204 ? undefined : await response.json().catch(() => undefined);
  if (!response.ok) {
    const refused = data as { error?: unknown; code?: unknown } | undefined;
    throw new Refusal(
      typeof refused?.error === "string" && refused.error ? refused.error : "Something went wrong. Please try again.",
      response.status,
      // An answer with no code (a proxy's page) takes its status's own, as the server would give it.
      typeof refused?.code === "string" && refused.code ? refused.code : codeFor(response.status),
    );
  }
  return data as T;
}

/** A send's own mark, random and known to her page alone: 32 hex digits. */
export const newAttempt = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/** The marks of sends that never got their answer, by what they send to: the next try is the same send. */
const unanswered = new Map<string, string>();

/** Runs a send with its mark, which it keeps for the next one to the same `slot` only while the answer may have been lost. */
export async function sendOnce<T>(slot: string, send: (attempt: string) => Promise<T>): Promise<T> {
  const key = unanswered.get(slot) ?? newAttempt();
  unanswered.delete(slot);
  try {
    return await send(key);
  } catch (error) {
    if (canRetry(error)) unanswered.set(slot, key);
    throw error;
  }
}

/**
 * `postApi` for a form that must not be stored twice: when no answer came (or the server failed), the first try may have
 * landed, so the next one carries the same Idempotency-Key and the server gives the first one's answer (replays.ts).
 */
export const postOnce = <T>(path: string, body: object): Promise<T> => sendOnce(path, (key) => postApi<T>(path, body, { "Idempotency-Key": key }));
