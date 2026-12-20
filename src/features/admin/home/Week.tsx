// The next seven days: today first, then what is coming and how full it is. Look: week.css.
import { useQuery } from "@tanstack/react-query";
import { adminCalEventsQuery } from "@/features/cal/queries";
import { formatDay } from "@/features/cal/time";
import { Empty, QueryGate } from "@/ui";
import { Block, Line } from "./block";

/** The events Home reads: one page of what is coming, soonest first. */
export const HOME_EVENTS = { tab: "upcoming", skip: 0, take: 20 } as const;

export function Week() {
  const events = useQuery({ ...adminCalEventsQuery(HOME_EVENTS), retry: false });
  return (
    <Block id="home-week" title="Next seven days" more={{ page: "events", label: "All events" }}>
      <QueryGate query={events} what="the events" rows={3}>
        {({ events: list }) => (list.length === 0 ? <Empty>Nothing is coming up.</Empty> : (
          <ul className="ah-lines">
            {list.slice(0, 5).map((e) => <Line key={e.uid} label={e.title} note={formatDay({ iso: e.startTime, timeZone: e.timeZone })} value={e.goingCount} />)}
          </ul>
        ))}
      </QueryGate>
    </Block>
  );
}
