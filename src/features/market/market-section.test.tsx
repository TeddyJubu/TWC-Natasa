// @vitest-environment jsdom
// "Your market" on /account (SYE-65), keyboard path (SYE-76): the button that opens the listing form goes away (Add) or
// is disabled (Change) while it is open, so focus moves into the form and, when it closes, back to that button.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("./fns", () => ({
  ownMarketFn: async () => null, marketTabFn: async () => null,
  saveMarketItemFn: async () => null, deleteMarketItemFn: async () => null, setMarketVisibilityFn: async () => null,
}));
vi.mock("@/app/layout/confirm", () => ({ askConfirm: vi.fn(async () => true) }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useBlocker: () => ({ status: "idle" }) }));

import { MarketSection } from "./MarketSection";

afterEach(cleanup);
const own = { items: [{ id: 7, kind: "sell", title: "Ceramic vase", details: "", price: "$40" }], visibility: "members", limit: 3, offers: false };
const show = () => renderWithQueries(<MarketSection userId="u1" />, [[["market", "own", "u1"], own]]);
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
});
