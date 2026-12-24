// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemberIdCard, type IdFacts } from "./MemberIdCard";

afterEach(cleanup);

const waiting: IdFacts = {
  name: "Elena Marsh", neighborhood: "Greenpoint",
  status: "pending", applied: true, catalogueNumber: null, appliedAt: "2026-12-16T15:04:00.000Z",
};
const card = () => screen.getByRole("article");
const value = (label: string) => within(card()).queryByText(label, { selector: "dt" })?.nextElementSibling?.textContent;

describe("MemberIdCard", () => {
  it("is her application while she waits: her name, its date and Under review, no number", () => {
    render(<MemberIdCard facts={waiting} />);
    expect(screen.getByRole("article", { name: "Your membership application" })).toBeTruthy();
    expect(screen.getByText("Elena Marsh", { selector: "p.mid-name" })).toBeTruthy();
    expect(screen.getByText("Membership application")).toBeTruthy();
    expect(screen.getByText("Under review")).toBeTruthy();
    expect(value("Application date")).toBe("Dec 16, 2026");
    expect(value("Member no.")).toBeUndefined();
  });

  it("is her membership card once she is welcomed in: her number and Member", () => {
    render(<MemberIdCard facts={{ ...waiting, status: "approved", catalogueNumber: 12 }} />);
    expect(screen.getByRole("article", { name: "Your membership card" })).toBeTruthy();
    expect(screen.getByText("Membership card")).toBeTruthy();
    expect(screen.getByText("Member")).toBeTruthy();
    expect(value("Member no.")).toBe("NB-000012");
    expect(value("Application date")).toBeUndefined();
  });

  it("numbers a member by her constellation's letters, or plainly when she has no neighborhood", () => {
    render(<MemberIdCard facts={{ ...waiting, neighborhood: "Astoria", status: "approved", catalogueNumber: 44 }} />);
    expect(value("Member no.")).toBe("WQ-000044");
    cleanup();
    render(<MemberIdCard facts={{ ...waiting, neighborhood: "", status: "approved", catalogueNumber: 7 }} />);
    expect(value("Member no.")).toBe("000007");
    cleanup();
    // Until she picks one, the area her application came through.
    render(<MemberIdCard facts={{ ...waiting, neighborhood: "", constellation: "sb", status: "approved", catalogueNumber: 7 }} />);
    expect(value("Member no.")).toBe("SB-000007");
  });

  it("drops every fact she hasn't set, and says she hasn't applied", () => {
    render(<MemberIdCard facts={{ name: "June Park", neighborhood: "", status: "pending", applied: false, catalogueNumber: null }} />);
    expect(screen.getByText("June Park", { selector: "p.mid-name" })).toBeTruthy();
    expect(screen.getByText("Not yet applied")).toBeTruthy();
    expect(card().querySelector("dl")).toBeNull();
  });

  it("is only the mark, portrait, name, status and number: no profession, neighborhood, constellation, map or neighborhood list", () => {
    render(<MemberIdCard facts={{ ...waiting, status: "approved", catalogueNumber: 12 }} />);
    const text = card().textContent ?? "";
    for (const gone of ["Architect", "Greenpoint", "Williamsburg", "Bushwick", "North Brooklyn", "constellation"]) expect(text).not.toContain(gone);
    expect(card().querySelector("svg")).toBeNull();
    expect(card().querySelectorAll("dl")).toHaveLength(1);
    expect(card().querySelector("h1, h2, h3")).toBeNull(); // her name is the page's own heading already
  });

  it("lets a long name wrap rather than push the card wide", () => {
    const name = "Maria-Alexandra Konstantinopoulou-Featherstonehaugh";
    render(<MemberIdCard facts={{ ...waiting, name }} />);
    expect(screen.getByText(name).className).toBe("mid-name");
  });
});
