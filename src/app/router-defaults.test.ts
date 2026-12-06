// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";


import { getRouter } from "@/router";
import { ErrorPage, NotFound } from "@/app/layout/StatusPages";
import { rememberSiteUrl } from "@/app/site-url";

afterEach(() => rememberSiteUrl(undefined)); // the origin the router hands a page (APP_URL), set per test

afterEach(() => {
  vi.unstubAllEnvs();
  window.history.replaceState(null, "", "/");
});

/** Loads `path` in a real router and returns the root match's computed head tags. */
async function rootHeadAt(path: string) {
  window.history.replaceState(null, "", path);
  const router = getRouter();
  await router.load();
  const root = router.state.matches[0] as unknown as { links?: { rel?: string; href?: string }[]; meta?: { property?: string; content?: string }[] };
  return { links: root.links ?? [], meta: root.meta ?? [] };
}

describe("getRouter", () => {
  it("uses the site's 404 and error pages as defaults", () => {
    const router = getRouter();
    expect(router.options.defaultNotFoundComponent).toBe(NotFound);
    expect(router.options.defaultErrorComponent).toBe(ErrorPage);
  });

  it("preloads a link's route on intent, leaving freshness to TanStack Query", () => {
    const router = getRouter();
    expect(router.options.defaultPreload).toBe("intent");
    expect(router.options.defaultPreloadStaleTime).toBe(0);
  });

  it("a real 404 gets no canonical or og:url, while a real page does", async () => {
    rememberSiteUrl("https://example.com");
    // Prefer a page without a DB-backed loader (/join now loads forms_state).
    const page = await rootHeadAt("/about");
    expect(page.links.find((l) => l.rel === "canonical")?.href).toBe("https://example.com/about");
    const missing = await rootHeadAt("/no-such-page");
    expect(missing.links.find((l) => l.rel === "canonical")).toBeUndefined();
    expect(missing.meta.find((m) => m.property === "og:url")).toBeUndefined();
  });
});
