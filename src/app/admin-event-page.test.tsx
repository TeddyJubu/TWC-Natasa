// @vitest-environment jsdom
// /admin/events/<uid>: a read that fails says the club's own sentence, never the router's or the browser's.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/admin/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useBlocker: () => ({ status: "idle" }) }));

import { fake } from "@/test/fake-fns";
import { Refusal } from "@/app/refusal";
import { Route } from "@/routes/_authenticated/_admin/admin_.events.$uid";

vi.spyOn(Route, "useParams").mockReturnValue({ uid: "e1" } as never);
vi.spyOn(Route, "useRouteContext").mockReturnValue({ user: { id: "a1", name: "Ada", email: "a@x.test" } } as never);
vi.spyOn(Route, "useSearch").mockReturnValue({} as never);
const Page = Route.options.component as React.ComponentType;
afterEach(() => { cleanup(); fake.reset(); });

describe("/admin/events/<uid> when the read fails", () => {
  it.each([
    ["an unexpected failure", new Error("Cannot read properties of undefined"), "We couldn’t load this event right now."],
    ["the server's own refusal", new Refusal("That event wasn’t found.", 404, "NOT_FOUND"), "That event wasn’t found."],
  ])("%s reads as a sentence", async (_what, error, words) => {
    fake.results = Array.from({ length: 8 }, () => error);
    renderWithQueries(<Page />);
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByText(/Cannot read/)).toBeNull();
    await act(async () => {});
  });
});
