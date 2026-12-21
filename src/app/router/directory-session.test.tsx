// @vitest-environment jsdom
// One address, two pages (src/routes/directory.tsx; owner's request, 2026-12-19), under the app's real router: signed
// out it is the visitor's directory, signed in the members' page, never one before the other, and a session read that
// fails is the error page. What the server draws for each is test-built/server.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { closeApp, held, openApp, quietConsole, server, settle } from "@/test/app-router";

vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/roster/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/directory/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
// The members' page is a stand-in (directory-route.test.tsx has the real one); the route, the visitor's page, the root
// and the router are the app's own.
vi.mock("@/features/directory/MemberDirectory", () => ({ MemberDirectory: ({ user }: { user: { name: string } }) => <main><h1>Members’ directory for {user.name}</h1></main> }));

import { hasSessionCookie } from "@/server/session-cookie.server";

const USER = { id: "u1", email: "rosa@x.test", name: "Rosa" };
const world = { signedIn: false };
beforeEach(() => {
  quietConsole();
  world.signedIn = false;
  server.handle("sessionFn", () => (world.signedIn ? USER : null));
  server.handle("viewerFn", () => ({ signedIn: world.signedIn, member: world.signedIn, admin: false }));
  server.handle("rosterFn", () => ({ members: [], leads: {} }));
  server.handle("directoryPreviewFn", () => ({ members: [] }));
});
afterEach(closeApp);

const visitorPage = () => screen.queryByRole("heading", { level: 1, name: "Women-owned, nearby" });
const memberPage = () => screen.queryByRole("heading", { level: 1, name: "Members’ directory for Rosa" });

describe("/directory", () => {
  it("is the visitor's page for someone signed out, with no trip to /auth", async () => {
    const app = await openApp("/directory");
    expect(visitorPage()).toBeTruthy();
    expect(app.visits).not.toContain("/auth");
    expect(document.title).toBe("Directory — The Women’s Collective");
  });

  it("is the members' page for someone signed in, and never asks for the visitor's roster", async () => {
    world.signedIn = true;
    await openApp("/directory");
    expect(memberPage()).toBeTruthy();
    expect(visitorPage()).toBeNull();
    expect(document.title).toBe("Members — The Women’s Collective");
    expect(server.count("rosterFn")).toBe(0);
    expect(server.count("directoryPreviewFn")).toBe(0);
  });

  it("shows a visitor the members who said yes, read in the browser after the page", async () => {
    server.handle("directoryPreviewFn", () => ({ members: [{ name: "Ada Example" }, { name: "Bea Imagined" }] }));
    await openApp("/directory");
    expect(visitorPage()).toBeTruthy();
    expect(await screen.findByText("Ada Example")).toBeTruthy();
    expect(screen.getByText("Bea Imagined")).toBeTruthy();
    expect(server.count("directoryPreviewFn")).toBe(1);
  });

  it("is where /members leads, for a visitor too", async () => {
    const app = await openApp("/members");
    expect(app.router.state.location.pathname).toBe("/directory");
    expect(visitorPage()).toBeTruthy();
  });

  it.each([false, true])("keeps the page being left until the session has answered, then draws the right one (signed in: %s)", async (signedIn) => {
    const app = await openApp("/members/missing-page/nowhere"); // any page that reads no session
    const reply = held<typeof USER | null>();
    world.signedIn = signedIn;
    server.handle("sessionFn", () => reply.promise);
    await act(async () => { void app.router.navigate({ to: "/directory" }); });
    await settle();
    expect([visitorPage(), memberPage(), document.querySelector(".air-top")]).toEqual([null, null, null]);
    await act(async () => reply.resolve(signedIn ? USER : null));
    await settle();
    expect([!!visitorPage(), !!memberPage()]).toEqual([!signedIn, signedIn]);
  });

  it("shows the error page when the session can't be read, asking once, and Try again asks again", async () => {
    server.handle("sessionFn", () => { throw new TypeError("Failed to fetch"); });
    const app = await openApp("/directory");
    expect(await screen.findByRole("heading", { level: 1, name: "That page didn’t load." })).toBeTruthy();
    expect(visitorPage()).toBeNull();
    expect(app.visits).not.toContain("/auth");
    expect(server.count("sessionFn")).toBe(1);
    server.handle("sessionFn", () => null);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Women-owned, nearby" })).toBeTruthy();
  });
});

describe("which of the two the server starts from", () => {
  it("is a question about the cookie alone, under either of its names", () => {
    const having = (cookie?: string) => hasSessionCookie(new Headers(cookie ? { cookie } : {}));
    expect(having()).toBe(false);
    expect(having("twc_pin=abc; other=1")).toBe(false);
    expect(having("better-auth.session_token=anything")).toBe(true);
    expect(having("twc_pin=abc; __Secure-better-auth.session_token=anything")).toBe(true);
  });
});
