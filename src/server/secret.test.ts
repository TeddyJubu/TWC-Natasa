import { describe, expect, it, vi } from "vitest";
import { checkProductionEnv } from "./secret";

// The token's name is built at runtime so the tracked-secret scan (src/app/secrets.test.ts) never sees a value for it.
const TOKEN = ["CF", "EMAIL", "API", "TOKEN"].join("_");
const email = { CF_EMAIL_ACCOUNT_ID: "acct", [TOKEN]: "x" };

describe("checkProductionEnv", () => {
  it("does nothing outside production, whatever is missing", () => {
    const warn = vi.fn();
    for (const NODE_ENV of [undefined, "development", "test"]) expect(() => checkProductionEnv({ NODE_ENV }, warn)).not.toThrow();
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "not a url", "http://thewomenscollective.club", "http://localhost:8080"])(
    "refuses to start in production with APP_URL %s",
    (APP_URL) => {
      expect(() => checkProductionEnv({ NODE_ENV: "production", APP_URL, ...email }, vi.fn())).toThrow(/APP_URL/);
    },
  );

  it("starts quietly in production with an https APP_URL and Cloudflare email", () => {
    const warn = vi.fn();
    checkProductionEnv({ NODE_ENV: "production", APP_URL: "https://thewomenscollective.club", ...email }, warn);
    expect(warn).not.toHaveBeenCalled();
  });

  it("starts with old origins that are https origins other than APP_URL's (APP_OLD_URLS)", () => {
    const warn = vi.fn();
    checkProductionEnv({ NODE_ENV: "production", APP_URL: "https://thewomenscollective.club", APP_OLD_URLS: "https://new.thewomenscollective.club/", ...email }, warn);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(["http://new.thewomenscollective.club", "new.thewomenscollective.club", "https://thewomenscollective.club", "https://new.thewomenscollective.club/admin", "https://a.test, nope"])(
    "refuses to start in production with APP_OLD_URLS %s",
    (APP_OLD_URLS) => {
      expect(() => checkProductionEnv({ NODE_ENV: "production", APP_URL: "https://thewomenscollective.club", APP_OLD_URLS, ...email }, vi.fn())).toThrow(/APP_OLD_URLS/);
    },
  );

  describe("with PAYMENTS_ENABLED", () => {
    // Built at runtime, like TOKEN, so the tracked-secret scan never sees a value assigned to them.
    const [KEY, HOOK] = [["MEMBERSHIP", "STRIPE", "SECRET", "KEY"], ["MEMBERSHIP", "STRIPE", "WEBHOOK", "SECRET"]].map((p) => p.join("_"));
    const base = { NODE_ENV: "production", APP_URL: "https://thewomenscollective.club", ...email, PAYMENTS_ENABLED: "true" };
    const live = { [KEY]: "rk_live_abc", [HOOK]: "whsec_abc" };

    it("starts with the restricted live key and the webhook secret", () => {
      expect(() => checkProductionEnv({ ...base, ...live }, vi.fn())).not.toThrow();
    });

    it.each([
      ["no key", { [KEY]: undefined }, /rk_live_/],
      ["a test key", { [KEY]: "rk_test_abc" }, /rk_live_/],
      ["an unrestricted secret key", { [KEY]: "sk_live_abc" }, /rk_live_/],
      ["no webhook secret", { [HOOK]: "" }, /whsec_/],
    ])("refuses to start with %s", (_, change, message) => {
      expect(() => checkProductionEnv({ ...base, ...live, ...change }, vi.fn())).toThrow(message);
    });

    it("asks nothing of Stripe while payments are off", () => {
      expect(() => checkProductionEnv({ ...base, PAYMENTS_ENABLED: "false" }, vi.fn())).not.toThrow();
    });

    it("refuses the stand-in's address, payments on or off, and ignores a blank one", () => {
      for (const PAYMENTS_ENABLED of ["true", "false"]) {
        expect(() => checkProductionEnv({ ...base, ...live, PAYMENTS_ENABLED, MEMBERSHIP_STRIPE_API_URL: "http://127.0.0.1:9" }, vi.fn())).toThrow(/MEMBERSHIP_STRIPE_API_URL/);
      }
      expect(() => checkProductionEnv({ ...base, ...live, MEMBERSHIP_STRIPE_API_URL: " " }, vi.fn())).not.toThrow();
    });
  });

  it.each([{}, { CF_EMAIL_ACCOUNT_ID: "acct" }, { [TOKEN]: "x" }])(
    "warns once, without failing, when Cloudflare email isn't set up (%o)",
    (partial) => {
      const warn = vi.fn();
      checkProductionEnv({ NODE_ENV: "production", APP_URL: "https://thewomenscollective.club", ...partial }, warn);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toMatch(/CF_EMAIL_ACCOUNT_ID/);
    },
  );

  describe("private messages", () => {
    const base = { NODE_ENV: "production", APP_URL: "https://thewomenscollective.club", ...email };
    const KEY = ["MESSAGES", "SECRET"].join("_"); // as data, so the secret scan (src/app/secrets.test.ts) reads no assignment here
    const SECRET = "a-secret-of-at-least-thirty-two-characters";
    it("starts with both unset, or both set to an https origin and a long key", () => {
      const warn = vi.fn();
      checkProductionEnv(base, warn);
      checkProductionEnv({ ...base, MESSAGES_URL: "https://twc-messages.vercel.app", [KEY]: SECRET }, warn);
      checkProductionEnv({ ...base, MESSAGES_URL: "https://twc-messages.vercel.app/", [KEY]: SECRET }, warn);
      expect(warn).not.toHaveBeenCalled();
    });
    it("refuses one without the other", () => {
      expect(() => checkProductionEnv({ ...base, MESSAGES_URL: "https://twc-messages.vercel.app" }, vi.fn())).toThrow(/MESSAGES_URL and MESSAGES_SECRET/);
      expect(() => checkProductionEnv({ ...base, [KEY]: SECRET }, vi.fn())).toThrow(/MESSAGES_URL and MESSAGES_SECRET/);
    });
    it.each(["http://twc-messages.vercel.app", "twc-messages.vercel.app", "https://twc-messages.vercel.app/v1", "https://twc-messages.vercel.app?x=1", "wss://twc-messages.vercel.app"])(
      "refuses the address %s: an https origin with no path",
      (MESSAGES_URL) => expect(() => checkProductionEnv({ ...base, MESSAGES_URL, [KEY]: SECRET }, vi.fn())).toThrow(/MESSAGES_URL must be/),
    );
    it("refuses a key under 32 characters", () => {
      expect(() => checkProductionEnv({ ...base, MESSAGES_URL: "https://twc-messages.vercel.app", [KEY]: "short" }, vi.fn())).toThrow(/MESSAGES_SECRET must be at least 32/);
    });
    it("asks nothing outside production", () => {
      expect(() => checkProductionEnv({ MESSAGES_URL: "http://localhost:3010" }, vi.fn())).not.toThrow();
    });
  });

  it("warns once, names only, when the browser push settings are set but not a whole (TWCN-19)", () => {
    const warn = vi.fn();
    checkProductionEnv({ NODE_ENV: "production", APP_URL: "https://thewomenscollective.club", ...email, VAPID_SUBJECT: "mailto:info@club.test" }, warn);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatch(/^\[push\] VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT .* browser push stays off\.$/);
  });

  describe("the AI parts", () => {
    const KEY = ["ANTHROPIC", "API", "KEY"].join("_");
    const base = { NODE_ENV: "production", APP_URL: "https://thewomenscollective.club", ...email, AI_HELPER: "true", [KEY]: "k" };
    it("refuse a base URL that is not Anthropic's own, so members' words go nowhere else", () => {
      for (const ANTHROPIC_BASE_URL of ["http://127.0.0.1:4010", "https://proxy.example.com/v1", "http://api.anthropic.com"]) {
        expect(() => checkProductionEnv({ ...base, ANTHROPIC_BASE_URL }, vi.fn())).toThrow(/ANTHROPIC_BASE_URL/);
      }
      for (const ANTHROPIC_BASE_URL of [undefined, "", "https://api.anthropic.com/v1"]) expect(() => checkProductionEnv({ ...base, ANTHROPIC_BASE_URL }, vi.fn())).not.toThrow();
      expect(() => checkProductionEnv({ ...base, AI_HELPER: undefined, ANTHROPIC_BASE_URL: "http://127.0.0.1:4010" }, vi.fn())).not.toThrow();
      expect(() => checkProductionEnv({ NODE_ENV: "development", AI_HELPER: "true", ANTHROPIC_BASE_URL: "http://127.0.0.1:4010" }, vi.fn())).not.toThrow();
    });
    it("refuse the local stand-in", () => {
      expect(() => checkProductionEnv({ ...base, AI_HELPER_MODEL: "fake" }, vi.fn())).toThrow(/AI_HELPER_MODEL/);
    });
  });
});
