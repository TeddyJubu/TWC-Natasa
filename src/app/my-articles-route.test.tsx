// @vitest-environment jsdom
// /my-articles (SYE-61), keyboard path (SYE-76): opening the editor replaces the button that opened it, so focus
// starts in the editor's first field instead of falling to the page.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@/features/articles/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useBlocker: () => ({ status: "idle" }) }));

import { fake } from "@/test/fake-fns";
import { Route } from "@/routes/_authenticated/my-articles";

vi.spyOn(Route, "useRouteContext").mockReturnValue({ user: { id: "u1", name: "Rosa", email: "u1@x.test" } } as never);
const search = vi.spyOn(Route, "useSearch");
const Page = Route.options.component as React.ComponentType;
afterEach(cleanup);

const seed: [unknown[], unknown][] = [
  [["viewer"], { signedIn: true, member: true, admin: false }],
  [["articles", "mine"], { articles: [], allowance: { used: 0, limit: 2 } }],
];

describe("/my-articles", () => {
  it("opens the editor with focus in its Title field, and a 44px cover picker", async () => {
    search.mockReturnValue({ edit: "new" } as never);
    renderWithQueries(<Page />, seed);
    const title = screen.getByRole("textbox", { name: "Title" });
    await waitFor(() => expect(document.activeElement).toBe(title));
    // The library's full-size pill (44px) around the file input.
    expect(screen.getByLabelText("Cover photo").closest("label")!.className.split(" ")).toEqual(expect.arrayContaining(["twc-btn", "ui-file"]));
    expect(screen.getByLabelText("Cover photo").closest("label")!.className).not.toMatch(/twc-btn--compact/);
  });
  // UX audit LCK-01: before she is welcomed in, the page's one line and its next step, never a bare paragraph.
  it.each([
    ["no application", { declined: false }, false, true],
    ["an application on file", { declined: false }, true, false],
    ["declined", { declined: true }, false, false],
  ] as const)("before approval (%s): the locked line, with /join only without an application", (_state, viewer, hasApplication, link) => {
    search.mockReturnValue({} as never);
    renderWithQueries(<Page />, [
      [["viewer"], { signedIn: true, member: false, admin: false, ...viewer }],
      [["profile", "u1"], { profile: { full_name: "Rosa", status: viewer.declined ? "declined" : "pending", catalogue_number: null }, avatarUrl: undefined, hasApplication }],
    ]);
    if (viewer.declined) expect(screen.getByText(/your application wasn’t approved/i)).toBeTruthy();
    else expect(screen.getByText("Articles with a shareable link unlock once you’re welcomed in.")).toBeTruthy();
    expect(!!screen.queryByRole("link", { name: /start your application/i })).toBe(link);
    expect(screen.queryByRole("button", { name: "Write an article" })).toBeNull();
  });

  // UX audit NEW-2: the footer moved 0.10 on a phone as "Loading…" gave way to the locked slot. Now it isn't drawn while
  // the page waits, and comes once the slot is there (member-pages-layout.test.tsx); main takes no height of its own (NEW-3).
  it("keeps the page she is on when reading it again fails", async () => {
    search.mockReturnValue({} as never);
    fake.results = [new Error("offline"), new Error("offline"), new Error("offline"), new Error("offline")];
    // Her profile is in hand too: asked for, it would take one of the four failures, and the list be answered with nothing.
    const { queryClient } = renderWithQueries(<Page />, [...seed, [["profile", "u1"], { profile: { full_name: "Rosa", status: "approved", catalogue_number: 7 }, avatarUrl: undefined, hasApplication: true }]]);
    await act(async () => { await queryClient.refetchQueries({ queryKey: ["viewer"] }); await queryClient.refetchQueries({ queryKey: ["articles", "mine"] }); });
    expect(queryClient.getQueryState(["viewer"])!.status).toBe("error");
    expect(queryClient.getQueryState(["articles", "mine"])!.status).toBe("error");
    expect(screen.getByRole("button", { name: "Write an article" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    fake.reset();
  });

  it("draws no footer while it waits, and the footer once locked; no screen-tall main", () => {
    search.mockReturnValue({} as never);
    renderWithQueries(<Page />, []);
    expect(document.querySelector(".air")!.classList.contains("air-unsettled")).toBe(true);
    expect(screen.getByRole("main").className).not.toMatch(/\bmin-h-/);
    cleanup();
    renderWithQueries(<Page />, [
      [["viewer"], { signedIn: true, member: false, admin: false, declined: false }],
      [["profile", "u1"], { profile: { full_name: "Rosa", status: "pending", catalogue_number: null }, avatarUrl: undefined, hasApplication: true }],
    ]);
    expect(screen.getByText("Articles with a shareable link unlock once you’re welcomed in.")).toBeTruthy();
    expect(document.querySelector(".air")!.classList.contains("air-unsettled")).toBe(false);
    expect(screen.getByRole("main").className).not.toMatch(/\bmin-h-/);
  });
});
