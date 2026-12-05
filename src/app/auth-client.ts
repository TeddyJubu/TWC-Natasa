// Lazy so Better Auth's client stays out of the entry chunk (public routes never need it). Same origin: /api/auth.
let client: Promise<ReturnType<typeof import("better-auth/client").createAuthClient>> | undefined;
// A failed load or start (offline, or an open tab whose chunk a deploy has replaced) is forgotten, so the next call tries
// again. Chrome fetches a failed dynamic import afresh (checked on 158); a browser that keeps the failure until a reload
// still gets the forms' "reload the page" line (auth-call.ts).
export const getAuthClient = () =>
  (client ??= import("better-auth/client").then((m) => m.createAuthClient()).catch((e: unknown) => { client = undefined; throw e; }));
