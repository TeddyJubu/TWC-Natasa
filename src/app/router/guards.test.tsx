// @vitest-environment jsdom
// The sign-in and admin guards under the app's real router and route tree, with the real preview gate (pinGate) in front of
// every request the browser makes. The audit's A-10: a newly confirmed applicant, signed in by her emailed link in a
// browser without the PIN, pressed "Open my account" and looped between /account and /auth (51 refused function calls
// and 100 session reads in six seconds on a built server).
import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { RouterProvider } from "@tanstack/react-router";
import { pinGate } from "@/server/site-pin";
import { installDomStubs } from "@/test/dom";

// What the Start compiler makes of features/auth/fns.ts in the browser bundle: each function is the framework's own
// client RPC, so a refused call is turned into a rejection by the framework's code, not by this test.
vi.mock("@/features/auth/fns", async () => {
  const { createServerFn } = await import("@tanstack/react-start");
  const { createClientRpc } = await import("@tanstack/react-start/client-rpc");
  process.env.TSS_SERVER_FN_BASE = "/_serverFn/";
  // Outside a build the framework looks for its request context where a browser has none: an empty one stands in.
  const context = ((globalThis as unknown as Record<symbol, AsyncLocalStorage<object> | undefined>)[Symbol.for("tanstack-start:start-storage-context")] ??= new AsyncLocalStorage<object>());
  const browserFn = (id: string) => {
    const fn = createServerFn().handler(createClientRpc(id) as never) as unknown as () => Promise<unknown>;
    return () => context.run({}, fn);
  };
  return { sessionFn: browserFn("open-sessionFn"), viewerFn: browserFn("open-viewerFn") }; // their ids in a build (pin-open.ts)
});
// The page behind the guard is a stand-in; the guard, /auth, /verified, the root and the router are the app's own.
const account = vi.hoisted(() => ({ broken: false }));
vi.mock("@/routes/_authenticated/account", async () => {
  const { createFileRoute } = await import("@tanstack/react-router");
  const Account = () => {
    if (account.broken) throw new Error("her account page broke");
    return <h1>Her account</h1>;
  };
  return { Route: createFileRoute("/_authenticated/account")({ component: Account }) };
});

import { getRouter } from "@/router";

// The whole app per test is slow on a loaded machine: wait longer for a page, never shorter (see src/test/app-router.tsx).
configure({ asyncUtilTimeout: 5_000 });
vi.setConfig({ testTimeout: 30_000 });

const PIN = "made-up-for-this-test"; // the gate only needs a PIN to be set
const USER = { id: "u1", email: "rosa@x.test", name: "Rosa" };
/** The browser and the server behind the gate. `browserSession` is Better Auth's answer, `serverSession` the app's;
 *  `sessionRefused`: the gate answers the session read itself, as it did for every visitor without the PIN until 2026-12-30. */
const world = { pinCookie: "", browserSession: false, serverSession: false, viewerFails: false, sessionRefused: false, calls: [] as string[] };
const RUNAWAY = 200;

/** fetch as this browser sees it: the gate first, then a server that answers the three calls these pages make. */
async function gatedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  await new Promise((resolve) => setTimeout(resolve, 1)); // a request takes a turn of the event loop, as on a network
  if (world.calls.length >= RUNAWAY) throw new Error("runaway: the pages are calling in a loop");
  const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
  const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
  if (world.pinCookie) headers.set("cookie", world.pinCookie);
  const asked = world.sessionRefused && url.pathname === "/_serverFn/open-sessionFn" ? new URL("/_serverFn/closed", url) : url;
  const refused = await pinGate(new Request(asked, { method: (input instanceof Request ? input.method : init?.method) ?? "GET", headers }), PIN);
  world.calls.push(`${refused ? "refused " : ""}${url.pathname}`);
  if (refused) return refused;
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  if (url.pathname === "/api/auth/get-session") return json(world.browserSession ? { session: { id: "s1", userId: USER.id }, user: USER } : null);
  if (url.pathname === "/_serverFn/open-sessionFn") return json({ result: world.serverSession ? USER : null });
  if (url.pathname === "/_serverFn/open-viewerFn" && world.viewerFails) return new Response("Server error", { status: 500, headers: { "content-type": "text/plain" } });
  if (url.pathname === "/_serverFn/open-viewerFn") return json({ result: { signedIn: world.serverSession, member: false, admin: false, declined: false } });
  return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
}

