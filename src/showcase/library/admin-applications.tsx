import * as React from "react";
import { ApplicationsPanel } from "@/features/admin/ApplicationsPanel";
import { DeclineDialog } from "@/features/admin/DeclineDialog";
import { adminSeeds } from "@/showcase/admin-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { NothingLeaves } from "@/showcase/events-kit";
import { Stage, State, type Entry } from "@/showcase/library-kit";
import { Button } from "@/ui";

/** The decline question, opened from a button as Applications opens it. */
function Decline() {
  const [open, setOpen] = React.useState(false);
  const [said, setSaid] = React.useState("");
  return (
    <div className="grid gap-2">
      <Button variant="outline" size="compact" onClick={() => setOpen(true)}>Decline</Button>
      {said && <p className="text-sm text-muted-foreground">{said}</p>}
      {open && (
        <DeclineDialog subject="June Park’s application" name="June" email="june@example.com"
          onDecline={(mail) => { setOpen(false); setSaid(mail ? "Declined, with the email." : "Declined, no email."); }} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}

const entry: Entry = {
  id: "admin-applications", name: "Applications, DeclineDialog", group: "Admin", source: "src/features/admin/ApplicationsPanel.tsx",
  use: "/admin/applications: each application with its answers, notes and logged calls, approved or declined from its row.",
  render: () => (
    <NothingLeaves><Seeded data={adminSeeds}>
      <Stage title="The panel" on="app" className="block"><ApplicationsPanel /></Stage>
      <Stage title="DeclineDialog" on="app"><State name="press Decline"><Decline /></State></Stage>
    </Seeded></NothingLeaves>
  ),
};
export default entry;
