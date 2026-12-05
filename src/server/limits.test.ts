// The one rate limit and the per-target ceilings (audit A-05 and A-13, task S-11).
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { atCeiling, CEILINGS, recordFailure } from "./ceilings";
import { clientIpHeader } from "./config";
import { migrate, type DB } from "./db";
import { clientIp, rateLimit } from "./request";

describe("rateLimit", () => {
  it("allows `limit` per client per window, then refuses until the window has passed", () => {
    const allow = rateLimit(2, 1000);
    expect([allow("a", undefined, 0), allow("a", undefined, 1), allow("a", undefined, 2), allow("b", undefined, 2)]).toEqual([true, true, false, true]);
    expect(allow("a", undefined, 1001)).toBe(true);
  });

  it("counts every resource against the client first, so a new resource earns no more tries (C's 40-id run)", () => {
    const allow = rateLimit(30, 10 * 60_000, { perResource: 10 });
    const answers = Array.from({ length: 40 }, (_, i) => allow("203.0.113.9", `event-${i}`, 0));
    expect(answers.filter(Boolean)).toHaveLength(30);
    expect(answers.slice(30)).toEqual(Array(10).fill(false));
    expect(allow("198.51.100.1", "event-0", 0)).toBe(true);
  });

  it("holds each client to `perResource` on any one resource", () => {
    const allow = rateLimit(30, 1000, { perResource: 2 });
    expect([allow("a", "x", 0), allow("a", "x", 1), allow("a", "x", 2), allow("a", "y", 3)]).toEqual([true, true, false, true]);
  });

  it("drops the expired keys first once it holds maxKeys", () => {
    const allow = rateLimit(1, 1000, { maxKeys: 3 });
    ["a", "b", "c"].forEach((ip) => allow(ip, undefined, 0));
    allow("d", undefined, 1200); // a, b and c are past their window
    expect(allow.size).toBe(1);
  });

  it("evicts the key heard from longest ago when it is full of live keys, so the map never grows past maxKeys", () => {
    const allow = rateLimit(1, 1000, { maxKeys: 3 });
    ["a", "b", "c"].forEach((ip, i) => allow(ip, undefined, i));
    allow("a", undefined, 5); // a is refused, but heard from most recently
    expect(allow("d", undefined, 6)).toBe(true); // b goes
    expect(allow.size).toBe(3);
    expect([allow("b", undefined, 7), allow("a", undefined, 8)]).toEqual([true, false]);
  });

  it("refuses new keys instead when full, if the limiter says so, and lets the known ones count on", () => {
    const allow = rateLimit(2, 1000, { maxKeys: 2, whenFull: "refuse" });
    expect([allow("a", undefined, 0), allow("b", undefined, 0), allow("c", undefined, 1), allow("a", undefined, 1)]).toEqual([true, true, false, true]);
    expect(allow.size).toBe(2);
    expect(allow("c", undefined, 1001)).toBe(true); // a and b have left the window
  });

  it("cuts a long client or resource, so a key can't carry a body", () => {
    const allow = rateLimit(1, 1000);
    expect(allow("x".repeat(10_000), undefined, 0)).toBe(true);
    expect(allow("x".repeat(200) + "different tail", undefined, 0)).toBe(false);
  });
});

describe("clientIp", () => {
  const headers = (h: Record<string, string>) => new Headers(h);

  it("reads only the configured header: a sender's own x-forwarded-for is never an address", () => {
    expect(clientIp(headers({ "cf-connecting-ip": " 203.0.113.9 ", "x-forwarded-for": "198.51.100.1" }))).toBe("203.0.113.9");
    expect(clientIp(headers({ "x-forwarded-for": "198.51.100.1" }))).toBe("unknown");
    expect(clientIp(headers({}))).toBe("unknown");
  });

  it("names the header from CLIENT_IP_HEADER, cf-connecting-ip unless set", () => {
    expect(clientIpHeader({})).toBe("cf-connecting-ip");
    expect(clientIpHeader({ CLIENT_IP_HEADER: " X-Real-IP " })).toBe("x-real-ip");
    const before = process.env.CLIENT_IP_HEADER;
    process.env.CLIENT_IP_HEADER = "x-real-ip";
    try {
      expect(clientIp(headers({ "x-real-ip": "192.0.2.4", "cf-connecting-ip": "203.0.113.9" }))).toBe("192.0.2.4");
    } finally {
      if (before === undefined) delete process.env.CLIENT_IP_HEADER;
      else process.env.CLIENT_IP_HEADER = before;
    }
  });
});

describe("ceilings (migration 0029)", () => {
  const db = () => {
    const d = new DatabaseSync(":memory:") as DB;
    migrate(d);
    return d;
  };

  it("refuses a target once it has used up its failures, from whatever address, until the oldest leaves the window", () => {
    const d = db();
    const { max, windowMs } = CEILINGS["sign-in"];
    for (let i = 0; i < max; i++) {
      expect(atCeiling(d, "sign-in", "rosa@example.test", i)).toBe(false);
      recordFailure(d, "sign-in", "rosa@example.test", i);
    }
    expect(atCeiling(d, "sign-in", " ROSA@example.test", max)).toBe(true);
    expect(atCeiling(d, "sign-in", "ana@example.test", max)).toBe(false);
    expect(atCeiling(d, "pin", "rosa@example.test", max)).toBe(false);
    expect(atCeiling(d, "sign-in", "rosa@example.test", windowMs + 1)).toBe(false);
  });

  it("keeps a hash, never the address typed, and holds one window of rows at most", () => {
    const d = db();
    recordFailure(d, "sign-in", "nobody@example.test", 0);
    recordFailure(d, "sign-in", "nobody@example.test", CEILINGS["sign-in"].windowMs + 1);
    const rows = d.prepare("select kind, target, at from failed_attempts").all() as { target: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0].target).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain("nobody");
  });
});
