import { AirShell } from "@/features/account/AirShell";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "member-header", name: "Member frame", group: "Navigation", source: "src/features/account/AirShell.tsx",
  use: "Round the members’ pages: the feed, the directory, the calendar, her profile. The word of the page she is on keeps its line.",
  render: () => (
    <Stage title="A member, on the feed" on="app" className="block p-0 sm:p-0 [&_.min-h-screen]:min-h-0">
      <Seeded data={[]}><AirShell page="/feed" admin={false} name="Ada Example" catalogueNumber={12}><p className="px-(--twc-gut) py-16">The page.</p></AirShell></Seeded>
    </Stage>
  ),
};
export default entry;
