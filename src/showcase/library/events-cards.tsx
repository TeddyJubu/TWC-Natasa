import * as React from "react";
import { CategoryFilter, EmptyState, EventList, EventsSearch, EventsSkeleton, EventsTabs, EventsWidget, LoadMore } from "@/features/cal/events-ui";
import { Button } from "@/ui";
import { at, EVENTS, UPCOMING } from "@/showcase/events-fixtures";
import { Stage, State, type Entry } from "@/showcase/library-kit";

function Filters() {
  const [tab, setTab] = React.useState<"upcoming" | "past">("upcoming");
  const [category, setCategory] = React.useState<string | undefined>("Workshop");
  return (
    <div className="flex flex-col gap-5">
      <EventsTabs tab={tab} onChange={setTab} />
      <CategoryFilter categories={["Film", "Outdoors", "Supper", "Talk", "Workshop"]} value={category} onChange={setCategory} />
    </div>
  );
}

function More() {
  const [shown, setShown] = React.useState(8);
  const [busy, setBusy] = React.useState(false);
  return <LoadMore shown={shown} total={20} busy={busy} onClick={() => { setBusy(true); setTimeout(() => { setShown((n) => Math.min(n + 8, 20)); setBusy(false); }, 900); }} />;
}

const entry: Entry = {
  id: "events-cards", name: "Event list", group: "Events", source: "src/features/cal/events-ui.tsx",
  use: "/events, a business’s events and the home programme: one strip per event, marked going, full, cancelled or ended.",
  render: () => (
    <>
      <Stage title="Finding an event">
        <State name="search, empty"><div className="w-[min(100%,360px)]"><EventsSearch onChange={() => {}} /></div></State>
        <State name="search, results on the way"><div className="w-[min(100%,360px)]"><EventsSearch value="supper" busy onChange={() => {}} /></div></State>
        <State name="tabs and categories"><Filters /></State>
      </Stage>
      <Stage title="The list" className="block">
        <State name="every mark: going, few left, full, cancelled, members, elsewhere, ticketed" className="w-full">
          <EventList events={UPCOMING} going={new Set([EVENTS.open.uid])} />
        </State>
      </Stage>
      <Stage title="Past events" className="block">
        <State name="ended" className="w-full"><EventList events={[EVENTS.past, { ...EVENTS.past, uid: "specimen-past-2", slug: "autumn-salon", title: "Autumn salon", category: "Supper", coverSrc: null, startTime: at(-40, 18), endTime: at(-40, 21) }]} /></State>
      </Stage>
      <Stage title="Waiting, more, nothing">
        <State name="loading" className="w-[min(100%,520px)]"><div className="w-full"><EventsSkeleton /></div></State>
        <State name="show more"><More /></State>
        <State name="no events yet"><div className="w-[min(100%,520px)]"><EmptyState title="No events on the calendar yet.">We’ll post the next one here.</EmptyState></div></State>
        <State name="a search found nothing"><div className="w-[min(100%,520px)]"><EmptyState title="Nothing matches that."><p>Try another search or category.</p><Button variant="outline" size="caps" className="mt-4" onClick={() => {}}>Clear search</Button></EmptyState></div></State>
      </Stage>
      <Stage title="The embed (/embed/events)">
        <State name="the next few" className="w-[min(100%,420px)]"><div className="w-full"><EventsWidget events={[EVENTS.online, EVENTS.full, EVENTS.cancelled, EVENTS.ticketed]} /></div></State>
        <State name="nothing yet"><EventsWidget events={[]} /></State>
      </Stage>
    </>
  ),
};
export default entry;
