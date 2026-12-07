/**
 * A path on this site to go on to: a string of at most 2,000 characters that starts with one `/`, never another
 * origin (`//x`, `/\x`), with no whitespace. The PIN form's `next` (src/server/site-pin.ts) and sign-in's (audit A-51).
 */
export const sameSitePath = (v: unknown): v is string => typeof v === "string" && v.length <= 2000 && /^\/(?![/\\])[^\s]*$/.test(v);

/** Where sign-in may send her on to: a same-site page, never sign-in itself or an API or server-function address. */
export const signInNext = (v: unknown): string | undefined =>
  sameSitePath(v) && !/^\/(auth|api|_serverfn)(?=[/?#]|$)/i.test(v) ? v : undefined;
