import * as React from "react";
import { Field, MultiSelect, Select } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

function Several({ start }: { start: string[] }) {
  const [value, setValue] = React.useState(start);
  return <Field label="Neighborhoods" className="w-full"><MultiSelect value={value} onValueChange={setValue} placeholder="Choose any">{["Greenpoint", "Williamsburg", "Bushwick", "Astoria"].map((n) => <option key={n}>{n}</option>)}</MultiSelect></Field>;
}
const areas = (
  <>
    <option value="">Choose an area</option>
    <optgroup label="Brooklyn"><option>Greenpoint</option><option>Williamsburg</option><option>Red Hook</option></optgroup>
    <optgroup label="Queens"><option>Astoria</option><option>Long Island City</option><option disabled>Ridgewood</option></optgroup>
  </>
);
const box = "w-72 max-w-full";

const entry: Entry = {
  id: "select", name: "Select", group: "Forms", source: "src/ui/select.tsx",
  use: "One answer of more than about six, or several of them (MultiSelect). Fewer read better as Choices.",
  render: () => (
    <>
      {(["public", "app"] as const).map((on) => (
        <Stage key={on} title={`States, ${on} pages`} on={on}>
          <State name="nothing chosen" className={box}><Field label="Area" className="w-full"><Select>{areas}</Select></Field></State>
          <State name="chosen" className={box}><Field label="Area" className="w-full"><Select defaultValue="Astoria">{areas}</Select></Field></State>
          <State name="error" className={box}><Field label="Area" error="Choose your area." announce={false} className="w-full"><Select>{areas}</Select></Field></State>
          <State name="disabled" className={box}><Field label="Area" className="w-full"><Select disabled defaultValue="Astoria">{areas}</Select></Field></State>
          <State name="MultiSelect" className={box}><Several start={["Greenpoint", "Astoria"]} /></State>
          <State name="compact" className={box}><Select compact aria-label="Sort" defaultValue="new"><option value="new">Newest first</option><option value="old">Oldest first</option></Select></State>
        </Stage>
      ))}
    </>
  ),
};
export default entry;
