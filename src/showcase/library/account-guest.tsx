import { BringAGuest } from "@/features/guest-invites/BringAGuest";
import { accountSeeds } from "@/showcase/account-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "account-guest", name: "Bring a guest", group: "Events", source: "src/features/guest-invites/BringAGuest.tsx",
  use: "On an event's page: a member invites one friend, sees where the invitation stands, and can withdraw it.",
  render: () => (
    <Seeded data={accountSeeds}>
      <Stage title="Each state" className="grid gap-8 lg:grid-cols-2">
        {(["open", "invited", "accepted", "locked"] as const).map((k) => (
          <State key={k} name={k} className="w-full"><BringAGuest eventUid={`acct-${k}`} className="w-full" /></State>
        ))}
      </Stage>
    </Seeded>
  ),
};
export default entry;
