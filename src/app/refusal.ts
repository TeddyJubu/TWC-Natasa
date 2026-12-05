// The error contract on the server-function wire (audit A-25). Start's own error plugin sends an Error's message
// alone, so a refusal thrown through serve() would reach the browser without its status and code. This adapter,
// registered in start.ts ahead of that plugin, carries the three, and the browser gets a `Refusal` back. Any Error
// with a numeric `status` and a string `code` is one: the server's AccessError, HttpError and CalError, after
// publicError() has made it safe to show. Browser-safe: it imports nothing of the server's.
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

type Refused = Error & { status: number; code: string };
const isRefused = (value: unknown): value is Refused =>
  value instanceof Error && typeof (value as Partial<Refused>).status === "number" && typeof (value as Partial<Refused>).code === "string";

export const refusalAdapter = createSerializationAdapter({
  key: "twc-refusal",
  test: isRefused,
  toSerializable: ({ message, status, code }: Refused) => ({ message, status, code }),
  fromSerializable: ({ message, status, code }: { message: string; status: number; code: string }) => new Refusal(message, status, code),
});
