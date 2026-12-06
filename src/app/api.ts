import { Refusal } from "@/app/refusal";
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
