// @vitest-environment jsdom
// /membership for someone signed in (the Claude export, owner's request 2026-12-18): a member or an admin sees it in the
// member frame, her own plan marked as hers and a bigger one leading to where she can really get it; a visitor and
// someone not yet approved keep the site header; the server's HTML is the visitor's for everyone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { installDomStubs, renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";


vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/billing/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/notifications/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route } from "@/routes/membership";
import { loadMemberFrame, memberFrame, readyMemberFrame } from "@/features/membership/member-page";
import { fake } from "@/test/fake-fns";

const Page = Route.options.component as React.ComponentType;
const ME = { id: "u1", name: "Rosa Diaz", email: "rosa@x.test" };
type Tier = "guest" | "member" | "business" | "nonprofit";
type Seed = [unknown[], unknown][];
const billing = (over: object = {}) => ({ enabled: false, status: "none", upgrade: null, choices: [], payLink: null, ...over });
const seed = (tier: Tier, { admin = false, approved = true, bill = billing() as object | null }: { admin?: boolean; approved?: boolean; bill?: object | null } = {}): Seed => [
  [["viewer"], { signedIn: true, member: approved, admin, declined: false, ...((tier === "business" || tier === "nonprofit") && approved && { business: true }) }],
  [["session"], ME],
  [["profile", "u1"], { profile: { full_name: "Rosa Diaz", status: approved ? "approved" : "pending", catalogue_number: approved ? 27 : null, tier }, hasApplication: true }],
  ...(bill ? [[["billing", "u1"], bill] as [unknown[], unknown]] : []),
];
const card = (name: string) => within(screen.getByRole("heading", { name, level: 2 }).closest<HTMLElement>(".twc-arch")!);
const badge = () => [...document.querySelectorAll(".twc-arch__badge")].map((b) => [b.textContent, b.closest(".twc-arch")!.querySelector("h2")!.textContent]);
const foot = (name: string) => {
  const a = document.querySelector(`.twc-arch--${name.toLowerCase()} .twc-arch__body > a`);
  return a && [a.textContent, a.getAttribute("href")];
};

beforeEach(async () => { await loadMemberFrame(); });
afterEach(() => { cleanup(); fake.reset(); });

