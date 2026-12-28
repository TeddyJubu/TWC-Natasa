// The service's refusals: `{ error, code }` with a RefusalCode (wire.ts), as the site's own error contract
// (src/server/errors.ts). The sentences are fixed and never carry a name, an id or a word anyone wrote.
import type { RefusalCode } from "../../src/features/messages/wire.ts";

const STATUS: Record<RefusalCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INVALID: 400,
  // A send to someone who blocked her or who has left: one wording for both, so a block is never disclosed.
  NOT_AVAILABLE: 409,
  BLOCKED_BY_ME: 409,
  RATE_LIMITED: 429,
  FAILED: 500,
};

export const SENTENCE: Record<RefusalCode, string> = {
  UNAUTHENTICATED: "Sign in again to use messages.",
  FORBIDDEN: "That isn't allowed.",
  NOT_FOUND: "That isn't here.",
  INVALID: "That couldn't be read.",
  NOT_AVAILABLE: "This member can't be written to.",
  BLOCKED_BY_ME: "You have blocked this member.",
  RATE_LIMITED: "That's too many for now. Try again in a little while.",
  FAILED: "Something went wrong. Try again.",
};

export class Refusal extends Error {
  readonly code: RefusalCode;
  readonly status: number;
  readonly headers: Record<string, string>;
  constructor(code: RefusalCode, status = STATUS[code], headers: Record<string, string> = {}) {
    super(SENTENCE[code]);
    this.name = "Refusal";
    this.code = code;
    this.status = status;
    this.headers = headers;
  }
}

export const refuse = (code: RefusalCode, status?: number, headers?: Record<string, string>): never => {
  throw new Refusal(code, status, headers);
};
