import { ClientOnly } from "@tanstack/react-router";
import { GatheringsList } from "@/features/account/GatheringsList";
import { accountSeeds } from "@/showcase/account-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "account-events", name: "Her events", group: "Members", source: "src/features/account/GatheringsList.tsx",
  use: "Upcoming events with her answer on each: her plans first, then what's coming up. One press answers; the pressed button turns while it is sent.",
  render: () => (
    // Dates read in the browser's own zone, as on /account, which only ever renders there.
    <ClientOnly><Seeded data={accountSeeds}>
      <Stage title="Going, maybe, on a waitlist, full, ticketed, paid at the door" on="app" className="block">
        <GatheringsList userId="acct-full" approved applied declined={false} hoodList={[]} />
      </Stage>
      <Stage title="Before she is welcomed in: applied, not applied, declined" on="app" className="grid gap-8 lg:grid-cols-3">
        <GatheringsList userId="acct-pending" approved={false} applied declined={false} hoodList={[]} />
        <GatheringsList userId="acct-pending" approved={false} applied={false} declined={false} hoodList={[]} />
        <GatheringsList userId="acct-declined" approved={false} applied declined hoodList={[]} />
      </Stage>
    </Seeded></ClientOnly>
  ),
};
export default entry;
