// @vitest-environment jsdom
// The admin specimens send nothing (#321): Seeded stops their mutations, but some panels call the server outside one
// (Photos posts its picked file straight to /api/images), so each is drawn inside NothingLeaves, which refuses /api and
// server-function calls on the workbench.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { installDomStubs } from "@/test/dom";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useBlocker: () => ({ status: "idle" }) }));
installDomStubs();
afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); });

const dir = join(__dirname, "../showcase/library");

it("draws every admin specimen that seeds data inside NothingLeaves", () => {
  const admin = readdirSync(dir).filter((f) => f.startsWith("admin-") && f.endsWith(".tsx"));
  expect(admin.length).toBeGreaterThan(10);
  for (const file of admin) {
    const source = readFileSync(join(dir, file), "utf8");
    if (!source.includes("<Seeded")) continue;
    expect(source, file).toMatch(/<NothingLeaves>\s*<Seeded\b/);
  }
});

it("the Photos specimen's direct upload is refused before it leaves the page", async () => {
  const browser = vi.fn(async () => new Response("{}"));
  window.fetch = browser as typeof window.fetch;
  window.history.replaceState(null, "", "/components");
  const { default: entry } = await import("@/showcase/library/admin-photos");
  render(<>{entry.render()}</>);
  const { postApi } = await import("@/app/api");
  await expect(postApi("/api/images", new FormData())).rejects.toThrow();
  expect(browser).not.toHaveBeenCalled();
});
