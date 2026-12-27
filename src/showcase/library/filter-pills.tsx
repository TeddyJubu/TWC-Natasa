import * as React from "react";
import { FilterPill, FilterPills, type FilterPillsProps } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const o = (...names: string[]) => names.map((n) => ({ value: n, label: n }));
function Demo(props: Omit<FilterPillsProps<string>, "value" | "onChange">) {
  const [value, set] = React.useState(props.options[0]!.value);
  return <FilterPills {...props} value={value} onChange={set} />;
}
/** The counts change with the search, as the directory's do. */
function Counted() {
  const [value, set] = React.useState("All");
  const [narrow, setNarrow] = React.useState(false);
  return (
    <div className="flex w-full flex-col items-start gap-3">
      <FilterPills label="Neighborhood" size="xs" scrolls value={value} onChange={set}
        options={[["All", 48], ["Astoria", 13], ["Bed-Stuy", 9], ["Greenpoint", 11], ["Harlem", 6], ["Long Island City", 9]].map(([n, c]) => ({ value: String(n), label: n, count: narrow ? Math.ceil(Number(c) / 4) : Number(c) }))} />
      <button type="button" className="twc-link twc-hit text-sm" onClick={() => setNarrow(!narrow)}>{narrow ? "Clear the search" : "Search, so the counts change"}</button>
    </div>
  );
}

const entry: Entry = {
  id: "filter-pills", name: "FilterPill, FilterPills", group: "Navigation", source: "src/ui/filter.tsx",
  use: "Choosing one of a few that changes what is on the page: a filter, a view switch, monthly or yearly. Tabs are for views that each have a panel.",
  render: () => (
    <>
      <Stage title="Public pages: 44px, white">
        <State name="one row"><Demo label="Which events" options={o("Upcoming", "Past")} /></State>
        <State name="wrapping"><Demo label="Category" options={o("All", "Coffee Connection", "Happy hour", "Panel", "Workshop")} /></State>
        <State name="one alone, off"><FilterPill pressed={false}>6:30 PM</FilterPill></State>
        <State name="on"><FilterPill pressed>7:00 PM</FilterPill></State>
        <State name="disabled"><FilterPill pressed={false} disabled>7:30 PM</FilterPill></State>
      </Stage>
      <Stage title="On an ink-free field and on stone" className="bg-sb-cream"><Demo label="View as" options={o("List", "Calendar")} /></Stage>
      <Stage title="Signed-in tools: 36px and 32px, 44px on a phone" on="app">
        <State name='size="sm"'><Demo label="Area" size="sm" options={o("All", "North Brooklyn", "Western Queens")} /></State>
        <State name='size="xs", counts, one sliding line on a phone' className="w-full"><Counted /></State>
        <State name="fills: two and two on a phone" className="w-full"><Demo label="Feed" size="xs" fills className="max-sm:w-full" options={o("All posts", "Astoria", "Asks & offers", "Events")} /></State>
      </Stage>
      <Stage title='look="words"'>
        <State name="dots"><Demo label="Billing" look="words" dots options={o("Monthly", "Yearly, about two months free")} /></State>
        <State name="a form’s radios"><Demo label="What kind of post" look="words" name="demo-kind" options={o("Update", "Ask", "Offer", "Event")} /></State>
      </Stage>
      <Stage title='look="chip" · the feed’s filters' on="app"><Demo label="Filter the feed" look="chip" options={o("All posts", "Astoria", "Asks & offers", "Events")} /></Stage>
      <Stage title='FilterPill look="soft" · a composer’s kinds'>
        <State name="off"><FilterPill look="soft" pressed={false}>Event</FilterPill></State>
        <State name="on"><FilterPill look="soft" pressed>Ask</FilterPill></State>
        <State name="disabled"><FilterPill look="soft" pressed={false} disabled>Offer</FilterPill></State>
      </Stage>
      <Stage title='look="list"'><Demo label="Teams" look="list" className="w-64" options={o("The Collective", "Constellation leads", "Advisors")} /></Stage>
    </>
  ),
};
export default entry;
