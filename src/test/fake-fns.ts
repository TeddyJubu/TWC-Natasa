// Test-only stand-in for a feature's server functions (`src/features/*/fns.ts`):
//   vi.mock("@/features/members/fns", (orig) => fakeFns(orig));
// Every server function becomes a recorder: a call is logged as [name] or [name, data] in `fake.calls`, and
// resolves the next queued `fake.results` entry (an Error rejects; a pending Promise never settles).
//
// The slow server (`bun run test:slow`, SYE-92): with TWC_SLOW_FNS set to a number of milliseconds, every answer
// arrives that much later, as it does on a loaded server. The queued result is still taken when the call is made, so
// the order of answers is the same. A test that passes only when the answer beats a fixed sleep or a synchronous read
// fails here; it should wait on what the page shows (`findBy*`, `waitFor`), not on the call. With TWC_SLOW_JITTER=1
// too, each answer takes between half and one and a half times that, so answers in flight together come back in any
// order, as a busy server's do: the way to find a test that reads one answer before another one it also needs.
const realSetTimeout = globalThis.setTimeout;
const slowMs = Number(process.env.TWC_SLOW_FNS) || 0;
const jitter = !!process.env.TWC_SLOW_JITTER;

/** Awaited by every faked server function before it answers; a hand-written mock of one awaits it too. */
export function serverAnswer(): Promise<void> | undefined {
  return slowMs > 0 ? new Promise((resolve) => realSetTimeout(resolve, jitter ? slowMs * (0.5 + Math.random()) : slowMs)) : undefined;
}

export const fake = {
  calls: [] as unknown[][],
  results: [] as unknown[],
  reset() {
    this.calls = [];
    this.results = [];
  },
};

export async function fakeFns(importOriginal: () => Promise<unknown>) {
  const mod = (await importOriginal()) as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(mod).map((name) => [
      name,
      async (opts?: { data?: unknown }) => {
        fake.calls.push(opts?.data === undefined ? [name] : [name, opts.data]);
        const next = fake.results.shift();
        await serverAnswer();
        const result = await next;
        if (result instanceof Error) throw result;
        return result ?? null;
      },
    ]),
  );
}

/**
 * `vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi)`: records [path, body], or
 * [path, body, headers] when a call adds headers, in the same queue.
 */
export const fakeApi: { postApi: (path: string, body: unknown, headers?: Record<string, string>) => Promise<unknown>; postOnce: (path: string, body: unknown) => Promise<unknown>; sendOnce: <T>(slot: string, send: (attempt: string) => Promise<T>) => Promise<T>; newAttempt: () => string } = {
  postApi: async (path: string, body: unknown, headers?: Record<string, string>) => {
    fake.calls.push(headers ? [path, body, headers] : [path, body]);
    const next = fake.results.shift();
    await serverAnswer();
    const result = await next;
    if (result instanceof Error) throw result;
    return result ?? undefined;
  },
  /** Recorded as `postApi`; its Idempotency-Key is src/app/api.test.ts's. */
  postOnce: (path: string, body: unknown) => fakeApi.postApi(path, body),
  /** Its mark, and when it is kept, are src/app/api.test.ts's. */
  sendOnce: (_slot, send) => send("0".repeat(32)),
  newAttempt: () => "0".repeat(32),
};
