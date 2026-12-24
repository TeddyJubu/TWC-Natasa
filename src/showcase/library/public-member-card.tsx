import { ProfileCard } from "@/app/canvas/ProfileCards";
import type { RosterMember } from "@/features/roster/queries";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const base = { photo: "", role: "Ceramic artist", business: "Soft Earth Studio" };
const each: RosterMember[] = [
  { ...base, name: "Ada Example", hood: "Williamsburg", constellation: "NB" },
  { ...base, name: "Bea Example", hood: "Long Island City", constellation: "WQ" },
  { ...base, name: "Cy Example", hood: "Prospect Heights", constellation: "SB" },
  { ...base, name: "Dee Example", hood: "Upper West Side", constellation: "UP" },
  { ...base, name: "Eve Example", hood: "Greenwich Village", constellation: "DT" },
];

/** A card takes its width from the row it slides in. */
const Card = ({ m, no, signedOut = false }: { m: RosterMember; no: number; signedOut?: boolean }) => <div className="flex"><ProfileCard m={m} no={no} H="p" signedOut={signedOut} /></div>;

const entry: Entry = {
  id: "public-member-card", name: "Sliding member card", group: "Public sections", source: "src/app/canvas/ProfileCards.tsx",
  use: "ProfileCard, the one member card of the public pages: the home page's row and the constellation bands. The seal at its foot is her constellation's, from the Star dictionary.",
  render: () => (
    <>
      <Stage title="Each constellation's seal" on="public">
        {each.map((m, i) => <State key={m.constellation} name={m.constellation}><Card m={m} no={i + 1} /></State>)}
      </Stage>
      <Stage title="What the roster sends" on="public">
        <State name="name only"><Card m={{ name: "Ada Example", hood: "Williamsburg", constellation: "NB", photo: "" }} no={1} /></State>
        <State name="signed out"><Card m={each[1]!} no={2} signedOut /></State>
        <State name="all of it"><Card m={{ ...each[4]!, line: "Mugs, bowls and a Saturday studio, with a kiln anyone can book by the shelf.", industry: "Arts and entertainment", founding: true, profile: "eve-example" }} no={3} /></State>
      </Stage>
    </>
  ),
};
export default entry;
