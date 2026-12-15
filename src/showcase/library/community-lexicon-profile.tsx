// A member's profile page body, with fictional members (src/showcase/lexicon-fixtures.ts). Me too lists as many
// fictional members as its count; This month reads the fixture's events, or waits, or fails.
import { LexiconProfile } from "@/features/directory/LexiconProfile";
import type { PromptId } from "@/features/directory/lexicon-shape";
import { lexAmbassador, lexEmptyProfile, lexMember, lexMonth, lexNoPhoto, lexOwnProfile, lexProfile, lexUptown } from "@/showcase/lexicon-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const pool = [lexMember, lexAmbassador, lexNoPhoto, lexUptown];
const meTooOf = (prompt: PromptId) => {
  const count = lexProfile.tabs.flatMap((t) => t.answers).find((a) => a.prompt === prompt)?.meToo?.count ?? 0;
  return Promise.resolve(pool.slice(0, count));
};

const entry: Entry = {
  id: "lexicon-profile", name: "Lexicon profile", group: "Members", source: "src/features/directory/LexiconProfile.tsx",
  use: "The body of /members/<her page>: her cover, what you share, and the notebook of her pages, each tab worded for her or for a reader.",
  render: () => (
    <Seeded data={[]}>
      <Stage title="Another member, full (open a Me too)" on="app" className="block">
        <LexiconProfile profile={lexProfile} month={{ status: "ok", events: lexMonth }} loadMeToo={meTooOf} />
      </Stage>
      <Stage title="Her own page, half filled" on="app" className="block">
        <LexiconProfile profile={lexOwnProfile} month={{ status: "pending" }} loadMeToo={meTooOf} />
        <State name="This month while it loads"><span /></State>
      </Stage>
      <Stage title="Another member, empty; the calendar failed" on="app" className="block">
        <LexiconProfile profile={lexEmptyProfile} month={{ status: "error" }} loadMeToo={meTooOf} />
      </Stage>
    </Seeded>
  ),
};
export default entry;
