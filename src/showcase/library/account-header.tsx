import { AccountHeader } from "@/features/account/AccountHeader";
import { AdminProofNotice } from "@/features/account/AccountSettings";
import { ConfirmHost } from "@/app/layout/ConfirmHost";
import { accountProfiles, accountSeeds, editorFor } from "@/showcase/account-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, State, type Entry } from "@/showcase/library-kit";
import portrait from "@/showcase/assets/member-elena.jpg";

const hoods = [{ name: "Astoria", slug: "astoria" }] as never[];

const entry: Entry = {
  id: "account-header", name: "Profile head", group: "Members", source: "src/features/account/AccountHeader.tsx",
  use: "Who she is, at the top of her own profile: her round portrait (press it to change it), her standing and number, her name, what she does and where, her card and Edit, whether the directory lists her, and her home post. Only what she has set. Her star and the point she is on stand beside it.",
  render: () => (
    <Seeded data={accountSeeds}>
      <ConfirmHost />
      <Stage title="Approved, with a portrait and a badge" on="app" className="block">
        <AccountHeader userId="acct-full" profile={accountProfiles.full} editor={editorFor(accountProfiles.full)} hoodList={hoods} avatar={portrait} applied />
      </Stage>
      <Stage title="Approved, nothing filled in yet: her initials" on="app" className="block">
        <AccountHeader userId="acct-fresh" profile={accountProfiles.fresh} editor={editorFor(accountProfiles.fresh)} hoodList={hoods} applied />
      </Stage>
      <Stage title="Waiting on a review" on="app" className="block">
        <AccountHeader userId="acct-pending" profile={accountProfiles.pending} editor={editorFor(accountProfiles.pending)} hoodList={hoods} applied />
      </Stage>
      <Stage title="Declined" on="app" className="block">
        <AccountHeader userId="acct-declined" profile={accountProfiles.declined} applied />
      </Stage>
      <Stage title="An admin with no membership" on="app" className="block">
        <AccountHeader userId="acct-admin" profile={accountProfiles.admin} applied={false} adminOnly editor={editorFor(accountProfiles.admin)} />
      </Stage>
      <Stage title="Why the admin pages wait, at the top of her page" on="app" className="block">
        <State name="two-step sign-in not set up" className="w-full max-w-3xl"><AdminProofNotice state="set-up" /></State>
        <State name="signed in without the code" className="w-full max-w-3xl"><AdminProofNotice state="sign-in-again" /></State>
      </Stage>
    </Seeded>
  ),
};
export default entry;
