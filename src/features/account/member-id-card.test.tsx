// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemberIdCard, type IdFacts } from "./MemberIdCard";

afterEach(cleanup);

const waiting: IdFacts = {
  name: "Elena Marsh", profession: "Architect & Interior Designer", neighborhood: "Greenpoint",
  status: "pending", applied: true, catalogueNumber: null, memberSince: null, appliedAt: "2026-12-16T15:04:00.000Z",
};
const card = () => screen.getByRole("article");
const value = (label: string) => within(card()).queryByText(label, { selector: "dt" })?.nextElementSibling?.textContent;

describe("MemberIdCard", () => {
  it("is her application while she waits: her name, its date and Under review, no number", () => {
    render(<MemberIdCard facts={waiting} />);
    expect(screen.getByRole("article", { name: "Your membership application" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Elena Marsh" })).toBeTruthy();
    expect(screen.getByText("Membership application")).toBeTruthy();
    expect(screen.getByText("Under review")).toBeTruthy();
    expect(value("Application date")).toBe("Dec 16, 2026");
    expect(value("Member no.")).toBeUndefined();
  });

  it("is her membership card once she is welcomed in: her number and Member", () => {
    render(<MemberIdCard facts={{ ...waiting, status: "approved", catalogueNumber: 12, memberSince: "2026-12-17T14:00:00.000Z" }} />);
    expect(screen.getByRole("article", { name: "Your membership card" })).toBeTruthy();
    expect(screen.getByText("Membership card")).toBeTruthy();
    expect(screen.getByText("Member")).toBeTruthy();
    expect(value("Member no.")).toBe("NB-000012");
    expect(value("Application date")).toBeUndefined();
  });

  it("numbers a member by her constellation's letters, or plainly when she has no neighborhood", () => {
    render(<MemberIdCard facts={{ ...waiting, neighborhood: "Astoria", status: "approved", catalogueNumber: 44, memberSince: "2025-06-02T14:00:00.000Z" }} />);
    expect(value("Member no.")).toBe("WQ-000044");
    cleanup();
    render(<MemberIdCard facts={{ ...waiting, neighborhood: "", status: "approved", catalogueNumber: 7, memberSince: null }} />);
    expect(value("Member no.")).toBe("No. 000007");
  });

  it("drops every fact she hasn't set, and says she hasn't applied", () => {
    render(<MemberIdCard facts={{ name: "June Park", profession: "", neighborhood: "", status: "pending", applied: false, catalogueNumber: null, memberSince: null }} />);
    expect(screen.getByRole("heading", { name: "June Park" })).toBeTruthy();
    expect(screen.getByText("Not yet applied")).toBeTruthy();
    expect(card().querySelector("dl")).toBeNull();
  });

  it("is only the mark, portrait, name, status and number: no profession, neighborhood, constellation, map or neighborhood list", () => {
    render(<MemberIdCard facts={{ ...waiting, status: "approved", catalogueNumber: 12 }} />);
    const text = card().textContent ?? "";
    for (const gone of ["Architect", "Greenpoint", "Williamsburg", "Bushwick", "North Brooklyn", "constellation"]) expect(text).not.toContain(gone);
    expect(card().querySelector("svg")).toBeNull();
    expect(card().querySelectorAll("h3, dl")).toHaveLength(2);
  });

  it("lets a long name wrap rather than push the card wide", () => {
    const name = "Maria-Alexandra Konstantinopoulou-Featherstonehaugh";
    render(<MemberIdCard facts={{ ...waiting, name }} />);
    expect(screen.getByRole("heading", { name }).className).toBe("mid-name");
  });
});
