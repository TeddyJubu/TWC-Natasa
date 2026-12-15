import { BookingsPanel } from "@/features/admin/BookingsPanel";
import { adminSeeds } from "@/showcase/admin-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { NothingLeaves } from "@/showcase/events-kit";
import { Stage, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "admin-bookings", name: "Headshot bookings", group: "Admin", source: "src/features/admin/BookingsPanel.tsx",
  use: "/admin/bookings: headshot requests and bookings, each confirmed, cancelled or refunded from its row.",
  render: () => (
    <NothingLeaves><Seeded data={adminSeeds}>
      <Stage title="The panel" on="app" className="block"><BookingsPanel /></Stage>
    </Seeded></NothingLeaves>
  ),
};
export default entry;
