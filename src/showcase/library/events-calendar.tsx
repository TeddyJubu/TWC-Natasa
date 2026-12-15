import * as React from "react";
import { MonthCalendar, MonthCalendarPlaceholder } from "@/features/cal/calendar";
import { shiftMonth } from "@/features/cal/time";
import type { CalEvent } from "@/features/cal/types";
import { EVENTS } from "@/showcase/events-fixtures";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const THIS_MONTH = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }).slice(0, 7);
/** An event on day `d` of `month` at 7pm in New York (23:00 UTC), keeping the fixture's other fields. */
const on = (from: CalEvent, month: string, d: number, title = from.title, more: Partial<CalEvent> = {}): CalEvent => {
  const start = `${month}-${String(d).padStart(2, "0")}T23:00:00Z`;
  return { ...from, uid: `${from.uid}-${month}-${d}-${title}`, title, startTime: start, endTime: new Date(Date.parse(start) + 2 * 3_600_000).toISOString(), ...more };
};
const monthOf = (month: string): CalEvent[] => [
  on(EVENTS.online, month, 3),
  on(EVENTS.open, month, 8),
  on(EVENTS.fewLeft, month, 8, "Zine swap"),
  on(EVENTS.full, month, 8, "Late-night swim"),
  on(EVENTS.cancelled, month, 14),
  on(EVENTS.past, month, 21, "Book club: spring list"),
  on(EVENTS.elsewhere, month, 27),
];
const CATEGORIES = [...new Set(Object.values(EVENTS).map((e) => e.category!))].sort();

/** A month that moves: the arrows and Today work, and every month has the same programme. */
function Month({ start = THIS_MONTH, empty = false, next, open = false }: { start?: string; empty?: boolean; next?: CalEvent | null; open?: boolean }) {
  const [month, setMonth] = React.useState(start);
  const box = React.useRef<HTMLDivElement>(null);
  // "Open the day": the busiest day's list, as a press of its "+1 more" opens it.
  React.useEffect(() => { if (open) box.current?.querySelector<HTMLButtonElement>('[data-day$="-08"] .twc-cal__more')?.click(); }, [open]);
  return (
    <div ref={box} className="w-full max-w-[1040px]">
      <MonthCalendar month={month} events={empty ? [] : monthOf(month)} onMonthChange={setMonth} categories={CATEGORIES} next={next}
        going={new Set(empty ? [] : [monthOf(month)[1]!.uid])} />
    </div>
  );
}

const entry: Entry = {
  id: "events-calendar", name: "Month calendar", group: "Events", source: "src/features/cal/calendar.tsx",
  use: "/events as a calendar and the members’ /calendar: a month of events by category, a day’s list on a phone.",
  render: () => (
    <>
      <Stage title="A month" className="block">
        <State name="events, one going, one cancelled, a busy day"><Month /></State>
      </Stage>
      <Stage title="A day opened" className="block">
        <State name="the day’s list"><Month open /></State>
      </Stage>
      <Stage title="Nothing this month" className="flex-col items-stretch">
        <State name="the next event is later"><Month start={shiftMonth(THIS_MONTH, -2)} empty next={on(EVENTS.open, THIS_MONTH, 8)} /></State>
        <State name="nothing announced after it"><Month start={shiftMonth(THIS_MONTH, 6)} empty next={null} /></State>
      </Stage>
      <Stage title="Before the month loads" className="block">
        <State name="placeholder"><div className="w-full max-w-[1040px]"><MonthCalendarPlaceholder month={THIS_MONTH} /></div></State>
      </Stage>
    </>
  ),
};
export default entry;
