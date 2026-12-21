import { LexiconSection } from "@/features/account/LexiconSection";
import { accountProfiles, accountSeeds } from "@/showcase/account-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";
import portrait from "@/showcase/assets/member-elena.jpg";

const none = () => {};

// One filled-in Lexicon only: its fields carry fixed ids (the page has one), so a second copy would steal their labels.
const entry: Entry = {
  id: "account-lexicon", name: "Your lexicon", group: "Members", source: "src/features/account/LexiconSection.tsx",
  use: "Her page in the friendship book: the five points of her star as cards, each with what lights it and who sees it, then the pages that don’t count. A question is typed in its row, and the row saves itself when she leaves it. One draft; its own save bar saves what changed.",
  render: () => (
    <Seeded data={accountSeeds}>
      <Stage title="Some answers in, one on her card, with the writing helper" on="app" className="block">
        <LexiconSection userId="acct-full" profile={accountProfiles.full} avatar={portrait} point="favorites" onCover={none} />
      </Stage>
      <Stage title="Still loading" on="app" className="block">
        <LexiconSection userId="acct-loading" profile={accountProfiles.fresh} onCover={none} />
      </Stage>
    </Seeded>
  ),
};
export default entry;
