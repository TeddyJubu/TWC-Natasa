// @vitest-environment jsdom
// A same-site link in Eve's answer (a markdown link, or a card's button) moves with the app's router, without a page load;
// a click that asks for a new tab is left to the browser, and nothing that isn't a path on this site is ever followed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SafeMarkdown } from "./genui/components/markdown-renderer";
import { EveLauncher } from "./EveLauncher";
import { openSitePath, setSiteNavigator } from "./site-nav";

vi.mock("@eve-chat", () => ({ default: () => null }));

let release = () => undefined as void;
afterEach(() => { release(); release = () => undefined; cleanup(); vi.unstubAllGlobals(); });

describe("a link in an answer", () => {
  it("moves with the router on a plain click, and leaves a click for a new tab, window or download to the browser", () => {
    const go = vi.fn();
    release = setSiteNavigator(go);
    render(<SafeMarkdown text="[Her page](/admin/members/rosa?tab=notes) and [Mail her](mailto:rosa@example.test)" />);
    const link = screen.getByRole("link", { name: "Her page" });
    expect(link.getAttribute("href")).toBe("/admin/members/rosa?tab=notes");
    expect(fireEvent.click(link)).toBe(false); // the page load was prevented
    expect(go).toHaveBeenCalledWith("/admin/members/rosa?tab=notes");
    go.mockClear();
    for (const modified of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      expect(fireEvent.click(link, modified), JSON.stringify(modified)).toBe(true);
    }
    expect(fireEvent.click(screen.getByRole("link", { name: "Mail her" }))).toBe(true);
    expect(go).not.toHaveBeenCalled();
  });

  it("is an ordinary link when there is no router to move with", () => {
    render(<SafeMarkdown text="[Her page](/admin/members/rosa)" />);
    expect(fireEvent.click(screen.getByRole("link", { name: "Her page" }))).toBe(true);
  });

  it("never follows a link that leaves the site", () => {
    const go = vi.fn();
    release = setSiteNavigator(go);
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    render(<SafeMarkdown text="[Elsewhere](https://evil.example/x) [Also](//evil.example/x) [Script](javascript:alert(1))" />);
    expect(screen.queryAllByRole("link").filter((a) => a.getAttribute("href") !== null)).toEqual([]);
    for (const url of ["https://evil.example/x", "//evil.example/x", "/\\evil.example", "javascript:alert(1)", undefined, 7]) openSitePath(url);
    expect(go).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it("a card's button loads the page only when there is no router", () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    openSitePath("/admin/events");
    expect(assign).toHaveBeenCalledWith("/admin/events");
  });
});

describe("with the launcher inside the app's router", () => {
  it("a link goes to its page without a page load, and the page around it stays", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const root = createRootRoute({ component: () => <><EveLauncher /><nav data-testid="around">around</nav><Outlet /></> });
    const home = createRoute({ getParentRoute: () => root, path: "/", component: () => <p>Home</p> });
    const members = createRoute({ getParentRoute: () => root, path: "/admin/members", component: () => <p>Members page</p> });
    const router = createRouter({ routeTree: root.addChildren([home, members]), history: createMemoryHistory({ initialEntries: ["/"] }) });
    render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>);
    await screen.findByText("Home");
    const around = screen.getByTestId("around");
    act(() => openSitePath("/admin/members"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/admin/members"));
    await screen.findByText("Members page");
    expect(screen.getByTestId("around")).toBe(around);
    expect(assign).not.toHaveBeenCalled();
  });
});
