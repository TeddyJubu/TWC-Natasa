// Server-only: a send made again because its answer was lost on the way back is answered as the first one was, never
// done twice and never refused as already done. The page marks its send with a random key and keeps it until an answer
// comes (`postOnce` in src/app/api.ts, `newAttempt`). /join keeps its own key in the database (migration 0033).
import { createHash } from "node:crypto";

const KEY = /^[A-Za-z0-9-]{16,64}$/;

/**
 * One kind of send's answers. `once(key, scope, asked, run, changed)` runs `run` the first time a key is seen in its
 * scope and gives that answer again to the same `asked`. The same key asking for something else is a new send, or what
 * `changed` makes of the first answer. A refusal (a throw, a rejected promise) is not kept: the next press runs afresh.
 * Only a hash of `asked` is held.
 */
// ponytail: in memory, the newest 1,000, per process: a restart forgets them, and a send repeated across one is as before.
export function replays<T>(max = 1000) {
  const made = new Map<string, { asked: string; answer: T }>();
  const idOf = (key: string, scope: (string | number)[]) => JSON.stringify([key, ...scope]);
  const once = (key: unknown, scope: (string | number)[], asked: unknown, run: () => T, changed?: (first: T) => T): T => {
    if (typeof key !== "string" || !KEY.test(key)) return run();
    const id = idOf(key, scope);
    const hash = createHash("sha256").update(JSON.stringify(asked) ?? "").digest("hex");
    const first = made.get(id);
    if (first?.asked === hash) return first.answer;
    if (first && changed) {
      // The newest words are what a repeat repeats: going back to the first ones is a change again.
      const answer = changed(first.answer);
      made.set(id, { asked: hash, answer });
      return answer;
    }
    const kept = { asked: hash, answer: run() };
    made.set(id, kept);
    if (made.size > max) made.delete(made.keys().next().value!);
    if (kept.answer instanceof Promise) kept.answer.catch(() => { if (made.get(id) === kept) made.delete(id); });
    return kept.answer;
  };
  /** Whether a key has been answered in its scope: its limit then waits for `run`, so a resend is never refused as one too many. */
  once.has = (key: unknown, scope: (string | number)[]) => typeof key === "string" && KEY.test(key) && made.has(idOf(key, scope));
  return once;
}
