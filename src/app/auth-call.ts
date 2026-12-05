import { getAuthClient } from "@/app/auth-client";

type AuthClient = Awaited<ReturnType<typeof getAuthClient>>;

/**
 * What a call that got no answer comes back as: no network, or Better Auth's client failed to load (an open tab after a
 * deploy). Shaped like the client's own HTTP error, so a form's error branch handles it; `code` tells it apart.
 */
export const UNREACHABLE = { code: "UNREACHABLE", message: undefined, status: 0, statusText: "" } as const;
export const UNREACHABLE_TEXT = "We couldn’t reach the server. Check your connection, reload the page and try again.";

/**
 * Runs one call on Better Auth's client and never rejects: the client answers an HTTP error as `{ error }` but rejects
 * when the request or its own import fails, which left the sign-in forms' buttons busy for good. Such a failure comes
 * back as `{ data: null, error: UNREACHABLE }`, so a form always gets its button back and says something.
 */
export async function authCall<T>(call: (auth: AuthClient) => Promise<T>): Promise<T> {
  try {
    return await call(await getAuthClient());
  } catch (error) {
    console.warn("[auth] call got no answer", error); // a real bug in a call stays visible in the console
    return { data: null, error: UNREACHABLE } as unknown as T;
  }
}

export const unreachable = (error: { code?: string } | null | undefined) => error?.code === UNREACHABLE.code;
