// Eve's own service caps the tool calls of one message (eve/agent/lib/calls.ts), so a model that loops can't run on.
import { describe, expect, it } from "vitest";
import { MOST_CALLS_A_TURN, MOST_SAME_CALLS, refuseCall } from "../../../eve/agent/lib/calls";

describe("refuseCall", () => {
  it("refuses the same call after a few, and lets a different one and another turn run", () => {
    for (let i = 0; i < MOST_SAME_CALLS; i++) expect(refuseCall("s1/t1", "a")).toBeNull();
    expect(refuseCall("s1/t1", "a")).toMatch(/same call[^]*Write your answer now/);
    expect(refuseCall("s1/t1", "b")).toBeNull();
    expect(refuseCall("s1/t2", "a")).toBeNull();
  });
  it("refuses every call past the most a turn has", () => {
    for (let i = 0; i < MOST_CALLS_A_TURN; i++) expect(refuseCall("s2/t1", `page ${i}`)).toBeNull();
    expect(refuseCall("s2/t1", "one more")).toMatch(/40 calls[^]*say what you couldn’t check/);
  });
});
