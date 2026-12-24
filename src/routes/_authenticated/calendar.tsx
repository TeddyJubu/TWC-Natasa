// The members' calendar (the Claude export's calendar(), owner's request 2026-12-18): its page head naming the month, with
// "Add to my calendar" beside it; the ink-ruled month grid and its legend; then that month's program as the home page's
// tall cards on an ink band. What the export lacks is kept quietly: the Events and Zooms tabs share one row with the
// month's buttons, and the category filter sits under the legend. The events are the public calendar's (Cal, through
// the same server function /events uses), drawn inside the member frame; approved members and admins also get
// members-only events (listMemberEvents), and anyone else signed in keeps the public list. The month lives in the URL;
// without one it opens where the next event is. "Add to my calendar" opens the members' calendar feed
// (src/features/calendar-feed/), for members and admins alone, as the feed is. Until it knows who is looking the page
// shows a waiting line; then the head, the grid and the filter keep their places (a quiet placeholder each), so nothing
// moves when the month arrives; a month with no events says so, points at the month of the next event after it and draws
// no band; a failed read says so at once (Cal reads are tried once).
import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { AppPage } from "@/app/layout/AppLayout";
import { ProgramCards } from "@/app/canvas/ProgramCards";
import { Button, Dialog, Loading } from "@/ui";
import { AirShell } from "@/features/account/AirShell";
import { CalendarFeed } from "@/features/calendar-feed/CalendarFeed";
import { MonthCalendar, MonthCalendarPlaceholder } from "@/features/cal/calendar";
import { CategoryFilter } from "@/features/cal/events-ui";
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
  const [adding, setAdding] = React.useState(false);
  const programId = React.useId();
  const tabs = canRsvp && <CalendarTabs page="/calendar" className="" />;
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
        page="/calendar" waiting={!known || cal.isPending} admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={own?.profile.full_name || user.name || user.email}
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
            {/* Its place is kept until we know who is looking: on a phone it is a row of its own. */}
            {canRsvp ? <Button variant="outline" onClick={() => setAdding(true)}>Add to my calendar</Button> : !known && <span aria-hidden className="h-11" />}
          </section>
          <section className="air-sec air-cal">
            {/* Until we know who is looking, a waiting line alone: a member's Zoom tab would come in over a grid already
                drawn and push it down (0.11 at 834px). Drawn whole once she is known, it moves nothing in view, and the footer
                waits for the month (AirShell's `waiting`). */}
            {!known ? <Loading /> : (
              <>
                {cal.isError && <ErrorBanner message="We couldn’t load the calendar right now." error={cal.error} onRetry={() => cal.refetch()} className="mb-6" />}
                {month
                  ? <MonthCalendar month={month} events={cal.events} onMonthChange={setMonth} going={going} hideTitle lead={tabs} categories={categories} next={loaded && ahead.data ? ahead.data.events[0] ?? null : undefined} />
                  : <MonthCalendarPlaceholder month={thisMonth} lead={tabs} />}
                {/* Its room is kept until the categories come: one row of pills (on a phone, one line that slides), so what is
                    under it doesn't move when they do (UX audit: 0.066 on a phone, where three wrapped rows pushed it down). */}
                <div className={cn("mt-8 empty:mt-0", !categories && !cal.isError && "min-h-18 max-sm:min-h-20")}>
                  <CategoryFilter categories={categories ?? []} value={category} onChange={setCategory} scrolls />
                </div>
              </>
            )}
          </section>
          {known && (cal.isPending ? <p role="status" className="air-cal-wait text-sm text-app-muted">Loading events…</p>
            : events.length > 0 && (
              <section aria-labelledby={programId}>
                <h2 id={programId} className="sr-only">{name ? `Events in ${name}` : "This month’s events"}</h2>
                <ProgramCards events={events} going={going} label={name ? `Events in ${name}` : "This month’s events"} />
              </section>
            ))}
          {/* Only the cross and Escape close it: the link in it is shown once, and a stray press beside it would lose it. */}
          <Dialog open={adding} onClose={() => setAdding(false)} closeOnOutsidePress={false} title="Add to my calendar" description="Our events in your own calendar app.">
            <CalendarFeed userId={user.id} />
          </Dialog>
        </main>
      </AirShell>
    </AppPage>
  );
}
