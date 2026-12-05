// The showcase pages are a preview (audit A-54, owner's answer to question 13): a production build answers 404 on
// them, and the dev server still shows them. The built suite checks the real 404 (test-built/server.test.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import { isNotFound } from "@tanstack/react-router";
import { Route as Colors } from "@/routes/colors";
import { Route as Typography } from "@/routes/typography";
import { Route as Components } from "@/routes/components";

const pages = { "/colors": Colors, "/typography": Typography, "/components": Components };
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
  });
});
