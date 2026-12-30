// @vitest-environment jsdom
// /articles/<slug>: the author's Edit link and an admin's Remove article (confirmed) and Lift her monthly limit.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";
import { rememberSiteUrl } from "@/app/site-url";

vi.mock("@/features/articles/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<object>()),
  ...(await import("@/test/dom")).routerStubs,
  useNavigate: () => navigate,
}));
const confirm = vi.hoisted(() => vi.fn<(message: string, label: string, danger?: boolean) => Promise<boolean>>());
vi.mock("@/app/layout/confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/layout/confirm")>()),
  askConfirm: confirm,
}));

import { Route } from "@/routes/articles_.$slug";
import type { ArticleRead, ArticleView } from "@/features/articles/format";

const Page = Route.options.component as React.ComponentType;
const article = (over: Partial<ArticleView> = {}): ArticleView => ({
  id: "a1", slug: "a-winter-list", title: "A winter list", excerpt: "Five things.", publishedAt: "2026-12-01T15:00:00Z", status: "published", audience: "members",
  body: "Soup first.", author: { name: "Cara Lind" }, mine: false, admin: false, indexable: false, ...over,
});
const draw = (read: ArticleRead) => {
  vi.spyOn(Route, "useParams").mockReturnValue({ slug: "a-winter-list" } as never);
  vi.spyOn(Route, "useLoaderData").mockReturnValue(read as never);
  return renderWithQueries(<Page />, [[["articles", "one", "a-winter-list"], read]]);
};

beforeEach(() => {
  rememberSiteUrl("https://club.example/");
  confirm.mockReset();
  confirm.mockResolvedValue(true);
  navigate.mockReset();
  fake.reset();
});
afterEach(() => {
  cleanup();
  rememberSiteUrl(undefined);
  vi.restoreAllMocks();
  fake.reset();
});

describe("/articles/<slug> owner and admin controls", () => {
  it("offers Edit on her own article, linking to the editor for that article", () => {
    draw({ article: article({ mine: true, admin: true, authorId: "u1" }) });
    const edit = screen.getByRole("link", { name: "Edit" });
    expect(edit.getAttribute("href")).toBe("/my-articles?edit=a1");
    // Remove and Lift are for another member's article, never her own.
    expect(screen.queryByRole("button", { name: "Remove article" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Lift her monthly limit" })).toBeNull();
  });

  it("asks before removing an article, then removes it and goes to the feed; Cancel removes nothing", async () => {
    const read: ArticleRead = { article: article({ admin: true, authorId: "u1" }) };
    draw(read);
    const remove = screen.getByRole("button", { name: "Remove article" });
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(remove);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenLastCalledWith("Remove this article for good? Its feed post goes with it. This is logged.", "Remove article", true);
    expect(fake.calls.some((c) => c[0] === "removeArticleFn")).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    fake.results = [null, read];
    fireEvent.click(remove);
    await waitFor(() => expect(fake.calls).toContainEqual(["removeArticleFn", { id: "a1" }]));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/feed" }));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("lifts her monthly article limit from the article page and shows it is done", async () => {
    draw({ article: article({ admin: true, authorId: "u1" }) });
    const lift = screen.getByRole("button", { name: "Lift her monthly limit" });
    fake.results = [null];
    fireEvent.click(lift);
    await waitFor(() => expect(fake.calls).toContainEqual(["liftArticleLimitFn", { memberId: "u1" }]));
    const done = await screen.findByRole("button", { name: "Her limit is lifted this month" });
    expect((done as HTMLButtonElement).disabled).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });
});
