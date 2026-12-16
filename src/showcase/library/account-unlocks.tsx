import { Locked, UnlocksPanel } from "@/features/account/shared";
import { welcomedInWording } from "@/features/membership/plans";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "account-unlocks", name: "What unlocks once she's in", group: "Members", source: "src/features/account/shared.tsx",
  use: "Before approval, /account shows one panel in place of the members' cards: each one on its own line, and one way to apply when she hasn't. A locked part elsewhere is its own line with Locked.",
  render: () => (
    <>
      <Stage title="The panel: not applied, applied" on="app" className="grid gap-8 lg:grid-cols-2">
        <UnlocksPanel applied={false} />
        <UnlocksPanel applied />
      </Stage>
      <Stage title="Locked: not applied, applied, declined" on="app" className="grid gap-8 lg:grid-cols-3">
        <State name="not applied"><Locked applied={false} declined={false} line={welcomedInWording("The Zoom calendar")} /></State>
        <State name="applied"><Locked applied declined={false} line={welcomedInWording("The Zoom calendar")} /></State>
        <State name="declined"><Locked applied declined line={welcomedInWording("The Zoom calendar")} /></State>
      </Stage>
    </>
  ),
};
export default entry;
