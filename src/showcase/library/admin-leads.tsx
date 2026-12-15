import { LeadForm } from "@/features/leads/LeadForm";
import { LeadsSection } from "@/features/leads/LeadsSection";
import { adminSeeds } from "@/showcase/admin-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { NothingLeaves } from "@/showcase/events-kit";
import { Stage, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "admin-leads", name: "LeadForm, LeadsSection", group: "Admin", source: "src/features/leads/LeadsSection.tsx",
  use: "Work requests: the form on a member’s public profile, and on /account the requests she has had, each answered or archived.",
  render: () => (
    <NothingLeaves><Seeded data={adminSeeds}>
      <Stage title="LeadForm, on a profile" on="app" className="block"><LeadForm slug="marisol-vega-14" /></Stage>
      <Stage title="LeadsSection, with requests" on="app" className="block"><LeadsSection userId="m-marisol" approved /></Stage>
    </Seeded></NothingLeaves>
  ),
};
export default entry;
