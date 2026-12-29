import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MEMBER_CALLS_PER_MINUTE, MEMBER_SOCKETS, perMinute } from "../src/limits.ts";
import { account, call, listen, member } from "./helpers.ts";
import { startService, type Started } from "./service.ts";

describe("perMinute", () => {
  it("lets so many pass from the first, each key by itself, and begins again a minute later", () => {
    let t = 0;
    const take = perMinute(2, () => t);
    expect([take("a"), take("a"), take("a"), take("b")]).toEqual([true, true, false, true]);
    t = 60_000;
    expect(take("a")).toBe(true);
  });
});

describe("one member can't keep an instance's database busy", () => {
  let s: Started;
  beforeAll(async () => { s = await startService(); });
  afterAll(async () => { await s.stop(); });

  it("refuses her requests past the minute's limit, and nobody else's", async () => {
    const greedy = member(s, account("greedy")), other = member(s, account("other"));
    const codes = new Map<number, number>();
    for (let i = 0; i < MEMBER_CALLS_PER_MINUTE + 5; i += 20) {
      const batch = Math.min(20, MEMBER_CALLS_PER_MINUTE + 5 - i);
      for (const r of await Promise.all(Array.from({ length: batch }, () => greedy.unread()))) codes.set(r.status, (codes.get(r.status) ?? 0) + 1);
    }
    expect(Object.fromEntries(codes)).toEqual({ 200: MEMBER_CALLS_PER_MINUTE, 429: 5 });
    const refused = await greedy.unread();
    expect([refused.body.code, refused.headers.get("retry-after")]).toEqual(["RATE_LIMITED", "60"]);
    expect((await other.unread()).status).toBe(200);
  });

  it("holds only so many of her sockets, and takes another once one has closed", async () => {
    const mine = s.token(account("tabs"));
    const open = await Promise.all(Array.from({ length: MEMBER_SOCKETS }, () => listen(s, mine)));
    await expect(listen(s, mine)).rejects.toThrow("RATE_LIMITED");
    const friend = await listen(s, s.token(account("friend")));
    open[0]!.close();
    const later = await vi.waitFor(() => listen(s, mine), { timeout: 5000, interval: 50 });
    for (const l of [...open.slice(1), later, friend]) l.close();
  });

  it("answers many health checks at once", async () => {
    const answers = await Promise.all(Array.from({ length: 50 }, () => call(s, "GET", "/healthz")));
    expect(answers.every((r) => r.status === 200)).toBe(true);
  });
});
