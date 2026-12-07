// @vitest-environment jsdom
// AppNav and AppFooter under a real (memory-history) TanStack router: internal links navigate client-side.
import { afterEach, describe, expect, it } from "vitest";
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
    expect(html).not.toContain("Directory");

    const router = makeRouter();
    const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
    queryClient.setQueryData(["viewer"], member);
    render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Directory" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Account" })).toBeTruthy();
  });
});
