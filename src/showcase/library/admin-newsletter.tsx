import { NewsletterPanel } from "@/features/admin/NewsletterPanel";
import { adminSeeds } from "@/showcase/admin-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "admin-newsletter", name: "Newsletter subscribers", group: "Admin", source: "src/features/admin/NewsletterPanel.tsx",
  use: "/admin/newsletter: who signed up, from where, and the CSV of them.",
  render: () => (
    <Seeded data={adminSeeds}>
      <Stage title="The panel" on="app" className="block"><NewsletterPanel /></Stage>
    </Seeded>
  ),
};
export default entry;
