import { WhereCard } from "@/features/account/WhereCard";
import { accountProfiles, accountSeeds, editorFor } from "@/showcase/account-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";

const { full, fresh, declined } = accountProfiles;
const hoods = [{ name: "Astoria", slug: "astoria" }, { name: "Greenpoint", slug: "greenpoint" }] as never[];

const entry: Entry = {
  id: "account-where", name: "Where you belong", group: "Members", source: "src/features/account/WhereCard.tsx",
  use: "Her pin on the collective's map: the neighborhood's centre, never an address. Edit opens its own neighborhood picker in the card, into the page's draft. The map's tiles load only on /account, so here it keeps its static pin.",
  render: () => (
    <Seeded data={accountSeeds}>
      <Stage title="A neighborhood with a map and a post" on="app" className="block">
        <WhereCard editor={editorFor(full)} userId="acct-full" hood="Astoria" approved hoodList={hoods} />
      </Stage>
      <Stage title="A neighborhood with no map yet" on="app" className="block">
        <WhereCard editor={editorFor({ ...full, neighborhood: "Greenpoint" })} userId="acct-full" hood="Greenpoint" approved hoodList={hoods} />
      </Stage>
      <Stage title="Editing: the picker in the card, chosen and none chosen" on="app" className="grid gap-8">
        <WhereCard editor={editorFor(full, ["where"])} userId="acct-full" hood="Astoria" approved hoodList={hoods} />
        <WhereCard editor={editorFor(fresh, ["where"])} userId="acct-fresh" hood={null} approved hoodList={hoods} />
      </Stage>
      <Stage title="None chosen: member, declined" on="app" className="grid gap-8 lg:grid-cols-2">
        <WhereCard editor={editorFor(fresh)} userId="acct-fresh" hood={null} approved hoodList={hoods} />
        <WhereCard editor={editorFor(declined)} userId="acct-declined" hood={null} approved={false} hoodList={hoods} />
      </Stage>
    </Seeded>
  ),
};
export default entry;
