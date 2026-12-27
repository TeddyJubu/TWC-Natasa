import * as React from "react";
import { ComboField, Suggestions, type ComboOption } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const people: ComboOption[] = [
  { value: "m-ines", label: "Ines Moreau", description: "Astoria · member" },
  { value: "m-marisol", label: "Marisol Vega", description: "Sunnyside · member" },
  { value: "m-priya", label: "Priya Shah", description: "Woodside · imported" },
  { value: "m-dana", label: "Dana Okafor" },
];

function Pick({ start = "", disabled }: { start?: string; disabled?: boolean }) {
  const [value, setValue] = React.useState(start);
  return <ComboField label="Who is it?" options={people} value={value} onValueChange={(v) => setValue(v ?? "")} placeholder="Type a name" empty="No one by that name." disabled={disabled} className="w-72" />;
}

/** The list a field of its own opens under itself; here the pointer moves it. */
function Suggest() {
  const [active, setActive] = React.useState(0);
  return <div className="relative h-56 w-72"><Suggestions id="suggest-demo" label="Members" options={people.slice(0, 3)} active={active} onActive={setActive} onPick={() => {}} /></div>;
}

const entry: Entry = {
  id: "combobox", name: "ComboField", group: "Forms", source: "src/ui/combobox.tsx",
  use: "A choice from a long list that is found by typing: a member by name. Under 10 short options, use Select.",
  render: () => (
    <>
    <Stage title="States" on="app">
      <State name="empty, type to find"><Pick /></State>
      <State name="chosen"><Pick start="m-marisol" /></State>
      <State name="disabled"><Pick start="m-priya" disabled /></State>
    </Stage>
    <Stage title="Suggestions: the list alone, for a field that keeps the focus (the feed's @)" on="app"><State name="open"><Suggest /></State></Stage>
    </>
  ),
};
export default entry;
