import { isNotFound, isRedirect } from "@tanstack/react-router";

/** What a loader's read came to when the read itself failed: the server unreachable or erring (audit section 4.6). */
export type LoadFailed = { failed: true };

/**
 * Runs a loader's reads and gives back their data, or `{ failed: true }` when they fail in the browser, so the page
 * says it couldn't load and Try again reads again, instead of the router's error page; a not-found or a redirect the
 * loader throws passes through as it is. The one way a route's loader reads the server (audit A-44, section 4.6).
 * On the server a failed read still throws: the page answers 500 with the error page, which the deploy's smoke of
 * `/join` relies on to switch a broken release back (`curl -f`).
 */
export async function loaded<T>(read: () => Promise<T>): Promise<T | LoadFailed> {
  try {
    return await read();
  } catch (error) {
    if (isNotFound(error) || isRedirect(error)) throw error;
    console.warn("[loader] read failed:", error instanceof Error ? error.message : String(error));
    if (import.meta.env.SSR) throw error;
    return { failed: true };
  }
}

/** Whether a loader's outcome is the failure (it crosses from server to browser as plain data, so it is read by shape). */
export const loadFailed = (outcome: unknown): outcome is LoadFailed =>
  typeof outcome === "object" && outcome !== null && (outcome as LoadFailed).failed === true && Object.keys(outcome).length === 1;

/** The data of an outcome the route has already checked was no failure. */
export function loadedData<T>(outcome: T): Exclude<T, LoadFailed> {
  if (loadFailed(outcome)) throw new Error("A page was drawn from a failed load.");
  return outcome as Exclude<T, LoadFailed>;
}
