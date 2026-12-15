import * as React from "react";
import { ActivityPanel } from "@/features/admin/ActivityPanel";
import { adminSeeds } from "@/showcase/admin-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { NothingLeaves } from "@/showcase/events-kit";
import { Stage, type Entry } from "@/showcase/library-kit";

/** The admin pages are drawn in the browser, never on the server: a time is read in the admin's own zone, so the
 *  specimen waits for the browser too rather than drawing the server's zone first. */
function InBrowser({ children }: { children: React.ReactNode }) {
  const [here, setHere] = React.useState(false);
  React.useEffect(() => setHere(true), []);
  return here ? children : null;
}

const entry: Entry = {
  id: "admin-activity", name: "Activity", group: "Admin", source: "src/features/admin/ActivityPanel.tsx",
  use: "/admin/activity: every admin and system action, newest first, a plain sentence each, with Show more.",
  render: () => (
    <NothingLeaves><Seeded data={adminSeeds}>
      <Stage title="The panel" on="app" className="block"><InBrowser><ActivityPanel /></InBrowser></Stage>
    </Seeded></NothingLeaves>
  ),
};
export default entry;
