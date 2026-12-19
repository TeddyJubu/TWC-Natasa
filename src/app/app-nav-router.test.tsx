// @vitest-environment jsdom
// AppNav and AppFooter under a real (memory-history) TanStack router: internal links navigate client-side.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { AppFooter, AppNav } from "@/app/layout/AppLayout";
import { MISSING_LINE, MemberFrame } from "@/features/account/MemberFrame";
import { rememberPreview } from "@/app/site-preview";
import { installDomStubs } from "@/test/dom";
import { renderToString } from "react-dom/server";

afterEach(cleanup);

function makeRouter() {
  const rootRoute = createRootRoute({
    component: () => (
      <>
        <AppNav />
        <Outlet />
        <AppFooter />
      </>
    ),
  });
  const page = (path: string, text: string) =>
    createRoute({ getParentRoute: () => rootRoute, path, component: () => <p>{text}</p> });
  const routeTree = rootRoute.addChildren([page("/", "Home page"), page("/events", "Events page"), page("/join", "Join page")]);
  return createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ["/"] }) });
}

/** Clicks `el` and reports whether something on the page (the router) prevented the browser's default navigation. */
async function click(el: HTMLElement) {
  let prevented = false;
  const observe = (e: Event) => {
    prevented = e.defaultPrevented;
    e.preventDefault(); // jsdom does not implement document navigation
  };
  document.addEventListener("click", observe);
  await act(async () => {
    fireEvent.click(el);
  });
  document.removeEventListener("click", observe);
  return prevented;
}

async function renderApp() {
  installDomStubs();
  window.scrollTo = () => undefined; // the router restores scroll; jsdom does not implement it
  const router = makeRouter();
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  queryClient.setQueryData(["viewer"], { signedIn: false, member: false, admin: false });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  await screen.findByText("Home page");
  return router;
}

describe("AppNav and AppFooter under a real router", () => {
  it("an internal nav link changes the router location client-side", async () => {
    const router = await renderApp();
    const link = within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Events" });
    expect(link.getAttribute("href")).toBe("/events");
    // The click is handled by the router, not by the browser.
    expect(await click(link)).toBe(true);
    await waitFor(() => expect(router.state.location.pathname).toBe("/events"));
    expect(await screen.findByText("Events page")).toBeTruthy();
  });

  it("the active page's nav link carries aria-current, the home logo only on /", async () => {
    const router = await renderApp();
    const home = () => screen.getAllByRole("link", { name: "The Women’s Collective home" })[0];
    expect(home().getAttribute("aria-current")).toBe("page");
    await router.navigate({ to: "/events" });
    await screen.findByText("Events page");
    expect(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Events" }).getAttribute("aria-current")).toBe("page");
    expect(home().getAttribute("aria-current")).toBeNull();
  });

  it("an internal footer link navigates client-side", async () => {
    const router = await renderApp();
    expect(await click(within(screen.getByRole("navigation", { name: "Footer" })).getByRole("link", { name: "Events" }))).toBe(true);
    await waitFor(() => expect(router.state.location.pathname).toBe("/events"));
  });
});

describe("AppNav on the server (SYE-95)", () => {
  it("draws the signed-out nav even when a loader has put a member viewer in the cache, then the member's once hydrated", async () => {
    installDomStubs();
    window.scrollTo = () => undefined;
    const member = { signedIn: true, member: true, admin: false };
    const serverClient = new QueryClient();
    serverClient.setQueryData(["viewer"], member);
    const serverRouter = makeRouter();
    await serverRouter.load();
    const html = renderToString(<QueryClientProvider client={serverClient}><RouterProvider router={serverRouter} /></QueryClientProvider>);
    expect(html).toContain("Home page");
    expect(html).toContain("Log in");
    expect(html).toContain(">Directory<"); // everyone's link (owner's request, 2026-12-19); Account is what only she gets
    expect(html).not.toContain(">Account<");

    const router = makeRouter();
    const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
    queryClient.setQueryData(["viewer"], member);
    render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Directory" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Account" })).toBeTruthy();
  });
});

// The member frame's links under a real router (UX audit GLB-02's re-check): by default the router calls /account
// "active" anywhere below it, and an active link always gets aria-current="page", so My profile was marked on
// /account/does-not-exist (and /account/notifications) whatever the frame said.
describe("the member frame under a real router, once the site is public (router links, as AirShell's always are)", () => {
  beforeEach(() => rememberPreview(false));
  afterEach(() => rememberPreview(undefined));
  function frameRouter(path: string) {
    const rootRoute = createRootRoute({ component: () => <Outlet />, notFoundComponent: () => <MemberFrame /> });
    const page = (p: string) => createRoute({ getParentRoute: () => rootRoute, path: p, component: () => <MemberFrame /> });
    const routeTree = rootRoute.addChildren([page("/feed"), page("/account"), page("/account/billing"), page("/account/notifications")]);
    return createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) });
  }
  async function renderAt(path: string) {
    installDomStubs();
    window.scrollTo = () => undefined;
    render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={frameRouter(path)} /></QueryClientProvider>);
    return screen.findByRole("navigation", { name: "Members" });
  }
  const marked = (nav: HTMLElement) => within(nav).getAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent);

  it("marks no link on a missing page under /account, and its line says the page is missing", async () => {
    const nav = await renderAt("/account/does-not-exist");
    expect(marked(nav)).toEqual([]);
    expect(within(nav).getByRole("link", { name: "My profile" }).hasAttribute("data-status")).toBe(false);
    expect(screen.getByRole("status").textContent).toBe(MISSING_LINE);
  });

  it("marks no link on Notifications", async () => {
    expect(marked(await renderAt("/account/notifications"))).toEqual([]);
  });

  it.each([["/account", "My profile"], ["/account/billing", "My profile"], ["/feed", "Feed"]])("marks the one link the frame names on %s", async (path, label) => {
    expect(marked(await renderAt(path))).toEqual([label]);
  });

  // UX audit #345's review: without JavaScript the server's frame is all there is, so it must never wait for ever.
  it("on the server, says a missing page is missing, and elsewhere hides its waiting line without JavaScript behind a line that says why", async () => {
    installDomStubs();
    const html = async (path: string) => {
      const router = frameRouter(path);
      await router.load();
      return renderToString(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>);
    };
    const missing = await html("/account/does-not-exist");
    expect(missing).toContain(MISSING_LINE);
    expect(missing).not.toMatch(/Loading…|<noscript|air-wait/);
    const waiting = await html("/feed");
    expect(waiting).toMatch(/<p role="status" class="ui-loading air-wait">Loading…<\/p><noscript><p class="ui-loading">This page needs JavaScript\. Turn it on, then reload\.<\/p><\/noscript>/);
  });
});
