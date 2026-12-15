import { HelpMeWrite } from "@/features/lexicon-ai/HelpMeWrite";
import { Seeded } from "@/showcase/Seeded";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const none = () => {};

// The button opens the dialog; its Write a draft fails here, since the workbench sends nothing.
const entry: Entry = {
  id: "account-help", name: "Help me write it", group: "Members", source: "src/features/lexicon-ai/HelpMeWrite.tsx",
  use: "Beside her bio and a few Lexicon answers: rough notes in, a draft out, which she edits and puts in the field herself.",
  render: () => (
    <Seeded data={[]}>
      <Stage title="The button, and its dialog on a press" on="app">
        <State name="empty field"><HelpMeWrite prompt="bio" current="" left={3} onUse={none} /></State>
        <State name="notes already in the field"><HelpMeWrite prompt="bio" current="Ceramics, restaurants, glaze nerd" left={2} onUse={none} /></State>
      </Stage>
    </Seeded>
  ),
};
export default entry;
