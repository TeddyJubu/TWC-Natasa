import { DirectoryCard, MembershipCard, VisibilityCard, WordsCard } from "@/features/account/ProfileCards";
import { accountProfiles, accountSeeds, editorFor } from "@/showcase/account-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";

const { full, fresh, pending, declined } = accountProfiles;
const hoods = [{ name: "Astoria", slug: "astoria" }, { name: "Greenpoint", slug: "greenpoint" }] as never[];

const entry: Entry = {
  id: "account-cards", name: "Profile cards", group: "Members", source: "src/features/account/ProfileCards.tsx",
  use: "The cards on /account: who can see her, her directory entry, her own words and her standing. Each opens in place to edit; the page's save bar keeps the change.",
  render: () => (
    <Seeded data={accountSeeds}>
      <Stage title="Who can see her card: listed, hidden, waiting, declined" on="app" className="grid gap-8 lg:grid-cols-2">
        <VisibilityCard editor={editorFor(full)} profile={full} />
        <VisibilityCard editor={editorFor({ ...full, directory_visible: false })} profile={full} />
        <VisibilityCard editor={editorFor(pending)} profile={pending} />
        <VisibilityCard editor={editorFor(declined)} profile={declined} />
      </Stage>
      <Stage title="Directory card: filled in, empty, editing" on="app" className="grid gap-8">
        <DirectoryCard editor={editorFor(full)} userId="acct-full" logoPath={null} hoodList={hoods} />
        <DirectoryCard editor={editorFor(fresh)} userId="acct-fresh" logoPath={null} hoodList={hoods} />
        <DirectoryCard editor={editorFor(full, ["directory"])} userId="acct-full" logoPath={null} hoodList={hoods} />
      </Stage>
      <Stage title="In her words: read, empty, editing" on="app" className="grid gap-8">
        <WordsCard editor={editorFor(full)} userId="acct-full" />
        <WordsCard editor={editorFor(fresh)} userId="acct-fresh" />
        <WordsCard editor={editorFor(full, ["words"])} userId="acct-full" />
      </Stage>
      <Stage title="Membership: approved with billing, waiting, not yet applied" on="app" className="grid gap-8 lg:grid-cols-3">
        <MembershipCard profile={full} applied />
        <MembershipCard profile={pending} applied appliedAt="2026-12-16T15:04:00.000Z" />
        <MembershipCard profile={{ ...pending, neighborhood: "" }} applied={false} />
      </Stage>
    </Seeded>
  ),
};
export default entry;
