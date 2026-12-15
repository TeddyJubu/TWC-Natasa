import { YoureIn } from "@/features/account/YoureIn";
import { ConfirmHost } from "@/app/layout/ConfirmHost";
import { accountProfiles, accountSeeds } from "@/showcase/account-fixtures";
import { featureSeeds, welcomeProfile } from "@/showcase/feature-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";
import portrait from "@/showcase/assets/member-elena.jpg";

const entry: Entry = {
  id: "account-welcome", name: "You’re in", group: "Members", source: "src/features/account/YoureIn.tsx",
  use: "The welcome after approval, while her card is still private: the five ★ prompts one at a time, her star, and how to appear.",
  render: () => (
    <Seeded data={[...featureSeeds("showcase"), ...accountSeeds]}>
      <ConfirmHost />
      <Stage title="The cover step: what her profile still needs" on="app" className="block">
        <YoureIn userId="showcase" profile={welcomeProfile} />
      </Stage>
      <Stage title="A prompt step: cover done, three prompts left" on="app" className="block">
        <YoureIn userId="acct-full" profile={accountProfiles.full} avatar={portrait} />
      </Stage>
    </Seeded>
  ),
};
export default entry;
