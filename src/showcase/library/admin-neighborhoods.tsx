import { NeighborhoodsPanel } from "@/features/admin/NeighborhoodsPanel";
import { adminSeeds } from "@/showcase/admin-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { NothingLeaves } from "@/showcase/events-kit";
import { Stage, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "admin-neighborhoods", name: "Neighborhoods", group: "Admin", source: "src/features/admin/NeighborhoodsPanel.tsx",
  use: "/admin/neighborhoods: each neighborhood’s name, colour, logo and order, and a new one added.",
  render: () => (
    <NothingLeaves><Seeded data={adminSeeds}>
      <Stage title="The panel" on="app" className="block"><NeighborhoodsPanel /></Stage>
    </Seeded></NothingLeaves>
  ),
};
export default entry;
