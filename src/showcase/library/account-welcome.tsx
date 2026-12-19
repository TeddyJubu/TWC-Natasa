import { YoureIn } from "@/features/account/YoureIn";
import { Stage, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "account-welcome", name: "You’re in", group: "Members", source: "src/features/account/YoureIn.tsx",
  use: "The welcome after approval, while her card is still private: what to do first, and how to appear. Her star, under it, asks the questions.",
  render: () => (
    <Stage title="The first time, until she presses Got it" on="app" className="block">
      <YoureIn userId="showcase" />
    </Stage>
  ),
};
export default entry;
