import { describe, expect, it } from "vitest";
import { KEEP_ON_APEX, OLD_TO_NEW, routeExists } from "../../scripts/migration-check.ts";

describe("migration-check routeExists", () => {
  it("finds public top-level routes", () => {
    expect(routeExists("/about")).toBe(true);
    expect(routeExists("/fellowship")).toBe(true);
    expect(routeExists("/join")).toBe(true);
  });

  it("finds routes under pathless layout folders", () => {
    expect(routeExists("/account")).toBe(true);
    expect(routeExists("/admin")).toBe(true);
  });

  it("finds dynamic members pages", () => {
    expect(routeExists("/members/anyone")).toBe(true);
  });

  it("rejects unknown paths", () => {
    expect(routeExists("/no-such-page-xyz")).toBe(false);
  });
});

describe("migration-check old URL map", () => {
  it("points every old page at a route that exists, so a removed route can't hide behind manifest items", () => {
    for (const [page, path] of Object.entries(OLD_TO_NEW)) expect(routeExists(path), `${page} → ${path}`).toBe(true);
  });

  it("sends the three legal pages to the app's own", () => {
    for (const path of ["/privacy", "/terms", "/code-of-conduct"]) {
      expect(KEEP_ON_APEX.has(`${path.slice(1)}.html`)).toBe(false);
      expect(OLD_TO_NEW[`${path.slice(1)}.html`]).toBe(path);
    }
  });
});
