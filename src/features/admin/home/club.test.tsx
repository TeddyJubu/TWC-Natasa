// @vitest-environment jsdom
// The club on /admin: its figures as words, the chart read month by month, and the states it can be in.
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithQueries } from "@/test/dom";
import { adminHome, adminHomeNew } from "@/showcase/admin-fixtures";
import { adminHomeQuery } from "../queries";
import { Club } from "./Club";
import type { AdminHome } from "./home";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
afterEach(cleanup);

/** A mouse over the chart: jsdom's own pointer events carry no place. */
const mouse = (type: string, clientX = 0) => fireEvent(chart(), Object.assign(new MouseEvent(type, { bubbles: true, clientX }), { pointerType: "mouse" }));

const club = (data: AdminHome) => { renderWithQueries(<Club />, [[adminHomeQuery.queryKey, data]]); return screen.getByRole("region", { name: "The club" }); };
const withMembers = (over: Partial<AdminHome["members"]>): AdminHome => ({ ...adminHome, members: { ...adminHome.members, ...over } });
const part = (title: string) => screen.getByRole("heading", { level: 3, name: title }).parentElement!;
const chart = () => screen.getByRole("slider", { name: "Read a month" });
const text = (el: Element | null) => el!.textContent!.replace(/\s+/g, " ");
const value = () => chart().getAttribute("aria-valuetext");

describe("the club's growth", () => {
  it("says how many members there are, who joined lately, and whom the chart leaves out", () => {
    const el = club(adminHome);
    expect(text(el.querySelector(".ahc-today"))).toContain("148members 12 joined in the last 30 days");
    expect(screen.getByText(/counts today’s members by the date each one joined, so people who have left are not in it/)).toBeTruthy();
  });

  it("is read month by month with the keys, in words, and stops at either end", () => {
    club(adminHome);
    expect(value()).toBe("December 2026, so far: 148 members, 10 joined");
    fireEvent.keyDown(chart(), { key: "ArrowRight" });
    expect(value()).toBe("December 2026, so far: 148 members, 10 joined");
    fireEvent.keyDown(chart(), { key: "ArrowLeft" });
    expect(value()).toBe("November 2026: 138 members, 14 joined");
    expect(screen.getByText("138 members, 14 joined")).toBeTruthy();
    fireEvent.keyDown(chart(), { key: "Home" });
    fireEvent.keyDown(chart(), { key: "ArrowLeft" });
    expect(value()).toBe("January 2026: 62 members, 4 joined");
    expect(chart().getAttribute("aria-valuenow")).toBe("1");
    fireEvent.keyDown(chart(), { key: "End" });
    expect(chart().getAttribute("aria-valuenow")).toBe("12");
  });

  it("is read by pointer, and goes back to this month when the mouse leaves", () => {
    club(adminHome);
    const plot = chart().querySelector(".ahc-plot")!;
    plot.getBoundingClientRect = () => ({ left: 100, width: 600 }) as DOMRect;
    mouse("pointermove", 130);
    expect(value()).toMatch(/^January 2026/);
    mouse("pointerdown", 430);
    expect(value()).toMatch(/^July 2026/);
    mouse("pointerout");
    expect(value()).toMatch(/^December 2026/);
  });

  it("steps with the two arrows too, and says the month aloud", () => {
    club(adminHome);
    expect(screen.getByRole("button", { name: "The month after" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "The month before" }));
    expect(text(document.querySelector("[aria-live=polite]"))).toContain("November 2026: 138 members, 14 joined");
  });

  it("gives a screen reader every month in a table", () => {
    club(adminHome);
    const rows = within(screen.getByRole("table", { name: /Members by month/ })).getAllByRole("row");
    expect(rows).toHaveLength(13);
    expect(text(rows[9])).toContain("September 202611314");
  });

  it("holds with one member after eleven empty months", () => {
    const el = club(adminHomeNew);
    expect(text(el.querySelector(".ahc-today"))).toContain("1member 1 joined in the last 30 days");
    expect(value()).toBe("December 2026, so far: 1 member, 1 joined");
    fireEvent.keyDown(chart(), { key: "ArrowLeft" });
    expect(value()).toBe("November 2026: 0 members, nobody joined");
  });

  it("says so when nobody is a member yet, instead of an empty chart", () => {
    club(withMembers({ approved: 0, joined30: 0, growth: adminHome.members.growth.map(({ month }) => ({ month, joined: 0, total: 0 })) }));
    expect(screen.getByText("The chart starts with the first member.")).toBeTruthy();
    expect(screen.queryByRole("slider")).toBeNull();
  });
});

