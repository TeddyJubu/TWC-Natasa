// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import { adminHome, adminHomeNew } from "@/showcase/admin-fixtures";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

vi.mock("@/features/admin/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Community } from "./Community";
import type { HomeCommunity } from "./home";

const show = (over: Partial<HomeCommunity> = {}, from = adminHome) => renderWithQueries(<Community />, [[["admin", "home"], { ...from, community: { ...from.community, ...over } }]]);
const href = (name: string | RegExp) => screen.getByRole("link", { name }).getAttribute("href");
/** A heading's own part. */
const under = (name: string) => screen.getByRole("heading", { level: 3, name }).parentElement!;

beforeEach(() => fake.reset());
afterEach(cleanup);

describe("this week's question", () => {
  it("is the question, how many have answered, and the way to it", () => {
    show();
    expect(screen.getByText("What’s the best thing you made this year?")).toBeTruthy();
    expect(screen.getByText("24 members have answered")).toBeTruthy();
    expect(href("Open the question")).toBe("/admin/question");
  });

  it("counts one, and nobody, in words", () => {
    const question = adminHome.community.question!;
    show({ question: { ...question, answers: 1 } });
    expect(screen.getByText("1 member has answered")).toBeTruthy();
    cleanup();
    show({ question: { ...question, answers: 0 } });
    expect(screen.getByText("Nobody has answered yet")).toBeTruthy();
  });

  it("says when none is set, and leads to where it is", () => {
    show({ question: null });
    expect(screen.getByText("No question is set for this week.")).toBeTruthy();
    expect(href("Set the question")).toBe("/admin/question");
  });
});

describe("the Monday Highlight", () => {
  it("names this week's pick, and asks for next week's while nobody is picked", () => {
    show();
    const picks = within(under("Monday Highlight"));
    expect(picks.getAllByRole("term").map((t) => t.textContent)).toEqual(["This week, Monday Dec 14", "Next week, Monday Dec 21"]);
    expect(picks.getByText("Marisol Vega")).toBeTruthy();
    expect(picks.getByText("Nobody picked yet")).toBeTruthy();
    expect(href("Pick someone for next Monday")).toBe("/admin/highlights");
  });

  it("offers to change a pick that is made", () => {
    show({ highlights: [{ week: "2026-12-14", name: null }, { week: "2026-12-21", name: "Ines Moreau" }] });
    expect(screen.getByText("Nobody was picked")).toBeTruthy();
    expect(screen.getByText("Ines Moreau")).toBeTruthy();
    expect(href("Change for next Monday")).toBe("/admin/highlights");
  });
});

describe("the last seven days", () => {
  it("are six figures, zeros and ones among them, and three lead to their pages", () => {
    show({ replies: 1, introductions: 0 });
    expect(within(under("In the last seven days")).getAllByRole("listitem").map((l) => l.textContent)).toEqual([
      "18 posts", "1 reply", "132 room messages", "9 guestbook notes", "0 introductions", "11 newsletter sign-ups",
    ]);
    expect([href("18 posts"), href("132 room messages"), href("11 newsletter sign-ups")]).toEqual(["/feed", "/rooms", "/admin/newsletter"]);
  });

  it("with nothing in them are a quiet week, not six zeros", () => {
    show({}, adminHomeNew);
    const week = within(under("In the last seven days"));
    expect(week.getByText("A quiet week.")).toBeTruthy();
    expect(week.queryByRole("listitem")).toBeNull();
    expect(week.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/feed", "/rooms", "/admin/newsletter"]);
  });
});

it("a read that fails says so, and never reads as a quiet week", async () => {
  fake.results = [new Error("offline"), new Error("offline")]; // the read and its one retry
  renderWithQueries(<Community />);
  expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
  expect(screen.getByText("We couldn’t load the community’s week right now.")).toBeTruthy();
  expect(screen.queryByText("A quiet week.")).toBeNull();
});
