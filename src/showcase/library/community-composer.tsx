// The feed's composer. Post stops at Seeded, so pressing it shows its busy state and then the refusal.
import { Composer } from "@/features/feed/Composer";
import { Seeded } from "@/showcase/Seeded";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "feed-composer", name: "Feed composer", group: "Members", source: "src/features/feed/Composer.tsx",
  use: "The top of /feed: a post's words, up to four photos each with a description, its kind (a plain update until she picks one), and Post. Post with nothing in it says “Write something first”.",
  render: () => (
    <Seeded data={[]}>
      <Stage title="At rest; press Post while it is empty, add a photo to describe it" on="app">
        <State name="rest" className="w-full items-stretch max-w-[640px] [&>form]:w-full"><Composer to="nb" who={{ name: "Ada Example" }} /></State>
      </Stage>
    </Seeded>
  ),
};
export default entry;
