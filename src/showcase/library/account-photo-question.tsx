import { PhotoQuestion } from "@/features/account/PhotoQuestion";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";
import portrait from "@/showcase/assets/member-elena.jpg";

const entry: Entry = {
  id: "account-photo-question", name: "Is this you?", group: "Members", source: "src/features/account/PhotoQuestion.tsx",
  use: "On /account while a photo the club added before she had an account waits for her answer.",
  render: () => (
    <Seeded data={[]}>
      <Stage title="The question" on="app" className="block"><PhotoQuestion userId="showcase" path="waiting-showcase/avatar-1.jpg" src={portrait} /></Stage>
    </Seeded>
  ),
};
export default entry;
