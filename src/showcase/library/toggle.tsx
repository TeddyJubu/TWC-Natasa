import * as React from "react";
import { Switch, Toggle } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

/** Press it: the change is kept for a second, as a save over the network is. */
function SavingDemo() {
  const [on, setOn] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (!busy) return undefined;
    const t = setTimeout(() => setBusy(false), 1200);
    return () => clearTimeout(t);
  }, [busy]);
  return <Toggle label="Show me in the directory" description="Members can find you by name, craft and neighborhood." checked={on} busy={busy} onCheckedChange={(next) => { setOn(next); setBusy(true); }} />;
}
const row = "w-96 max-w-full [&>label]:w-full [&>label]:bg-sb-paper";

const entry: Entry = {
  id: "toggle", name: "Toggle", group: "Forms", source: "src/ui/toggle.tsx",
  use: "A setting that takes effect at once, with no Save. Inside a form that has one, use a Checkbox.",
  render: () => (
    <>
      {(["public", "app"] as const).map((on) => (
        <Stage key={on} title={`States, ${on} pages`} on={on}>
          <State name="off" className={row}><Toggle label="Weekly letter" description="Every Sunday evening." /></State>
          <State name="on" className={row}><Toggle label="Weekly letter" description="Every Sunday evening." defaultChecked /></State>
          <State name="busy" className={row}><Toggle label="Weekly letter" description="Every Sunday evening." checked busy /></State>
          <State name="disabled" className={row}><Toggle label="Weekly letter" description="Every Sunday evening." disabled /></State>
        </Stage>
      ))}
      <Stage title="Saving as it changes" on="app"><State name="press me" className={row}><SavingDemo /></State></Stage>
      <Stage title="Compact, and the switch alone" on="app">
        <State name="compact"><Toggle compact label="Required" defaultChecked /></State>
        <State name="compact off"><Toggle compact label="Required" /></State>
        <State name="compact busy"><Toggle compact label="Required" checked busy /></State>
        <State name="Switch"><Switch aria-label="Forward mail" /></State>
        <State name="Switch on"><Switch aria-label="Forward mail" defaultChecked /></State>
      </Stage>
    </>
  ),
};
export default entry;
