// A model can go on calling tools it needs no more: DeepSeek V4.1 Flash once made 412 lookups for one question, in the
// evals of 2026-12-25. So one turn gets a fixed number of calls, and the same call only a few times; past that the tool
// refuses and says to answer. The conversation's token limit (agent.ts) is what ends a turn that still won't stop.
export const MOST_CALLS_A_TURN = 40;
export const MOST_SAME_CALLS = 3;
const TURNS_KEPT = 200;

const turns = new Map<string, { calls: number; same: Map<string, number> }>();

/** Counts one call of a turn; the sentence that refuses it, or null when it may run. */
export function refuseCall(turn: string, call: string): string | null {
  const seen = turns.get(turn) ?? { calls: 0, same: new Map<string, number>() };
  turns.delete(turn);
  turns.set(turn, seen);
  // The turn heard from longest ago goes first, so the map never grows with the conversations.
  if (turns.size > TURNS_KEPT) turns.delete(turns.keys().next().value as string);
  seen.calls += 1;
  const same = (seen.same.get(call) ?? 0) + 1;
  seen.same.set(call, same);
  if (seen.calls > MOST_CALLS_A_TURN) return `That is ${MOST_CALLS_A_TURN} calls for one message, the most there are. Write your answer now from what you have, and say what you couldn’t check.`;
  if (same > MOST_SAME_CALLS) return `You have made this same call ${MOST_SAME_CALLS} times and have its answer above. Write your answer now.`;
  return null;
}
