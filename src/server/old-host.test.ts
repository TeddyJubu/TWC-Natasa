// The site's old address after a move (old-host.ts): pages go to APP_URL with the path and query kept, calls stay
// served in place until APP_OLD_CALLS=redirect, and a few addresses that emails and calendar apps keep are never moved.
import { describe, expect, it } from "vitest";
import { legacyRedirect, oldHostRedirect } from "./old-host";

const MOVED = { APP_URL: "https://club.test", APP_OLD_URLS: "https://new.club.test" };
const at = (url: string, init: RequestInit = {}, env: Record<string, string | undefined> = MOVED) => oldHostRedirect(new Request(url, init), env);

describe("oldHostRedirect", () => {
  it("does nothing without APP_OLD_URLS: today's settings leave every host as it is", () => {
    for (const env of [{ APP_URL: "https://new.club.test" }, { APP_URL: "https://club.test" }, {}]) {
      expect(at("https://new.club.test/events", {}, env)).toBeNull();
      expect(at("https://new.club.test/api/contact", { method: "POST", body: "{}" }, env)).toBeNull();
    }
  });

  it("leaves APP_URL's own host and any other host alone (the bridge address the deploy checks)", () => {
    expect(at("https://club.test/events")).toBeNull();
    expect(at("http://172.18.0.1:8788/healthz")).toBeNull();
    expect(at("http://172.18.0.1:8788/")).toBeNull();
  });

  it("sends a page read on the old host to the same path and query on APP_URL with a 301 nobody keeps", () => {
    for (const [path, method] of [["/", "GET"], ["/events?category=talks&x=%2F", "GET"], ["/f/apply-2026", "HEAD"], ["/review?t=abc.def", "GET"], ["/Admin/Forms", "GET"], ["/__soon/site.css", "GET"]] as const) {
      const response = at(`https://new.club.test${path}`, { method })!;
      expect(response.status).toBe(301);
      expect(response.headers.get("Location")).toBe(`https://club.test${path}`);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    }
  });

  it("lands the four pages the old apex once sent here for good on an address no browser kept, so none loops", () => {
    for (const path of ["/about", "/Contact", "/fellowship", "/partnerships"]) {
      expect(at(`https://new.club.test${path}`)!.headers.get("Location")).toBe(`https://club.test${path}?moved=1`);
    }
    expect(at("https://new.club.test/contact?x=1")!.headers.get("Location")).toBe("https://club.test/contact?x=1");
    expect(at("https://new.club.test/join")!.headers.get("Location")).toBe("https://club.test/join");
  });

  it("matches the old host in any case and with a trailing slash on APP_URL or the list", () => {
    const response = at("https://NEW.club.test/join?area=queens", {}, { APP_URL: "https://club.test/", APP_OLD_URLS: "https://new.club.test/, https://other.test" })!;
    expect(response.headers.get("Location")).toBe("https://club.test/join?area=queens");
    expect(at("https://other.test/x", {}, { APP_URL: "https://club.test", APP_OLD_URLS: "https://new.club.test https://other.test" })!.status).toBe(301);
  });

  it("serves calls in place while the consoles still name the old host: the API, server functions and every write", () => {
    expect(at("https://new.club.test/api/auth/callback/google?code=x&state=y")).toBeNull();
    expect(at("https://new.club.test/api/gmail/callback?code=x")).toBeNull();
    expect(at("https://new.club.test/api/stripe/webhook", { method: "POST", body: "{}" })).toBeNull();
    expect(at("https://new.club.test/_serverFn/open-applicantFn", { method: "POST", body: "{}" })).toBeNull();
    expect(at("https://new.club.test/API/Contact", { method: "POST", body: "{}" })).toBeNull();
    expect(at("https://new.club.test/__pin", { method: "POST", body: "pin=x" })).toBeNull();
  });

  it("redirects calls with a 308, keeping method and body, once APP_OLD_CALLS=redirect", () => {
    const env = { ...MOVED, APP_OLD_CALLS: "redirect" };
    const post = at("https://new.club.test/api/contact?x=1", { method: "POST", body: "{}" }, env)!;
    expect(post.status).toBe(308);
    expect(post.headers.get("Location")).toBe("https://club.test/api/contact?x=1");
    expect(at("https://new.club.test/api/auth/callback/google?code=x", {}, env)!.status).toBe(308);
    expect(at("https://new.club.test/events", {}, env)!.status).toBe(301);
  });

  it("serves what a tab opened before the move still loads in place: its chunks, its images, the icons", () => {
    const env = { ...MOVED, APP_OLD_CALLS: "redirect" };
    for (const path of ["/assets/index-abc123.js", "/assets/route-x.css", "/media/avatars/a/b.webp", "/media/covers/evt1?v=abc", "/email/logo-white.png", "/favicon.ico", "/favicon.png", "/apple-touch-icon.png"]) {
      expect(at(`https://new.club.test${path}`, {}, env), path).toBeNull();
    }
    expect(at("https://new.club.test/assets", {}, env)!.status).toBe(301);
  });

  it("never moves what emails and calendar apps keep: one-click unsubscribe, the calendar feeds, the service worker", () => {
    const env = { ...MOVED, APP_OLD_CALLS: "redirect" };
    expect(at("https://new.club.test/api/unsubscribe", { method: "POST", body: "List-Unsubscribe=One-Click" }, env)).toBeNull();
    expect(at("https://new.club.test/api/unsubscribe/", { method: "POST", body: "x" }, env)).toBeNull();
    expect(at("https://new.club.test/api/calendar/tok123.ics", {}, env)).toBeNull();
    expect(at("https://new.club.test/calendar.ics", {}, env)).toBeNull();
    expect(at("https://new.club.test/sw.js", {}, env)).toBeNull();
    expect(at("https://new.club.test/manifest.webmanifest", {}, env)).toBeNull();
    expect(at("https://new.club.test/healthz", {}, env)).toBeNull();
    expect(at("https://new.club.test/status/mail", {}, env)).toBeNull();
    expect(at("https://new.club.test/api/stripe/webhook", { method: "POST", body: "{}" }, env)).toBeNull();
    // The unsubscribe page itself is a page: it moves, and its #t= fragment goes with the browser.
    expect(at("https://new.club.test/unsubscribe", {}, env)!.status).toBe(301);
    expect(at("https://new.club.test/api/calendar", {}, env)!.status).toBe(308);
  });
});

