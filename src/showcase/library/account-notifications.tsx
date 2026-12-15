import { NotificationPrefs } from "@/features/notifications/NotificationPrefs";
import { PushSettings } from "@/features/notifications/PushSettings";
import { PushDriverContext } from "@/features/notifications/push-driver";
import { accountSeeds, inertPush, pushBlockedSeeds, pushOnSeeds } from "@/showcase/account-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";

// No "off" state: its button asks the browser to subscribe, and a specimen subscribes to nothing.
const entry: Entry = {
  id: "account-notifications", name: "Notification choices", group: "Members", source: "src/features/notifications/NotificationPrefs.tsx",
  use: "Account → Notifications: one row per group, its email choice and its bell box, saved as she changes them; then this device's notifications and her devices.",
  // Turning off acts on the browser itself, whatever device a specimen shows: every stage gets an inert driver.
  render: () => (
    <PushDriverContext.Provider value={inertPush}>
      <Stage title="A member’s choices, push off on the server" on="app" className="block max-w-[62ch]">
        <Seeded data={accountSeeds}><NotificationPrefs /></Seeded>
      </Stage>
      <Stage title="Push on for this device: each group gains Notify my devices" on="app" className="block max-w-[62ch]">
        <Seeded data={pushOnSeeds}><NotificationPrefs /></Seeded>
      </Stage>
      <Stage title="Blocked in this browser, one other device" on="app" className="block max-w-[62ch]">
        <Seeded data={pushBlockedSeeds}><PushSettings /></Seeded>
      </Stage>
    </PushDriverContext.Provider>
  ),
};
export default entry;
