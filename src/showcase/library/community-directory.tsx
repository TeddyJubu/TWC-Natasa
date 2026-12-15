// The directory's bar and map, with fictional members (src/showcase/community-fixtures.ts). The bar filters nothing here
// but keeps its choices; the map zooms to a constellation and says which star was pressed.
import * as React from "react";
import type { ConId } from "@/features/directory/constellations";
import { DirectoryFilters } from "@/features/directory/DirectoryFilters";
import { DirectoryMap } from "@/features/directory/DirectoryMap";
import { mapPins } from "@/showcase/community-fixtures";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const HOODS = [{ name: "Astoria", count: 2 }, { name: "Long Island City", count: 1 }, { name: "Sunnyside", count: 1 }, { name: "Greenpoint", count: 1 }, { name: "Williamsburg", count: 1 }];

function Bar() {
  const [query, setQuery] = React.useState("");
  const [con, setCon] = React.useState<ConId | "all">("all");
  const [hood, setHood] = React.useState("All");
  const shown = (hood === "All" ? 6 : HOODS.find((h) => h.name === hood)!.count) - (query ? 1 : 0);
  return <DirectoryFilters query={query} onQuery={setQuery} con={con} onCon={setCon} hood={hood} onHood={setHood} hoods={HOODS} inCon={6} shown={Math.max(0, shown)} total={6} />;
}

function Map({ start = "all" }: { start?: ConId | "all" }) {
  const [con, setCon] = React.useState<ConId | "all">(start);
  const [pin, setPin] = React.useState<string | null>(null);
  return (
    <div className="grid gap-3">
      <DirectoryMap pins={mapPins} con={con} onCon={setCon} onPin={setPin} />
      <p role="status" className="font-plex text-[11px]">{pin ? `Opened ${mapPins.find((p) => p.key === pin)?.name}’s card` : "Press a star"}</p>
    </div>
  );
}

const entry: Entry = {
  id: "directory", name: "Directory bar and map", group: "Members", source: "src/features/directory/DirectoryFilters.tsx",
  use: "/directory’s search, constellation and neighborhood filters with the count they announce, and the planning map whose stars open a card.",
  render: () => (
    <>
      <Stage title="The bar (search, choose, filter)" on="app" className="block">
        <Bar />
      </Stage>
      <Stage title="The map" on="app">
        <State name="all five (press a constellation)" className="w-[420px] max-w-full items-stretch"><Map /></State>
        <State name="zoomed to Western Queens" className="w-[420px] max-w-full items-stretch"><Map start="wq" /></State>
      </Stage>
    </>
  ),
};
export default entry;
