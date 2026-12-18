// @vitest-environment jsdom
// What a bad value in an address does to a page (audit A-43), through the router and the page's own loader.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { closeApp, openApp, quietConsole, server } from "@/test/app-router";

vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));

beforeEach(() => {
  quietConsole(/\[route\] render failed|Invalid time value|The above error occurred|Error in route match/);
  server.handle("calEventsFn", () => ({ events: [], total: 0, nextCursor: null }));
  server.handle("viewerFn", () => ({ signedIn: false, member: false, admin: false, declined: false }));
});
afterEach(closeApp);

const errorPage = () => screen.queryByRole("heading", { level: 1, name: "That page didn’t load." });

describe("/events with a bad value in the address", () => {
  // The page has no calendar view or filters since the canvas (2026-12-18): an old address still opens it.
  it("an old calendar address opens the events page", async () => {
    await openApp("/events?view=calendar&month=2027-01");
    expect(errorPage()).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Zooms/);
  });

  // validateSearch keeps only `business`, so nothing else reaches loaderDeps (A-43).
  it("?month=abc opens the page instead of the error page (A-43)", async () => {
    await openApp("/events?view=calendar&month=abc");
    expect(errorPage()).toBeNull();
  });
});
