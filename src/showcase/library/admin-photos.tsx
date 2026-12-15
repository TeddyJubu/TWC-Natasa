import { PhotosPanel } from "@/features/admin/PhotosPanel";
import { adminSeeds } from "@/showcase/admin-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { NothingLeaves } from "@/showcase/events-kit";
import { Stage, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "admin-photos", name: "Member photos", group: "Admin", source: "src/features/admin/PhotosPanel.tsx",
  use: "/admin/photos: portraits chosen in a batch, each matched to a member by name, then saved or left out.",
  render: () => (
    <NothingLeaves><Seeded data={adminSeeds}>
      <Stage title="The panel" on="app" className="block"><PhotosPanel /></Stage>
    </Seeded></NothingLeaves>
  ),
};
export default entry;
