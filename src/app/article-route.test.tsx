// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { rememberSiteUrl } from "@/app/site-url";

vi.mock("@/features/articles/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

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

beforeEach(() => rememberSiteUrl("https://club.example/"));
afterEach(() => { cleanup(); rememberSiteUrl(undefined); vi.restoreAllMocks(); });

describe("/articles/<slug>: Share", () => {
  it("is on a published article, for its own address and in the site's neutral words", async () => {
    draw({ article: article() });
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    const menu = await screen.findByRole("dialog", { name: "Share", hidden: true });
    const linkedin = within(menu).getByRole("link", { name: /^LinkedIn/, hidden: true });
    expect(decodeURIComponent(linkedin.getAttribute("href")!)).toBe("https://www.linkedin.com/sharing/share-offsite/?url=https://club.example/articles/a-winter-list");
    const email = decodeURIComponent(within(menu).getByRole("link", { name: /^Email/, hidden: true }).getAttribute("href")!);
    expect(email).toContain("An article from The Women’s Collective");
    // Only the address itself carries the article's slug; the words around it say nothing of it.
    expect(email.replace("https://club.example/articles/a-winter-list", "")).not.toMatch(/winter|Soup|Cara|Lind/i);
    expect(menu.textContent).toContain("Members can read it. Anyone else may be asked to sign in.");
  });

  it("is not on a draft, nor on a note that asks a visitor to sign in", () => {
    draw({ article: article({ status: "draft", publishedAt: null, mine: true }) });
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    cleanup();
    draw({ signIn: true });
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    // A visitor's way back: sign-in brings her to this very article.
    expect(within(screen.getByRole("main")).getByRole("link", { name: "Log in" }).getAttribute("href")).toBe("/auth?next=%2Farticles%2Fa-winter-list");
  });
});
