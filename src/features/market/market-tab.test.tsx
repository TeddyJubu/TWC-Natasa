// @vitest-environment jsdom
// An admin's Take down on a member's market: focus goes to the heading once the listing, and its button, are gone.
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import type { MarketTab as Tab } from "./market";

let tab: Tab | null = null;
vi.mock("./fns", () => ({
  marketTabFn: async () => tab,
  removeMarketItemFn: async ({ data }: { data: { id: number } }) => { tab = { ...tab!, items: tab!.items.filter((i) => i.id !== data.id) }; },
}));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
import { useQuery } from "@tanstack/react-query";
import { MarketTab } from "./MarketTab";
import { marketTabQuery } from "./queries";
afterEach(cleanup);

it("puts focus on the market's heading once a listing is taken down", async () => {
  tab = { name: "Olive", own: false, admin: true, items: [{ id: 1, kind: "give", title: "A chair" }, { id: 2, kind: "give", title: "A lamp" }] };
  renderWithQueries(<MarketTab slug="olive-3" />);
  fireEvent.click((await screen.findAllByRole("button", { name: "Take down" }))[0]!);
  fireEvent.click(screen.getByRole("button", { name: "Take it down" }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Olive’s market" })));
  expect(screen.queryByText("A chair")).toBeNull();
});

it("puts focus on the page when the last listing goes, since the profile then draws no market", async () => {
  tab = { name: "Olive", own: false, admin: true, items: [{ id: 1, kind: "give", title: "A chair" }] };
  function Profile() {
    const { data } = useQuery(marketTabQuery("olive-3"));
    return <main id="main" tabIndex={-1}>{data?.items.length !== 0 && <MarketTab slug="olive-3" />}</main>;
  }
  renderWithQueries(<Profile />);
  fireEvent.click(await screen.findByRole("button", { name: "Take down" }));
  fireEvent.click(screen.getByRole("button", { name: "Take it down" }));
  await waitFor(() => expect(screen.queryByText("A chair")).toBeNull());
  expect(document.activeElement).toBe(document.getElementById("main"));
});
