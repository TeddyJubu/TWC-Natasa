import { OnYourPage, Standing } from "@/features/account/ProfileView";
import { PortfolioGallery } from "@/features/portfolio/PortfolioGallery";
import type { Profile } from "@/features/members/queries";
import { ConfirmHost } from "@/app/layout/ConfirmHost";
import { accountProfiles, accountSeeds, portfolioPhotos } from "@/showcase/account-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";
import portrait from "@/showcase/assets/member-elena.jpg";

const none = () => {};
const Page = ({ profile, avatar, adminOnly }: { profile: Profile; avatar?: string; adminOnly?: boolean }) => (
  <div className="me-card3">
    <div className="me-col"><OnYourPage userId={profile.id} profile={profile} avatar={avatar} adminOnly={adminOnly} editor={{ add: none }} onPreview={none} /></div>
    <div className="me-col"><Standing userId={profile.id} profile={profile} admin={!!adminOnly} /></div>
  </div>
);

const entry: Entry = {
  id: "account-profile", name: "On your page", group: "Members", source: "src/features/account/ProfileView.tsx",
  use: "What members read on her page, beside the cards that change it: her cover image, About, what she helps with and looks for, her portfolio and recommendations and her event passport. Beside it, her month (Business) or the way to Business (Member).",
  render: () => (
    <Seeded data={accountSeeds}>
      <ConfirmHost />
      <Stage title="A Member, filled in (press Add a photo)" on="app" className="block"><Page profile={{ ...accountProfiles.full, looking_for: "Contractors in Queens, photographers, ambassadors" }} avatar={portrait} /></Stage>
      <Stage title="A Business member: this month, and her spotlight" on="app" className="block"><Page profile={{ ...accountProfiles.full, id: "acct-business", tier: "business" }} avatar={portrait} /></Stage>
      <Stage title="Nothing filled in yet" on="app" className="block"><Page profile={accountProfiles.fresh} /></Stage>
      <Stage title="Waiting on a review" on="app" className="block"><Page profile={accountProfiles.pending} /></Stage>
      <Stage title="An admin with no membership: what she has filled in" on="app" className="block"><Page profile={accountProfiles.admin} adminOnly /></Stage>
      <Stage title="Portfolio on her page, as other members see it" on="app" className="block"><PortfolioGallery photos={portfolioPhotos} label="Ines’s portfolio" /></Stage>
    </Seeded>
  ),
};
export default entry;
