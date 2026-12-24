import { describe, expect, it, vi } from "vitest";
import { replays } from "./replays";

const KEY = "a".repeat(32);

describe("replays", () => {
  it("runs a send once for its key, scope and words, and gives the first answer again", () => {
    const once = replays<number>();
    const run = vi.fn(() => 7);
    expect([once(KEY, ["x"], { a: 1 }, run), once(KEY, ["x"], { a: 1 }, run)]).toEqual([7, 7]);
    expect(run).toHaveBeenCalledTimes(1);
    // Another scope, other words, no key or one that is none: a new send.
    once(KEY, ["y"], { a: 1 }, run);
    once(KEY, ["x"], { a: 2 }, run);
    for (const key of [undefined, null, "short", "b".repeat(65), 5]) once(key, ["x"], { a: 1 }, run);
    expect(run).toHaveBeenCalledTimes(8);
  });

  it("gives other words under the same key to `changed`, with the first answer", () => {
    const once = replays<number>();
    once(KEY, [], "one", () => 1);
    expect(once(KEY, [], "two", () => 2, (first) => first * 100)).toBe(100);
    // Said again, the newest words are the same send; back to the first ones, a change once more.
    expect(once(KEY, [], "two", () => 3, (first) => first + 1)).toBe(100);
    expect(once(KEY, [], "one", () => 3, (first) => first + 1)).toBe(101);
  });

  it("keeps no refusal, thrown or rejected, and only the newest answers", async () => {
    const once = replays<number>(1);
    expect(() => once(KEY, [], "", () => { throw new Error("no"); })).toThrow("no");
    expect(once(KEY, [], "", () => 1)).toBe(1);
    once("b".repeat(32), [], "", () => 2);
    expect(once(KEY, [], "", () => 3)).toBe(3);
    const later = replays<Promise<number>>();
    await expect(later(KEY, [], "", () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(await later(KEY, [], "", () => Promise.resolve(4))).toBe(4);
  });
});
