// The showcase pages are a preview (audit A-54, owner's answer to question 13): a production build answers 404 on
// them, and the dev server still shows them. The built suite checks the real 404 (test-built/server.test.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import { isNotFound } from "@tanstack/react-router";
import { Route as Colors } from "@/routes/colors";
import { Route as Typography } from "@/routes/typography";
import { Route as Components } from "@/routes/components";

const pages = { "/colors": Colors, "/typography": Typography, "/components": Components };
const title = (route: (typeof pages)[keyof typeof pages]) =>
  ((route.options.head as () => { meta: { title?: string }[] })().meta.find((m) => m.title)?.title);
const load = (route: (typeof pages)[keyof typeof pages]) => (route.options.beforeLoad as () => unknown)();

afterEach(() => vi.unstubAllEnvs());

describe.each(Object.entries(pages))("%s", (_, route) => {
  it("is not found in a production build", () => {
    vi.stubEnv("PROD", true);
    let thrown: unknown;
    try {
      load(route);
    } catch (error) {
      thrown = error;
    }
    expect(isNotFound(thrown)).toBe(true);
  });

  it("still opens outside production", () => {
    vi.stubEnv("PROD", false);
    expect(() => load(route)).not.toThrow();
    expect(title(route)).toMatch(/Design System$/);
  });

  it("has the not-found page's title in a production build, never the showcase's", () => {
    vi.stubEnv("PROD", true);
    expect(title(route)).toBe("Page not found — The Women’s Collective");
  });
});
