// The Gmail client (design TWCN-17 §2, §7): off unless the four settings parse, the stored token sealed with the key,
// Google's failures as fixed refusals with one log line that names nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeGmail, GMAIL_ENV } from "@/test/fake-gmail";
import {
  accessToken, forgetAccess, gmailApi, gmailConfig, gmailPartial, gmailUnset, GMAIL_TIMEOUT_MS, isQuotaAnswer, openToken, pacing, quietUntilAt, QUIET_MAX_MS,
  QUIET_MIN_MS, resetPacing, sealToken, SYNC_UNITS_PER_MINUTE, unitsOf, USER_UNITS_PER_MINUTE,
} from "./gmail";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  forgetAccess();
});

describe("gmailConfig", () => {
  it("is on with the four settings, the club's three addresses by default, or the ones CLUB_ADDRESSES lists", () => {
    expect(gmailConfig(GMAIL_ENV)).toMatchObject({ account: "club.owner@gmail.test", club: ["info@thewomenscollective.club", "support@thewomenscollective.club", "hello@thewomenscollective.club"] });
    expect(gmailConfig({ ...GMAIL_ENV, GMAIL_ACCOUNT: " Club.Owner@Gmail.test ", CLUB_ADDRESSES: "Info@club.test, info@club.test" })).toMatchObject({ account: "club.owner@gmail.test", club: ["info@club.test"] });
    expect(gmailUnset({})).toBe(true);
    expect(gmailUnset({ CLUB_ADDRESSES: "info@club.test" })).toBe(true);
    expect(gmailPartial({})).toBe(false);
  });

  it.each([
    ["no key", "GMAIL_TOKEN_KEY", ""],
    ["a short key", "GMAIL_TOKEN_KEY", Buffer.alloc(16).toString("base64")],
    ["a client id that isn't Google's", "GMAIL_CLIENT_ID", "abc.example.com"],
    ["an account that isn't an address", "GMAIL_ACCOUNT", "nat"],
    ["a club list with a non-address", "CLUB_ADDRESSES", "info@club.test, nobody"],
  ])("is off with %s, and says it's partial", (_, name, value) => {
    const env = { ...GMAIL_ENV, [name]: value };
    expect(gmailConfig(env)).toBeNull();
    expect(gmailPartial(env)).toBe(true);
  });
});

describe("the stored token", () => {
  it("opens with its key only, and never when changed", () => {
    const key = Buffer.alloc(32, 1);
    const sealed = sealToken("1//refresh", key);
    expect(sealed).toMatch(/^v1\.[\w-]+\.[\w-]+$/);
    expect(sealed).not.toContain("refresh");
    expect(sealToken("1//refresh", key)).not.toBe(sealed);
    expect(openToken(sealed, key)).toBe("1//refresh");
    expect(openToken(sealed, Buffer.alloc(32, 2))).toBeNull();
    expect(openToken(sealed.slice(0, -2) + (sealed.endsWith("AA") ? "BB" : "AA"), key)).toBeNull();
    expect(openToken("garbage", key)).toBeNull();
  });
});

describe("calls", () => {
  const config = gmailConfig(GMAIL_ENV)!;

  it("keeps an access token in memory until it is nearly over", async () => {
    const fetch = vi.fn(async () => Response.json({ access_token: "at-1", expires_in: 3600 }));
    vi.stubGlobal("fetch", fetch);
    expect(await accessToken(config, "1//r", 0)).toBe("at-1");
    expect(await accessToken(config, "1//r", 3_000_000)).toBe("at-1");
    expect(fetch).toHaveBeenCalledTimes(1);
    await accessToken(config, "1//r", 3_600_000);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a revoked grant", () => Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked. nat@gmail" }, { status: 400 }), 409, "GMAIL_DISCONNECTED"],
    ["a server error", () => new Response("boom nat@gmail", { status: 500 }), 502, "GMAIL_UNAVAILABLE"],
  ])("turns %s on the token into a fixed refusal and one line naming nothing", async (_, answer, status, code) => {
    vi.stubGlobal("fetch", vi.fn(async () => answer()));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = await accessToken(config, "1//secret-refresh", 0).then(() => null, (e: unknown) => e as Error & { status: number; code: string });
    expect(error).toMatchObject({ status, code });
    expect(error!.message).not.toMatch(/nat@|boom|revoked/);
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret-refresh|nat@/);
  });

  it("calls the API with the access token only in the header, never following a redirect, and with the timeout", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetch = vi.fn(async () => Response.json({ ok: 1 }));
    vi.stubGlobal("fetch", fetch);
    expect(await gmailApi("at-1", "/messages", { query: { q: "x y", metadataHeaders: ["From", "To"] } })).toEqual({ ok: 1 });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://gmail.googleapis.com/gmail/v1/users/me/messages?q=x+y&metadataHeaders=From&metadataHeaders=To");
    expect(init).toMatchObject({ method: "GET", redirect: "error", headers: { Authorization: "Bearer at-1" } });
    expect(timeout).toHaveBeenCalledWith(GMAIL_TIMEOUT_MS);
  });

  it.each([[401, "GMAIL_DISCONNECTED"], [403, "GMAIL_REFUSED"], [429, "GMAIL_BUSY"], [503, "GMAIL_UNAVAILABLE"]])("answers %i as %s, and 404 as nothing", async (status, code) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status })));
    await expect(gmailApi("at", "/messages/x")).rejects.toMatchObject({ code });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    expect(await gmailApi("at", "/messages/x")).toBeNull();
  });
});

