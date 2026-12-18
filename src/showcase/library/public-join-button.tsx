import { JoinButton } from "@/app/layout/twc";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "public-join-button", name: "JoinButton", group: "Public sections", source: "src/app/layout/twc.tsx",
  use: "Every join call to action: the ink pill to /join, worded as the spot words it; a band's carries its area, an arch's its plan.",
  render: () => (
    <>
      <Stage title="Where it is used">
        <State name="a page's own"><JoinButton /></State>
        <State name='the header: size="caps" arrow={false}'><JoinButton size="caps" arrow={false}>Join the Collective</JoinButton></State>
        <State name="a band: arrow={false}"><JoinButton area="north-brooklyn" arrow={false}>Join North Brooklyn</JoinButton></State>
        <State name='a Lexicon card’s back: size="caps"'><JoinButton size="caps">Join to read more</JoinButton></State>
        <State name='a tier card: variant="outline" arrow={false}'><JoinButton plan="member" variant="outline" arrow={false}>Become a Member</JoinButton></State>
        <State name='Business’s card: arrow={false}'><JoinButton plan="business" arrow={false}>Go Business</JoinButton></State>
      </Stage>
      <Stage title="On cobalt" on="cobalt"><State name='variant="on-cobalt" arrow={false}'><JoinButton plan="business" variant="on-cobalt" arrow={false}>Go Business</JoinButton></State></Stage>
    </>
  ),
};
export default entry;
