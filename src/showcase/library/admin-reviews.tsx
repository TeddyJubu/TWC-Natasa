import { MemberReviewsPanel, SpotlightPanel } from "@/features/admin/ReviewsPanels";
import { adminSeeds } from "@/showcase/admin-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { NothingLeaves } from "@/showcase/events-kit";
import { Stage, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "admin-reviews", name: "Member reviews, Spotlight", group: "Admin", source: "src/features/admin/ReviewsPanels.tsx",
  use: "/admin/reviews and /admin/spotlight: members’ answers to their review and Spotlight links, applied or kept.",
  render: () => (
    <NothingLeaves><Seeded data={adminSeeds}>
      <Stage title="Member reviews" on="app" className="block"><MemberReviewsPanel /></Stage>
      <Stage title="Spotlight" on="app" className="block"><SpotlightPanel /></Stage>
    </Seeded></NothingLeaves>
  ),
};
export default entry;
