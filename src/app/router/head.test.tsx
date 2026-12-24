// @vitest-environment jsdom
// Merged head tags: the root's tags and the page's, as the router puts them in the document.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeApp, openApp, quietConsole, server, settle } from "@/test/app-router";
import { rememberSiteUrl } from "@/app/site-url";

afterEach(() => rememberSiteUrl(undefined)); // the origin the router hands a page (APP_URL), set per test

vi.mock("@/features/forms-state/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/form-copy/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/applications/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));

beforeEach(() => {
  quietConsole();
  server.handle("publicFormStateFn", () => ({ closed: false }));
  server.handle("publicFormCopyFn", () => ({}));
  server.handle("applicantFn", () => null);
  server.handle("viewerFn", () => ({ signedIn: false, member: false, admin: false, declined: false }));
});
afterEach(async () => {
  await closeApp();
  vi.unstubAllEnvs();
});

const all = (selector: string) => [...document.querySelectorAll(selector)];
const meta = (key: string) => all(`meta[name="${key}"], meta[property="${key}"]`).map((m) => m.getAttribute("content"));

const one = (key: string) => {
  const values = meta(key);
  expect(values, key).toHaveLength(1);
  return values[0];
};
const canonical = () => all("link[rel=canonical]").map((l) => l.getAttribute("href"));

describe("merged head tags", () => {
  beforeEach(() => rememberSiteUrl("https://example.com"));

  it("the page's tags replace the root's, one of each", async () => {
    await openApp("/auth");
    expect(all("title").map((t) => t.textContent)).toEqual(["Member Sign In — The Women’s Collective"]);
    expect(one("description")).toMatch(/^Sign in or create your account/);
    expect(one("og:title")).toBe("Member Sign In — The Women’s Collective");
    expect(one("og:type")).toBe("website");
    expect(one("twitter:card")).toBe("summary_large_image");
    expect(canonical()).toEqual([]); // sign-in isn't indexed (INDEXED): no canonical, no og:url
    expect(meta("og:url")).toEqual([]);
    expect(meta("charset")).toHaveLength(0);
    expect(all("meta[charset]")).toHaveLength(1);
  });

  it("an address no route answers is titled as the not-found page, never the home page, and is noindex (PUB-3)", async () => {
    await openApp("/no-such-page");
    expect(all("title").map((t) => t.textContent)).toEqual(["Page not found — The Women’s Collective"]);
    expect(one("robots")).toBe("noindex");
    expect(canonical()).toEqual([]);
  });

  it("an event, a booking page or an admin section that isn't there is titled as the not-found page, an outage is not (PUB-3)", async () => {
    const title = (route: { options: { head?: unknown } }, ctx: object) => (route.options.head as (c: object) => { meta: { title?: string }[] })(ctx).meta[0]!.title;
    const [event, book, section] = await Promise.all([import("@/routes/events_.$slug"), import("@/routes/book_.$eventType"), import("@/routes/_authenticated/_admin/admin_.$section")]);
    const missing = "Page not found — The Women’s Collective";
    expect(title(event.Route, { params: { slug: "x" } })).toBe(missing);
    expect(title(event.Route, { params: { slug: "x" }, loaderData: { event: null } })).toBe("Event — The Women’s Collective");
    expect(title(book.Route, {})).toBe(missing);
    expect(title(book.Route, { loaderData: null })).toBe("Book a time — The Women’s Collective");
    expect(title(section.Route, { params: { section: "nope" } })).toBe(missing);
    expect(title(section.Route, { params: { section: "inbox" } })).toMatch(/— Admin — /);
  });

  it("/auth's title names the form in its mode, and /verified's names an expired link (PUB-3)", async () => {
    const { router } = await openApp("/auth?mode=signup");
    expect(all("title").map((t) => t.textContent)).toEqual(["Create Account — The Women’s Collective"]);
    await router.navigate({ to: "/verified", search: { error: "TOKEN_EXPIRED" } });
    await settle();
    expect(all("title").map((t) => t.textContent)).toEqual(["Link Expired — The Women’s Collective"]);
    await router.navigate({ to: "/verified", search: {} });
    await settle();
    expect(all("title").map((t) => t.textContent)).toEqual(["Email Confirmed — The Women’s Collective"]);
  });

  it("a navigation in the browser moves every tag to the next page, search included, and leaves none behind", async () => {
    const { router } = await openApp("/verified");
    expect(one("robots")).toBe("noindex");
    await router.navigate({ to: "/join", search: { area: "queens" } });
    await settle();
    expect(all("title").map((t) => t.textContent)).toEqual(["Join The Women’s Collective — Membership application"]);
    expect(one("description")).toMatch(/across Queens\.$/);
    expect(meta("robots")).toEqual([]); // /verified's noindex is gone
    expect(canonical()).toEqual(["https://example.com/join"]);
    expect(one("og:url")).toBe("https://example.com/join");
  });
});
