// How much one member may ask of one instance: each has two connections to the database (pools.ts), so a script with a
// member's own token must not be able to keep them busy. Counted in memory, per instance, and far above what the page
// asks (docs/agents/messages.md); sends and new conversations are counted in the database (store.ts).

/** Requests by one member to one instance in a minute. */
export const MEMBER_CALLS_PER_MINUTE = 300;
/** Sockets one member may hold on one instance: her open tabs, and room to spare. */
export const MEMBER_SOCKETS = 20;
/** Typing signals from one member, all her sockets together, read in a minute. */
export const MEMBER_TYPING_PER_MINUTE = 120;
/** Members counted at once; past it the counts of finished minutes go, then the oldest. */
const MAX_KEYS = 10_000;

/** At most `max` per key in a minute from its first; `take` says whether this one may pass. */
export function perMinute(max: number, now: () => number) {
  const counts = new Map<string, { from: number; n: number }>();
  return (key: string): boolean => {
    const t = now();
    const c = counts.get(key);
    if (c && t - c.from < 60_000) { c.n += 1; return c.n <= max; }
    counts.delete(key);
    if (counts.size >= MAX_KEYS) for (const [k, v] of counts) if (t - v.from >= 60_000) counts.delete(k);
    if (counts.size >= MAX_KEYS) counts.delete(counts.keys().next().value!);
    counts.set(key, { from: t, n: 1 });
    return true;
  };
}
