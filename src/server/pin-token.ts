// Whether a request carries the site PIN's cookie (site-pin.ts), with Web Crypto only, so the page middleware
// (src/app/security-headers.ts) can tell a visitor without the PIN from a PIN holder on the home page the gate leaves
// open (PIN_COMING_SOON=home). The cookie is the SHA-256 of `twc-site-pin:<PIN>`, as site-pin.ts sets it.

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** The PIN cookie's value for `pin`. */
export async function pinCookieValue(pin: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`twc-site-pin:${pin}`)));
}

/** True when the request's `twc_pin` cookie is the current PIN's (false while no PIN is set). */
export async function hasPinCookie(request: Request, pin = process.env.SITE_PIN): Promise<boolean> {
  if (!pin) return false;
  const value = request.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith("twc_pin="))?.slice("twc_pin=".length);
  if (!value) return false;
  const want = await pinCookieValue(pin);
  let diff = value.length ^ want.length;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ (value.charCodeAt(i) || 0);
  return diff === 0;
}
