import { MembersPanel, ReviewLink } from "@/features/admin/MembersPanel";
import { adminSeeds, reviewLinks } from "@/showcase/admin-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { NothingLeaves } from "@/showcase/events-kit";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "admin-members", name: "Members, ReviewLink", group: "Admin", source: "src/features/admin/MembersPanel.tsx",
  use: "/admin/members: every member and imported member, opened to her tier, standing, badges, neighborhood and past reviews.",
  render: () => (
    <NothingLeaves><Seeded data={adminSeeds}>
      <Stage title="The panel" on="app" className="block"><MembersPanel /></Stage>
      <Stage title="ReviewLink" on="app">
        <State name="no link yet"><ReviewLink narrow={false} memberId="m-lu" name="Lu Chen" link={null} /></State>
        <State name="sent"><ReviewLink narrow={false} memberId="m-marisol" name="Marisol Vega" link={reviewLinks["m-marisol"] ?? null} /></State>
        <State name="on a phone"><ReviewLink narrow memberId="m-marisol" name="Marisol Vega" link={reviewLinks["m-marisol"] ?? null} /></State>
      </Stage>
    </Seeded></NothingLeaves>
  ),
};
export default entry;
