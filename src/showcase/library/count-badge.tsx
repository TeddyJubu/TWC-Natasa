import * as React from "react";
import { Count, CountBadge } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

function Demo() {
  const [n, set] = React.useState(3);
  return (
    <div className="flex items-center gap-4">
      <span>Inbox <CountBadge value={n} label="waiting" /></span><span>Showing <Count value={n} /> of 12</span>
      <button type="button" className="twc-link twc-hit text-sm" onClick={() => set(n + 1)}>More</button>
      <button type="button" className="twc-link twc-hit text-sm" onClick={() => set(Math.max(0, n - 1))}>Fewer</button>
    </div>
  );
}
const entry: Entry = {
  id: "count-badge", name: "Count, CountBadge", group: "Navigation", source: "src/ui/count.tsx",
  use: "A number that changes while she looks: it rises in when it grows, drops in when it falls. The badge is how much waits on her; at none it is gone.",
  render: () => (
    <Stage title="Change it" on="app">
      <State name="interactive"><Demo /></State>
      <State name="one digit"><CountBadge value={3} label="waiting" /></State>
      <State name="three digits"><CountBadge value={128} label="waiting" /></State>
    </Stage>
  ),
};
export default entry;
