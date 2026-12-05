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
  it("a good month opens the calendar", async () => {
    await openApp("/events?view=calendar&month=2027-01");
    expect(errorPage()).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/january/i);
  });

  // Fails today: "abc" is dropped by validateSearch but survives into loaderDeps, and the calendar's month helpers
  // throw on it (on the server, a 500). E-16 makes the helpers total and validateSearch return every key.
  it.fails("?month=abc opens the calendar on its own month instead of the error page (A-43)", async () => {
    await openApp("/events?view=calendar&month=abc");
    expect(errorPage()).toBeNull();
  });
});
