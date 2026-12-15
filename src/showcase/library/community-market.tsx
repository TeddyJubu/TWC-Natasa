// Her market on /account and a profile's My market tab, with fictional listings (src/showcase/community-fixtures.ts,
// feature-fixtures.ts). Saves stop at Seeded: Save listing shows its busy state, then the refusal.
import { MarketSection } from "@/features/market/MarketSection";
import { MarketTab } from "@/features/market/MarketTab";
import { marketTabs } from "@/showcase/feature-fixtures";
import { ownMarkets } from "@/showcase/community-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const seeds = [
  [["market", "own", "full"], ownMarkets.full],
  [["market", "own", "empty"], ownMarkets.empty],
  [["market", "tab", "full"], marketTabs.full],
  [["market", "tab", "admin"], marketTabs.admin],
  [["market", "tab", "empty"], marketTabs.empty],
] as const;

const entry: Entry = {
  id: "market", name: "Market", group: "Members", source: "src/features/market/MarketSection.tsx",
  use: "Her listings on /account (who sees them, Change, Remove, Add a listing and its form) and the My market tab others read on her profile.",
  render: () => (
    <Seeded data={seeds}>
      <Stage title="On /account (press Add a listing or Change for the form)" on="app" className="flex-col">
        <State name="three listings" className="w-full items-stretch max-w-[720px]"><MarketSection userId="full" /></State>
        <State name="empty, no member offers on her tier" className="w-full items-stretch max-w-[720px]"><MarketSection userId="empty" /></State>
      </Stage>
      <Stage title="My market tab, on her profile" on="app" className="flex-col">
        <State name="a reader" className="w-full"><MarketTab slug="full" /></State>
        <State name="an admin (press Take down)" className="w-full"><MarketTab slug="admin" /></State>
        <State name="her own, empty" className="w-full"><MarketTab slug="empty" /></State>
      </Stage>
    </Seeded>
  ),
};
export default entry;
