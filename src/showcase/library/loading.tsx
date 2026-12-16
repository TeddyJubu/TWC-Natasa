import * as React from "react";
import { Avatar, Button, Loading, OpenRow, QueryGate, Section, Skeleton } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const NAMES = ["Ada Example", "Marisol Sample", "Bo Li"];

/** A read that takes 1.6 s: "Load again" fails the first time, and Try again brings the rows where the skeleton was. */
function GateDemo() {
  const [read, setRead] = React.useState<{ data?: string[]; isError: boolean }>({ data: NAMES, isError: false });
  const load = (next: { data?: string[]; isError: boolean }) => new Promise<void>((done) => {
    setRead({ isError: false });
    setTimeout(() => { setRead(next); done(); }, 1600);
  });
  const refetch = () => load({ data: NAMES, isError: false });
  return (
    <Section rows title="Neighbors to meet" className="w-full" action={<Button size="compact" variant="outline" onClick={() => void load({ isError: true })}>Load again</Button>}>
      <QueryGate query={{ data: read.data, isError: read.isError, refetch }} what="your neighbors" rows={3}>
        {(names) => <ul>{names.map((name) => <li key={name} className="grid min-h-18 content-center"><OpenRow media={<Avatar name={name} />} title={name} note="Ceramics · Greenpoint" /></li>)}</ul>}
      </QueryGate>
    </Section>
  );
}

const entry: Entry = {
  id: "loading", name: "Loading, Skeleton, QueryGate", group: "Display", source: "src/ui/loading.tsx",
  use: "QueryGate around anything a read brings: a quiet line or skeleton rows, then the error with Try again, then the data. Nothing shows for the first 300 ms, so a quick answer never flashes.",
  render: () => (
    <>
      <Stage title="Loading" on="app"><State name="a line"><Loading>Loading members…</Loading></State></Stage>
      <Stage title="Skeletons" on="app">
        <State name='shape="row"' className="w-full"><Skeleton className="w-full" /></State>
        <State name='shape="card"' className="w-full"><Skeleton shape="card" count={4} className="air-sheet w-full" /></State>
        <State name='shape="strip"' className="w-full"><Skeleton shape="strip" count={2} className="w-full" /></State>
        <State name='shape="post"' className="w-full"><Skeleton shape="post" count={2} className="w-full" /></State>
      </Stage>
      <Stage title="QueryGate: fails, then loads" on="app"><GateDemo /></Stage>
    </>
  ),
};
export default entry;
