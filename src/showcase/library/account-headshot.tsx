import { ClientOnly } from "@tanstack/react-router";
import { HeadshotBooking } from "@/features/account/HeadshotBooking";
import { accountSeeds } from "@/showcase/account-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "account-headshot", name: "Headshot session", group: "Members", source: "src/features/account/HeadshotBooking.tsx",
  use: "Asking for a headshot session, and where her request stands. Add opens a row's field; the request is sent on its own.",
  render: () => (
    // Dates read in the browser's own zone, as on /account, which only ever renders there.
    <ClientOnly><Seeded data={accountSeeds}>
      <Stage title="No request yet" on="app" className="block">
        <HeadshotBooking userId="acct-fresh" approved applied declined={false} />
      </Stage>
      <Stage title="Requested, confirmed, couldn’t fit" on="app" className="grid gap-8 lg:grid-cols-3">
        <HeadshotBooking userId="acct-requested" approved applied declined={false} />
        <HeadshotBooking userId="acct-full" approved applied declined={false} />
        <HeadshotBooking userId="acct-declined-b" approved applied declined={false} />
      </Stage>
    </Seeded></ClientOnly>
  ),
};
export default entry;
