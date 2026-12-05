// The error contract (audit A-25): a refusal that reaches a browser is an HTTP status, a fixed code the client can
// branch on and a sentence it can show. A body-taking route answers it as `{ error, code }` with the status
// (`refusal()` in request.ts); a server function's error crosses as an Error with `message`, `status` and `code`
// (`serve()` in context.server.ts, carried by the `refusalAdapter` of src/app/refusal.ts). No imports and no parameter properties: guard.ts loads this under Node's strip-only
// TypeScript.

/** The code a refusal gets from its status when it names none. */
const CODES: Readonly<Record<number, string>> = {
  400: "BAD_REQUEST",
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  410: "CLOSED",
  411: "LENGTH_REQUIRED",
  413: "TOO_LARGE",
  429: "RATE_LIMITED",
  500: "INTERNAL",
  502: "UNAVAILABLE",
  503: "UNAVAILABLE",
};

export const codeFor = (status: number): string => CODES[status] ?? (status >= 500 ? "INTERNAL" : "BAD_REQUEST");
