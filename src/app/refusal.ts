// The error contract on the server-function wire (audit A-25). Start's own error plugin sends an Error's message
// alone, so a refusal thrown through serve() would reach the browser without its status and code. This adapter,
// registered in start.ts ahead of that plugin, carries the three, and the browser gets a `Refusal` back. Any Error
// that publicError() returned, marked `PUBLIC`, is one: the server's AccessError, HttpError and CalError made safe to
// show. Any other error keeps Start's own treatment. Browser-safe: it imports nothing of the server's.
import { createSerializationAdapter } from "@tanstack/react-router";

/** A refusal as the browser receives it from a server function: the sentence, its HTTP status and a fixed code. */
export class Refusal extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "Refusal";
    this.status = status;
    this.code = code;
  }
}

/**
 * Whether sending the same thing again can work: no answer at all (`NETWORK`, status 0) or the server's own failure
 * (5xx). A 4xx is the server's answer to what was sent (closed, too large, too many, invalid) and would be the same.
 * Anything that is not a `Refusal` is unexpected, and counts as worth one more try.
 */
export const canRetry = (error: unknown): boolean => !(error instanceof Refusal) || error.status === 0 || error.status >= 500;

/** Refused because nobody is signed in: on a member's page, a session ended since it was drawn. */
export const isSignedOut = (error: unknown): boolean => error instanceof Refusal && error.status === 401 && error.code === "UNAUTHENTICATED";

/** The refusal's own sentence, or `otherwise` for anything else, whose message (the router's or the browser's own) says nothing to her. */
export const refusedWords = (error: unknown, otherwise: string): string => (error instanceof Refusal && error.message) || otherwise;

/** The mark publicError() puts on what it returns: only an error it has made safe to show crosses as a refusal. */
export const PUBLIC = Symbol.for("twc.public-refusal");

type Refused = Error & { status: number; code: string; [PUBLIC]?: true };
const isRefused = (value: unknown): value is Refused =>
  value instanceof Error && (value as Refused)[PUBLIC] === true &&
  typeof (value as Partial<Refused>).status === "number" && typeof (value as Partial<Refused>).code === "string";

export const refusalAdapter = createSerializationAdapter({
  key: "twc-refusal",
  test: isRefused,
  toSerializable: ({ message, status, code }: Refused) => ({ message, status, code }),
  fromSerializable: ({ message, status, code }: { message: string; status: number; code: string }) => new Refusal(message, status, code),
});
