// The door (canonical.ts): which paths go on and which get the plain 400, and that a path the door lets through is
// read by the router exactly as the PIN gate read it (audit A-18).
import { getNormalizedURL } from "@tanstack/react-router/ssr/server";
import { describe, expect, it } from "vitest";
import { canonicalPath, isCanonical } from "./canonical";
import { isPinOpen } from "./pin-open";

const at = (path: string) => `http://127.0.0.1:8788${path}`;
/** The path Start hands the router for this URL (createStartHandler calls the same function). */
const routerPath = (href: string) => getNormalizedURL(new URL(href)).url.pathname;

describe("isCanonical", () => {
  it.each([
    "/", "/join", "/join/", "/f/salon-rsvp", "/f/salon-rsvp/thanks", "/assets/index-B1x_9.js", "/email/logo-white.png", "/sitemap.xml", "/.well-known/security.txt",
    "/API/Feed", "/api/feed/", "/api/calendar/abc123.ics", "/media/avatars/5f0c/portrait.webp", "/members/zo%C3%AB-12", "/members/zo%c3%ab-12",
    "/f/two%20words", "/_serverFn/open-applicantFn", "/api/auth/callback/google",
  ])("lets %s through", (path) => {
    expect(isCanonical(at(path))).toBe(true);
  });

  it("never looks at the query", () => {
    expect(isCanonical(at("/auth?next=%2Faccount&x=//..%2e%5c%20"))).toBe(true);
    expect(isCanonical(at("/api/feed//?ok=1"))).toBe(false);
  });

  it.each([
    ["/api/feed//", "a doubled trailing slash, which the router serves as /api/feed"],
    ["/api//feed", "a doubled slash inside"],
    ["//", "nothing but slashes"],
    ["//evil.test/", "a path that reads as another host"],
    ["/join//", "a page with a doubled trailing slash"],
    ["/f/..%20", "the router decodes the space, drops it and reads /"],
    ["/assets/..%20", "the same under the other open prefix"],
    ["/join%20", "a trailing space the router drops"],
    ["/%6Aoin", "an encoded letter the router decodes"],
    ["/f/../", "a dot segment"],
    ["/f/./thanks", "a single-dot segment"],
    ["/f/%2e%2e/account", "an encoded dot segment"],
    ["/f/%2E/account", "an encoded dot"],
    ["/f/a%2Fb", "an encoded slash"],
    ["/f/a%2fb", "an encoded slash in lower case"],
    ["/f/a%5Cb", "an encoded backslash"],
    ["/f/a\\b", "a backslash, which a URL reads as a slash"],
    ["/jo\tin", "a tab, which a URL drops"],
    ["/f/x\n", "a newline"],
  ])("refuses %j (%s)", (path) => {
    expect(isCanonical(at(path))).toBe(false);
  });

  it("reads the request line's own target when the server has it, since the URL made from it is already resolved", () => {
    // What srvx hands on for `GET /f/../account`: a URL that says /account.
    expect(isCanonical(at("/account"), "/account")).toBe(true);
    expect(isCanonical(at("/account?x=1"), "/account?x=1")).toBe(true);
    expect(isCanonical(at("/account"), "/f/../account")).toBe(false);
    expect(isCanonical(at("/account"), "/f/%2e%2e/account")).toBe(false);
    expect(isCanonical(at("/a/b"), "/a\\b")).toBe(false);
    expect(isCanonical(at("/"), "/f/..?next=/")).toBe(false);
    // A target that is no path: the proxy form, or `*`.
    expect(isCanonical(at("/join"), "http://other.test/join")).toBe(false);
    expect(isCanonical(at("/*"), "*")).toBe(false);
  });

  it("refuses what is no URL at all", () => {
    for (const href of ["", "/join", "not a url", "http://"]) expect(isCanonical(href), href).toBe(false);
  });

  it("keeps a path whose space the router keeps: with a query after it, /f/..%20 is a form's address and nothing else", () => {
    const href = at("/f/..%20?x=1");
    expect(routerPath(href)).toBe("/f/..%20");
    expect(isCanonical(href)).toBe(true);
  });
});

describe("canonicalPath", () => {
  it("goes on for a canonical path, whatever the method", () => {
    expect(canonicalPath(new Request(at("/join")))).toBeNull();
    expect(canonicalPath(new Request(at("/api/feed"), { method: "POST", body: "{}" }))).toBeNull();
  });

  it("uses the target srvx keeps on a Node request", () => {
    const resolved = Object.assign(new Request(at("/account")), { runtime: { node: { req: { url: "/f/%2e%2e/account" } } } });
    expect(canonicalPath(resolved)?.status).toBe(400);
    const plainRequest = Object.assign(new Request(at("/account?tab=card")), { runtime: { node: { req: { url: "/account?tab=card" } } } });
    expect(canonicalPath(plainRequest)).toBeNull();
  });

  it("answers a plain 400 that is never stored, without reading the body", async () => {
    const request = new Request(at("/api/feed//"), { method: "POST", body: "{}" });
    const response = canonicalPath(request)!;
    expect(response.status).toBe(400);
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.text()).toBe("Bad request.");
    expect(request.bodyUsed).toBe(false);
  });
});

// The audit compared the gate's reading with the router's over generated paths. Here the same comparison runs on every
// path the door lets through: what the router is handed is what the gate decided on.
describe("the door and the router", () => {
  const PIECES = ["/", "/", "//", ".", "..", "%20", " ", "%2e", "%2E", "%2f", "%5c", "\\", "%09", "%0a", "%00", "%7f", "%25", "%252e", "%41", "%c3%a9", "%C3%A9", "%c3", "é", "\t", ";", "%3b", "%3F", "+", "f", "assets", "api", "auth", "forms", "calendar", "join", "x", "?x=1"];
  /** A small seeded generator (mulberry32), so a failure can be repeated. */
  function random(seed: number) {
    let state = seed;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it("agree on every generated path the door lets through, and on whether the PIN leaves it open", () => {
    const next = random(18);
    let through = 0;
    let refused = 0;
    for (let i = 0; i < 40_000; i++) {
      let path = "/";
      const length = 1 + Math.floor(next() * 6);
      for (let j = 0; j < length; j++) path += PIECES[Math.floor(next() * PIECES.length)];
      const href = at(path);
      if (!isCanonical(href)) {
        refused++;
        continue;
      }
      through++;
      const sent = new URL(href).pathname;
      const read = routerPath(href);
      expect(read.toLowerCase(), path).toBe(sent.toLowerCase());
      expect(isPinOpen(read), path).toBe(isPinOpen(sent));
    }
    expect(through).toBeGreaterThan(2000);
    expect(refused).toBeGreaterThan(2000);
  });

  it("would not agree without the door: the two paths the audit reproduced", () => {
    expect(isPinOpen("/f/..%20")).toBe(true);
    expect(routerPath(at("/f/..%20"))).toBe("/");
    expect(isPinOpen("/")).toBe(false);
  });

  it("reads case and a trailing slash as the router does, so the gate and the status pages agree", () => {
    for (const path of ["/Review", "/REVIEW/", "/F/nope", "/Api/Contact"]) {
      expect(isPinOpen(path), path).toBe(true);
      expect(isPinOpen(routerPath(at(path))), path).toBe(true);
    }
    expect(isPinOpen("/_serverFn/OPEN-openFormFn")).toBe(false);
    expect(isPinOpen(routerPath(at("/_serverFn/OPEN-openFormFn")))).toBe(false);
  });
});
