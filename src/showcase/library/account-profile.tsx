import { AccountHeader } from "@/features/account/AccountHeader";
import { ProfileView } from "@/features/account/ProfileView";
import { PortfolioGallery } from "@/features/portfolio/PortfolioGallery";
import type { Profile } from "@/features/members/queries";
import { ConfirmHost } from "@/app/layout/ConfirmHost";
import { accountProfiles, accountSeeds, portfolioPhotos } from "@/showcase/account-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";
import portrait from "@/showcase/assets/member-elena.jpg";

const none = () => {};
const Page = ({ profile, avatar, adminOnly }: { profile: Profile; avatar?: string; adminOnly?: boolean }) => (
  <AccountHeader userId={profile.id} profile={profile} avatar={avatar} applied={!adminOnly} adminOnly={adminOnly}>
    <ProfileView userId={profile.id} profile={profile} avatar={avatar} applied={!adminOnly} admin={adminOnly} editor={{ add: none }} onPreview={none} />
  </AccountHeader>
);

const entry: Entry = {
  id: "account-profile", name: "My profile", group: "Members", source: "src/features/account/ProfileView.tsx",
  use: "My profile as the canvas draws it, over the cards that change it: About, what she helps with and looks for, her portfolio and recommendations, then her event passport, who sees her, her month (Business) or the way to Business (Member), and her member card.",
  render: () => (
    <Seeded data={accountSeeds}>
      <ConfirmHost />
      <Stage title="A Member, filled in (press Add a photo, Show my card)" on="app" className="block"><Page profile={{ ...accountProfiles.full, looking_for: "Contractors in Queens, photographers, ambassadors" }} avatar={portrait} /></Stage>
      <Stage title="A Business member: this month, and her spotlight" on="app" className="block"><Page profile={{ ...accountProfiles.full, id: "acct-business", tier: "business" }} avatar={portrait} /></Stage>
      <Stage title="Nothing filled in yet" on="app" className="block"><Page profile={accountProfiles.fresh} /></Stage>
      <Stage title="Waiting on a review" on="app" className="block"><Page profile={accountProfiles.pending} /></Stage>
      <Stage title="An admin with no membership: what she has filled in, and who sees it" on="app" className="block"><Page profile={accountProfiles.admin} adminOnly /></Stage>
      <Stage title="Portfolio on her page, as other members see it" on="app" className="block"><PortfolioGallery photos={portfolioPhotos} label="Ines’s portfolio" /></Stage>
    </Seeded>
  ),
};
export default entry;
