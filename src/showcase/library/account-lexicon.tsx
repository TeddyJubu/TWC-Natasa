import { LexiconSection } from "@/features/account/LexiconSection";
import { accountProfiles, accountSeeds } from "@/showcase/account-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";
import portrait from "@/showcase/assets/member-elena.jpg";

// One filled-in Lexicon only: its fields carry fixed ids (the page has one), so a second copy would steal their labels.
const entry: Entry = {
  id: "account-lexicon", name: "Your lexicon", group: "Members", source: "src/features/account/LexiconSection.tsx",
  use: "Her page in the friendship book: the five ★ prompts, then each tab folded with who sees it. One draft; its own save bar saves what changed.",
  render: () => (
    <Seeded data={accountSeeds}>
      <Stage title="Some answers in, one on her card, with the writing helper" on="app" className="block">
        <LexiconSection userId="acct-full" profile={accountProfiles.full} avatar={portrait} />
      </Stage>
      <Stage title="Still loading" on="app" className="block">
        <LexiconSection userId="acct-loading" profile={accountProfiles.fresh} />
      </Stage>
    </Seeded>
  ),
};
export default entry;
