import { AccountHeader } from "@/features/account/AccountHeader";
import { ConfirmHost } from "@/app/layout/ConfirmHost";
import { accountProfiles, accountSeeds } from "@/showcase/account-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";
import portrait from "@/showcase/assets/member-elena.jpg";

const none = () => {};

const entry: Entry = {
  id: "account-header", name: "Profile head", group: "Members", source: "src/features/account/AccountHeader.tsx",
  use: "The top of her own profile: her colours, her round portrait (press it to change it), her name, and only the facts she has.",
  render: () => (
    <Seeded data={accountSeeds}>
      <ConfirmHost />
      <Stage title="Approved, with a portrait, a headshot booked and an event ahead" on="app" className="block">
        <AccountHeader userId="acct-full" profile={accountProfiles.full} avatar={portrait} onPreview={none} applied />
      </Stage>
      <Stage title="Approved, nothing filled in yet: her initials" on="app" className="block">
        <AccountHeader userId="acct-fresh" profile={accountProfiles.fresh} onPreview={none} applied />
      </Stage>
      <Stage title="Waiting on a review" on="app" className="block">
        <AccountHeader userId="acct-pending" profile={accountProfiles.pending} onPreview={none} applied />
      </Stage>
      <Stage title="Declined" on="app" className="block">
        <AccountHeader userId="acct-declined" profile={accountProfiles.declined} onPreview={none} applied />
      </Stage>
    </Seeded>
  ),
};
export default entry;
