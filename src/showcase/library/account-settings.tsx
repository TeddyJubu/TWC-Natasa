import { AccountSettings, PasswordForm } from "@/features/account/AccountSettings";
import { DeleteAccountForm } from "@/features/account/DeleteAccount";
import { SignInStep } from "@/features/auth/SignInStep";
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
  use: "How she signs in, step by step, then what we email her and deleting her account. Changing her password and deleting her account each open a form in their place.",
  render: () => (
    <Seeded data={accountSeeds}>
      {/* Its password and deletion rows talk to Better Auth as whoever is signed in: here they get a stand-in that refuses. */}
      <AccountAuthContext.Provider value={inertAccountAuth}>
        <Stage title="A member: two steps" on="app" className="block">
          <AccountSettings email="ines@example.invalid" />
        </Stage>
      </AccountAuthContext.Provider>
      {(["sign-in-again", "on"] as const).map((secondFactor) => (
        <Seeded key={secondFactor} data={[[["viewer"], { signedIn: true, member: true, admin: secondFactor === "on", secondFactor }]]}>
          <AccountAuthContext.Provider value={inertAccountAuth}>
            <Stage title={secondFactor === "on" ? "An admin: all three steps" : "An admin signed in without the code"} on="app" className="block">
              <AccountSettings email="vera@example.invalid" />
            </Stage>
          </AccountAuthContext.Provider>
        </Seeded>
      ))}
      <Stage title="One step, as it stands" on="app" className="block">
        <ol className="me-steps">
          <SignInStep n={1} name="Email" state="set" title="vera@example.invalid"><p>The address we know her by.</p></SignInStep>
          <SignInStep n={2} name="Two-step sign-in" state="open" title="Not set up"><p>The one she is asked to do.</p></SignInStep>
          <SignInStep name="Admin pages" state="locked" title="Locked" last><p>What the steps open.</p></SignInStep>
        </ol>
      </Stage>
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
