import { EventRequestForm } from "@/features/contact/EventRequestForm";
import { Seeded } from "@/showcase/Seeded";
import { sendsSlowly } from "@/showcase/public-fixtures";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "public-event-request", name: "Event request forms", group: "Public sections", source: "src/features/contact/EventRequestForm.tsx",
  use: "/events/propose and /events/host: one form, two kinds. The constellation and type are pills, the consent a tick.",
  render: () => (
    <Seeded data={[]}>
      <Stage title="Propose an event" className="block"><State name="rest" className="w-full max-w-[720px]"><EventRequestForm kind="event_proposal" send={sendsSlowly} /></State></Stage>
      <Stage title="Host an event" className="block"><State name="rest" className="w-full max-w-[720px]"><EventRequestForm kind="event_host" send={sendsSlowly} /></State></Stage>
    </Seeded>
  ),
};
export default entry;
