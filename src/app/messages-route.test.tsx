// @vitest-environment jsdom
// /messages (docs/agents/messages.md, "The site's side"): the frame the route draws around the page, the states a member,
// a Guest and an account that may not use messages meet, the address it reads, and the nav's link with its count. The
// server's own rules are src/features/messages/messages.test.ts's; the page's are the page's.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import { notFound } from "@tanstack/react-router";
import { QueryClient } from "@tanstack/react-query";
import { paragraph, renderWithQueries } from "@/test/dom";

vi.mock("@/features/messages/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/notifications/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route } from "@/routes/_authenticated/messages";

vi.spyOn(Route, "useRouteContext").mockReturnValue({ user: { id: "u1", name: "Rosa", email: "u1@x.test" } } as never);
vi.spyOn(Route, "useSearch").mockReturnValue({} as never);
vi.spyOn(Route, "useNavigate").mockReturnValue((() => Promise.resolve()) as never);
const Page = Route.options.component as React.ComponentType;
type Search = { c?: string; to?: number };

const seed = (viewer: object, unread: number | null = null): [unknown[], unknown][] => [
  [["viewer"], viewer],
  [["profile", "u1"], { profile: { full_name: "Rosa", status: "approved", catalogue_number: 11, neighborhood: "Astoria" }, hasApplication: true }],
  [["notifications", "unread"], 0],
  [["messages-unread"], unread],
];

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

describe("/messages", () => {
  it("stays out of search, and reads only a conversation's id and a catalogue number from its address", () => {
    expect((Route.options.head as () => { meta: Record<string, string>[] })().meta).toContainEqual({ name: "robots", content: "noindex" });
    const read = Route.options.validateSearch as (raw: object) => Search;
    expect(read({ c: "0b4e5c1a-3d2f-4a6b-9c8d-1e2f3a4b5c6d", to: 12 })).toEqual({ c: "0b4e5c1a-3d2f-4a6b-9c8d-1e2f3a4b5c6d", to: 12 });
    expect(read({ to: "12" })).toEqual({ c: undefined, to: 12 });
    for (const bad of [{ c: "../x" }, { c: "a b" }, { c: "x".repeat(65) }, { c: 5 }, { to: 0 }, { to: -3 }, { to: 1.5 }, { to: "12abc" }, { to: "1e3" }, { to: 1e12 }, { to: [] }])
      expect(read(bad), JSON.stringify(bad)).toEqual({ c: undefined, to: undefined });
  });

  it("is the not-found page unless the viewer may use messages or is told the plan lacks them", async () => {
    const before = Route.options.beforeLoad as (a: { context: { queryClient: QueryClient } }) => Promise<void>;
    const withViewer = (viewer: object) => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
      queryClient.setQueryData(["viewer"], viewer);
      return before({ context: { queryClient } });
    };
    await expect(withViewer({ signedIn: true, member: true, admin: false })).rejects.toEqual(notFound()); // off, or pending
    await expect(withViewer({ signedIn: true, member: false, admin: false })).rejects.toEqual(notFound());
    await expect(withViewer({ signedIn: true, member: true, admin: false, messages: true })).resolves.toBeUndefined();
    await expect(withViewer({ signedIn: true, member: true, admin: false, locked: { directMessages: "Messages come with Member. Become a Member." } })).resolves.toBeUndefined();
    // A read that fails is not "off": the page says so itself.
    const broken = new QueryClient();
    await expect(before({ context: { queryClient: Object.assign(broken, { fetchQuery: () => Promise.reject(new Error("down")) }) } })).resolves.toBeUndefined();
  });

  it("draws the page for a member in the members' frame, with Messages the current page", async () => {
    renderWithQueries(<Page />, seed({ signedIn: true, member: true, admin: false, messages: true }));
    const nav = await screen.findByRole("navigation", { name: "Members" });
    expect(within(nav).getByRole("link", { name: "Messages" }).getAttribute("aria-current")).toBe("page");
    expect(await screen.findByRole("complementary", { name: "Your conversations" })).toBeTruthy();
  });

  it("tells a Guest what Member adds, and draws no page", async () => {
    const locked = "Messages come with Member. Become a Member.";
    renderWithQueries(<Page />, seed({ signedIn: true, member: true, admin: false, locked: { directMessages: locked } }));
    expect(await screen.findByText(paragraph(locked))).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: "Your conversations" })).toBeNull();
  });

  it("shows the nav's link only with the feature, and counts what is unread in words and a number", async () => {
    const first = renderWithQueries(<Page />, seed({ signedIn: true, member: true, admin: false }));
    const nav = await screen.findByRole("navigation", { name: "Members" });
    expect(within(nav).queryByRole("link", { name: /Messages/ })).toBeNull();
    first.unmount();
    renderWithQueries(<Page />, seed({ signedIn: true, member: true, admin: false, messages: true }, 3));
    const link = within(await screen.findByRole("navigation", { name: "Members" })).getByRole("link", { name: /Messages/ });
    expect(link.textContent).toContain("3");
    expect(link.textContent).toContain(", 3 unread");
    cleanup();
    renderWithQueries(<Page />, seed({ signedIn: true, member: true, admin: false, messages: true }, 0));
    const none = within(await screen.findByRole("navigation", { name: "Members" })).getByRole("link", { name: "Messages" });
    expect(none.textContent).toBe("Messages");
  });
});
