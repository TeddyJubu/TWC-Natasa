// @vitest-environment jsdom
// What an admin's tab change asks the server, under the app's real router, guards and pages (audit A-44: 19 calls for
// Applications → All members, 10 more on returning to the tab). C-5's cache took the tab change down to 3; the
// sidebar's badges read one counts function instead of four whole lists, so the first admin page asks 7 times, not 9
// (the inbox, every application, every review and every booking, only to count them); 8 since its rows show whether
// each decision email went (decisionMailsFn, task M-7b).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen } from "@testing-library/react";
import { closeApp, openApp, quietConsole, server, settle } from "@/test/app-router";

vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig<object>()));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig<object>()));
vi.mock("@/features/admin/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig<object>()));
vi.mock("@/features/member-links/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig<object>()));
vi.mock("@/features/forms/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig<object>()));
vi.mock("@/features/form-copy/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig<object>()));
vi.mock("@/features/forms-state/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig<object>()));
vi.mock("@/features/neighborhoods/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig<object>()));

const USER = { id: "u1", email: "ada@x.test", name: "Ada" };

beforeEach(async () => {
  quietConsole(/no handler|Failed to fetch|Not found/);
  // Every read answers an empty list unless named below; the guards and the counts answer their own shapes.
  for (const mod of ["admin", "member-links", "forms", "form-copy", "forms-state", "neighborhoods", "members"]) {
    for (const name of Object.keys(await import(`@/features/${mod}/fns.ts`))) server.handle(name, () => []);
  }
  server.handle("sessionFn", () => USER);
  server.handle("viewerFn", () => ({ signedIn: true, member: true, admin: true }));
  server.handle("adminCountsFn", () => ({ inbox: 1, applications: 2, reviews: 0, bookings: 0 }));
});
afterEach(closeApp);

describe("an admin's tab change", () => {
  it("asks only for what the page it opens shows, and the badges come from one counts call", async () => {
    const app = await openApp("/admin/applications");
    expect(await screen.findByRole("heading", { level: 1, name: "People" })).toBeTruthy();
    const before = server.calls.length;
    await act(() => app.router.navigate({ to: "/admin/$section", params: { section: "members" } }));
    await settle();
    expect(app.router.state.location.pathname).toBe("/admin/members");
    const asked = server.calls.slice(before).map((c) => c.fn);
    expect(before).toBe(8);
    // Her reviews, handled ones included (M-11), are part of what the members page shows.
    // The registered-by-2026 list is a card of the members page too (B7, SYE-63).
    expect([...asked].sort()).toEqual(["adminImportedMembersFn", "adminRegistered2026Fn", "memberReviewHistoryFn", "reviewLinkStatesFn", "reviewLinkStatesFn"]);
    for (const list of ["adminInboxFn", "adminBookingsFn", "adminReviewsFn"]) expect(server.count(list), list).toBe(0);
    expect(server.count("adminCountsFn")).toBe(1);
  });
});

describe("the harness's closeApp", () => {
  // Eve's dock is its own React root, unmounted 400 ms after the last admin page: a file that ended just then failed
  // the whole run with "window is not defined", thrown by React's scheduler after jsdom had gone.
  it("leaves no dock behind to unmount in a later test or after the file", async () => {
    await openApp("/admin/applications");
    expect(document.querySelector(".eve-dock")).not.toBeNull();
    await closeApp();
    expect(document.querySelector(".eve-dock")).toBeNull();
  });
});
