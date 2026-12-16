import { Duo } from "@/app/canvas/Duo";
import { EventOffers } from "@/app/canvas/EventOffers";
import { Stage, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "public-panels", name: "Colour panels", group: "Public sections", source: "src/app/canvas/EventOffers.tsx",
  use: "The colour panels that ask for something: EventOffers (propose or host an event; on /events, bring a guest too) and Duo (lead a constellation, partner with us), which closes the home page and /partnerships.",
  render: () => (
    <>
      <Stage title="EventOffers: the home page" className="block p-0 sm:p-0"><EventOffers /></Stage>
      <Stage title="EventOffers guest: /events" className="block p-0 sm:p-0"><EventOffers guest /></Stage>
      <Stage title="Duo" className="block p-0 sm:p-0"><Duo /></Stage>
    </>
  ),
};
export default entry;
