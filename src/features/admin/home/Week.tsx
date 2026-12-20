// The next seven days: a diary strip, today first, then the events to come and how full each one is. Look: week.css.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { publicLocation } from "@/features/cal/event-state";
import { adminCalEventsQuery } from "@/features/cal/queries";
import { RSVP_PLACE_NAME, type AdminCalEvent } from "@/features/cal/types";
import { ButtonLink, Chip, Empty, Icon, QueryGate, Skeleton } from "@/ui";
import { PageLink } from "./block";
import { dayOfEvent, diaryDay, eventTime, sevenDays, type DiaryDay } from "./week-days";

/** The events Home reads: one page of what is coming, soonest first. */
export const HOME_EVENTS = { tab: "upcoming", skip: 0, take: 20 } as const;
/** How many the list shows, and how many a day has room to name. */
const LISTED = 5, NAMED = 2;

export function Week() {
  const events = useQuery({ ...adminCalEventsQuery(HOME_EVENTS), retry: false });
  const now = Date.now();
  const days = sevenDays(now);
  return (
    <section id="home-week" aria-labelledby="home-week-title" className="ah-block">
      <header className="ah-head">
        <h2 id="home-week-title">Next seven days</h2>
        <p className="ahn-ways">
          <Link to="/admin/events/new" className="ah-more ahn-add twc-hit">Add an event</Link>
          <PageLink page="events" className="ah-more twc-hit">All events<Icon name="arrow-right" /></PageLink>
        </p>
      </header>
      <div className="ahn">
        <QueryGate query={events} what="the events" wait={<><Strip days={days} now={now} /><Skeleton shape="strip" count={3} label="Loading the events…" className="ahn-wait" /></>}>
          {({ events: list }) => <><Strip days={days} now={now} events={list} /><Coming days={days} now={now} events={list} /></>}
        </QueryGate>
      </div>
    </section>
  );
}

/** Seven days ruled apart. Where there is room a day names its events; on a phone each is a mark, and the list below has the words. */
function Strip({ days, now, events }: { days: DiaryDay[]; now: number; /** Not in yet: the days alone, with nothing said about them. */ events?: AdminCalEvent[] }) {
  const today = days[0]!.key;
  return (
    <ol className="ahn-days" aria-label="Today and the six days after it">
      {days.map((day) => {
        const on = (events ?? []).filter((e) => dayOfEvent(e, today) === day.key);
        const isToday = day.key === today;
        return (
          <li key={day.key} className="ahn-day" data-today={isToday || undefined} data-quiet={on.length === 0 || undefined}>
            <p className="sr-only">
              {isToday && "Today, "}{day.weekday}, {day.date}{events && `: ${on.length === 0 ? "nothing on" : on.length === 1 ? "1 event" : `${on.length} events`}`}
            </p>
            <p aria-hidden className="ahn-day__date"><span>{isToday ? "Today" : day.weekday}</span><b>{day.number}</b></p>
            {on.length > 0 && <p aria-hidden className="ahn-marks">{on.slice(0, on.length > 3 ? 2 : 3).map((e) => <i key={e.uid} data-off={e.status === "CANCELLED" || undefined} />)}{on.length > 3 && `+${on.length - 2}`}</p>}
            {on.slice(0, NAMED).map((e) => (
              <Link key={e.uid} to="/admin/events/$uid" params={{ uid: e.uid }} className="ahn-slot">
                <small>{e.status === "CANCELLED" ? "Cancelled" : eventTime(e, now)}</small><span>{e.title}</span>
              </Link>
            ))}
            {on.length > NAMED && <p className="ahn-rest">{on.length - NAMED} more</p>}
          </li>
        );
      })}
    </ol>
  );
}

/** What is coming, soonest first, the days after these seven too. A day with several says its date once. */
function Coming({ days, now, events }: { days: DiaryDay[]; now: number; events: AdminCalEvent[] }) {
  if (events.length === 0) {
    return (
      <Empty icon={null} title="Nothing is coming up" action={<ButtonLink size="compact" to="/admin/events/new">Add an event</ButtonLink>}>
        An event you add shows here, with how many are going.
      </Empty>
    );
  }
  const today = days[0]!.key, last = days[6]!.key;
  const dated = events.slice(0, LISTED).map((e) => ({ e, day: dayOfEvent(e, today) }));
  return (
    <>
      {dated[0]!.day > last && <p className="ahn-none">Nothing is on in these seven days. Next up:</p>}
      <ul className="ahn-list">
        {dated.map(({ e, day }, i) => <EventLine key={e.uid} event={e} now={now} date={day === today ? "Today" : dateWords(diaryDay(day), day > last)} again={dated[i - 1]?.day === day} />)}
      </ul>
    </>
  );
}
/** "Wed 23" inside the seven days, "Fri Jan 1" after them; the month and its day never part. */
const dateWords = (d: DiaryDay, later: boolean) => `${d.weekday} ${later ? d.date.replace(" ", "\u00A0") : d.number}`;

const SEEN_BY = { draft: "Draft", members: "Members only", link: "Link only", public: null } as const;

function EventLine({ event: e, now, date, again }: { event: AdminCalEvent; now: number; date: string; /** The line above has the same date. */ again: boolean }) {
  const off = e.status === "CANCELLED";
  const full = !off && !e.rsvp && e.capacity !== null && (e.spotsLeft ?? e.capacity - e.goingCount) <= 0;
  const place = publicLocation(e.location);
  return (
    <li className="ahn-ev" data-again={again || undefined}>
      <p className="ahn-ev__date">{again ? <span className="sr-only">{date}</span> : date}</p>
      <div className="ahn-ev__what">
        <h3><Link to="/admin/events/$uid" params={{ uid: e.uid }}>{e.title}</Link></h3>
        <p>{eventTime(e, now)}{place && `, ${place}`}</p>
        {(off || full || e.rsvp || SEEN_BY[e.visibility]) && (
          <p className="ahn-ev__chips">
            {off && <Chip tone="no">Cancelled</Chip>}
            {full && <Chip tone="pending">Full</Chip>}
            {SEEN_BY[e.visibility] && <Chip tone="outline">{SEEN_BY[e.visibility]}</Chip>}
            {e.rsvp && <Chip tone="outline">RSVP on {RSVP_PLACE_NAME[e.rsvp.place]}</Chip>}
          </p>
        )}
      </div>
      {/* Nobody comes to a cancelled event, and who answered on another site isn't ours to count. */}
      {!off && !e.rsvp && (
        <div className="ahn-ev__going">
          <p><b>{e.goingCount}</b> {e.capacity !== null && `of ${e.capacity} `}going</p>
          {e.capacity !== null && <Meter value={e.goingCount} of={e.capacity} />}
          {!!e.waiting && <p>{e.waiting} waiting for a place</p>}
        </div>
      )}
    </li>
  );
}

/** How full, in ink. The numbers beside it say the same. */
function Meter({ value, of }: { value: number; of: number }) {
  return (
    <svg aria-hidden className="ahn-meter" viewBox="0 0 100 6" preserveAspectRatio="none">
      <rect width="100" height="6" /><rect className="ahn-meter__in" width={of > 0 ? Math.min(100, (value / of) * 100) : 100} height="6" />
    </svg>
  );
}
