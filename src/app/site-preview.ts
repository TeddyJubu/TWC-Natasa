import { getGlobalStartContext } from "@tanstack/react-start";

// Whether the site is still the private preview, behind SITE_PIN (src/server/site-pin.ts), read at run time like the
// site's origin (src/app/site-url.ts): securityHeadersMiddleware puts it on the start context, and the router hands it
// to the browser with the page (src/router.tsx). While it is on, the pages the PIN leaves open (pin-open.ts) show only
// the name, so nobody browses the unpublished site from a form, and sign-in hands her on with a full page load, so the
// gate sees the page she goes to. Lifting the PIN is unsetting SITE_PIN and a restart, never a rebuild.

let remembered: boolean | undefined;

/** The browser's copy, from the router's hydration; a test sets it the same way (undefined forgets it). */
export function rememberPreview(value: unknown): void {
  remembered = typeof value === "boolean" ? value : undefined;
}

/**
 * True while the PIN is on. Where nothing says (a page without a request, a test that set none), the preview is
 * assumed: the open pages stay bare unless the server has said the site is public.
 */
export function previewOn(): boolean {
  if (remembered !== undefined || typeof document !== "undefined") return remembered ?? true;
  try {
    return (getGlobalStartContext() as { preview?: boolean } | undefined)?.preview ?? true;
  } catch {
    return true;
  }
}
