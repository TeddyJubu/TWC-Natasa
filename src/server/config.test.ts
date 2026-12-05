import { describe, expect, it } from "vitest";
import { appOrigin, appUrl, trustedOrigins } from "./config";

describe("the site's origin (APP_URL)", () => {
  it("is APP_URL without a trailing slash, or the dev server when unset", () => {
    expect(appUrl({ APP_URL: "https://club.test/" })).toBe("https://club.test");
    expect(appUrl({})).toBe("http://localhost:8080");
    expect(appOrigin({ APP_URL: "https://club.test/" })).toBe("https://club.test");
    expect(appOrigin({ APP_URL: "not a url" })).toBeNull();
  });

  it("is the only origin trusted in production", () => {
    expect(trustedOrigins({ NODE_ENV: "production", APP_URL: "https://club.test" })).toEqual(["https://club.test"]);
    expect(trustedOrigins({ NODE_ENV: "production", APP_URL: "not a url" })).toEqual([]);
  });

  it("is trusted under localhost and 127.0.0.1 alike outside production, with the dev server", () => {
    expect(trustedOrigins({ APP_URL: "http://127.0.0.1:8788" })).toEqual(["http://127.0.0.1:8788", "http://localhost:8788", "http://localhost:8080"]);
    expect(trustedOrigins({})).toEqual(["http://localhost:8080", "http://127.0.0.1:8080"]);
  });
});
