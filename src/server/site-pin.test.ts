// The private-preview gate (site-pin.ts): off without SITE_PIN; otherwise every path but the icons, /healthz and the forms of pin-open.ts needs
// the PIN cookie, the PIN page returns her to where she was going, and the cookie never holds the PIN itself.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pinCookie } from "../../scripts/smoke-cutover";
import { atCeiling, CEILINGS, recordFailure } from "./ceilings";
import { openDb } from "./db";
import { ACCOUNT_FNS, isSharedPage, publicFnId } from "./pin-open";
import { GATE_HEADER, PIN_COOKIE, PIN_PATH, PIN_REQUIRED, gatePath, pinGate } from "./site-pin";

const PIN = "test-pin";
const db = openDb(":memory:");
const inDb = (store: typeof db) => ({ atCeiling: (t: string) => atCeiling(store, "pin", t), recordFailure: (t: string) => recordFailure(store, "pin", t) });
const get = (path: string, headers: Record<string, string> = {}) => pinGate(new Request(`http://club.test${path}`, { headers }), PIN);
function submit(pin: string, next: string, headers: Record<string, string> = {}, store = db) {
  const body = new URLSearchParams({ pin, next }).toString();
  return pinGate(new Request(`http://club.test${PIN_PATH}`, {
    method: "POST", body,
    headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": String(body.length), "cf-connecting-ip": "203.0.113.9", ...headers },
  }), PIN, inDb(store));
}
async function signedCookie() {
  const res = (await submit(PIN, "/", { "cf-connecting-ip": "203.0.113.1" }))!;
  return res.headers.get("Set-Cookie")!.split(";")[0];
}

