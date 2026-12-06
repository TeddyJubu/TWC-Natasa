import { describe, expect, it } from "vitest";
import { rosterQuery } from "./queries";

// Audit A-30: an entry follows her directory switch, so a page already open asks again instead of keeping her for good.
describe("rosterQuery", () => {
  it("goes stale within a minute, so a member who switched her listing off leaves the next page that reads it", () => {
    expect(rosterQuery.staleTime).toBe(60_000);
  });
});
