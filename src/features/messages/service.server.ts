// Server-only: the one place the site speaks to the messages service (messages/, a host of its own; docs/agents/messages.md).
// Every call is signed as the contract says (token.ts), gets 5 seconds, is never retried (a write that timed out may have
// landed; the service's own idempotency keys, not a second try, are what make a repeat safe) and logs one line with a status
// and nothing else on failure. A service that is down, slow or out of order is one plain refusal for the member:
// "Messages aren’t available right now" (503, which `canRetry` accepts), never the service's own words.
import { messagesSecret, messagesUrl } from "@/server/config";
import { HttpError } from "@/server/request";
import { sign, type Claims } from "./token";

/** What a call to the service may take, however it answers. */
export const SERVICE_TIMEOUT_MS = 5000;
export const DOWN = "Messages aren’t available right now. Please try again in a moment.";

/** The refusal for a service that can't be reached or answered badly: 503 `UNAVAILABLE`. */
export const serviceDown = () => new HttpError(DOWN, 503, "UNAVAILABLE");

export type ServiceAnswer<T> = { status: number; body: T | null };

/**
 * One signed call. The answer is whatever the service said below 500 (the caller reads a 404 or a 409 as it means), a
 * body that isn't JSON being null. No answer in time, no connection or a 5xx throws `serviceDown()`; the log line holds the
 * method, the path's first part and the status, never an id, a token or a word of anyone's.
 */
export async function callService<T>(claims: Claims, method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown, timeoutMs = SERVICE_TIMEOUT_MS): Promise<ServiceAnswer<T>> {
  const url = messagesUrl(), secret = messagesSecret();
  if (!url || !secret) throw serviceDown();
  const what = `${method} ${path.split("?")[0]!.split("/").slice(0, 3).join("/")}`;
  let response: Response;
  try {
    response = await fetch(`${url}${path}`, {
      method,
      headers: { Authorization: `Bearer ${sign(secret, claims)}`, ...(body !== undefined && { "Content-Type": "application/json" }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    console.warn(`[messages] ${what} failed: ${(error as Error | null)?.name === "TimeoutError" ? "timeout" : "no answer"}`);
    throw serviceDown();
  }
  if (response.status >= 500) {
    console.warn(`[messages] ${what} failed: ${response.status}`);
    void response.body?.cancel().catch(() => undefined);
    throw serviceDown();
  }
  let parsed: T | null = null;
  try {
    parsed = (await response.json()) as T;
  } catch {
    parsed = null;
  }
  return { status: response.status, body: parsed };
}

/** The site's own call (the worker's, the report's): a 2xx answer's body, a 404 as null, anything else a service failure. */
export async function siteCall<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T | null> {
  const answer = await callService<T>({ scope: "site", sub: "site" }, method, path, body);
  if (answer.status === 404) return null;
  if (answer.status < 200 || answer.status >= 300) {
    console.warn(`[messages] ${method} ${path.split("?")[0]!.split("/").slice(0, 3).join("/")} failed: ${answer.status}`);
    throw serviceDown();
  }
  return (answer.body ?? ({} as T));
}
