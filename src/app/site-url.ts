import { getGlobalStartContext } from "@tanstack/react-start";

// The site's public origin, APP_URL, read at run time (audit A-20): canonicals, og:url, JSON-LD and the calendar's
// subscribe links follow the server's setting, never a value baked into the build. On the server it is the request's
// (securityHeadersMiddleware puts it on the start context); the router hands it to the browser with the page
// (src/router.tsx, dehydrate/hydrate), so a page drawn later in the browser says the same.

let remembered: string | undefined;

/** The browser's copy, from the router's hydration; a test sets it the same way (undefined forgets it). */
export function rememberSiteUrl(value: unknown): void {
  remembered = typeof value === "string" ? value : undefined;
}

/** APP_URL as the server has it, or undefined where nothing says (a page without a request, a test that set none). */
export function siteUrl(): string | undefined {
  if (remembered !== undefined || typeof document !== "undefined") return remembered;
  try {
    return (getGlobalStartContext() as { site?: string } | undefined)?.site;
  } catch {
    return undefined; // no request (or its middleware hasn't run)
  }
}