describe("pinGate", () => {
  it("lets everything through while no PIN is set", async () => {
    expect(await pinGate(new Request("http://club.test/account"), undefined)).toBeNull();
    expect(await pinGate(new Request("http://club.test/account"), "")).toBeNull();
  });

  it("answers every page, API call, upload and asset with the PIN page, but not the icons or the health check", async () => {
    for (const path of ["/", "/account/notifications", "/feed?x=1", "/media/avatars", "/media/roster/a.webp", "/media/covers/evt1?v=abc123", "/robots.txt", "/llms.txt", "/llms-full.txt", "/sitemap.xml",
      "/about", "/members", "/directory", "/admin", "/admin/forms", "/joinx", "/fx", "/api/feed", "/_serverFn/abc123", "/_serverFn/open-adminCsvFn", "/_serverFn/open-directoryPreviewFn"]) {
      const res = (await get(path))!;
      expect(res.status).toBe(401);
      expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    }
    const post = await pinGate(new Request("http://club.test/api/feed", { method: "POST", body: "{}" }), PIN);
    expect(post!.status).toBe(401);
    // An admin's upload lives on pages behind the PIN, so its post stays closed too.
    expect((await pinGate(new Request("http://club.test/api/neighborhood-logos", { method: "POST", body: "{}" }), PIN))!.status).toBe(401);
    for (const path of ["/favicon.ico", "/favicon.png", "/apple-touch-icon.png", "/healthz", "/status/mail", "/sw.js", "/manifest.webmanifest"]) expect(await get(path)).toBeNull();
  });

  it("leaves the form pages, sign-in, their posts, the assets and only their server functions open", async () => {
    for (const path of ["/join", "/join/", "/join/thanks", "/review?t=x", "/contact", "/partnerships", "/events/propose", "/events/host/", "/spotlight?t=x", "/f/salon", "/f/salon/thanks", "/auth?mode=signup",
      "/reset-password", "/verified", "/assets/app-abc.js", "/_serverFn/open-openFormFn", "/_serverFn/open-applicantFn?payload=x", "/guest", "/rsvp", "/_serverFn/open-openGuestInviteFn", "/_serverFn/open-acceptGuestInviteFn"]) expect(await get(path)).toBeNull();
    // The Google consent screen's privacy-policy URL for admin Mail: Google reads it without the PIN.
    expect(await get("/google-data")).toBeNull();
    // The open forms and /join/pay link the legal pages, so they are read without it too.
    for (const path of ["/privacy", "/terms", "/code-of-conduct"]) expect(await get(path)).toBeNull();
    // /api/newsletter too: /join's Guest plan is the letter's sign-up (Tiers spec §7), on a page open past the PIN.
    for (const path of ["/api/applications", "/api/contact", "/api/newsletter", "/api/partnerships", "/api/event-requests", "/api/review", "/api/spotlight", "/api/forms/salon", "/api/auth/sign-up/email", "/_serverFn/open-openReviewFn", "/api/gatherings/manage"]) {
      expect(await pinGate(new Request(`http://club.test${path}`, { method: "POST", body: "{}" }), PIN)).toBeNull();
    }
    // A dot-dot path is resolved before the gate sees it.
    expect((await get("/f/../admin"))!.status).toBe(401);
  });

  // Natasa's request, 2026-12-23: a post or an article its writer made public opens for anyone. What each answers is its own check.
  it("leaves a shared post, a shared article and the feed's photos to their own checks, and nothing beside them", async () => {
    for (const path of ["/posts/p1", "/Posts/p1/", "/articles/on-bread-1234", "/media/feed/u1/p1-1.png", "/_serverFn/open-publicPostFn?payload=x", "/_serverFn/open-articleFn?payload=x"]) expect(await get(path)).toBeNull();
    for (const path of ["/posts", "/articles", "/my-articles", "/feed?post=p1", "/media/covers/evt1", "/api/articles", "/_serverFn/open-feedFn", "/_serverFn/open-setAudienceFn", "/_serverFn/open-memberArticlesFn"]) expect((await get(path))!.status).toBe(401);
    expect(["/posts/p1", "/ARTICLES/x", "/posts", "/media/feed/x", "/f/salon", "/"].map(isSharedPage)).toEqual([true, true, false, false, false, false]);
  });

  // The user's decision, 2026-12-30: approved members save a card on their Billing page, and were never given the PIN.
  it("leaves a member's own page and her membership open, with what the two call, and the rest of the member site shut", async () => {
    for (const path of ["/account", "/account/", "/Account?tab=x", "/account/billing", "/account/billing?card=saved", "/media/avatars/u1/a.png", ...ACCOUNT_FNS.map((e) => `/_serverFn/open-${e.split("--")[1]}`)]) expect(await get(path), path).toBeNull();
    for (const path of ["/api/images", "/api/lexicon/help"]) expect(await pinGate(new Request(`http://club.test${path}`, { method: "POST", body: "{}" }), PIN), path).toBeNull();
    for (const path of ["/account/notifications", "/account/billing/x", "/accounts", "/admin", "/feed", "/rooms", "/directory", "/calendar", "/messages", "/zoom", "/my-articles", "/membership", "/members/ana-1",
      "/_serverFn/open-directoryFn", "/_serverFn/open-feedFn", "/_serverFn/open-adminBillingFn"]) expect((await get(path))!.status, path).toBe(401);
    // A name twice would give two functions one id; an admin's function never belongs here.
    expect(new Set(ACCOUNT_FNS.map((e) => e.split("--")[1])).size).toBe(ACCOUNT_FNS.length);
    for (const entry of ACCOUNT_FNS) {
      const [file, name] = entry.split("--") as [string, string];
      expect(readFileSync(file, "utf8"), entry).toMatch(new RegExp(`export const ${name}\\b`));
      expect(entry).not.toMatch(/\/admin\/|--admin/);
    }
  });

  it("answers a closed function or API call with the fixed code and the gate's header, never the PIN page", async () => {
    for (const [path, method] of [["/_serverFn/abc123", "GET"], ["/_serverFn/abc123", "POST"], ["/_serverFn/open-adminCsvFn?payload=x", "GET"], ["/api/feed", "POST"],
      ["/api/neighborhood-logos", "POST"], ["/api/eve-proposals", "GET"], ["/api", "GET"], ["/API/Feed", "GET"], ["/media/roster/a.webp", "DELETE"], ["/about", "POST"]] as const) {
      const res = (await pinGate(new Request(`http://club.test${path}`, { method, body: method === "GET" ? undefined : "{}" }), PIN))!;
      expect(res.status, `${method} ${path}`).toBe(401);
      expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(res.headers.get(GATE_HEADER)).toBe("pin");
      expect(await res.text()).toBe(PIN_REQUIRED);
    }
    // A page being read still gets the PIN page, which a person can fill in.
    for (const path of ["/", "/about", "/media/roster/a.webp", "/apix"]) {
      const res = (await get(path))!;
      expect(res.headers.get("Content-Type"), path).toBe("text/html; charset=utf-8");
      expect(res.headers.get(GATE_HEADER)).toBeNull();
    }
  });

  it("decides on the path as the router reads it: any case, a trailing slash, but a function's id exactly", async () => {
    expect(gatePath("/JOIN/")).toBe("/join");
    expect(gatePath("/F/Salon")).toBe("/f/salon");
    expect(gatePath("/")).toBe("/");
    expect(gatePath("/_serverFn/open-applicantFn")).toBe("/_serverFn/open-applicantFn");
    for (const path of ["/JOIN", "/Join/", "/F/Salon", "/Auth?mode=signup", "/ASSETS/app-abc.js", "/HEALTHZ", "/Api/Calendar/abc.ics"]) expect(await get(path), path).toBeNull();
    for (const path of ["/API/Applications", "/api/contact/", "/Api/Forms/salon"]) {
      expect(await pinGate(new Request(`http://club.test${path}`, { method: "POST", body: "{}" }), PIN), path).toBeNull();
    }
    // Start finds a function by its exact id, so another case names no function and opens nothing.
    for (const path of ["/_serverFn/OPEN-applicantFn", "/_serverFn/open-applicantfn", "/_serverfn/open-applicantFn"]) expect((await get(path))!.status, path).toBe(401);
    for (const path of ["/ACCOUNT/Notifications", "/Admin/", "/API/Feed"]) expect((await get(path))!.status, path).toBe(401);
  });

  it("leaves the share image open, which a link preview fetches after reading an open page, to reads only", async () => {
    expect(await get("/og-image.jpg")).toBeNull();
    expect(await get("/og-image.jpg?v=3")).toBeNull();
    expect((await pinGate(new Request("http://club.test/og-image.jpg", { method: "POST", body: "{}" }), PIN))!.status).toBe(401);
  });

  it("leaves the members' calendar feed open, since calendar apps send no cookie (its token is checked on every fetch)", async () => {
    for (const path of ["/api/calendar/abc.ics", "/api/calendar/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.ics"]) expect(await get(path)).toBeNull();
    for (const path of ["/api/calendar", "/api/calendarx/a.ics", "/calendar", "/_serverFn/open-calEventsFn"]) expect((await get(path))!.status).toBe(401);
  });

  it("gives exactly the public functions a fixed id, and every other one the default", () => {
    expect(publicFnId({ filename: "src/features/forms/fns.ts", functionName: "openFormFn_createServerFn_handler" })).toBe("open-openFormFn");
    expect(publicFnId({ filename: "src/features/forms/fns.ts", functionName: "adminFormResponsesFn_createServerFn_handler" })).toBeUndefined();
    expect(publicFnId({ filename: "src/features/admin/fns.ts", functionName: "openFormFn_createServerFn_handler" })).toBeUndefined();
  });

  it("remembers where she was going, escaped", async () => {
    const html = await (await get('/members/rosa-12?a="b"&c=<d>'))!.text();
    expect(html).toContain(`action="${PIN_PATH}"`);
    // The URL parser percent-encodes quotes and brackets; what's left to escape (&) is escaped.
    expect(html).toContain('name="next" value="/members/rosa-12?a=%22b%22&#38;c=%3Cd%3E"');
  });

  it("refuses a wrong PIN and lets the right one in, with a hashed cookie that opens every page", async () => {
    const wrong = (await submit("nope", "/feed"))!;
    expect(wrong.status).toBe(401);
    expect(await wrong.text()).toContain("That PIN isn’t right.");
    const right = (await submit(` ${PIN} `, "/feed", { "x-forwarded-proto": "https" }))!;
    expect(right.status).toBe(303);
    expect(right.headers.get("Location")).toBe("/feed");
    const cookie = right.headers.get("Set-Cookie")!;
    expect(cookie).toMatch(new RegExp(`^${PIN_COOKIE}=[0-9a-f]{64}; Path=/; Max-Age=\\d+; HttpOnly; SameSite=Lax; Secure$`));
    expect(cookie).not.toContain(PIN);
    expect(await get("/feed", { cookie: `other=1; ${cookie.split(";")[0]}` })).toBeNull();
    expect((await get("/feed", { cookie: `${PIN_COOKIE}=${"0".repeat(64)}` }))!.status).toBe(401);
  });

  it("sends her back only to a path on this site", async () => {
    for (const next of ["//evil.example/x", "/\\evil.example", "https://evil.example", "javascript:alert(1)", `${PIN_PATH}?x`]) {
      expect((await submit(PIN, next, { "cf-connecting-ip": "203.0.113.2" }))!.headers.get("Location")).toBe("/");
    }
  });

  it("sends her on when she is in already, whatever that form says, without counting a try", async () => {
    const cookie = await signedCookie();
    const ip = { "cf-connecting-ip": "203.0.113.44", cookie };
    for (let i = 0; i < 12; i++) {
      const res = (await submit("a typo", "/feed", ip))!;
      expect([res.status, res.headers.get("Location")]).toEqual([303, "/feed"]);
    }
    expect((await submit("a typo", "/feed", { "cf-connecting-ip": "203.0.113.44" }))!.status).toBe(401);
    expect((await submit(PIN, "//evil.test", ip))!.headers.get("Location")).toBe("/");
  });

  it("no longer opens with a cookie from an old PIN", async () => {
    const cookie = await signedCookie();
    expect(await pinGate(new Request("http://club.test/", { headers: { cookie } }), "a-new-pin")).not.toBeNull();
  });

  it("refuses an oversized form, and slows down guessing after ten tries", async () => {
    const big = await pinGate(new Request(`http://club.test${PIN_PATH}`, { method: "POST", body: "x", headers: { "Content-Length": "999999" } }), PIN);
    expect(big!.status).toBe(413);
    const ip = { "cf-connecting-ip": "198.51.100.7" };
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await submit("guess", "/", ip))!.status);
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it("refuses every PIN once 50 wrong ones came in an hour, from any addresses, and a new PIN starts afresh (audit A-05)", async () => {
    const store = openDb(":memory:");
    const { max, windowMs } = CEILINGS.pin;
    for (let i = 0; i < max; i++) expect((await submit("guess", "/", { "cf-connecting-ip": `192.0.2.${i + 1}` }, store))!.status).toBe(401);
    expect((await submit("guess", "/", { "cf-connecting-ip": "198.51.100.200" }, store))!.status).toBe(429);
    expect((await submit(PIN, "/", { "cf-connecting-ip": "198.51.100.201" }, store))!.status).toBe(429);
    const other = new URLSearchParams({ pin: "new-pin", next: "/" }).toString();
    const fresh = await pinGate(new Request(`http://club.test${PIN_PATH}`, {
      method: "POST", body: other,
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": String(other.length), "cf-connecting-ip": "198.51.100.202" },
    }), "new-pin", inDb(store));
    expect(fresh!.status).toBe(303);
    expect(store.prepare("select count(*) as n from failed_attempts where at > ?").get(Date.now() - windowMs)).toEqual({ n: max });
  });

  it("opens for the cookie scripts/smoke-cutover.ts sends with SMOKE_PIN, the same one the PIN form sets", async () => {
    expect(await signedCookie()).toBe(`${PIN_COOKIE}=${pinCookie(PIN)}`);
    expect(await get("/about", { cookie: `${PIN_COOKIE}=${pinCookie(PIN)}` })).toBeNull();
  });
});