describe("legacyRedirect", () => {
  const old = (path: string, init: RequestInit = {}, env: Record<string, string | undefined> = MOVED) => legacyRedirect(new Request(`https://club.test${path}`, init), env);

  it("does nothing before the move: the apex is still the static site", () => {
    expect(old("/apply.html", {}, { APP_URL: "https://new.club.test" })).toBeNull();
  });

  it("sends the old static apex's addresses to their pages, query dropped", () => {
    for (const [path, to, status] of [
      ["/index.html", "/", 301], ["/about.html?form=x", "/about", 301], ["/Events.html", "/events", 301], ["/directory.html", "/directory", 301],
      ["/privacy.html", "/privacy", 301], ["/editing", "/account", 301], ["/thanks-newsletter.html", "/contact", 301], ["/subscribed", "/contact", 301],
      ["/thanks-partnership", "/partnerships", 301], ["/apply", "/join", 301], ["/apply.html", "/join", 301], ["/apply/", "/join", 301],
      ["/login", "/auth", 302], ["/forgot-password.html", "/auth", 302], ["/set-password", "/auth", 302], ["/apply-thank-you.html", "/", 302],
    ] as const) {
      const response = old(path)!;
      expect(response.status, path).toBe(status);
      expect(response.headers.get("Location"), path).toBe(to);
    }
  });

  it("leaves the app's own pages, /404, writes and every other address alone", () => {
    for (const path of ["/", "/about", "/join", "/members/old-page", "/404", "/404.html", "/f/apply.html", "/api/apply"]) expect(old(path), path).toBeNull();
    expect(old("/apply", { method: "POST", body: "x" })).toBeNull();
  });
});
