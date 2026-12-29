// @vitest-environment jsdom
// /posts/<id>: a post its writer opened to anyone with the link, drawn for someone who is no member.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { headingSkips } from "@/test/headings";
import { rememberPinless, rememberPreview } from "@/app/site-preview";
import { rememberSiteUrl } from "@/app/site-url";
import type { PublicPost } from "@/features/feed/queries";

vi.mock("@/features/feed/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route } from "@/routes/posts_.$id";

const Page = Route.options.component as React.ComponentType;
const post = (over: Partial<PublicPost> = {}): PublicPost => ({
  id: "p1", kind: "gathering", body: "Bread night at a member’s place, see https://club.example/bread #bread", createdAt: "2026-12-20T15:00:00Z",
  photos: [{ url: "/media/feed/u1/p1-1.png", alt: "A loaf" }], author: { name: "Nia Holt" }, ...over,
});
const draw = (read: PublicPost | null | { failed: true }) => {
  vi.spyOn(Route, "useParams").mockReturnValue({ id: "p1" } as never);
  vi.spyOn(Route, "useLoaderData").mockReturnValue(read as never);
  return renderWithQueries(<Page />, [[["public-post", "p1"], read]]);
};
const head = (loaderData?: PublicPost) => (Route.options.head as (c: object) => { meta: Record<string, string>[] })({ loaderData, params: { id: "p1" } }).meta;

beforeEach(() => { rememberSiteUrl("https://club.example/"); rememberPreview(true); rememberPinless(true); });
afterEach(() => { cleanup(); rememberSiteUrl(undefined); rememberPreview(undefined); rememberPinless(undefined); vi.restoreAllMocks(); });

describe("/posts/<id>", () => {
  it("shows her words, name and photo, with nothing to press that is members' own", () => {
    const { container } = draw(post());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Shared by Nia Holt");
    expect(headingSkips(container)).toEqual([]);
    const card = screen.getByRole("article", { name: "Event from Nia Holt" });
    expect(within(card).getByRole("img", { name: "A loaf" })).toBeTruthy();
    expect(within(card).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["https://club.example/bread", "/media/feed/u1/p1-1.png"]); // the #tag is only a word
    expect(within(card).queryByRole("button")).toBeNull();
  });
  it("leads in through sign-in and Join, each link loading from the server past the PIN", () => {
    draw(post());
    expect(screen.getByRole("link", { name: "Open it in the newsfeed" }).getAttribute("href")).toBe("/auth?next=%2Ffeed%3Fpost%3Dp1");
    expect(within(screen.getByRole("main")).getByRole("link", { name: /^Apply to join/ }).getAttribute("href")).toBe("/join");
  });
  it("names its poll's choices without votes, and that it answers another post", () => {
    draw(post({ choices: ["Rye", "Wheat"], quotes: true, photos: [] }));
    expect(within(screen.getByRole("list", { name: "Poll" })).getAllByRole("listitem").map((l) => l.textContent)).toEqual(["Rye", "Wheat"]);
    expect(screen.getByText(/^It answers another post/)).toBeTruthy();
  });
  it("says the same of a post that is closed, gone or never was, with the way in", () => {
    draw(null);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("We couldn’t open that post.");
    expect(within(screen.getByRole("main")).getByRole("link", { name: /^Log in/ }).getAttribute("href")).toBe("/auth?next=%2Ffeed%3Fpost%3Dp1");
  });
  it("says it couldn't load, with Try again, when the read fails in the browser", () => {
    draw({ failed: true });
    expect(screen.getByRole("button", { name: /try again/i })).toBeTruthy();
    expect(head({ failed: true } as never)).toContainEqual({ name: "robots", content: "noindex" });
  });
  it("gives a link preview her name and words, and stays out of search", () => {
    const meta = head(post());
    expect(meta).toContainEqual({ property: "og:title", content: "Nia Holt on The Women’s Collective" });
    expect(meta).toContainEqual({ property: "og:description", content: "Bread night at a member’s place, see https://club.example/bread #bread" });
    expect(meta).toContainEqual({ property: "og:url", content: "https://club.example/posts/p1" });
    expect(meta).toContainEqual({ name: "robots", content: "noindex" });
    expect(head(post({ body: "" }))).toContainEqual({ name: "description", content: "A post from the newsfeed of The Women’s Collective." });
    expect(head()).toContainEqual({ name: "robots", content: "noindex" });
  });
});
