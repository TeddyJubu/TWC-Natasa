// The members' calendar (the canvas's calendar()): its page head naming the month, the ink-ruled month grid with the
// category legend, then that month's program as colour-field rows. The events are the public calendar's (Cal, through
// the same server function /events uses), drawn
// inside the member frame; approved members and admins also get members-only events (listMemberEvents), and anyone else
// signed in keeps the public list. The month lives in the URL; without one it opens where the next event is. Members and
// admins also get the members' calendar card (src/features/calendar-feed/) under the month. While it waits, the head, the
// filter and the grid keep their places (a quiet placeholder each), so nothing moves when the month arrives; a month
// with no events says so and points at the month of the next event after it; a failed read says so at once (Cal reads are tried once).
import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { AppPage } from "@/app/layout/AppLayout";
import { Letter } from "@/app/layout/app-ui";
import { AirShell } from "@/features/account/AirShell";
import { CalendarFeed } from "@/features/calendar-feed/CalendarFeed";
import { MonthCalendar, MonthCalendarPlaceholder } from "@/features/cal/calendar";
import { CategoryFilter, EventList } from "@/features/cal/events-ui";
import { openingMonth } from "@/features/cal/event-state";
import { calAfterQuery, calEventsQuery, calNextQuery, memberEventsQuery, useGridEvents } from "@/features/cal/queries";
import { monthKey } from "@/features/cal/time";
import { ErrorBanner } from "@/features/cal/ui";
import { rsvpsQuery } from "@/features/events/queries";
import { profileQuery, viewerQuery } from "@/features/members/queries";
import { CalendarTabs } from "@/features/zoom/CalendarTabs";

type CalendarSearch = { month?: string; category?: string };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const Route = createFileRoute("/_authenticated/calendar")({
  validateSearch: (raw: Record<string, unknown>): CalendarSearch => ({
    month: typeof raw.month === "string" && MONTH.test(raw.month) ? raw.month : undefined,
    category: typeof raw.category === "string" && raw.category.trim() ? raw.category.trim().slice(0, 80) : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Calendar — The Women’s Collective" },
      { name: "description", content: "The month’s events across Brooklyn, Queens and Manhattan." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: CalendarPage,
});

function CalendarPage() {
  const { user } = Route.useRouteContext();
  const own = useQuery(profileQuery(user.id)).data;
  const viewer = useQuery(viewerQuery);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  // With no month in the address it opens on this month (the collective's own zone, as on /events), or on the next
  // event's month when this one has nothing left; it waits for that answer rather than flash an empty month first.
  // Nothing loads until we know who is looking, so a member never sees the public list first.
  const known = !viewer.isPending;
  const canRsvp = viewer.data?.member === true || viewer.data?.admin === true;
  const list = canRsvp ? memberEventsQuery : calEventsQuery;
  const thisMonth = monthKey(new Date().toISOString(), "America/New_York");
  const next = useQuery({ ...calNextQuery(undefined, list), enabled: known && !search.month });
  const month = search.month ?? (next.isPending ? undefined : openingMonth(thisMonth, next.data?.events[0]));
  const { category } = search;
  const cal = useGridEvents(known ? month : undefined, { category }, undefined, list);
  const events = cal.monthEvents;
  const loaded = !cal.isPending && !cal.isError;
  // What an empty month points at: the first event after it that isn't cancelled, in the chosen category when there
  // is one and within this viewer's reach. Asked only once the month is known to be empty; until it answers, or if it
  // fails, the month says nothing.
  const ahead = useQuery({ ...calAfterQuery(month ?? "", { category }, list), enabled: known && !!month && loaded && events.length === 0 });
  // The filter keeps the last categories it had while another month loads, so it never leaves and comes back.
  const [categories, setCategories] = React.useState<string[]>();
  if (cal.data && cal.data.categories !== categories) setCategories(cal.data.categories);
  // Her own RSVPs (approved members and admins only): the events she is going to get a tick.
  const mine = useQuery({ ...rsvpsQuery(user.id), enabled: canRsvp, retry: false });
  const going = React.useMemo(() => new Set(mine.data ?? []), [mine.data]);
  const [name, year] = React.useMemo(() => {
    if (!month) return [undefined, undefined];
    const d = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1, 15));
    return [d.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" }), month.slice(0, 4)];
  }, [month]);
  const setMonth = (m: string) => void navigate({ search: (prev: CalendarSearch) => ({ ...prev, month: m }), replace: true, resetScroll: false });
  const setCategory = (c?: string) =>
    void navigate({ search: (prev: CalendarSearch) => ({ ...prev, category: c }), replace: true, resetScroll: false });

  return (
    <AppPage trail={false}>
      <AirShell
        page="/calendar" admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={own?.profile.full_name || user.name || user.email}
        avatar={own?.avatarUrl} catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}
      >
        <main id="main" tabIndex={-1} className="outline-none">
          <section className="twc-phd">
            <div>
              <span className="twc-eyebrow">Calendar</span>
              {/* The month is named here once; the grid only announces it as it changes. */}
              <h1>
                {name ? <>{name}, <i>{year}</i></>
                  : <><span className="sr-only">Calendar</span><span aria-hidden className="inline-block h-[0.5em] w-[5em] max-w-full bg-sb-cream" /></>}
              </h1>
            </div>
          </section>
          <section className="air-sec air-cal">
            {canRsvp && <CalendarTabs page="/calendar" />}
            {cal.isError && <ErrorBanner message="We couldn’t load the calendar right now." onRetry={() => void cal.refetch()} className="mb-6" />}
            <div className={cn("mb-6", !categories && !cal.isError && "min-h-18", categories?.length === 0 && "max-sm:hidden")}><CategoryFilter categories={categories ?? []} value={category} onChange={setCategory} /></div>
            {month
              ? <MonthCalendar month={month} events={cal.events} onMonthChange={setMonth} going={going} hideTitle categories={categories} next={loaded && ahead.data ? ahead.data.events[0] ?? null : undefined} />
              : <MonthCalendarPlaceholder month={thisMonth} />}
            {cal.isPending ? <p role="status" className="mt-8 text-sm text-app-muted">Loading events…</p>
              : events.length > 0 && <div className="mt-10"><h2 className="sr-only">This month’s events</h2><EventList events={events} going={going} /></div>}
            {canRsvp && (
              <Letter id="calendar-feed" title="Members’ calendar" subtitle="Our events in your own calendar app" className={cn("mt-14 max-w-3xl", events.length > 0 ? "max-sm:mt-0" : "max-sm:mt-8")}>
                <CalendarFeed userId={user.id} />
              </Letter>
            )}
          </section>
        </main>
      </AirShell>
    </AppPage>
  );
}
