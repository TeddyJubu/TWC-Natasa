import type { DefaultOptions } from "@tanstack/react-query";

/** How long an answer counts as fresh: a hover, a tab change or a return to the window within it asks nothing again. */
export const FRESH_MS = 30_000;

/**
 * One more try after a failure, never after a refusal: a 4xx (signed out, not allowed, not found, invalid, too many)
 * gets the same answer the second time, so its error shows at once instead of after the retries.
 */
export function retryOnce(failureCount: number, error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return failureCount < 1 && !(typeof status === "number" && status >= 400 && status < 500);
}

/** The query client's defaults, the app's (src/router.tsx) and the tests' (src/test/dom.tsx) alike (audit A-44). */
export const queryDefaults = { queries: { staleTime: FRESH_MS, retry: retryOnce } } satisfies DefaultOptions;
