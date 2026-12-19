import { CoverImage } from "@/features/account/CoverImage";
import { ConfirmHost } from "@/app/layout/ConfirmHost";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";
import coffee from "@/assets/photography/home/tile-coffee-group.webp";
import portrait from "@/showcase/assets/member-elena.jpg";

const entry: Entry = {
  id: "account-cover", name: "Cover image", group: "Members", source: "src/features/account/CoverImage.tsx",
  use: "The wide photo across the top of her page, behind her portrait: chosen, changed and removed on the spot. Until she has one, the box shows where everything sits.",
  render: () => (
    <Seeded data={[]}>
      <ConfirmHost />
      <Stage title="With one" on="app" className="block"><div className="max-w-xl"><CoverImage userId="acct-full" url={coffee} avatar={portrait} name="Ines Moreau" /></div></Stage>
      <Stage title="None yet" on="app" className="block"><div className="max-w-xl"><CoverImage userId="acct-fresh" name="Dana Ruiz" /></div></Stage>
    </Seeded>
  ),
};
export default entry;
