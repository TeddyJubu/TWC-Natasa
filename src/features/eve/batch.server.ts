// Server-only: one confirm card for the same quiet change to many records. Each item runs through its own
// operation's describe and rehearse, and the whole batch is read again at Confirm; if any item changed, none changes.
import type { Ctx } from "@/server/context.server";
import { tx } from "@/server/db";
import { AccessError } from "@/server/guard";
import { bad, isObject } from "@/server/validate";
import { card, plural, refuseOtherKeys, type CardSpec, type EveBatchItem, type EveCard, type In } from "./cards.server";
import type { EveOperation, Outcome, Undo } from "./define.server";
import { BATCH_MAX } from "./limits";

export const BATCH_OPERATION = "batch_change";

const FORBIDDEN_AREAS = new Set(["payments", "mail"]);
const isBatchable = (op: EveOperation) => op.kind === "write" && (op.batch === true || op.card?.batch === true);

type Batch = { name: string; op: EveOperation; items: In[] };
function resolveBatch(ops: Record<string, EveOperation>, input: unknown): Batch {
  if (!isObject(input)) throw bad("batch");
  const name = input.operation;
  if (typeof name !== "string" || !name) throw new AccessError("Name a write operation to batch: send operation.", 400);
  if (name === BATCH_OPERATION) throw new AccessError("A batch can’t hold another batch.", 400);
  const op = Object.hasOwn(ops, name) ? ops[name] : undefined;
  if (!op || op.kind !== "write") throw new AccessError("Only a change can be batched, not a read.", 400);
  if (!isBatchable(op)) throw new AccessError(`${op.label} can’t be batched: only operations marked batch: true can.`, 400);
  if (op.notifies || op.destructive || FORBIDDEN_AREAS.has(op.area)) {
    throw new AccessError("A change that emails or notifies anyone, moves money, touches mail or can’t be undone can’t be batched. Make each one its own card.", 400);
  }
  if (!Array.isArray(input.items)) throw bad("items");
  if (input.items.length < 1) throw new AccessError("A batch needs at least one record.", 400);
  if (input.items.length > BATCH_MAX) throw new AccessError(`A batch can hold at most ${BATCH_MAX} records.`, 400);
  const items = input.items.map((item, index) => {
    if (!isObject(item)) throw new AccessError(`Item ${index + 1} isn’t a change for one record.`, 400);
    try {
      op.check?.(item);
      refuseOtherKeys(item, op.keys ?? []);
    } catch (error) {
      throw itemFailure(error, index, item);
    }
    return item;
  });
  return { name, op, items };
}

function itemLabel(index: number, item: In): string {
  const id = item.id ?? item.member_id ?? item.memberId ?? item.slug ?? item.week ?? item.runId ?? item.uid;
  const shown = typeof id === "string" || typeof id === "number" ? ` (${id})` : "";
  return `Item ${index + 1}${shown}`;
}
/** The item's own refusal, still its status and code, with which item it was. */
function itemFailure(error: unknown, index: number, item: In): unknown {
  if (error instanceof AccessError) return new AccessError(`${itemLabel(index, item)}: ${error.message}`, error.status, error.code);
  return error;
}

async function undoBatch(c: Ctx, ops: Record<string, EveOperation>, input: unknown): Promise<Undo | null> {
  const { op, items } = resolveBatch(ops, input);
  if (!op.undo) return null;
  const steps: Undo[] = [];
  for (const item of items) {
    let step: Undo | null = null;
    try {
      step = await op.undo(c, item);
    } catch {
      return null;
    }
    if (!step) {
      // Nothing changes for this one, so there is nothing to put back; one that can't be undone still ends the batch's Undo.
      try {
        const made = await op.describe?.(c, item);
        if (made && (made.nothing || (made.rows.length > 0 && made.rows.every((r) => r.before !== undefined && r.before === r.after)))) continue;
      } catch { /* read as one that can't be undone */ }
      return null;
    }
    steps.push(step);
  }
  if (!steps.length) return null;
  const first = steps[0]!;
  if (!steps.every((step) => step.operation === first.operation)) return null;
  const inverse = ops[first.operation];
  if (!inverse || !isBatchable(inverse)) return null;
  return { operation: BATCH_OPERATION, input: { operation: first.operation, items: steps.map((step) => step.input) } };
}

