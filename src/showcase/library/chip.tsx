import * as React from "react";
import { Button, Chip, Count, Flag, Icon, Stat, type ChipTone } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const TONES: [ChipTone, string][] = [["pending", "Pending"], ["ok", "Approved"], ["no", "Declined"], ["open", "Open"], ["always", "Always on"], ["featured", "Featured this week"], ["muted", "Draft"], ["outline", "Ended"]];
const STEPS: [ChipTone, string][] = [["pending", "Pending"], ["ok", "Approved"], ["no", "Declined"]];

/** The status, the count and the figure change while she looks. */
function LiveDemo() {
  const [step, setStep] = React.useState(0);
  const [n, setN] = React.useState(0);
  const [tone, word] = STEPS[step % 3];
  return (
    <div className="flex flex-col items-start gap-4">
      <div className="flex flex-wrap items-center gap-3"><Chip tone={tone}>{word}</Chip><Button size="compact" variant="outline" onClick={() => setStep(step + 1)}>Change the status</Button></div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="inline-flex min-w-28 items-center gap-2">Messages <Count value={n} /></span>
        <Button size="compact" variant="outline" onClick={() => setN(n + 1)}>One more</Button>
        <Button size="compact" variant="outline" onClick={() => setN(Math.max(0, n - 1))}>One less</Button>
      </div>
      <Stat value={n + 8} label="members" />
    </div>
  );
}

const entry: Entry = {
  id: "chip", name: "Chip, Flag, Count, Stat", group: "Display", source: "src/ui/chip.tsx",
  use: "A row’s state (Chip), a fact about a thing (Chip look=\"tag\"), what kind of thing it is (Flag; look=\"solid\" for the one that must not be missed, Admin), how many wait (Count), one big figure (Stat).",
  render: () => (
    <>
      {(["app", "public"] as const).map((on) => (
        <Stage key={on} title={`Tones, ${on} pages`} on={on}>
          <State name="status"><div className="flex flex-wrap gap-2">{TONES.map(([tone, word]) => <Chip key={tone} tone={tone}>{word}</Chip>)}</div></State>
          <State name='look="tag"'><div className="flex flex-wrap gap-2">{TONES.map(([tone, word]) => <Chip key={tone} look="tag" tone={tone}>{word}</Chip>)}</div></State>
        </Stage>
      ))}
      <Stage title="Facts and kinds" on="app">
        <State name="with an icon"><Chip look="tag" tone="outline"><Icon name="map-pin" weight="light" />Brooklyn, Queens and Manhattan</Chip></State>
        <State name="Flag"><div className="flex flex-wrap gap-2"><Flag>Ask</Flag><Flag>This week</Flag><Flag>Verified member</Flag></div></State>
        <State name='Flag look="solid"'><div className="flex flex-wrap gap-2"><Flag look="solid">Admin</Flag></div></State>
        <State name="Count"><div className="flex items-center gap-2"><Count value={3} /><Count value={12} tone="pending" /><Count value={120} /><Count value={3} size="sm" /><Count value={3} size="sm" tone="quiet" /><Count value={0} /></div></State>
        <State name="Stat"><Stat value={142} label="members" /></State>
        <State name="Stat, not known yet"><Stat value={null} label="members" /></State>
      </Stage>
      <Stage title="Changing while she looks" on="app"><LiveDemo /></Stage>
    </>
  ),
};
export default entry;