/** Enters the PIN at the gate itself and keeps the cookie it sets. */
async function enterPin() {
  const body = new URLSearchParams({ pin: PIN, next: "/" }).toString();
  // Wrong PINs are counted in SQLite on the server; this browser environment counts none (S-11).
  const noCeiling = { atCeiling: () => false, recordFailure: () => undefined };
  const answer = await pinGate(new Request("http://localhost:3000/__pin", { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(body.length) } }), PIN, noCeiling);
  world.pinCookie = answer!.headers.get("set-cookie")!.split(";")[0]!;
}

let router: ReturnType<typeof getRouter>;
/** Every address the router set out for, in order. */
let visits: string[];
async function open(path: string) {
  window.history.replaceState(null, "", path);
  router = getRouter();
  visits = [];
  router.subscribe("onBeforeNavigate", ({ toLocation }) => visits.push(toLocation.pathname));
  render(<RouterProvider router={router} />);
}
/** Waits until the pages have stopped calling the server (a loop ends at RUNAWAY instead). Call it once the page
 *  the test expects is up: whatever would follow it has started by then. */
async function quiet() {
  for (let seen = -1; seen !== world.calls.length;) {
    seen = world.calls.length;
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  }
}
const errorPage = () => screen.findByRole("heading", { level: 1, name: "That page didn’t load." });
const count = (call: string) => world.calls.filter((c) => c === call).length;
const signInForm = () => screen.queryByRole("button", { name: "Log in" });

