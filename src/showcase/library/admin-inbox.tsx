import { InboxPanel, InboxRow } from "@/features/admin/InboxPanel";
import { adminInbox, adminSeeds } from "@/showcase/admin-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { NothingLeaves } from "@/showcase/events-kit";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "admin-inbox", name: "Inbox, InboxRow", group: "Admin", source: "src/features/admin/InboxPanel.tsx",
  use: "/admin/inbox: contact messages, partnership inquiries and event requests, with Needs attention or Archived as the view.",
  render: () => (
    <NothingLeaves><Seeded data={adminSeeds}>
      <Stage title="The panel" on="app" className="block"><InboxPanel /></Stage>
      <Stage title="InboxRow" on="app" className="block">
        <State name="archived" className="w-full"><ul className="w-full list-none p-0"><InboxRow message={adminInbox[adminInbox.length - 1]!} /></ul></State>
      </Stage>
    </Seeded></NothingLeaves>
  ),
};
export default entry;
