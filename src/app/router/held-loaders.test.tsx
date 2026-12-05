// @vitest-environment jsdom
// Held loaders and mount counts (audit A-41): while the next page's loader runs, the page being left stays as it is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { closeApp, held, openApp, quietConsole, server, settle } from "@/test/app-router";

vi.mock("@/features/forms-state/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/form-copy/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/applications/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));

beforeEach(() => {
  quietConsole();
  server.handle("publicFormCopyFn", () => ({}));
  server.handle("applicantFn", () => null);
});
afterEach(closeApp);

describe("a navigation whose loader is held", () => {
  // Fails today: the root is keyed on the address (src/routes/__root.tsx), which changes when a navigation starts, so
  // the page being left is torn down and drawn again, empty, while the next one loads. C-3 keys it on the committed
  // match and turns this into `it`.
  it.fails("leaves the page being left as it is: same element, same state (A-41)", async () => {
    const state = held<{ closed: boolean }>();
    server.handle("publicFormStateFn", () => state.promise);
    const { router } = await openApp("/auth");
    fireEvent.click(screen.getByRole("tab", { name: "Create account" })); // her state on this page
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toMatch(/open your member account/i);

    void router.navigate({ to: "/join" });
    await settle();
    expect(server.count("publicFormStateFn")).toBe(1); // the loader is running, and held
    expect(heading.isConnected).toBe(true);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/open your member account/i);
    state.resolve({ closed: false });
    await settle();
  });

  it("draws the next page once, when its loader answers, and keeps it", async () => {
    const state = held<{ closed: boolean }>();
    server.handle("publicFormStateFn", () => state.promise);
    const { router } = await openApp("/auth");
    void router.navigate({ to: "/join" });
    await settle();
    expect(screen.queryByRole("heading", { level: 1, name: /your place in the constellation/i })).toBeNull();

    state.resolve({ closed: false });
    const heading = await screen.findByRole("heading", { level: 1, name: /your place in the constellation/i });
    await settle();
    expect(router.state.location.pathname).toBe("/join");
    expect(heading.isConnected).toBe(true); // not drawn a second time after it appeared
    expect(server.count("publicFormStateFn")).toBe(1);
  });
});