beforeEach(() => {
  Object.assign(world, { pinCookie: "", browserSession: false, serverSession: false, viewerFails: false, sessionRefused: false, calls: [] });
  account.broken = false;
  vi.stubGlobal("fetch", gatedFetch);
  // Expected noise only: the root route draws a whole document inside the test's <div>, and the refused call (its
  // message is the gate's PIN page) and the broken page are reported by React, the router and the error page.
  const expected = /cannot be a child of|An empty string|Private preview|her account page broke|The above error occurred|Error in route match|\[route\] render failed/;
  for (const level of ["error", "warn"] as const) {
    const real = console[level];
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      if (!args.some((arg) => expected.test(arg instanceof Error ? arg.message : String(arg)))) real(...args);
    });
  }
  installDomStubs();
  window.scrollTo = () => undefined; // the router restores scroll; jsdom does not implement it
});
afterEach(async () => {
  cleanup();
  await router.options.context.queryClient.cancelQueries();
  router.options.context.queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("the sign-in guard, with the preview gate in front", () => {
  // The user's decision, 2026-12-30: /account and /account/billing need no PIN (pin-open.ts).
  it("a confirmed applicant without the PIN opens her account", async () => {
    Object.assign(world, { browserSession: true, serverSession: true }); // signed in by her emailed link; no PIN cookie
    await open("/verified");
    fireEvent.click(await screen.findByRole("link", { name: /open my account/i }));
    expect(await screen.findByRole("heading", { level: 1, name: "Her account" })).toBeTruthy();
    await quiet();
    expect(visits).toEqual(["/verified", "/account"]);
    expect(world.calls.filter((c) => c.startsWith("refused"))).toEqual([]);
  });

  it("without the PIN and not signed in, her account leads to the sign-in form", async () => {
    await open("/account");
    expect(await screen.findByRole("button", { name: "Log in" })).toBeTruthy();
    await quiet();
    expect(visits).toEqual(["/account", "/auth"]);
    expect(world.calls.filter((c) => c.startsWith("refused"))).toEqual([]);
  });

  it("a session read the gate refuses gets one page, not a loop (A-10)", async () => {
    Object.assign(world, { browserSession: true, serverSession: true, sessionRefused: true });
    await open("/verified");
    fireEvent.click(await screen.findByRole("link", { name: /open my account/i }));
    expect(await errorPage()).toBeTruthy();
    await quiet();

    expect(router.state.location.pathname).toBe("/account");
    expect(signInForm()).toBeNull();
    expect(visits).toEqual(["/verified", "/account"]); // no trip to /auth
    expect(count("refused /_serverFn/open-sessionFn")).toBe(1); // asked once, refused by the gate; 51 before
    expect(count("/api/auth/get-session")).toBe(0); // /auth never opened; 100 before
    expect(world.calls.length).toBeLessThan(RUNAWAY);
    // Without the PIN the page is bare: the site's nav (owner's decision, 2026-12-13), but its links load from the
    // server, so none draws the unpublished site in the browser.
    fireEvent.click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Events" }));
    await quiet();
    expect(router.state.location.pathname).toBe("/account");
    expect(visits.includes("/events")).toBe(false);
    expect(screen.getByRole("link", { name: "Back to home" }).getAttribute("href")).toBe("/");

    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    await waitFor(() => expect(count("refused /_serverFn/open-sessionFn")).toBe(2)); // one more question,
    await quiet();
    expect(count("refused /_serverFn/open-sessionFn")).toBe(2);
    expect(visits.includes("/auth")).toBe(false);
    expect(await errorPage()).toBeTruthy(); // the same page
    expect(router.state.location.pathname).toBe("/account");
  });

  it("nobody signed in: the server's own no leads to the sign-in form, which doesn't ask again", async () => {
    await enterPin();
    await open("/account");
    expect(await screen.findByRole("button", { name: "Log in" })).toBeTruthy();
    await quiet();
    expect(router.state.location.pathname).toBe("/auth");
    expect(visits).toEqual(["/account", "/auth"]);
    expect(count("/_serverFn/open-sessionFn")).toBe(1);
    expect(count("/api/auth/get-session")).toBe(0); // the guard has just said so
  });

  it("/auth forwards once: sent back by the guard, it stays on the form even when the browser reports a session", async () => {
    await enterPin();
    Object.assign(world, { browserSession: true, serverSession: false }); // the server's answer is the one that counts
    await open("/auth");
    await waitFor(() => expect(visits.slice(0, 3)).toEqual(["/auth", "/account", "/auth"]));
    await quiet();
    expect(visits).toEqual(["/auth", "/account", "/auth"]); // forwarded once, sent back once, and it stops there
    expect(router.state.location.pathname).toBe("/auth");
    expect(signInForm()).toBeTruthy();
    expect(count("/_serverFn/open-sessionFn")).toBe(1);
    expect(world.calls.length).toBeLessThan(RUNAWAY);
  });

  it("signed in, with the PIN: /auth still sends her to her account, and the guard lets her in", async () => {
    await enterPin();
    Object.assign(world, { browserSession: true, serverSession: true });
    await open("/auth");
    expect(await screen.findByRole("heading", { level: 1, name: "Her account" })).toBeTruthy();
    await quiet();
    expect(router.state.location.pathname).toBe("/account");
    expect(visits).toEqual(["/auth", "/account"]);
    expect(count("/_serverFn/open-sessionFn")).toBe(1);
  });

  it("the guard hands /auth the page she was going to, search and all (A-51)", async () => {
    await enterPin();
    await open("/account?tab=settings#delete");
    expect(await screen.findByRole("button", { name: "Log in" })).toBeTruthy();
    await quiet();
    expect(router.state.location.pathname).toBe("/auth");
    expect(router.state.location.search).toMatchObject({ next: "/account?tab=settings#delete" });
  });

  it("signed in, /auth never goes on to another site, sign-in itself or an API: her account instead", async () => {
    await enterPin(); // once: the gate allows 10 PIN posts per address in 10 minutes, for the whole file
    Object.assign(world, { browserSession: true, serverSession: true });
    for (const next of ["//evil.test/x", "/\\evil.test", "https://evil.test/", "/auth?next=/auth", "/api/auth/sign-out", "/_serverFn/x"]) {
      await open(`/auth?next=${encodeURIComponent(next)}`);
      expect(await screen.findByRole("heading", { level: 1, name: "Her account" }), next).toBeTruthy();
      await quiet();
      expect(visits, next).toEqual(["/auth", "/account"]);
      cleanup();
      await router.options.context.queryClient.cancelQueries();
      router.options.context.queryClient.clear();
    }
  });

  it("only the guard's own failure is bare: a page behind it that breaks keeps the site's error page and nav", async () => {
    await enterPin();
    Object.assign(world, { browserSession: true, serverSession: true });
    account.broken = true;
    await open("/account");
    expect(await errorPage()).toBeTruthy();
    await quiet();
    expect(screen.getByRole("navigation", { name: "Main" })).toBeTruthy();
    expect(count("/_serverFn/open-sessionFn")).toBe(1); // the guard let her in; the page failed after it
  });

  it.each([
    ["a signed-in member who is not an admin", false],
    ["an admin check that fails", true],
  ])("/admin sends %s to her account, never to sign-in", async (_label, fails) => {
    await enterPin();
    Object.assign(world, { browserSession: true, serverSession: true, viewerFails: fails });
    await open("/admin");
    expect(await screen.findByRole("heading", { level: 1, name: "Her account" })).toBeTruthy();
    await quiet();
    expect(visits).toEqual(["/admin", "/account"]);
    expect(count("/_serverFn/open-sessionFn")).toBe(1); // the sign-in guard, once: /account had its answer from the cache
  });

  it("/admin signed out goes to sign-in, as every page behind the guard does", async () => {
    await enterPin();
    await open("/admin");
    expect(await screen.findByRole("button", { name: "Log in" })).toBeTruthy();
    await quiet();
    expect(visits).toEqual(["/admin", "/auth"]);
    expect(count("/_serverFn/open-viewerFn")).toBe(0); // the admin guard never ran
  });
});
