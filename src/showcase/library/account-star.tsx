import * as React from "react";
import { PointPanel } from "@/features/account/PointPanel";
import { ProfileStar } from "@/features/account/ProfileStar";
import { POINT_ORDER, coverOf, firstOpenPoint, progressOf, type PointProgress } from "@/features/account/star-points";
import type { OwnLexicon, StarPoint } from "@/features/lexicon/prompts";
import type { Profile } from "@/features/members/queries";
import { accountLexicon, accountProfiles, accountSeeds } from "@/showcase/account-fixtures";
import { welcomeLexicon } from "@/showcase/feature-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";
import portrait from "@/showcase/assets/member-elena.jpg";

/** The star and its panel together, as /account keeps them: one point at a time. */
function Star({ id, profile, avatar, saved }: { id: string; profile: Profile; avatar?: string; saved: OwnLexicon }) {
  const [point, setPoint] = React.useState<StarPoint>(() => firstOpenPoint(saved.star));
  const points = Object.fromEntries(POINT_ORDER.map((p) => [p, progressOf(p, saved, coverOf(profile, avatar))])) as Record<StarPoint, PointProgress>;
  return (
    <div className="me-starside">
      <div className="me-starcol"><ProfileStar points={points} lit={saved.star.lit} current={point} panelId={id} onPoint={setPoint} /></div>
      <PointPanel id={id} userId={profile.id} profile={profile} avatar={avatar} saved={saved} point={point} onPoint={setPoint} hoodList={[]} />
    </div>
  );
}

/** As the owner's design draws it: the cover one answer from its light, nothing else begun. */
const nearly: OwnLexicon = { ...welcomeLexicon, answers: {}, star: { points: { cover: false, story: false, business: false, looking: false, favorites: false }, lit: 0, full: false } };

const entry: Entry = {
  id: "account-star", name: "Her profile star", group: "Members", source: "src/features/account/ProfileStar.tsx",
  use: "The five points of her star, one for each page of her Lexicon, and the point she is on beside it: what it asks, what is missing, and one question at a time. The light inside leans toward the open point, whose tip is cobalt in a dashed ring; an arm she has begun has a solid edge, a lit one an ink star at its tip and light all the way to it. Its pause button stops the light; under reduced motion it is still and the button goes.",
  render: () => (
    <Seeded data={accountSeeds}>
      <Stage title="One answer from the first light" on="app" className="block"><Star id="star-nearly" profile={{ ...accountProfiles.full, role_title: "" }} avatar={portrait} saved={nearly} /></Stage>
      <Stage title="Three points lit" on="app" className="block"><Star id="star-full" profile={accountProfiles.full} avatar={portrait} saved={accountLexicon} /></Stage>
      <Stage title="Nothing answered yet" on="app" className="block"><Star id="star-fresh" profile={accountProfiles.fresh} saved={welcomeLexicon} /></Stage>
    </Seeded>
  ),
};
export default entry;
