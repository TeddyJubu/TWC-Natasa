// The Gmail client (design TWCN-17 §2, §7): off unless the four settings parse, the stored token sealed with the key,
// Google's failures as fixed refusals with one log line that names nothing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { GMAIL_ENV } from "@/test/fake-gmail";
import { accessToken, forgetAccess, gmailApi, gmailConfig, gmailPartial, gmailUnset, GMAIL_TIMEOUT_MS, openToken, sealToken } from "./gmail";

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

  it.each([[401, "GMAIL_DISCONNECTED"], [403, "GMAIL_REFUSED"], [429, "GMAIL_UNAVAILABLE"], [503, "GMAIL_UNAVAILABLE"]])("answers %i as %s, and 404 as nothing", async (status, code) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status })));
    await expect(gmailApi("at", "/messages/x")).rejects.toMatchObject({ code });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    expect(await gmailApi("at", "/messages/x")).toBeNull();
  });
});
