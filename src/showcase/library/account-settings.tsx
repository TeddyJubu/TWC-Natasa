import { AccountSettings, PasswordForm } from "@/features/account/AccountSettings";
import { DeleteAccountForm } from "@/features/account/DeleteAccount";
import { DoneNote } from "@/ui";
import { AccountAuthContext } from "@/features/account/account-auth";
import { accountSeeds, inertAccountAuth } from "@/showcase/account-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const none = () => {};
const stay = (e: React.FormEvent) => e.preventDefault();
const box = "w-full max-w-[560px]";

const entry: Entry = {
  id: "account-settings", name: "Account settings", group: "Members", source: "src/features/account/AccountSettings.tsx",
  use: "How she signs in and her account: changing her password and deleting her account each open a form in their own row.",
  render: () => (
    <Seeded data={accountSeeds}>
      {/* Its password and deletion rows talk to Better Auth as whoever is signed in: here they get a stand-in that refuses. */}
      <AccountAuthContext.Provider value={inertAccountAuth}>
        <Stage title="The card" on="app" className="block">
          <AccountSettings email="ines@example.invalid" />
        </Stage>
      </AccountAuthContext.Provider>
      <Stage title="Change password" on="app">
        <State name="open" className={box}><PasswordForm busy={false} error={null} onSubmit={stay} onCancel={none} /></State>
        <State name="refused" className={box}><PasswordForm busy={false} error="That current password didn’t match. Try again." onSubmit={stay} onCancel={none} /></State>
        <State name="busy" className={box}><PasswordForm busy error={null} onSubmit={stay} onCancel={none} /></State>
        <State name="done" className={box}><DoneNote show>Password changed. Your other devices are signed out.</DoneNote></State>
      </Stage>
      <Stage title="Delete my account" on="app">
        <State name="with a password" className={box}><DeleteAccountForm hasPassword busy={false} error={null} onSubmit={stay} onCancel={none} /></State>
        <State name="Google only" className={box}><DeleteAccountForm hasPassword={false} busy={false} error={null} onSubmit={stay} onCancel={none} /></State>
        <State name="refused" className={box}><DeleteAccountForm hasPassword busy={false} error="That password didn’t match. Try again." onSubmit={stay} onCancel={none} /></State>
        <State name="busy" className={box}><DeleteAccountForm hasPassword busy error={null} onSubmit={stay} onCancel={none} /></State>
      </Stage>
    </Seeded>
  ),
};
export default entry;
