import { AdminOverview } from "@/features/admin/AdminOverview";
import { adminSeeds } from "@/showcase/admin-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "admin-overview", name: "Admin home", group: "Admin", source: "src/features/admin/AdminOverview.tsx",
  use: "/admin: what is waiting, as a tile per area that has something, and the areas that are clear.",
  render: () => (
    <Seeded data={adminSeeds}>
      <Stage title="Home" on="app" className="block"><AdminOverview /></Stage>
    </Seeded>
  ),
};
export default entry;
