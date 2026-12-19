import { ClientOnly } from "@tanstack/react-router";
import { GatheringsList } from "@/features/account/GatheringsList";
import { accountSeeds } from "@/showcase/account-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "account-events", name: "Her events", group: "Members", source: "src/features/account/GatheringsList.tsx",
  use: "Upcoming events as tickets, soonest first, with her answer on each: one she is going to is lime and stamped. One press answers; the pressed button turns while it is sent.",
  render: () => (
    // Dates read in the browser's own zone, as on /account, which only ever renders there.
    <ClientOnly><Seeded data={accountSeeds}>
      <Stage title="Going, maybe, on a waitlist, full, ticketed, paid at the door" on="app" className="block">
        <GatheringsList userId="acct-full" />
      </Stage>
    </Seeded></ClientOnly>
  ),
};
export default entry;