describe("Google's quota", () => {
  let gmail: FakeGmail;
  const log = () => vi.mocked(console.error).mock.calls.map((c) => String(c[0]));
  beforeEach(() => {
    gmail = new FakeGmail().install();
    gmail.add({ id: "m", labels: ["INBOX"], headers: { To: "info@thewomenscollective.club" } });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => resetPacing());

  it("tells a quota 403 and a 429 from a refusal: a wait (GMAIL_BUSY), logged with the code quota and no words of Google's", async () => {
    expect(isQuotaAnswer(await FakeGmail.quota403().json())).toBe(true);
    expect(isQuotaAnswer({ error: { status: "RESOURCE_EXHAUSTED" } })).toBe(true);
    expect(isQuotaAnswer({ error: { code: 403, status: "PERMISSION_DENIED", errors: [{ reason: "insufficientPermissions" }] } })).toBe(false);
    expect(isQuotaAnswer(null)).toBe(false);

    gmail.fail = () => FakeGmail.quota403();
    await expect(gmailApi("at", "/messages/m")).rejects.toMatchObject({ status: 503, code: "GMAIL_BUSY" });
    gmail.fail = () => FakeGmail.tooMany();
    await expect(gmailApi("at", "/messages/m")).rejects.toMatchObject({ code: "GMAIL_BUSY" });
    gmail.fail = () => Response.json({ error: { code: 403, status: "PERMISSION_DENIED", errors: [{ reason: "insufficientPermissions" }] } }, { status: 403 });
    await expect(gmailApi("at", "/messages/m")).rejects.toMatchObject({ code: "GMAIL_REFUSED" });
    expect(log()).toEqual([
      "[gmail] request failed (status 403, code quota)",
      "[gmail] request failed (status 429, code quota)",
      "[gmail] request failed (status 403, code status)",
    ]);
  });

  it("asks nothing more in the background until Retry-After, then goes on; an admin's call isn't held", async () => {
    gmail.fail = () => FakeGmail.tooMany(120);
    await expect(gmailApi("at", "/messages/m", { background: true })).rejects.toMatchObject({ code: "GMAIL_BUSY" });
    expect(quietUntilAt()).toBe(gmail.clock + 120_000);
    gmail.fail = null;
    const asked = gmail.calls.length;
    await expect(gmailApi("at", "/messages/m", { background: true })).rejects.toMatchObject({ code: "GMAIL_BUSY" });
    expect(gmail.calls.length).toBe(asked);
    expect(await gmailApi("at", "/messages/m")).toMatchObject({ id: "m" });
    gmail.clock += 120_000;
    expect(await gmailApi("at", "/messages/m", { background: true })).toMatchObject({ id: "m" });
  });

  it("without Retry-After backs off with jitter, doubling to a ceiling, and starts again small after a good answer", async () => {
    gmail.fail = () => FakeGmail.quota403();
    const quietFor = async () => {
      const at = gmail.clock;
      await expect(gmailApi("at", "/messages/m")).rejects.toMatchObject({ code: "GMAIL_BUSY" });
      return quietUntilAt() - at;
    };
    expect(await quietFor()).toBe(QUIET_MIN_MS); // random 0.5: the middle of 0.75–1.25
    expect(await quietFor()).toBe(QUIET_MIN_MS * 2);
    for (let i = 0; i < 10; i++) await quietFor();
    expect(quietUntilAt() - gmail.clock).toBe(QUIET_MAX_MS);
    gmail.clock = quietUntilAt();
    pacing.random = () => 0;
    expect(await quietFor()).toBe(QUIET_MAX_MS * 0.75);
    gmail.fail = null;
    gmail.clock = quietUntilAt();
    await gmailApi("at", "/messages/m");
    gmail.fail = () => FakeGmail.quota403();
    pacing.random = () => 0.5;
    expect(await quietFor()).toBe(QUIET_MIN_MS);
  });

  it("paces background calls to half of Google's per-user limit, by each call's documented cost", async () => {
    expect(SYNC_UNITS_PER_MINUTE).toBe(USER_UNITS_PER_MINUTE / 2);
    expect(unitsOf("GET", "/messages/m", { format: "metadata" })).toBe(20);
    expect(unitsOf("GET", "/messages/m", { format: "full" })).toBe(60);
    expect(unitsOf("GET", "/messages")).toBe(5);
    expect(unitsOf("GET", "/history")).toBe(2);
    const start = gmail.clock;
    for (let i = 0; i < 300; i++) await gmailApi("at", "/messages/m", { background: true, query: { format: "metadata" } });
    // 300 reads at 20 units: 6,000 units, which at 3,000 a minute takes two minutes, less the first read's turn.
    expect(gmail.clock - start).toBe(2 * 60_000 - (20 * 60_000) / SYNC_UNITS_PER_MINUTE);
    expect(Math.max(...gmail.waits)).toBeLessThanOrEqual((20 * 60_000) / SYNC_UNITS_PER_MINUTE);
  });
});
