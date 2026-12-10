import { getGlobalStartContext } from "@tanstack/react-start";

// Whether this server can sign in with Google (GOOGLE_CLIENT_ID/SECRET set, googleSignInOn in src/server/config.ts),
// handed to the page like the preview flag (src/app/site-preview.ts): securityHeadersMiddleware puts it on the start
// context and the router hands it to the browser (src/router.tsx). /auth shows "Continue with Google" only when this and
// the build's VITE_GOOGLE_AUTH both say so (PUB-10): a button that can never work is worse than none.

let remembered: boolean | undefined;

/** The browser's copy, from the router's hydration; a test sets it the same way (undefined forgets it). */
export function rememberGoogle(value: unknown): void {
  remembered = typeof value === "boolean" ? value : undefined;
}

/** True when the server said it can sign in with Google. Where nothing says, it can't: no button. */
export function googleOn(): boolean {
  if (remembered !== undefined || typeof document !== "undefined") return remembered ?? false;
  try {
    return (getGlobalStartContext() as { google?: boolean } | undefined)?.google ?? false;
  } catch {
    return false;
  }
}
