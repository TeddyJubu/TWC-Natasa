import * as React from "react";
import { Steps } from "@/ui";
import { Stage, type Entry } from "@/showcase/library-kit";

const NAMES = ["About", "Work", "Community", "Events", "Contact", "Guidelines", "Finish"];
function Demo() {
  const [step, set] = React.useState(3);
  return (
    <div className="flex w-full flex-col gap-3">
      <Steps label="Application sections" names={NAMES} step={step} />
      <p className="flex gap-4 text-sm"><button type="button" className="twc-link twc-hit" onClick={() => set(Math.max(1, step - 1))}>Back</button><button type="button" className="twc-link twc-hit" onClick={() => set(Math.min(7, step + 1))}>On</button>{NAMES[step - 1]}</p>
    </div>
  );
}
const entry: Entry = {
  id: "steps", name: "Steps", group: "Navigation", source: "src/ui/steps.tsx",
  use: "How far through a long form she is, over the form. The words beside it are the form’s own.",
  render: () => <Stage title="Third of seven"><Demo /></Stage>,
};
export default entry;