describe("in the member frame", () => {
  it("is one page in one frame: the members' nav with Upgrade marked, her name, one main, one footer, one Star dictionary", () => {
    renderWithQueries(<Page />, seed("member"));
    const nav = screen.getByRole("navigation", { name: "Members" });
    expect(within(nav).getByRole("link", { name: "Upgrade" }).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    expect(screen.getByRole("button", { name: "Rosa Diaz, Member, account menu" })).toBeTruthy();
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(screen.getAllByRole("contentinfo")).toHaveLength(1);
    expect(screen.getAllByRole("heading", { name: "Our star dictionary" })).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expectNoSkippedHeadings();
  });

  it("Member: hers is marked, nothing offers to join again, and Business leads to us while it can't be bought online", () => {
    renderWithQueries(<Page />, seed("member"));
    expect(badge()).toEqual([["Your plan", "Member"], ["Most promotion", "Business"]]);
    expect(foot("Guest")).toEqual(["Get the free newsletter", "#letter"]);
    expect(foot("Member")).toEqual(["Manage your membership", "/account#membership"]);
    expect(foot("Business")).toEqual(["Upgrade to Business", "/contact"]);
    const up = card("Business").getByRole("link", { name: "Upgrade to Business" });
    expect(document.getElementById(up.getAttribute("aria-describedby")!)!.textContent).toBe("You can’t switch online yet. Write to us and we’ll help you move.");
    expect(document.querySelector("main a[href^='/join']")).toBeNull();
  });

  it("Member with a subscription, once payments are open: Business is moved to on her billing page", () => {
    renderWithQueries(<Page />, seed("member", { bill: billing({ enabled: true, status: "active", upgrade: { price: "$145 a year" } }) }));
    expect(foot("Member")).toEqual(["Manage your membership", "/account/billing"]);
    expect(foot("Business")).toEqual(["Upgrade to Business", "/account/billing"]);
    expect(screen.getByText("You see the price and confirm it on your billing page.")).toBeTruthy();
  });

  it("payments open but no subscription to move: still us, never a page with no button on it", () => {
    renderWithQueries(<Page />, seed("member", { bill: billing({ enabled: true }) }));
    expect(foot("Business")).toEqual(["Upgrade to Business", "/contact"]);
  });

  it("payments open and no subscription yet: a plan she can choose or finish on her billing page leads there", () => {
    const choice = (plan: string) => ({ plan, price: "$1 a year" });
    renderWithQueries(<Page />, seed("member", { bill: billing({ enabled: true, choices: [choice("member"), choice("business")] }) }));
    expect(foot("Business")).toEqual(["Upgrade to Business", "/account/billing"]);
    cleanup();
    // She applied for Business and hasn't saved her card: that page has "Finish your payment details" for it.
    renderWithQueries(<Page />, seed("member", { bill: billing({ enabled: true, choices: [choice("member")], payLink: "/join/pay?t=x" }) }));
    expect(foot("Business")).toEqual(["Upgrade to Business", "/account/billing"]);
    cleanup();
    renderWithQueries(<Page />, seed("guest", { bill: billing({ enabled: true, choices: [choice("member")] }) }));
    expect(foot("Member")).toEqual(["Become a Member", "/account/billing"]);
    expect(foot("Business")).toEqual(["Upgrade to Business", "/contact"]);
  });

  it("says nothing about how until her billing answer is in, and a failed one means writing to us", async () => {
    let answer!: (v: unknown) => void;
    fake.results = [new Promise((r) => { answer = r; })];
    renderWithQueries(<Page />, [...seed("member", { bill: null }), [["notifications"], { items: [], unread: 0 }]]);
    const how = document.querySelector(".twc-arch--business .twc-arch__how")!;
    expect(how.textContent).toBe("");
    answer(Object.assign(new Error("no"), { status: 403 }));
    await waitFor(() => expect(how.textContent).toMatch(/Write to us/));
  });

  it.each([["business"], ["nonprofit"]] as const)("%s: Business is hers, Member is included, and the nav says Membership", (tier) => {
    renderWithQueries(<Page />, seed(tier));
    expect(badge()).toEqual([["Your plan", "Business"]]);
    expect(foot("Business")).toEqual(["Manage your membership", "/account#membership"]);
    expect(foot("Member")).toBeNull();
    expect(card("Member").getByText("Included in your plan")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Membership", current: "page" })).toBeTruthy();
  });

  it("the guest tier: Guest is hers, and both others lead to us", () => {
    renderWithQueries(<Page />, seed("guest").map(([key, data]) => [key, key[0] === "viewer" ? { ...(data as object), locked: { directory: { title: "t", text: "x" } } } : data] as [unknown[], unknown]));
    expect(screen.getByRole("button", { name: "Rosa Diaz, Guest, account menu" })).toBeTruthy();
    expect(badge()).toEqual([["Your plan", "Guest"], ["Most promotion", "Business"]]);
    expect(foot("Member")).toEqual(["Become a Member", "/contact"]);
    expect(foot("Business")).toEqual(["Upgrade to Business", "/contact"]);
  });

  it("an admin who is a member too: her plan leads to her Membership card, as a member's does, and to billing once payments open", () => {
    renderWithQueries(<Page />, seed("business", { admin: true }));
    expect(badge()).toEqual([["Your plan", "Business"]]);
    expect(foot("Business")).toEqual(["Manage your membership", "/account#membership"]);
    cleanup();
    renderWithQueries(<Page />, seed("business", { admin: true, bill: billing({ enabled: true }) }));
    expect(foot("Business")).toEqual(["Manage your membership", "/account/billing"]);
  });

  it("an admin with no member's profile has the frame and no plan of her own", () => {
    renderWithQueries(<Page />, seed("member", { admin: true, approved: false }));
    expect(screen.getByRole("button", { name: "Rosa Diaz, Admin, account menu" })).toBeTruthy();
    expect(badge()).toEqual([["Most promotion", "Business"]]);
    expect([foot("Guest"), foot("Member"), foot("Business")]).toEqual([["Get the free newsletter", "#letter"], null, null]);
    expect(document.querySelector("main a[href^='/join']")).toBeNull();
  });

  it("an admin on the Member tier has a member's three buttons (owner's request, 2026-12-24)", () => {
    renderWithQueries(<Page />, seed("member", { admin: true }));
    expect(badge()).toEqual([["Your plan", "Member"], ["Most promotion", "Business"]]);
    expect(foot("Member")).toEqual(["Manage your membership", "/account#membership"]);
    expect(foot("Guest")).toEqual(["Get the free newsletter", "#letter"]);
    expect(foot("Business")).toEqual(["Upgrade to Business", "/contact"]);
    expect(screen.getByRole("link", { name: "Membership", current: "page" })).toBeTruthy();
  });
});

describe("outside it", () => {
  it.each([
    ["a visitor", [[["viewer"], { signedIn: false, member: false, admin: false, declined: false }]] as Seed],
    ["someone not yet approved", seed("member", { approved: false })],
  ])("%s has the site header and the usual buttons", (_who, seeded) => {
    renderWithQueries(<Page />, seeded);
    expect(screen.getByRole("navigation", { name: "Main" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Members" })).toBeNull();
    expect(screen.getAllByRole("contentinfo")).toHaveLength(1);
    expect(screen.getAllByRole("heading", { name: "Our star dictionary" })).toHaveLength(1);
    expect([foot("Guest"), foot("Member"), foot("Business")]).toEqual([["Get the free newsletter", "#letter"], ["Become a Member", "/join?plan=member"], ["Go Business", "/join?plan=business"]]);
    expect(badge()).toEqual([["Most promotion", "Business"]]);
  });

  it("a member whose profile can't be read keeps the public page: never a frame that says she has no plan", async () => {
    fake.results = [new Error("down"), new Error("down")];
    renderWithQueries(<Page />, seed("member").filter(([key]) => key[0] !== "profile"));
    await waitFor(() => expect(fake.calls.filter(([name]) => name === "ownProfileFn")).toHaveLength(2), { timeout: 5000 });
    await waitFor(() => expect(fake.results).toEqual([]));
    expect(screen.getByRole("navigation", { name: "Main" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Members" })).toBeNull();
  });

  it("the server's HTML is the same for everyone, even with who is looking in its cache", () => {
    installDomStubs();
    const html = (seeded: Seed) => {
      const client = new QueryClient();
      for (const [key, data] of seeded) client.setQueryData(key, data);
      return renderToString(<QueryClientProvider client={client}><Page /></QueryClientProvider>);
    };
    const hers = html(seed("business"));
    expect(hers).toBe(html([]));
    expect(hers).not.toMatch(/Rosa|Your plan|air-top/);
  });
});

describe("coming from another member page", () => {
  it("the loader has the frame and her header ready, so the first draw is hers; it asks nothing for a visitor", async () => {
    const visitor = new QueryClient();
    await readyMemberFrame(visitor);
    visitor.setQueryData(["viewer"], { signedIn: true, member: false, admin: false, declined: false });
    await readyMemberFrame(visitor);
    expect(fake.calls).toEqual([]);

    const hers = new QueryClient();
    hers.setQueryData(["viewer"], { signedIn: true, member: true, admin: false, declined: false });
    fake.results = [ME, { profile: { full_name: "Rosa Diaz" } }];
    await readyMemberFrame(hers);
    expect(fake.calls).toEqual([["sessionFn"], ["ownProfileFn"]]);
    expect(memberFrame()).toBeTruthy();
    expect(hers.getQueryData(["profile", "u1"])).toBeTruthy();
  });

  it("a read that fails never keeps the page from opening", async () => {
    const client = new QueryClient();
    client.setQueryData(["viewer"], { signedIn: true, member: true, admin: false, declined: false });
    fake.results = [new Error("down")];
    await expect(readyMemberFrame(client)).resolves.toBeUndefined();
  });
});
