// The page middleware's PIN check (pin-token.ts) agrees with the gate's cookie (site-pin.ts).
import { describe, expect, it } from "vitest";
import { hasPinCookie, pinCookieValue } from "./pin-token";
import { PIN_PATH, pinGate } from "./site-pin";

const PIN = "test-pin";
const withCookie = (cookie?: string) => new Request("https://club.test/", { headers: cookie ? { cookie } : {} });

describe("hasPinCookie", () => {
  it("reads the very cookie the gate sets", async () => {
    const body = new URLSearchParams({ pin: PIN, next: "/" }).toString();
    const set = (await pinGate(new Request(`https://club.test${PIN_PATH}`, {
      method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": String(body.length), "cf-connecting-ip": "203.0.113.4" },
    }), PIN, { atCeiling: () => false, recordFailure: () => {} }))!.headers.get("Set-Cookie")!.split(";")[0]!;
    expect(set).toBe(`twc_pin=${await pinCookieValue(PIN)}`);
    expect(await hasPinCookie(withCookie(`a=1; ${set}; b=2`), PIN)).toBe(true);
  });

  it("is false without a PIN, without the cookie, or with another PIN's", async () => {
    expect(await hasPinCookie(withCookie(`twc_pin=${await pinCookieValue(PIN)}`), undefined)).toBe(false);
    expect(await hasPinCookie(withCookie(), PIN)).toBe(false);
    expect(await hasPinCookie(withCookie(`twc_pin=${await pinCookieValue("other")}`), PIN)).toBe(false);
    expect(await hasPinCookie(withCookie("twc_pin="), PIN)).toBe(false);
  });
});
