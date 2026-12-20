// The one rate limit and the per-target ceilings (audit A-05 and A-13, task S-11).
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { atCeiling, CEILINGS, clearFailures, recordFailure, release, reserve } from "./ceilings";
import { clientIpHeader } from "./config";
import { migrate, type DB } from "./db";
import { clientIp, rateLimit } from "./request";

afterEach(() => vi.unstubAllEnvs());

describe("rateLimit", () => {
  it("allows `limit` per client per window, then refuses until the window has passed", () => {
    const allow = rateLimit(2, 1000);
    expect([allow("a", undefined, 0), allow("a", undefined, 1), allow("a", undefined, 2), allow("b", undefined, 2)]).toEqual([true, true, false, true]);
    expect(allow("a", undefined, 1001)).toBe(true);
  });

  it("says how long until a client's own limit opens again, without counting anything", () => {
    const allow = rateLimit(2, 1000);
    expect(allow.opensIn("a", 0)).toBe(0);
    allow("a", undefined, 0);
    allow("a", undefined, 400);
    expect([allow.opensIn("a", 600), allow.opensIn("a", 999), allow.opensIn("a", 1000), allow.opensIn("b", 600)]).toEqual([400, 1, 0, 0]);
    expect(allow("a", undefined, 1000)).toBe(true);
    expect(allow.opensIn("a", 1000)).toBe(400);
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
    const perResource = rateLimit(5, 1000, { perResource: 1 });
    expect(perResource("client", "y".repeat(10_000), 0)).toBe(true);
    expect(perResource("client", "y".repeat(200) + "different tail", 0)).toBe(false);
  });

  it("counts a batch atomically, consuming nothing when the whole batch doesn't fit", () => {
    const allow = rateLimit(5, 1000);
    expect(allow("a", undefined, 0, 3)).toBe(true);
    expect(allow("a", undefined, 1, 3)).toBe(false); // only two left: nothing is consumed
    expect(allow("a", undefined, 2, 2)).toBe(true);
    expect(allow("a", undefined, 3)).toBe(false);
    expect(allow("a", undefined, 1001, 3)).toBe(true); // the three at 0 have expired, the two at 2 have not
  });

  it("refuses a map too small to hold a client and a resource together", () => {
    expect(() => rateLimit(1, 1000, { maxKeys: 1 })).toThrow(/at least 2/);
  });
});

describe("clientIp", () => {
  const headers = (h: Record<string, string>) => new Headers(h);

  it("reads only the configured header: a sender's own x-forwarded-for is never an address", () => {
    vi.stubEnv("CLIENT_IP_HEADER", "");
    expect(clientIp(headers({ "cf-connecting-ip": " 203.0.113.9 ", "x-forwarded-for": "198.51.100.1" }))).toBe("203.0.113.9");
    expect(clientIp(headers({ "x-forwarded-for": "198.51.100.1" }))).toBe("unknown");
    expect(clientIp(headers({}))).toBe("unknown");
  });

  it("names the header from CLIENT_IP_HEADER, cf-connecting-ip unless set", () => {
    expect(clientIpHeader({})).toBe("cf-connecting-ip");
    expect(clientIpHeader({ CLIENT_IP_HEADER: " X-Real-IP " })).toBe("x-real-ip");
    expect(clientIpHeader({ CLIENT_IP_HEADER: "   " })).toBe("cf-connecting-ip");
    vi.stubEnv("CLIENT_IP_HEADER", "x-real-ip");
    expect(clientIp(headers({ "x-real-ip": "192.0.2.4", "cf-connecting-ip": "203.0.113.9" }))).toBe("192.0.2.4");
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

  it("drops rows that have left the window on a check too, so a burst that stops leaves nothing behind", () => {
    const d = db();
    for (let i = 0; i < 5; i++) recordFailure(d, "sign-in", `n${i}@example.test`, 0);
    atCeiling(d, "sign-in", "someone@example.test", CEILINGS["sign-in"].windowMs + 1);
    expect(d.prepare("select count(*) as n from failed_attempts").get()).toEqual({ n: 0 });
  });

  it("reserves a count before the attempt is judged, gives it back with release, and forgets a target on clear", () => {
    const d = db();
    const { max } = CEILINGS["sign-in"];
    const taken = Array.from({ length: max + 5 }, () => reserve(d, "sign-in", "rosa@example.test", 1));
    expect(taken.filter(Boolean)).toHaveLength(max);
    release(d, "sign-in", "rosa@example.test");
    expect(reserve(d, "sign-in", "rosa@example.test", 2)).toBe(true);
    clearFailures(d, "sign-in", "Rosa@example.test");
    expect(atCeiling(d, "sign-in", "rosa@example.test", 3)).toBe(false);
  });

  it("the table takes only a lower-case SHA-256 as its target", () => {
    const d = db();
    const insert = (target: string) => d.prepare("insert into failed_attempts (kind, target, at) values ('pin', ?, 0)").run(target);
    expect(() => insert("rosa@example.test".padEnd(64, "x"))).toThrow(/CHECK/);
    expect(() => insert("A".repeat(64))).toThrow(/CHECK/);
    expect(() => insert("a".repeat(64))).not.toThrow();
  });
});
