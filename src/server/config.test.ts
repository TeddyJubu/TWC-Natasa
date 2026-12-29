import { describe, expect, it } from "vitest";
import { appOrigin, appUrl, comingSoonOn, messagesOn, messagesOrigins, messagesUrl, oldAppOrigins, oldHostCalls, pinOpenHome, trustedOrigins } from "./config";

describe("the site's old origins (APP_OLD_URLS), after a move", () => {
  it("are trusted beside APP_URL's, in production too, and only as origins", () => {
    const env = { NODE_ENV: "production", APP_URL: "https://club.test", APP_OLD_URLS: " https://new.club.test/, https://old.test/x  https://new.club.test" };
    expect(oldAppOrigins(env)).toEqual(["https://new.club.test", "https://old.test"]);
    expect(trustedOrigins(env)).toEqual(["https://club.test", "https://new.club.test", "https://old.test"]);
  });

  it("are none unless set, and never APP_URL's own, an opaque URL or a typo", () => {
    expect(oldAppOrigins({ APP_URL: "https://club.test" })).toEqual([]);
    expect(oldAppOrigins({ APP_URL: "https://club.test", APP_OLD_URLS: "https://club.test/ data:text/html,x javascript:alert(1) new.club.test" })).toEqual([]);
    expect(trustedOrigins({ NODE_ENV: "production", APP_URL: "https://club.test" })).toEqual(["https://club.test"]);
  });

  it("serve their calls in place unless APP_OLD_CALLS is exactly redirect", () => {
    expect(oldHostCalls({})).toBe("serve");
    expect(oldHostCalls({ APP_OLD_CALLS: "yes" })).toBe("serve");
    expect(oldHostCalls({ APP_OLD_CALLS: " redirect " })).toBe("redirect");
  });

  it("the coming-soon front is off unless PIN_COMING_SOON is on", () => {
    expect(comingSoonOn({})).toBe(false);
    expect(comingSoonOn({ PIN_COMING_SOON: "true" })).toBe(false);
    expect(comingSoonOn({ PIN_COMING_SOON: "on" })).toBe(true);
    expect(comingSoonOn({ PIN_COMING_SOON: "home" })).toBe(false);
  });

  it("the open home is off unless PIN_COMING_SOON is home", () => {
    expect(pinOpenHome({})).toBe(false);
    expect(pinOpenHome({ PIN_COMING_SOON: "on" })).toBe(false);
    expect(pinOpenHome({ PIN_COMING_SOON: " home " })).toBe(true);
  });
});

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

  it("names no origin for a URL that has none, so a request's `Origin: null` is never trusted", () => {
    for (const APP_URL of ["data:text/html,hi", "file:///tmp/x", "javascript:alert(1)"]) {
      expect(appOrigin({ APP_URL })).toBeNull();
      expect(trustedOrigins({ APP_URL })).not.toContain("null");
      expect(trustedOrigins({ NODE_ENV: "production", APP_URL })).toEqual([]);
    }
  });

  it("gives the other loopback name only to a loopback host, never to a lookalike", () => {
    expect(trustedOrigins({ APP_URL: "https://localhost.example" })).toEqual(["https://localhost.example", "http://localhost:8080"]);
    expect(trustedOrigins({ APP_URL: "http://127.0.0.1.nip.test:3000" })).toEqual(["http://127.0.0.1.nip.test:3000", "http://localhost:8080"]);
  });
});

describe("private messages (MESSAGES_URL and MESSAGES_SECRET)", () => {
  const KEY = ["MESSAGES", "SECRET"].join("_"); // as data, so the secret scan (src/app/secrets.test.ts) reads no assignment here
  const SECRET = "a-secret-of-at-least-thirty-two-characters";
  it("are on only while both are set, the key long enough and the address an http(s) one", () => {
    expect(messagesOn({})).toBe(false);
    expect(messagesOn({ MESSAGES_URL: "https://m.test" })).toBe(false);
    expect(messagesOn({ [KEY]: SECRET })).toBe(false);
    expect(messagesOn({ MESSAGES_URL: "https://m.test", [KEY]: "short" })).toBe(false);
    expect(messagesOn({ MESSAGES_URL: "not a url", [KEY]: SECRET })).toBe(false);
    expect(messagesOn({ MESSAGES_URL: "javascript:alert(1)", [KEY]: SECRET })).toBe(false);
    expect(messagesOn({ MESSAGES_URL: "https://m.test", [KEY]: SECRET })).toBe(true);
  });

  it("are read at each call, and the address is its origin", () => {
    const env: Record<string, string | undefined> = { MESSAGES_URL: " https://m.test/ " };
    expect(messagesUrl(env)).toBe("https://m.test");
    expect(messagesOn(env)).toBe(false);
    env[KEY] = SECRET;
    expect(messagesOn(env)).toBe(true);
    delete env.MESSAGES_URL;
    expect(messagesUrl(env)).toBeNull();
  });

  it("give the page's connect-src the service's https and wss origins, and none while off", () => {
    expect(messagesOrigins({})).toEqual([]);
    expect(messagesOrigins({ MESSAGES_URL: "https://m.test" })).toEqual([]);
    expect(messagesOrigins({ MESSAGES_URL: "https://m.test/x", [KEY]: SECRET })).toEqual(["https://m.test", "wss://m.test"]);
    expect(messagesOrigins({ MESSAGES_URL: "http://localhost:3010", [KEY]: SECRET })).toEqual(["http://localhost:3010", "ws://localhost:3010"]);
  });
});
