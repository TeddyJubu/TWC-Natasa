// @vitest-environment jsdom
// UX audit GLB-01: what the server draws for a signed-in page, and the browser keeps until the session is known. The
// built suite (test-built/server.test.ts "a signed-in page's first paint") reads it in the server's HTML.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { renderWithQueries } from "@/test/dom";

vi.mock("@/features/notifications/Bell", () => ({ NotificationBell: () => null }));
// The router's Link marks itself, so a test can tell it from a plain anchor (both are <a href>).
vi.mock("@tanstack/react-router", async (orig) => {
  const stubs = (await import("@/test/dom")).routerStubs;
  return { ...(await orig<object>()), ...stubs, Link: (props: Parameters<typeof stubs.Link>[0]) => <stubs.Link {...props} data-router="" /> };
});

import { Route } from "@/routes/_authenticated/route";
import { Route as AdminRoute } from "@/routes/_authenticated/_admin/route";
import { AirShell } from "./AirShell";
import { FRAME_NAV, MemberFrame } from "./MemberFrame";
import { rememberPreview } from "@/app/site-preview";

const at = (path: string) => window.history.replaceState(null, "", path);
const linksOf = (nav: HTMLElement) => within(nav).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-current")]);
afterEach(() => { cleanup(); at("/"); rememberPreview(undefined); });

describe("the signed-in pages' first paint", () => {
  it("is the _authenticated layout's pending component, so the server draws it in place of the page", () => {
    expect(Route.options.ssr).toBe(false);
    expect(Route.options.pendingComponent).toBe(MemberFrame);
    // And the admin layout's, while its check runs, so the screen doesn't empty between the two.
    expect(AdminRoute.options.pendingComponent).toBe(MemberFrame);
  });

  it("has the members' header, a loading line in <main> and the footer", () => {
    at("/feed");
    renderWithQueries(<MemberFrame />);
    expect(screen.getByRole("link", { name: "The Women’s Collective home" }).getAttribute("href")).toBe("/");
    expect(linksOf(screen.getByRole("navigation", { name: "Members" }))).toEqual([["Feed", "/feed", "page"], ["Calendar", "/calendar", null], ["My profile", "/account", null]]);
    expect(within(screen.getByRole("main")).getByRole("status").textContent).toBe("Loading…");
    expect(screen.getByRole("main").id).toBe("main");
    expect(screen.getByText("find your people.")).toBeTruthy();
  });

  it.each([["/account", "My profile"], ["/account/billing", "My profile"], ["/calendar", "Calendar"], ["/zoom", "Calendar"], ["/my-articles", "Feed"]])("marks the link AirShell marks on %s", (path, label) => {
    at(path);
    renderWithQueries(<MemberFrame />);
    expect(screen.getByRole("link", { current: "page" }).textContent).toBe(label);
  });

  it("marks no link on Notifications, as AirShell doesn't", () => {
    at("/account/notifications");
    renderWithQueries(<MemberFrame />);
    expect(screen.queryByRole("link", { current: "page" })).toBeNull();
  });

  it("takes the page's own words for the line", () => {
    at("/account");
    renderWithQueries(<MemberFrame label="Loading your profile…" />);
    expect(screen.getByRole("status").textContent).toBe("Loading your profile…");
  });

  // Same geometry as AirShell before the viewer answers, so nothing moves when the page replaces it.
  it("draws the links AirShell draws before it knows who she is, in its order", () => {
    renderWithQueries(<AirShell page="/feed" admin={false} name="" catalogueNumber={null}><main /></AirShell>);
    const shell = linksOf(screen.getByRole("navigation", { name: "Members" }));
    cleanup();
    expect(shell.map(([label, href]) => [label, href])).toEqual(FRAME_NAV.map((l) => [l.label, l.to]));
  });

  it("says nothing of anyone: no avatar, name, flag or count, and the same markup whatever the session", () => {
    at("/account");
    const html = renderToString(<MemberFrame />);
    expect(html).not.toMatch(/<img[^>]*ui-avatar|Member<|Admin<|unread/);
    // The avatar's place is an empty circle the size of hers.
    expect(html).toContain('<span class="ui-avatar ui-avatar--lg ui-avatar--stone"></span>');
    // It reads no session, query or route context, and stays out of AirShell's imports (the route tree every page loads
    // carries a pending component).
    const src = readFileSync(resolve(process.cwd(), "src/features/account/MemberFrame.tsx"), "utf8");
    expect(src).not.toMatch(/useQuery|useRouteContext|useRouterState|sessionFn|viewerQuery|features\/(members|auth|notifications)|from "\.\/AirShell"/);
  });

  // Devin Review on #343: the frame shows before the session check, so a browser without the PIN (one sent on from
  // /verified) could follow a router link past the gate to an unpublished page. While the PIN is on, none is a router link.
  it("links only with plain anchors while the PIN is on, so every link meets the gate", () => {
    at("/feed");
    rememberPreview(true);
    const { container } = renderWithQueries(<MemberFrame />);
    expect(container.querySelectorAll("a").length).toBeGreaterThan(5);
    expect(container.querySelectorAll("a[data-router]").length).toBe(0);
    expect(screen.getByRole("link", { current: "page" }).textContent).toBe("Feed");
  });

  it("uses the router's links once the site is public", () => {
    at("/feed");
    rememberPreview(false);
    const { container } = renderWithQueries(<MemberFrame />);
    expect(within(screen.getByRole("banner")).getAllByRole("link").every((a) => a.hasAttribute("data-router"))).toBe(true);
    expect(container.querySelectorAll("footer a[data-router]").length).toBeGreaterThan(0);
  });

  it("draws an admin page as the ground and the line, without the members' header", () => {
    at("/admin/people");
    renderWithQueries(<MemberFrame />);
    expect(screen.queryByRole("navigation", { name: "Members" })).toBeNull();
    expect(within(screen.getByRole("main")).getByRole("status").textContent).toBe("Loading…");
  });
});