describe("where the club's members are, and what they hold", () => {
  it("lists the five constellations in the site's order, then elsewhere, each leading to All members", () => {
    club(adminHome);
    const links = within(part("Where members are")).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(["North Brooklyn58 members", "Western Queens34 members", "Brownstone Brooklyn27 members", "Uptown Manhattan8 members", "Downtown Manhattan16 members", "Elsewhere5 members"]);
    for (const link of links) expect(link.getAttribute("href")).toBe("/admin/members");
  });

  it("draws every constellation on one scale, and nothing for an empty one", () => {
    club(withMembers({ constellations: [{ id: "nb", members: 40 }, { id: "wq", members: 10 }, { id: "sb", members: 0 }, { id: "uptown", members: 0 }, { id: "downtown", members: 0 }], elsewhere: 20 }));
    expect([...part("Where members are").querySelectorAll("li")].map((li) => li.querySelector("rect")?.getAttribute("width") ?? null)).toEqual(["100%", "25%", null, null, null, "50%"]);
  });

  it("gives each plan its number and its share of one bar", () => {
    club(withMembers({ tiers: { guest: 10, member: 25, business: 15, nonprofit: 0 } }));
    const plans = part("Plans");
    expect(within(plans).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Guest10", "Member25", "Business15", "Nonprofit0"]);
    expect([...plans.querySelectorAll(".ahc-whole rect")].map((r) => [r.getAttribute("x"), r.getAttribute("width")])).toEqual([["0%", "20%"], ["20%", "50%"], ["70%", "30%"]]);
  });

  it("fills a mark for every founding seat taken, and says when a cohort is full", () => {
    club(withMembers({ founding: { nb50: 41, wq12: 12 } }));
    const founding = part("Founding seats");
    expect(text(founding)).toContain("North Brooklyn’s founding 50 41 of 50");
    expect(text(founding)).toContain("Western Queens’ first 12 Full, 12 of 12");
    expect([...founding.querySelectorAll(".ahc-seats")].map((s) => [s.children.length, s.querySelectorAll("[data-taken]").length])).toEqual([[50, 41], [12, 12]]);
  });
});

describe("the club's payments", () => {
  const value = (label: string) => within(part("Payments")).getByText(label).closest("li")!.querySelector("b")!;

  it("are four figures, the failed ones in wine only when there are any", () => {
    club(adminHome);
    expect(text(value("Running subscriptions"))).toContain("96");
    expect(text(value("Received in the last 30 days"))).toContain("$2,145");
    expect(text(value("Renewals in the next 30 days"))).toContain("7");
    expect([...value("Failed and being tried again").classList]).toContain("ah-line__value--warn");
    cleanup();
    club({ ...adminHome, payments: { on: true, live: 1, received30Cents: 2950, renewals30: 0, pastDue: 0 } });
    expect(text(value("Received in the last 30 days"))).toContain("$29.50");
    expect([...value("Failed and being tried again").classList]).not.toContain("ah-line__value--warn");
  });

  it("are one sentence while they are off", () => {
    club(adminHomeNew);
    expect(text(part("Payments"))).toContain("Membership payments are not switched on yet.");
    expect(within(part("Payments")).queryByRole("list")).toBeNull();
  });
});

describe("the old site's list", () => {
  it("is one line to All members, and gone when everyone has signed up", () => {
    club(adminHome);
    expect(screen.getByRole("link", { name: "23 people on file from the old site have not signed up yet" }).getAttribute("href")).toBe("/admin/members");
    cleanup();
    club(adminHomeNew);
    expect(screen.queryByText(/on file from the old site/)).toBeNull();
  });
});
