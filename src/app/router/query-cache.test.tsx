// @vitest-environment jsdom
// The query cache under the app's real router (audit A-44, A-72): one set of defaults for the app and the tests, the
// sign-in and admin guards answered from the cache within its 30 s, and a sign-out in another tab clearing all of it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen } from "@testing-library/react";
import { onlineManager, useQuery } from "@tanstack/react-query";
import { Refusal } from "@/app/refusal";
import { queryDefaults, retryOnce } from "@/app/query-defaults";
import { getRouter } from "@/router";
import { renderWithQueries } from "@/test/dom";
import { closeApp, openApp, quietConsole, server, settle, type App } from "@/test/app-router";

vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
vi.mock("@/features/roster/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));

// The pages behind the guards are stand-ins; the guards, the root and the router are the app's own.
vi.mock("@/features/directory/MemberDirectory", async () => {
  const { directoryQuery } = await import("@/features/members/queries");
  const MemberDirectory = () => {
    const directory = useQuery(directoryQuery);
    return <><h1>The directory</h1><p>{directory.data?.map((m) => m.name).join(", ")}</p></>;
  };
  return { MemberDirectory };
});
vi.mock("@/routes/_authenticated/account", async () => {
  const { createFileRoute } = await import("@tanstack/react-router");
  return { Route: createFileRoute("/_authenticated/account")({ component: () => <h1>Her account</h1> }) };
});
vi.mock("@/routes/_authenticated/_admin/admin_.$section", async () => {
  const { createFileRoute } = await import("@tanstack/react-router");
  const Section = () => <h1>{Route.useParams().section}</h1>;
  const Route = createFileRoute("/_authenticated/_admin/admin_/$section")({ component: Section });
  return { Route };
});

const USER = { id: "u1", email: "rosa@x.test", name: "Rosa" };
const world = { signedIn: true, admin: false };

beforeEach(() => {
  quietConsole();
  Object.assign(world, { signedIn: true, admin: false });
  server.handle("sessionFn", () => (world.signedIn ? USER : null));
  server.handle("viewerFn", () => ({ signedIn: world.signedIn, member: world.signedIn, admin: world.signedIn && world.admin }));
  server.handle("rosterFn", () => ({ members: [], leads: {} }));
  server.handle("directoryFn", () => {
    if (!world.signedIn) throw new Refusal("Sign in to see the directory.", 401, "UNAUTHORIZED");
    return [{ id: "u2", name: "Ann Example" }];
  });
});
afterEach(closeApp);

const go = async (app: App, to: string) => {
  await act(() => app.router.navigate({ to }));
  await settle();
};

describe("the query defaults", () => {
  it("are one object, the app's and the tests' (which only skip the wait before the retry)", () => {
    expect(getRouter().options.context.queryClient.getDefaultOptions()).toEqual(queryDefaults);
    expect(renderWithQueries(<p />).queryClient.getDefaultOptions()).toEqual({ queries: { ...queryDefaults.queries, retryDelay: 0 } });
    expect(queryDefaults.queries.staleTime).toBe(30_000);
  });

  it("try a failed read once more, and never a refusal", () => {
    expect(retryOnce(0, new TypeError("Failed to fetch"))).toBe(true);
    expect(retryOnce(0, new Refusal("Server error", 500, "INTERNAL"))).toBe(true);
    expect(retryOnce(1, new TypeError("Failed to fetch"))).toBe(false);
    for (const status of [401, 403, 404, 422, 429]) expect(retryOnce(0, new Refusal("No", status, "NO")), String(status)).toBe(false);
  });
});

describe("the guards read through the cache", () => {
  it("a member moving between pages and hovering links asks who she is once (4 times before)", async () => {
    const app = await openApp("/account");
    expect(await screen.findByRole("heading", { level: 1, name: "Her account" })).toBeTruthy();
    await act(() => app.router.preloadRoute({ to: "/directory" })); // a hover
    await go(app, "/directory");
    expect(await screen.findByText("Ann Example")).toBeTruthy();
    await go(app, "/account");
    expect(server.count("sessionFn")).toBe(1);
  });

  it("an admin moving between sections asks once for the session and once for the viewer (the session 4 times before)", async () => {
    world.admin = true;
    const app = await openApp("/admin/inbox");
    expect(await screen.findByRole("heading", { level: 1, name: "inbox" })).toBeTruthy();
    await act(() => app.router.preloadRoute({ to: "/admin/$section", params: { section: "members" } }));
    await go(app, "/admin/members");
    await go(app, "/admin/applications");
    expect(await screen.findByRole("heading", { level: 1, name: "applications" })).toBeTruthy();
    expect(server.count("sessionFn")).toBe(1);
    expect(server.count("viewerFn")).toBe(1);
  });
});

describe("offline", () => {
  afterEach(() => onlineManager.setOnline(true));

  it("a page behind the guard shows the error page, not a navigation that waits for the network", async () => {
    const app = await openApp("/account");
    expect(await screen.findByRole("heading", { level: 1, name: "Her account" })).toBeTruthy();
    app.router.options.context.queryClient.removeQueries({ queryKey: ["session"] }); // older than its 30 s
    onlineManager.setOnline(false);
    server.handle("sessionFn", () => { throw new TypeError("Failed to fetch"); });
    await act(async () => { void app.router.navigate({ to: "/directory" }); });
    expect(await screen.findByRole("heading", { level: 1, name: "That page didn’t load." })).toBeTruthy();
  });

  it("an admin page shows the error page too: the session read fails before the admin check", async () => {
    world.admin = true;
    const app = await openApp("/admin/inbox");
    expect(await screen.findByRole("heading", { level: 1, name: "inbox" })).toBeTruthy();
    app.router.options.context.queryClient.removeQueries();
    onlineManager.setOnline(false);
    server.handle("sessionFn", () => { throw new TypeError("Failed to fetch"); });
    await act(async () => { void app.router.navigate({ to: "/admin/$section", params: { section: "members" } }); });
    expect(await screen.findByRole("heading", { level: 1, name: "That page didn’t load." })).toBeTruthy();
  });

  it("the admin check, offline, fails and sends her to her account instead of waiting", async () => {
    world.admin = true;
    const app = await openApp("/admin/inbox");
    expect(await screen.findByRole("heading", { level: 1, name: "inbox" })).toBeTruthy();
    app.router.options.context.queryClient.removeQueries({ queryKey: ["viewer"] });
    onlineManager.setOnline(false);
    server.handle("viewerFn", () => { throw new TypeError("Failed to fetch"); });
    await act(async () => { void app.router.navigate({ to: "/admin/$section", params: { section: "members" } }); });
    expect(await screen.findByRole("heading", { level: 1, name: "Her account" }, { timeout: 5_000 })).toBeTruthy();
    expect(server.count("viewerFn")).toBe(3); // the first page's, then this read and its one retry
  });
});

describe("a sign-out in another tab", () => {
  it("clears this tab's whole cache, members-only and public alike, and the directory becomes the visitor's", async () => {
    const app = await openApp("/directory");
    expect(await screen.findByText("Ann Example")).toBeTruthy();
    const cache = app.router.options.context.queryClient;
    cache.setQueryData(["viewer"], { signedIn: true, member: true, admin: false });
    cache.setQueryData(["feed"], { pages: [[{ id: "p1", body: "a members-only post" }]] });
    cache.setQueryData(["cal", "admin", "events", {}], [{ uid: "e1" }]);
    cache.setQueryData(["cal", "events", {}], { events: [{ uid: "e2" }] });

    // The other tab: its own copy of the module, as another page has, signing out over the shared channel.
    world.signedIn = false;
    vi.resetModules();
    const otherTab = await import("@/app/auth-events");
    otherTab.emitAuthEvent("SIGNED_OUT");

    // /directory has a page for a visitor (owner's request, 2026-12-19), so she stays on the address.
    expect(await screen.findByRole("heading", { level: 2, name: "The directory is for members" })).toBeTruthy();
    await settle();
    expect(app.router.state.location.pathname).toBe("/directory");
    expect(screen.queryByText("Ann Example")).toBeNull();
    for (const key of [["directory"], ["feed"], ["cal", "admin", "events", {}], ["cal", "events", {}]]) {
      expect(cache.getQueryData(key), key.join("/")).toBeUndefined();
    }
    expect(cache.getQueryData(["viewer"])).toEqual({ signedIn: false, member: false, admin: false }); // the header asked again
    expect(server.count("sessionFn")).toBe(2); // asked again after the sign-out, not answered from the cache
  });
});
