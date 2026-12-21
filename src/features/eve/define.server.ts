// Server-only: the shape of one thing Eve can do, shared by the catalogue and its area modules (ops/*.server.ts).
// A read answers Eve directly; a write only ever becomes a proposal the admin confirms on a card the server builds.
import type { Ctx } from "@/server/context.server";
import type { CardSpec, EveCard } from "./cards.server";

export type Outcome = { text: string; ok: boolean };
/** The change that puts back what a write changed, read from the database before it runs; null when there is none. */
export type Undo = { operation: string; input: Record<string, unknown> };

export type EveOperation = {
  kind: "read" | "write";
  area: string;
  label: string;
  /** The input's shape, for the model. The domain function still validates it. */
  input: string;
  /** The confirm card warns that this reaches someone outside the admin team. */
  notifies?: boolean;
  /** Irreversible: the confirm card says so. */
  destructive?: boolean;
  /** The result goes to the admin's screen only (a one-time link), never to the model. */
  revealResult?: boolean;
  /**
   * What the write did, in words, read from what it returned: shown to the admin after Confirm and told to Eve, so an
   * email that didn't go is never reported as "Done". `ok` is false when someone still hasn't been told.
   */
  outcome?: (c: Ctx, input: Record<string, unknown>, result: unknown) => Outcome;
  /**
   * A read whose answer is one whole thing, not a list to look through: it reaches the model unpaged, and query, offset
   * and limit go to the operation, which pages its own rows or has none (a form's questions must all arrive together).
   */
  whole?: boolean;
  /** Refuses an input this operation never takes, when it is proposed: no card is made for it. */
  check?: (input: unknown) => void;
  /** Every write has both (cards.server.ts, or `card` here): the keys it takes, and its confirm card read from the database. */
  keys?: CardSpec["keys"];
  describe?: CardSpec["describe"];
  rehearse?: CardSpec["rehearse"];
  /** The card's own opt-in to batch cards (cards.server.ts's CardSpec). */
  batch?: CardSpec["batch"];
  /** A write's card, for an operation defined outside cards.server.ts's CARDS (the area modules carry their own). */
  card?: CardSpec;
  /**
   * Where the app can undo this write: the inverse change, read from the database just before the write runs (a value
   * as it was). After Confirm the admin may undo it for a while; the undo is a new proposal she confirms like any other.
   */
  undo?: (c: Ctx, input: Record<string, unknown>) => Undo | null | Promise<Undo | null>;
  /**
   * `agreed` is passed at Confirm to a write that reads again what it is about to do after its first `await`: it
   * hands over the card for that, before writing anything, and the call throws if it isn't the card the admin saw.
   */
  run: (c: Ctx, input: unknown, agreed?: (card: () => EveCard) => void) => unknown;
};

export const read = (area: string, label: string, input: string, run: EveOperation["run"]): EveOperation => ({ kind: "read", area, label, input, run });
/** A read that is never cut to a page (`whole`). */
export const readWhole = (...args: Parameters<typeof read>): EveOperation => ({ ...read(...args), whole: true });
export type WriteFlags = Pick<EveOperation, "notifies" | "destructive" | "revealResult" | "check" | "outcome" | "card" | "undo">;
export const write = (area: string, label: string, input: string, run: EveOperation["run"], flags: WriteFlags = {}): EveOperation =>
  ({ kind: "write", area, label, input, run, ...flags });
