import * as React from "react";
import { EveBarButton, EveDockView } from "@/features/eve/EveLauncher";
import { Icon, IconButton } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

/** The corner button shows from lg (eve-dock.css), and below 40rem the open panel is the whole screen and stops the page
 *  scrolling: the workbench draws the dock only from lg, as the admin pages do. */
const LG = "(min-width: 64rem)";
const watch = (change: () => void) => {
  const query = window.matchMedia(LG);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};
const useWide = () => React.useSyncExternalStore(watch, () => window.matchMedia(LG).matches, () => false);

/** The dock in a box: `transform` makes the box the containing block, so the fixed dock sits in its corner. */
function Dock({ open: first }: { open: boolean }) {
  const [open, setOpen] = React.useState(first);
  return (
    <div className="relative h-[50rem] w-full overflow-hidden border border-dashed border-ink/30 [transform:translateZ(0)]">
      <EveDockView open={open} onOpenChange={setOpen} onEscape={() => setOpen(false)}>
        <div className="grid h-full place-items-center p-6 text-center text-sm text-ink-muted">The chat draws here (see Eve: the chat).</div>
      </EveDockView>
    </div>
  );
}

function Corner({ open }: { open: boolean }) {
  return useWide() ? <Dock open={open} /> : <p className="max-w-80 text-sm text-ink-muted">Below lg Eve opens from the menu bar’s button, and on a phone the chat is the whole screen.</p>;
}

const entry: Entry = {
  id: "eve-launcher", name: "Eve: the launcher", group: "Eve", source: "src/features/eve/EveLauncher.tsx",
  use: "How Eve opens: from lg a button in the corner with the panel over it; below lg a button in the admin menu bar.",
  render: () => (
    <>
      <Stage title="EveBarButton, in the menu bar" on="app">
        <State name="beside the menu button">
          <div className="flex items-center gap-2 border-b border-ink pb-2">
            <EveBarButton />
            <IconButton label="Open menu"><Icon name="menu" className="size-5" /></IconButton>
          </div>
        </State>
      </Stage>
      <Stage title="EveDockView, the corner" on="app" className="grid grid-cols-1 gap-y-10">
        <State name="closed" className="w-full"><Corner open={false} /></State>
        <State name="open" className="w-full"><Corner open /></State>
      </Stage>
    </>
  ),
};
export default entry;
