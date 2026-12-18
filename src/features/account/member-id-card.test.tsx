// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemberIdCard, type IdFacts } from "./MemberIdCard";

afterEach(cleanup);

const waiting: IdFacts = {
  name: "Elena Marsh", profession: "Architect & Interior Designer", neighborhood: "Greenpoint",
  status: "pending", applied: true, catalogueNumber: null, memberSince: null, appliedAt: "2026-12-16T15:04:00.000Z",
};
const facts = () => screen.getByRole("article");
const value = (label: string) => within(facts()).queryByText(label, { selector: "dt" })?.nextElementSibling?.textContent;

describe("MemberIdCard", () => {
  it("is her application while she waits: its date and Under review, no number", () => {
    render(<MemberIdCard facts={waiting} />);
    expect(screen.getByRole("article", { name: "Your membership application" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "North Brooklyn Women’s Collective" })).toBeTruthy();
    expect(screen.getByText("Membership application")).toBeTruthy();
    expect(value("Name")).toBe("Elena Marsh");
    expect(value("Profession")).toBe("Architect & Interior Designer");
    expect(value("Neighborhood")).toBe("Greenpoint");
    expect(value("Constellation")).toBe("North Brooklyn");
    expect(value("Application date")).toBe("Dec 16, 2026");
    expect(value("Member no.")).toBeUndefined();
    expect(screen.getByText("Under review")).toBeTruthy();
    expect(screen.getByText("Your place in the constellation")).toBeTruthy();
  });

  it("is her membership card once she is welcomed in: her number and the day she joined", () => {
    render(<MemberIdCard facts={{ ...waiting, status: "approved", catalogueNumber: 12, memberSince: "2026-12-17T14:00:00.000Z" }} />);
    expect(screen.getByRole("article", { name: "Your membership card" })).toBeTruthy();
    expect(screen.getByText("Membership card")).toBeTruthy();
    expect(value("Member no.")).toBe("NB-000012");
    expect(value("Member since")).toBe("Dec 17, 2026");
    expect(value("Application date")).toBeUndefined();
    expect(screen.getByText("Member")).toBeTruthy();
  });

  it("drops every fact she hasn't set, and the constellation with her neighborhood", () => {
    render(<MemberIdCard facts={{ name: "June Park", profession: "", neighborhood: "", status: "pending", applied: false, catalogueNumber: null, memberSince: null }} />);
    expect(value("Name")).toBe("June Park");
    for (const label of ["Profession", "Neighborhood", "Constellation", "Application date", "Member no."]) expect(value(label)).toBeUndefined();
    expect(screen.getByRole("heading", { name: "The Women’s Collective" })).toBeTruthy();
    expect(screen.queryByText("Your place in the constellation")).toBeNull();
    expect(screen.getByText("Not yet applied")).toBeTruthy();
    expect(facts().querySelector("svg.mid-map")).toBeNull();
  });

  it("draws no map for a neighborhood the map has no shape for, rather than one without her star", () => {
    render(<MemberIdCard facts={{ ...waiting, neighborhood: "Elmhurst" }} />);
    expect(value("Neighborhood")).toBe("Elmhurst");
    expect(value("Constellation")).toBe("Western Queens");
    expect(facts().querySelector("svg.mid-map")).toBeNull();
    expect(screen.getByText("Under review")).toBeTruthy();
  });

  it("marks her star when an imported record names the borough too", () => {
    render(<MemberIdCard facts={{ ...waiting, neighborhood: "Greenpoint, Brooklyn" }} />);
    expect(facts().querySelectorAll(".mid-map-star--mine")).toHaveLength(1);
  });

  it("draws one star per neighborhood of her constellation, hers named, and no other", () => {
    render(<MemberIdCard facts={{ ...waiting, neighborhood: "Astoria", status: "approved", catalogueNumber: 44, memberSince: "2025-06-02T14:00:00.000Z" }} />);
    const map = facts().querySelector("svg.mid-map")!;
    expect(map.querySelectorAll(".mid-map-star")).toHaveLength(6);
    expect([...map.querySelectorAll("text")].map((t) => t.textContent)).toEqual(["Astoria"]);
    expect(map.querySelectorAll(".mid-map-link")).toHaveLength(5);
    expect(value("Member no.")).toBe("WQ-000044");
  });
});
