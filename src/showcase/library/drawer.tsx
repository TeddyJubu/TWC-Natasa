import * as React from "react";
import { Drawer, Icon, IconButton } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

function Demo({ rows }: { rows: number }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Drawer
      open={open} onOpenChange={setOpen} label="Menu" closeLabel="Close menu" head={<p className="font-serif text-2xl/none">Menu</p>}
      trigger={<IconButton label="Open menu"><Icon name="menu" className="size-5" /></IconButton>}
    >
      {Array.from({ length: rows }, (_, i) => <button key={i} type="button" onClick={() => setOpen(false)} className="min-h-11 border-b border-air-rule px-4 text-left text-sm">Place {i + 1}</button>)}
    </Drawer>
  );
}

const entry: Entry = {
  id: "drawer", name: "Drawer", group: "Overlays", source: "src/ui/drawer.tsx",
  use: "A page's menu below lg. It slides in from the left and follows a swipe back; the admin menu and Mail's mailboxes.",
  render: () => (
    <Stage title="Open it" on="app">
      <State name="short"><Demo rows={6} /></State>
      <State name="long: the head stays"><Demo rows={30} /></State>
    </Stage>
  ),
};
export default entry;
