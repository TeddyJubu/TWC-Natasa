// @vitest-environment jsdom
// The admin specimens send nothing (#321): Seeded stops their mutations, but some panels call the server outside one
// (Photos posts its picked file straight to /api/images), so each is drawn inside NothingLeaves, which refuses /api and
// server-function calls on the workbench.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

it("the Activity specimen shows older entries when asked (a seeded second page), and then no more", async () => {
  window.history.replaceState(null, "", "/components");
  const { default: entry } = await import("@/showcase/library/admin-activity");
  render(<>{entry.render()}</>);
  expect(screen.queryByText(/Declined Sam Reyes/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show older activity" }));
  await waitFor(() => expect(screen.getByText(/Declined Sam Reyes/)).toBeTruthy());
  expect(screen.queryByRole("button", { name: "Show older activity" })).toBeNull();
});

it("the Forms specimen takes no focus on load, opens its copy from a button, and keeps each panel's labels its own", async () => {
  window.history.replaceState(null, "", "/components");
  const { default: entry } = await import("@/showcase/library/admin-forms");
  render(<>{entry.render()}</>);
  expect(document.activeElement).toBe(document.body);
  const duplicate = screen.getByRole("button", { name: /^Duplicate “/ });
  fireEvent.click(duplicate);
  const copy = await screen.findByRole("form", { name: /^Duplicate / });
  fireEvent.click(screen.getByRole("button", { name: "New form" }));
  const fresh = await screen.findByRole("form", { name: "New form" });
  // Two panels at once: each label names its own box.
  expect(within(copy).getByLabelText("Name")).not.toBe(within(fresh).getByLabelText("Name"));
  expect((within(copy).getByLabelText("Name") as HTMLInputElement).value).toMatch(/\(copy\)$/);
  expect(screen.getByRole("button", { name: "New form" }).getAttribute("aria-controls")).toBe(fresh.id);
  fireEvent.keyDown(within(copy).getByLabelText("Name"), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("form", { name: /^Duplicate / })).toBeNull());
  await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^Duplicate “/));
});
