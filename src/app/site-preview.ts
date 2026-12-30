import { notFound, redirect } from "@tanstack/react-router";
import { getGlobalStartContext } from "@tanstack/react-start";
import { PIN_FRONT_PAGES, gatePath, isPinOpen } from "@/server/pin-open";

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

let pinless: boolean | undefined;

/** The browser's copy of `pinless`, from the router's hydration; a test sets it the same way (undefined forgets it). */
export function rememberPinless(value: unknown): void {
  pinless = typeof value === "boolean" ? value : undefined;
}

/**
 * True on any page the gate let through without the PIN's cookie: a form, sign-in, her account, a shared post, and the
 * open home's two (PIN_COMING_SOON=home, src/server/config.ts). Then the page asks the server for nothing behind the PIN
 * (the roster, the program), and a link to any page the PIN keeps shut loads from the server, which answers with the PIN page
 * (`pinGateNavigation`). False wherever nothing says so.
 */
export function pinlessOn(): boolean {
  if (pinless !== undefined || typeof document !== "undefined") return pinless ?? false;
  try {
    return (getGlobalStartContext() as { pinless?: boolean } | undefined)?.pinless ?? false;
  } catch {
    return false;
  }
}

/**
 * The root route's guard for a visitor without the PIN: a navigation in the browser to a page the PIN
 * keeps shut becomes a full page load, so the server's gate answers it with the PIN page instead of the router drawing
 * the page from its bundle; a hover's preload of one stops before its loader asks anything (a not-found, which a preload
 * drops without a word). The open home's two pages and the pages the PIN leaves open are navigated as usual.
 */
export function pinGateNavigation({ location, preload }: { location: { pathname: string; href: string }; preload: boolean }): void {
  if (typeof document === "undefined" || !pinlessOn()) return;
  const path = gatePath(location.pathname);
  if (PIN_FRONT_PAGES.has(path) || isPinOpen(path)) return;
  if (preload) throw notFound();
  // Without its #card: the address bar already shows it, and a load of the same address with a fragment is only a jump
  // within the page, so the gate was never asked and the guard ran again without end. The PIN form couldn't keep it either.
  throw redirect({ href: location.href.split("#")[0], reloadDocument: true });
}
