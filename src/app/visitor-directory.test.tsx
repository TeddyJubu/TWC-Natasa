// @vitest-environment jsdom
// The visitor's directory (owner's request, 2026-12-19; DESIGN.md "Member directory"): the roster's people and nothing
// else, every way on leading to sign-in or to /join, and a page of its own when there is nobody a visitor may see.
// Which page /directory is, from the session, is src/app/router/directory-session.test.tsx.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { chooseValue, paragraph, renderWithQueries, selectOptions } from "@/test/dom";

vi.mock("@/features/roster/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/lexicon/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { rememberPreview } from "@/app/site-preview";
import { VisitorDirectory } from "@/features/directory/VisitorDirectory";
import { Refusal } from "@/app/refusal";
import { fake } from "@/test/fake-fns";

afterEach(() => { cleanup(); fake.reset(); rememberPreview(undefined); });

// Every name here is invented; the repository is public, so no real member ever appears in a test.
const FOUNDER = { name: "Fay Founder", hood: "", constellation: "NB", photo: "", role: "Founder", founder: true };
const ROSTER = {
  leads: {},
  members: [
    FOUNDER,
    { name: "Cleo Sample", hood: "Williamsburg", constellation: "NB", photo: "/media/roster/cleo.webp", role: "Potter", business: "Kiln", line: "Hand-thrown tableware.", industry: "Makers & retail" },
    { name: "Ann Example", hood: "Astoria", constellation: "WQ", photo: "/media/roster/ann.webp", role: "Bookkeeper", industry: "Finance & legal", founding: true },
  ],
};
const VISITOR: [unknown[], unknown] = [["viewer"], { signedIn: false, member: false, admin: false }];
const LOG_IN = "/auth?next=%2Fdirectory";
const show = (roster?: unknown) => renderWithQueries(<VisitorDirectory />, roster ? [VISITOR, [["roster"], roster]] : [VISITOR]);
const main = () => screen.getByRole("main");
const cards = () => within(screen.getByRole("list", { name: "Members" })).getAllByRole("article");
const names = () => cards().map((c) => c.getAttribute("aria-label"));
const map = () => screen.getByRole("img", { name: /Planning-style map/ });
const shutPanel = () => screen.queryByRole("heading", { level: 2, name: "The directory is for members" });
/** The links in the page's own content, the header and footer apart. */
const links = () => [...main().querySelectorAll("a")].map((a) => a.getAttribute("href"));

describe("the visitor's directory", () => {
  it("draws the head, the people, the way in, the invite and the Star dictionary, in the export's order", () => {
    show(ROSTER);
    expect([...main().children].map((el) => el.className)).toEqual(["twc-phd", "twc-sec twc-sec--tight", "twc-invite", "twc-dict"]);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Women-owned, nearby"]);
    expect(main().querySelector(".twc-phd")!.textContent).toBe("Directory & mapWomen-owned, nearbyFind a bookkeeper in Astoria or a ceramicist in Greenpoint.Contact details are for members");
    // Nothing sorts the roster by membership, so the export's "Business members are listed first" would be untrue.
    expect(main().textContent).not.toMatch(/listed first|pinned at their address/);
    expect(screen.getAllByRole("link", { name: "Log in to access the full directory" }).map((a) => a.getAttribute("href"))).toEqual([LOG_IN]);
    const invite = screen.getByRole("region", { name: "Want to be listed in the Collective Directory?" });
    expect(within(invite).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Apply for membership", "/join"]]);
  });

  it("shows each person's roster facts and Log in for more: no profile, dialog or member page", () => {
    show(ROSTER);
    expect(cards().map((c) => c.textContent)).toEqual([
      "FFFounderFay FounderFounderNorth BrooklynLog in for more about Fay Founder",
      "Cleo SamplePotterKilnWilliamsburg · North BrooklynHand-thrown tableware.Log in for more about Cleo Sample",
      "Founding memberAnn ExampleBookkeeperAstoria · Western QueensLog in for more about Ann Example",
    ]);
    expect(cards().map((c) => c.querySelector("img")?.getAttribute("src"))).toEqual([undefined, "/media/roster/cleo.webp", "/media/roster/ann.webp"]);
    for (const card of cards()) {
      expect(within(card).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([LOG_IN]);
      expect(within(card).queryByRole("button")).toBeNull();
    }
    expect(links().filter((href) => href?.startsWith("/members"))).toEqual([]);
    expect(screen.queryByText(/View profile/)).toBeNull();
    // The closing card leads to joining.
    expect(within(screen.getByRole("list", { name: "Members" })).getByRole("link", { name: "Join the Collective" }).getAttribute("href")).toBe("/join");
  });

  it("never links a member's page, even when the roster carries its address", () => {
    show({ ...ROSTER, members: [{ ...ROSTER.members[1], profile: "cleo-sample-12" }] });
    expect(main().innerHTML).not.toContain("cleo-sample-12");
  });

  it("filters by search, constellation and industry, and says when no one matches", () => {
    show(ROSTER);
    const search = screen.getByRole("searchbox", { name: /^Search the directory/ });
    const where = screen.getByRole("combobox", { name: "Neighborhood" });
    expect(screen.queryByRole("combobox", { name: "Constellation" })).toBeNull(); // the export's one select
    expect(selectOptions(where).map((o) => o.textContent)).toEqual(["All five constellations", "North Brooklyn", "Western Queens", "Brownstone Brooklyn", "Uptown Manhattan", "Downtown Manhattan"]);
    chooseValue(where, "wq");
    expect(names()).toEqual(["Ann Example"]);
    expect(screen.getByText("1 of 3 members match")).toBeTruthy();
    chooseValue(where, "all");
    fireEvent.click(screen.getByRole("button", { name: "Makers & retail" }));
    expect(names()).toEqual(["Cleo Sample"]);
    fireEvent.change(search, { target: { value: "bookkeeper" } });
    expect(screen.getByText("No members match yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show everyone" }));
    expect(names()).toHaveLength(3);
  });

  it("marks members on the map at their neighborhood; a star chooses her constellation and opens nothing", () => {
    show(ROSTER);
    expect([...map().querySelectorAll(".mk title")].map((t) => t.textContent)).toEqual(["Cleo Sample · Potter, Kiln (Williamsburg)", "Ann Example · Bookkeeper (Astoria)"]);
    expect(main().querySelector(".dmap-lgd")!.textContent).toBe("LegendMemberConstellation hub");
    expect(screen.getByText(paragraph("Tap a constellation to filter the directory; the menu does the same from the keyboard. Members show at their neighborhood only, never an address."))).toBeTruthy();
    fireEvent.click(map().querySelectorAll(".mk")[1]!);
    expect(names()).toEqual(["Ann Example"]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("with nobody a visitor may see", () => {
  it.each([["nobody", []], ["the founder alone", [FOUNDER]]])("(%s) says the directory is for members, with both ways in and no empty grid, count or map", (_, members) => {
    show({ leads: {}, members });
    expect(shutPanel()).toBeTruthy();
    expect(links()).toEqual([LOG_IN, "/join"]);
    expect(main().querySelector(".twc-lede")!.textContent).toBe("The women of the Collective, across Brooklyn, Queens and Manhattan.");
    expect(screen.queryByRole("list", { name: "Members" })).toBeNull();
    expect(screen.queryByRole("img", { name: /Planning-style map/ })).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(main().textContent).not.toMatch(/\b0\b|No members|Fay Founder/);
    expect(main().lastElementChild!.className).toBe("twc-dict");
  });

  it("opens as it stays once the PIN is lifted: the same page while the roster is still being read", () => {
    rememberPreview(false);
    fake.results.push(new Promise(() => {}));
    show();
    expect(shutPanel()).toBeTruthy();
    expect(main().querySelector(".dir-skel")).toBeNull();
  });
});

describe("while the roster is read, and when it can't be", () => {
  it("waits with the bar, the grid's place and the map where they will be", () => {
    fake.results.push(new Promise(() => {}));
    show();
    expect(main().querySelector(".dir-skel")).toBeTruthy();
    expect(map().querySelectorAll(".mk")).toHaveLength(0);
    expect(screen.queryByText(/0 members|No members/)).toBeNull();
    expect(shutPanel()).toBeNull();
  });

  it("keeps what she typed and chose before the members arrived, in the same box", async () => {
    let answer!: (roster: typeof ROSTER) => void;
    fake.results.push(new Promise((resolve) => { answer = resolve as typeof answer; }));
    show();
    const search = screen.getByRole<HTMLInputElement>("searchbox", { name: /^Search the directory/ });
    search.focus();
    fireEvent.change(search, { target: { value: "bookkeeper" } });
    chooseValue(screen.getByRole("combobox", { name: "Neighborhood" }), "wq");
    search.focus();
    answer(ROSTER);
    await screen.findAllByRole("article");
    expect(names()).toEqual(["Ann Example"]);
    expect(search.isConnected && search.value).toBe("bookkeeper");
    expect(document.activeElement).toBe(search);
  });

  it("says so with Try again, which asks again; the rest of the page stays", async () => {
    fake.results.push(new Refusal("Not now", 403, "FORBIDDEN"), ROSTER);
    show();
    const again = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByRole("alert").textContent).toContain("the directory");
    expect(shutPanel()).toBeNull();
    expect(screen.queryByRole("list", { name: "Members" })).toBeNull();
    expect(screen.getByRole("link", { name: "Apply for membership" })).toBeTruthy();
    fireEvent.click(again);
    expect((await screen.findAllByRole("article")).length).toBe(3);
    expect(fake.calls.filter(([name]) => name === "rosterFn")).toHaveLength(2);
  });
});
