import { JoinButton } from "@/app/layout/twc";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "public-join-button", name: "JoinButton", group: "Public sections", source: "src/app/layout/twc.tsx",
  use: "Every join call to action: the ink pill to /join, worded as the spot words it; a band's carries its area, an arch's its plan.",
  render: () => (
    <>
      <Stage title="Where it is used">
        <State name="a page's own"><JoinButton /></State>
        <State name='the header: size="caps"'><JoinButton size="caps">Join the Collective</JoinButton></State>
        <State name="a band: arrow={false}"><JoinButton area="north-brooklyn" arrow={false}>Join North Brooklyn</JoinButton></State>
        <State name='an arch: variant="outline"'><JoinButton plan="member" variant="outline">Become a Member</JoinButton></State>
      </Stage>
      <Stage title="On the cobalt arch" on="cobalt"><State name='variant="on-cobalt"'><JoinButton plan="business" variant="on-cobalt">Go Business</JoinButton></State></Stage>
    </>
  ),
};
export default entry;
