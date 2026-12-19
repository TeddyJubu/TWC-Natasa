// @vitest-environment jsdom
// "Your market" on /account (SYE-65), keyboard path (SYE-76): the button that opens the listing form goes away (Add) or
// is disabled (Change) while it is open, so focus moves into the form and, when it closes, back to that button.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("./fns", () => ({
  ownMarketFn: async () => null, marketTabFn: async () => null,
  saveMarketItemFn: async ({ data }: { data: { title: string } }) => ({
    items: [{ id: 7, kind: "sell", title: "Ceramic vase", details: "", price: "$40" }, { id: 8, kind: "sell", title: data.title, details: "", price: "" }],
    visibility: "members", limit: 2, offers: false,
  }), deleteMarketItemFn: async () => null, setMarketVisibilityFn: async () => null,
}));
vi.mock("@/app/layout/confirm", () => ({ askConfirm: vi.fn(async () => true) }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useBlocker: () => ({ status: "idle" }) }));

import { MarketSection } from "./MarketSection";

afterEach(cleanup);
const own = { items: [{ id: 7, kind: "sell", title: "Ceramic vase", details: "", price: "$40" }], visibility: "members", limit: 3, offers: false };
const show = (limit = 3) => renderWithQueries(<MarketSection userId="u1" />, [[["market", "own", "u1"], { ...own, limit }]]);
const kindField = () => screen.getByRole("combobox", { name: "What it is" });

describe("Your market, by keyboard", () => {
  it("Add a listing: focus goes to the form's first field, and back to Add a listing on Cancel", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Add a listing" }));
    await waitFor(() => expect(document.activeElement).toBe(kindField()));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a listing" })));
  });
  it("Change: focus goes to the form, and back to that listing's Change on Cancel", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    await waitFor(() => expect(document.activeElement).toBe(kindField()));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change" })));
  });
  it("a save that fills her last slot puts focus on the limit line that takes Add a listing's place", async () => {
    show(2);
    fireEvent.click(screen.getByRole("button", { name: "Add a listing" }));
    await waitFor(() => expect(document.activeElement).toBe(kindField()));
    fireEvent.change(screen.getByRole("textbox", { name: /Title/ }), { target: { value: "Linen tote" } });
    fireEvent.click(screen.getByRole("button", { name: "Save listing" }));
    await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^You have 2 listings, the most you can keep/));
    expect(screen.queryByRole("button", { name: "Add a listing" })).toBeNull();
  });
});

// The server lets an admin keep any listing, but what others see of hers is her own tier's (marketTab): she is told so
// before she saves one, and nothing here sells her a tier (owner's request, 2026-12-19).
describe("Your market for an admin who is a member", () => {
  const showAs = (adminTier: "guest" | "member" | "business", over: object = {}) =>
    renderWithQueries(<MarketSection userId="u1" adminTier={adminTier} />, [[["market", "own", "u1"], { ...own, offers: true, ...over }]]);
  const NOTE = "Only you see your member offers: a Member profile shows everything else.";
  const unsold = () => expect(document.querySelector("a[href='/membership']")).toBeNull();

  it.each([["proven", true], ["before two-step sign-in", false]])("Member (%s): her offers are said to be hers alone", (_state, offers) => {
    showAs("member", { offers });
    expect(screen.getByText(NOTE)).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Who sees My market" })).toBeTruthy();
    unsold();
  });
  it("Member: the form says it again where she picks an offer", async () => {
    showAs("member", { items: [{ id: 9, kind: "offer", title: "15% off", details: "", price: "" }] });
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    await waitFor(() => expect(screen.getAllByText(NOTE)).toHaveLength(2));
  });
  it("Guest: no market shows on her profile, so nobody is chosen to see it", () => {
    showAs("guest");
    expect(screen.getByText(/Your profile is on the Guest tier, which shows no market, so only you see them/)).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Who sees My market" })).toBeNull();
    expect(screen.queryByText(/members reach you through your profile/)).toBeNull();
    cleanup();
    showAs("guest", { limit: 0, offers: false });
    expect(screen.getByText("The Guest tier has no market.")).toBeTruthy();
    unsold();
  });
  it("Business: as any Business member's", () => {
    showAs("business");
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(screen.getByText("Member offers are for members only, whoever sees the rest.")).toBeTruthy();
  });
});