async function describeBatch(c: Ctx, ops: Record<string, EveOperation>, input: unknown): Promise<EveCard> {
  const { op, items } = resolveBatch(ops, input);
  const made: EveCard[] = [];
  for (let index = 0; index < items.length; index++) {
    try {
      made.push(await op.describe!(c, items[index]!));
    } catch (error) {
      throw itemFailure(error, index, items[index]!);
    }
  }
  const batch: EveBatchItem[] = made.map((item, index) => ({
    target: item.target ?? itemLabel(index, items[index]!),
    rows: item.rows,
    ...(item.notes.length ? { notes: item.notes } : {}),
  }));
  return card(`${plural(items.length, "record")}: ${op.label}`, [], {
    emails: "",
    batch,
    notes: [
      "Each record is read again when you confirm; if any of them changed since this card was made, none of them changes.",
      ...((await undoBatch(c, ops, input)) ? [] : ["There is no Undo for this batch."]),
    ],
    nothing: made.every((item) => item.nothing === true),
  });
}

function rehearseBatch(c: Ctx, ops: Record<string, EveOperation>, input: unknown): void {
  const { op, items } = resolveBatch(ops, input);
  if (!op.rehearse) return;
  for (let index = 0; index < items.length; index++) {
    const item = items[index]!;
    try {
      const result = op.rehearse === true ? op.run(c, item) : op.rehearse(c, item);
      if (result instanceof Promise) {
        result.catch(() => undefined);
        throw new Error("A write that isn’t synchronous can’t be rehearsed.");
      }
    } catch (error) {
      throw itemFailure(error, index, item);
    }
  }
}

function runBatch(c: Ctx, ops: Record<string, EveOperation>, input: unknown): unknown {
  const { op, items } = resolveBatch(ops, input);
  // All items land together where the operation is a synchronous database write; anything else runs one at a time.
  if (op.rehearse === true) {
    return tx(c.db, () => items.map((item, index) => {
      try {
        return op.run(c, item);
      } catch (error) {
        throw itemFailure(error, index, item);
      }
    }));
  }
  return (async () => {
    const results: unknown[] = [];
    for (let index = 0; index < items.length; index++) {
      const item = items[index]!;
      try {
        results.push(await op.run(c, item));
      } catch (error) {
        throw itemFailure(error, index, item);
      }
    }
    return results;
  })();
}

function batchOutcome(c: Ctx, ops: Record<string, EveOperation>, input: unknown, result: unknown): Outcome {
  const { op, items } = resolveBatch(ops, input);
  const results = Array.isArray(result) ? result : [];
  if (op.outcome) {
    try {
      const outcomes = items.map((item, index) => op.outcome!(c, item, results[index]));
      return { text: outcomes.map((outcome) => outcome.text).join(" "), ok: outcomes.every((outcome) => outcome.ok) };
    } catch {
      // Fall through to the batch's own words.
    }
  }
  return { text: `Made the change to ${plural(items.length, "record")}.`, ok: true };
}

/** The batch operation, built once the catalogue's own operations are merged so it can look up the operation it batches. */
export function batchOperation(ops: Record<string, EveOperation>): EveOperation {
  const spec: CardSpec = {
    keys: ["operation", "items"],
    rehearse: (c, input) => rehearseBatch(c, ops, input),
    describe: (c, input) => describeBatch(c, ops, input),
  };
  return {
    kind: "write",
    area: "batch",
    label: "Change several records at once",
    input: `{ operation: a write operation’s name marked batch: true in list_capabilities, items: [each record’s complete input, 1-${BATCH_MAX} items] } (one confirm card for the same quiet change to many records: every record is listed with its own now and after, each is read again when you confirm, and if any changed none of them changes; never for a change that emails, notifies, moves money, touches mail or can’t be undone)`,
    keys: spec.keys,
    describe: spec.describe,
    rehearse: spec.rehearse,
    card: spec,
    undo: (c, input) => undoBatch(c, ops, input),
    outcome: (c, input, result) => batchOutcome(c, ops, input, result),
    run: (c, input) => runBatch(c, ops, input),
  };
}
