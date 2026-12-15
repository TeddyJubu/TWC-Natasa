// @vitest-environment jsdom
// /my-articles (SYE-61), keyboard path (SYE-76): opening the editor replaces the button that opened it, so focus
// starts in the editor's first field instead of falling to the page.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@/features/articles/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useBlocker: () => ({ status: "idle" }) }));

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
});
