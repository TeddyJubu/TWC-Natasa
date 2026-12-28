// @vitest-environment jsdom
// /feed's undriven controls: removing a picked photo, deleting a reply after the confirm, showing earlier replies,
// and loading older posts. The rest of the feed's behaviour is in feed-route.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { Refusal } from "@/app/refusal";
import { fake } from "@/test/fake-fns";

vi.mock("@/features/feed/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/events/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/weekly/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/follows/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
const confirmMock = vi.hoisted(() => vi.fn());
vi.mock("@/app/layout/confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/layout/confirm")>()),
  askConfirm: (...args: unknown[]) => Promise.resolve(confirmMock(...args)),
}));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route } from "@/routes/_authenticated/feed";

vi.spyOn(Route, "useRouteContext").mockReturnValue({ user: { id: "u1", name: "Rosa", email: "u1@x.test" } } as never);
const search = vi.spyOn(Route, "useSearch");
const Page = Route.options.component as React.ComponentType;
beforeEach(() => {
  fake.reset();
  search.mockReturnValue({} as never);
  confirmMock.mockReset();
});
afterEach(cleanup);

const author = (name: string, slug?: string) => ({ name, line: "Baker, Little Loaf", neighborhood: "Astoria", slug });
const basePost = {
  id: "p1", kind: "update", body: "Hello there.", createdAt: new Date().toISOString(), author: author("Rosa"),
  photos: [], loves: 0, loved: false, lovedBy: [], replies: [], canDelete: true,
};
const page = (over: object = {}) => ({ posts: [basePost], next: null as string | null, neighborhood: "Astoria", to: "wq", week: 1, mine: { posts: 1, loves: 0 }, ...over });
const seed = (over: object = {}): [unknown[], unknown][] => [
  [["viewer"], { signedIn: true, member: true, admin: false }],
  [["profile", "u1"], { profile: { full_name: "Rosa", status: "approved", catalogue_number: 11, neighborhood: "Astoria", card_color: "rose" }, hasApplication: true }],
  [["feed", "all"], { pages: [page(over)], pageParams: [null] }],
  [["intros", "u1", "Astoria"], []],
  [["events"], []],
  [["rsvps", "u1"], []],
  [["weekly", "question"], null],
];

describe("/feed actions", () => {
  it("removes a picked photo from the composer, renumbering the one left", async () => {
    let n = 0;
    Object.assign(URL, { createObjectURL: () => `blob:photo-${++n}`, revokeObjectURL: () => {} });
    const { container } = renderWithQueries(<Page />, seed());
    const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
    fireEvent.change(input, { target: { files: [
      new File(["a"], "first.png", { type: "image/png" }),
      new File(["b"], "second.png", { type: "image/png" }),
    ] } });
    const second = await screen.findByRole<HTMLInputElement>("textbox", { name: "Describe photo 2 (optional)" });
    fireEvent.change(second, { target: { value: "Loaves on a shelf" } });
    expect(screen.getByRole("list", { name: "Photos to post" }).querySelectorAll("li")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Remove photo 1" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: /Describe photo 2/ })).toBeNull());
    const only = screen.getByRole<HTMLInputElement>("textbox", { name: "Describe photo 1 (optional)" });
    expect(only.value).toBe("Loaves on a shelf");
    expect(screen.getByRole("list", { name: "Photos to post" }).querySelectorAll("li")).toHaveLength(1);
  });

  it("a post removed since the page was read leaves it when she likes it", async () => {
    renderWithQueries(<Page />, seed());
    const like = await screen.findByRole("button", { name: /^Like/ });
    fake.results.push(new Refusal("That post has been removed.", 404, "NOT_FOUND"), page({ posts: [] }));
    fireEvent.click(like);
    await waitFor(() => expect(screen.queryByText("Hello there.")).toBeNull());
  });

  it("deletes a reply only after the confirm says yes, and returns focus to the post", async () => {
    const replies = [
      { id: "r1", author: author("Claire"), body: "First reply", createdAt: new Date().toISOString(), canDelete: true },
      { id: "r2", author: author("Rosa"), body: "Second reply", createdAt: new Date().toISOString(), canDelete: false },
    ];
    renderWithQueries(<Page />, seed({ posts: [{ ...basePost, replies }] }));
    const remove = screen.getByRole("button", { name: "Delete reply from Claire" });
    confirmMock.mockReturnValueOnce(false);
    fireEvent.click(remove);
    await waitFor(() => expect(confirmMock).toHaveBeenCalledWith("Delete this reply?", "Delete reply", true));
    expect(fake.calls.filter(([name]) => name === "deleteReplyFn")).toEqual([]);
    expect(screen.getByText("First reply")).toBeTruthy();

    confirmMock.mockReturnValueOnce(true);
    fake.results = [[replies[1]]];
    fireEvent.click(remove);
    await waitFor(() => expect(fake.calls).toContainEqual(["deleteReplyFn", { id: "r1" }]));
    await waitFor(() => expect(screen.queryByText("First reply")).toBeNull());
    expect(screen.getByText("Second reply")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("article", { name: "Update from Rosa" }));
  });

  it("shows the older replies when Show earlier reply is pressed", async () => {
    const replies = [1, 2, 3].map((n) => ({
      id: `r${n}`, author: author(n === 1 ? "Claire" : `Friend ${n}`), body: `Reply number ${n}`, createdAt: new Date().toISOString(), canDelete: false,
    }));
    renderWithQueries(<Page />, seed({ posts: [{ ...basePost, replies }] }));
    expect(screen.getByText("Reply number 3")).toBeTruthy();
    expect(screen.getByText("Reply number 2")).toBeTruthy();
    expect(screen.queryByText("Reply number 1")).toBeNull();
    const more = screen.getByRole("button", { name: "Show 1 earlier reply" });
    more.focus();
    fireEvent.click(more);
    expect(await screen.findByText("Reply number 1")).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.textContent).toContain("Reply number 1"));
    expect(screen.queryByRole("button", { name: /Show .* earlier repl/ })).toBeNull();
  });

  it("loads older posts when Older posts is pressed, and appends them to the feed", async () => {
    const older = { ...basePost, id: "p0", body: "An older post from last week." };
    const second = page({ posts: [older], next: null });
    renderWithQueries(<Page />, seed({ next: "cursor-2" }));
    expect(screen.queryByText("An older post from last week.")).toBeNull();
    fake.results = [second];
    fireEvent.click(screen.getByRole("button", { name: /Older posts/ }));
    await waitFor(() => expect(fake.calls).toContainEqual(["feedFn", { filter: "all", cursor: "cursor-2" }]));
    expect(await screen.findByText("An older post from last week.")).toBeTruthy();
    expect(screen.getByText("Hello there.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Older posts/ })).toBeNull();
    expect(screen.getByText("You’re all caught up")).toBeTruthy();
  });
});
