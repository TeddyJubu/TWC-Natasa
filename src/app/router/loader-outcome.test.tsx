// @vitest-environment jsdom
// A loader whose reads fail (audit A-44, section 4.6): the page says it couldn't load and Try again loads it again,
// a not-found stays a not-found, and while a navigation's loaders run the root shows its one pending line.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { notFound, redirect } from "@tanstack/react-router";
import { loaded, loadFailed } from "@/app/loader-outcome";
import { PENDING_DELAY_MS } from "@/app/layout/PendingLine";
import { closeApp, held, openApp, quietConsole, server, settle } from "@/test/app-router";

vi.mock("@/features/forms-state/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/form-copy/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/applications/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/forms/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/member-links/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/lexicon/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));

beforeEach(() => {
  quietConsole(/\[loader\] read failed/);
  server.handle("publicFormCopyFn", () => ({}));
  server.handle("applicantFn", () => null);
});
afterEach(closeApp);

describe("loaded()", () => {
  it("gives back the data, or { failed: true } when the read fails", async () => {
    expect(await loaded(async () => ({ a: 1 }))).toEqual({ a: 1 });
    const outcome = await loaded(async () => { throw new TypeError("Failed to fetch"); });
    expect(outcome).toEqual({ failed: true });
    expect(loadFailed(outcome)).toBe(true);
    expect(loadFailed({ failed: true, name: "a form" })).toBe(false);
  });

  it("on the server, lets a failed read throw, so the page answers 500 as the deploy's smoke expects", async () => {
    vi.stubEnv("SSR", true);
    try {
      await expect(loaded(async () => { throw new Error("server down"); })).rejects.toThrow("server down");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("lets a not-found and a redirect through", async () => {
    await expect(loaded(async () => { throw notFound(); })).rejects.toMatchObject({ isNotFound: true });
    await expect(loaded(async () => { throw redirect({ to: "/" }); })).rejects.toBeInstanceOf(Response);
  });
});

describe("a page whose loader fails", () => {
  it("says it didn't load, in the site's chrome, and Try again loads it", async () => {
    let fail = true;
    server.handle("publicFormStateFn", () => {
      if (fail) throw new Error("server down");
      return { closed: false };
    });
    await openApp("/join");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/that page didn.t load/i);
    expect(screen.getByText(/couldn.t reach the server for this page/i)).toBeTruthy(); // not the router's error page
    expect(screen.getByRole("main")).toBeTruthy();

    fail = false;
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByRole("heading", { level: 1, name: /your place in the constellation/i })).toBeTruthy();
  });

  it("keeps a missing form a not-found, not a failure", async () => {
    server.handle("openFormFn", () => null);
    await openApp("/f/no-such-form");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/couldn.t find that page/i);
  });

  it.each([
    ["/spotlight?t=token", "openSpotlightFn"],
    ["/f/a-form/thanks", "openFormFn"],
    ["/members/rosa-diaz-12", "lexiconProfileFn"],
  ])("%s says it didn't load when its read fails", async (path, fn) => {
    server.handle(fn, () => { throw new Error("server down"); });
    await openApp(path);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/that page didn.t load/i);
    expect(screen.getByText(/couldn.t reach the server for this page/i)).toBeTruthy();
  });

  it("says a form didn't load when its read fails", async () => {
    server.handle("openFormFn", () => { throw new Error("server down"); });
    await openApp("/f/a-form");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/that page didn.t load/i);
    expect(screen.getByText(/couldn.t reach the server for this page/i)).toBeTruthy();
  });
});

describe("the root's pending line", () => {
  it("shows only once a navigation has waited, keeps the page being left, and goes when the page arrives", async () => {
    const state = held<{ closed: boolean }>();
    server.handle("publicFormStateFn", () => state.promise);
    const { router } = await openApp("/auth");
    const status = () => document.querySelector(".twc-pending")!;
    expect(status().getAttribute("role")).toBe("status");
    expect(status().textContent).toBe("");

    void router.navigate({ to: "/join" });
    await settle(PENDING_DELAY_MS / 8); // about half the delay
    expect(status().hasAttribute("data-shown")).toBe(false); // a quick navigation shows nothing
    await waitFor(() => expect(status().textContent).toBe("Loading the page…"), { timeout: PENDING_DELAY_MS * 4 });
    expect(status().hasAttribute("data-shown")).toBe(true);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/log in|account|welcome/i);

    state.resolve({ closed: false });
    await screen.findByRole("heading", { level: 1, name: /your place in the constellation/i });
    await waitFor(() => expect(status().textContent).toBe(""));
    expect(status().hasAttribute("data-shown")).toBe(false);
  });
});
