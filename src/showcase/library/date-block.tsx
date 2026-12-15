import { DateBlock } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const when = { month: "Dec", day: "14", weekday: "Mon" };
const entry: Entry = {
  id: "date-block", name: "DateBlock", group: "Display", source: "src/ui/date-block.tsx",
  use: "The date of a thing in a list, as a square beside its name. As wide as its column; the words beside it say the date for a screen reader.",
  render: () => (
    <Stage title="Tones" on="app">
      <State name="plain"><DateBlock when={when} className="w-18" /></State>
      <State name="lime: it’s settled"><DateBlock when={when} tone="lime" className="w-18" /></State>
      <State name="grey: over, or not to be"><DateBlock when={when} tone="grey" className="w-18" /></State>
      <State name="88px column"><DateBlock when={{ ...when, day: "8" }} className="w-22" /></State>
    </Stage>
  ),
};
export default entry;
