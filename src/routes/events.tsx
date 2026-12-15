import { createFileRoute, Link } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { loadedOrUnavailable, loadFailed } from "@/app/loader-outcome";
import { jsonLdScript, parseSiteUrl } from "@/app/seo";
import { MonthCalendar } from "@/features/cal/calendar";
import {
  CategoryFilter, EmptyState, EventList, EventsSearch, EventsSkeleton, EventsTabs, EventsViewToggle, LoadMore,
} from "@/features/cal/events-ui";
import { Experiences } from "@/app/canvas/Experiences";
import { Icon } from "@/app/layout/twc";
import { openingMonth, parseGatheringsSearch, upcomingSpan, type GatheringsSearch, type GatheringsView } from "@/features/cal/event-state";
import { calEventsFn } from "@/features/cal/fns";
import { calAfterQuery, calEventsQuery, calMonthQuery, calNextQuery, gridMonths, useGridEvents, type EventsParams, type MonthFilters } from "@/features/cal/queries";
import { monthKey } from "@/features/cal/time";
import { subscribeLinks } from "@/features/calendar-feed/queries";
import type { EventList as EventPage } from "@/features/cal/types";
import { ErrorBanner } from "@/features/cal/ui";
import { PastEvents } from "@/features/events/PastEvents";
import { pastEvents } from "@/features/events/past-events";
import { gatheringsLd } from "@/features/events/structured-data";
import { NewsletterSignup } from "@/features/newsletter/NewsletterSignup";
import { siteUrl } from "@/app/site-url";

const TITLE = "Events — The Women’s Collective";
const DESCRIPTION = "Coffee introductions, supper clubs and headshot days. See what’s coming up at The Women’s Collective and RSVP.";
const PAGE_SIZE = 12;
// The Past tab lays Cal's events among the kept ones, so it reads as many as Cal's list gives at once; flyers load as they near the screen.
const PAST_SIZE = 100;

// The server has no visitor zone, so "this month" starts from the collective's own.
const currentMonth = () => monthKey(new Date().toISOString(), "America/New_York");

const filtersOf = (search: GatheringsSearch): MonthFilters => ({ category: search.category, q: search.q, business: search.business });
const listParams = (search: GatheringsSearch): EventsParams =>
  ({ ...filtersOf(search), tab: search.tab ?? "upcoming", month: search.month, take: search.tab === "past" ? PAST_SIZE : PAGE_SIZE });

/**
 * What the server's HTML is built from: the next upcoming event (does anything lie ahead, and where the calendar opens),
 * then either the list's first page or the calendar's month with its neighbours (the grid's outside days) and, for a
 * month with no event of its own, what comes after it (`after`: the answer for `month` under the address's filters).
 */
export type EventsLoad = { next?: EventPage; page?: EventPage; month?: string; months?: Record<string, EventPage>; after?: EventPage; failed?: true };

const monthName = (month: string, withYear = false) =>
  new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1, 15))
    .toLocaleDateString("en-US", { month: "long", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });

export const Route = createFileRoute("/events")({
  validateSearch: (raw: Record<string, unknown>): GatheringsSearch => parseGatheringsSearch(raw),
  loaderDeps: ({ search }) => search,
  // The calendar is public, so it is in the server's HTML. If Cal is down the page still renders and says so, and the
  // server answers 503 (audit A-32): the list's first page, or the calendar's own month, is the read that decides it.
  loader: async ({ context, deps }): Promise<EventsLoad> => {
    const q = context.queryClient;
    const soft = <T,>(p: Promise<T>) => p.catch(() => undefined);
    if (deps.view !== "calendar") {
      const [next, page] = await Promise.all([soft(q.ensureQueryData(calNextQuery(deps.business))), loadedOrUnavailable(() => q.ensureQueryData(calEventsQuery(listParams(deps))))]);
      return loadFailed(page) ? { next, failed: true } : { next, page };
    }
    const next = await soft(q.ensureQueryData(calNextQuery(deps.business)));
    const month = deps.month ?? openingMonth(currentMonth(), next?.events[0]);
    const read = (m: string) => q.ensureQueryData(calMonthQuery(m, filtersOf(deps)));
    const loaded = await Promise.all(gridMonths(month).map(async (m) => [m, m === month ? await loadedOrUnavailable(() => read(m)) : await soft(read(m))] as const));
    const months = Object.fromEntries(loaded.filter((entry): entry is readonly [string, EventPage] => !!entry[1] && !loadFailed(entry[1])));
    if (!months[month]) return { next, month, months, failed: true };
    const after = months[month].events.length === 0 ? await soft(q.ensureQueryData(calAfterQuery(month, filtersOf(deps)))) : undefined;
    return { next, month, months, after };
  },
  head: ({ loaderData }) => {
    const site = parseSiteUrl(siteUrl());
    const shown = loaderData?.page?.events ?? (loaderData?.month ? loaderData.months?.[loaderData.month]?.events : undefined);
    const ld = site && shown ? gatheringsLd(site, shown) : undefined;
    return {
      meta: [
        { title: TITLE },
        { name: "description", content: DESCRIPTION },
        { property: "og:title", content: TITLE },
        { property: "og:description", content: DESCRIPTION },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary_large_image" },
      ],
      scripts: ld ? [jsonLdScript(ld)] : [],
    };
  },
  component: GatheringsPage,
});

/**
 * Our own public feed (audit A-33): Google adds it by its address, and Apple and Outlook subscribe to it over webcal.
 * Both need the site's absolute address; without one (no valid APP_URL) the page offers no link that can't work.
 */
function feedLinks() {
  const site = parseSiteUrl(siteUrl());
  return site ? subscribeLinks(`${site}/calendar.ics`) : null;
}

function GatheringsPage() {
  const feed = feedLinks();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const loaded = Route.useLoaderData();
  const view: GatheringsView = search.view ?? "grid";
  const calendarView = view === "calendar";
  const tab = search.tab === "past" ? "past" : "upcoming";
  const params = listParams(search);
  const update = (next: Partial<GatheringsSearch>) =>
    void navigate({ search: (prev: GatheringsSearch) => parseGatheringsSearch({ ...prev, ...next }), replace: true, resetScroll: false });

  // The first upcoming event, unfiltered: whether anything lies ahead, and the month the calendar opens on.
  const next = useQuery({ ...calNextQuery(search.business), initialData: loaded?.next });
  const month = calendarView ? search.month ?? (next.isPending ? undefined : openingMonth(currentMonth(), next.data?.events[0])) : undefined;
  const grid = useGridEvents(month, filtersOf(search), loaded?.months);
  // What an empty month points at: the first event after it that isn't cancelled, under the same search and category.
  // Asked only once the month is known to be empty; until it answers, or if it fails, the month says nothing.
  const after = useQuery({
    ...calAfterQuery(month ?? "", filtersOf(search)), enabled: !!month && grid.data?.events.length === 0,
    initialData: month && loaded?.month === month ? loaded.after : undefined,
  });
  const list = useInfiniteQuery({
    queryKey: ["cal", "events", "pages", params],
    enabled: !calendarView,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => calEventsFn({ data: { ...params, skip: pageParam } }),
    getNextPageParam: (last: EventPage, pages: EventPage[]) => {
      const shown = pages.reduce((n, p) => n + p.events.length, 0);
      return shown < last.total ? shown : undefined;
    },
    initialData: !calendarView && loaded?.page ? { pages: [loaded.page], pageParams: [0] } : undefined,
    staleTime: 60_000,
    retry: false,
  });

  const events = calendarView ? grid.events : list.data?.pages.flatMap((p) => p.events) ?? [];
  const first = calendarView ? grid.data : list.data?.pages[0];
  const pending = calendarView ? grid.isPending : list.isPending;
  // The loader's failure draws the error at once (the server's HTML too, whatever the query's own state there) until a read brings the page its data.
  const error = !!loaded?.failed || (calendarView ? grid.isError : list.isError);
  const retry = () => (calendarView ? grid.refetch() : list.refetch()); // its promise, so Try again stays busy until the read settles
  const searching = !!(search.category || search.q);
  // The past is Cal's and the events kept from before it, which need no Cal: they show while it is down (the club's only, not another business's).
  const pastTab = !calendarView && tab === "past";
  const past = pastTab ? pastEvents(events, first?.total ?? 0, search) : null;
  const found = past?.total ?? first?.total;
  // Nothing at all lies ahead (the live calendar's usual state today): there is nothing to search, filter or lay out
  // on a calendar, so the upcoming list is only its tabs and the letter that brings the next date.
  const bare = !calendarView && tab === "upcoming" && next.data?.total === 0;

  // The head says what is on screen: the calendar's month, the past, a search's count, or the program. The program
  // names a month only when every upcoming event is in it (all of them loaded, all in one month); a list that runs
  // on is "Upcoming events", with the months it spans.
  const span = upcomingSpan(!calendarView && tab === "upcoming" && !searching ? events : [], first?.total ?? 0);
  const programMonth = span?.month;
  const title = calendarView ? (month ? <>Program, <i>{monthName(month)}</i></> : "Program")
    : tab === "past" ? <>Past <i>events</i></>
    : programMonth ? <>Program, <i>{monthName(programMonth)}</i></>
    : searching ? "Program"
    : <>Upcoming <i>events</i></>;
  const meta: [string, string] | null = calendarView ? (month ? ["Month", monthName(month, true)] : null)
    : searching ? (first && found !== undefined ? ["Found", found === 1 ? "1 event" : `${found} events`] : null)
    : tab === "past" ? ["Where we’ve been", first && found ? `${found} ${found === 1 ? "event" : "events"} so far` : "Most recent first"]
    : programMonth ? ["Month", monthName(programMonth, true)]
    : span ? ["Dates", span.complete ? `${monthName(span.from, true)} to ${monthName(span.to, true)}` : `From ${monthName(span.from, true)}`]
    : ["Month", "New dates posted as they’re announced"];
  const clearSearch = () => update({ q: undefined, category: undefined, month: undefined });

  return (
    <AppPage>
      <AppNav />
      <main id="main" tabIndex={-1} className="outline-none">
        <section aria-labelledby="program-title" className="twc-sec flex flex-col gap-6 max-sm:pb-8">
          <div className="twc-shead twc-shead--meta mb-0">
            <h1 id="program-title" className="twc-h2">{title}</h1>
            <p className="twc-meta">{meta && <>{meta[0]}<br />{meta[1]}</>}</p>
            <p className="twc-meta">Members<br />Zooms, coffees and happy hours included</p>
          </div>
          {/* Phones stack the two groups, List / Calendar first: it is there in both views, so the pill just pressed stays put. */}
          <div className="flex flex-wrap items-end justify-between gap-4 max-sm:flex-col max-sm:items-start max-sm:gap-3">
            {calendarView ? <span className="max-sm:hidden" /> : <EventsTabs tab={tab} onChange={(t) => update({ tab: t === "past" ? "past" : undefined })} />}
            {!bare && <EventsViewToggle view={view} onChange={(v) => update({ view: v === "grid" ? undefined : v, ...(v === "calendar" ? { tab: undefined } : { month: undefined }) })} />}
          </div>
          {!bare && (
            <>
              <div className="flex flex-wrap items-end gap-6">
                <EventsSearch value={search.q} onChange={(q) => update({ q })} />
              </div>
              <CategoryFilter categories={first?.categories ?? []} value={search.category} onChange={(category) => update({ category })} />
            </>
          )}
        </section>

        <section aria-labelledby="gatherings-results" className="flex flex-col gap-6 px-(--twc-gut) pb-15">
          <h2 id="gatherings-results" className="sr-only">{calendarView ? "Calendar" : tab === "past" ? "Past events" : "Upcoming events"}</h2>
          {past?.shown.length ? (
            <>
              {error && !first && <ErrorBanner message="We couldn’t load the calendar right now, so the latest events may be missing here." onRetry={retry} />}
              <PastEvents events={past.shown} business={search.business} />
              <LoadMore shown={past.shown.length} total={past.total} busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()} />
            </>
          ) : error && !first ? <ErrorBanner message="We couldn’t load the calendar right now." onRetry={retry} />
            : bare ? (
              <EmptyState title="No events on the calendar yet.">
                <p>Get the letter and hear about the next date first.</p>
                <NewsletterSignup className="mt-5 max-w-[440px]" />
              </EmptyState>
            )
            : pending ? <EventsSkeleton />
            : calendarView ? (
              <MonthCalendar month={month!} events={events} business={search.business} onMonthChange={(m) => update({ month: m })} hideTitle categories={first?.categories} next={after.data ? after.data.events[0] ?? null : undefined} />
            ) : events.length === 0 ? (
              searching || search.month ? (
                <EmptyState title="Nothing matches that.">
                  <p>Try another search or category.</p>
                  <button type="button" className="twc-btn twc-btn--outline twc-btn--sm mt-4" onClick={clearSearch}>Clear search</button>
                </EmptyState>
              ) : (
                <EmptyState title={tab === "past" ? "No past events yet." : "No events on the calendar yet."}>
                  {tab === "upcoming" ? "We’ll post the next one here." : null}
                </EmptyState>
              )
            ) : (
              <>
                <EventList events={events} business={search.business} />
                <LoadMore shown={events.length} total={first?.total ?? 0} busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()} />
              </>
            )}
          {list.isFetchNextPageError && <ErrorBanner message="We couldn’t load more events." onRetry={() => list.fetchNextPage()} />}
        </section>

        {feed && (
          <section aria-labelledby="subscribe" className="twc-panel twc-panel--wide twc-c-butter border-t border-sb-ink">
            <h2 id="subscribe">Subscribe to our <i>calendar</i></h2>
            <p className="copy">Add it once, and new events and changes appear as your calendar refreshes, each with its RSVP link.</p>
            <div className="twc-panel__acts">
              <a className="twc-btn" href={feed.google} target="_blank" rel="noopener noreferrer">
                Google Calendar<span className="sr-only"> (opens in a new tab)</span>
              </a>
              <a className="twc-btn twc-btn--outline" href={feed.webcal}>Apple or Outlook</a>
            </div>
          </section>
        )}

        {/* The approved prototype's three panels: propose an event, host one, bring a guest. */}
        <section className="twc-duo twc-duo--three" aria-label="Ideas, hosts and guests">
          <div className="twc-panel twc-panel--short twc-c-band-butter">
            <span className="twc-eyebrow text-sb-ink!">Have an idea?</span>
            <h2 id="propose">Propose an <i>event</i></h2>
            <p className="copy">A panel topic, a workshop you’d love to attend, a walk or a supper club. Tell us what you’d like to see, or what you’d like to lead, and we’ll help make it happen.</p>
            <Link to="/events/propose" className="twc-btn">Propose an event <Icon name="arrow" className="twc-arrow" /></Link>
          </div>
          <div className="twc-panel twc-panel--short twc-c-blush">
            <span className="twc-eyebrow text-sb-ink!">Have a space?</span>
            <h2 id="host">Host an <i>event</i></h2>
            <p className="copy">Own a café, studio, shop or bar? Host a coffee, happy hour or workshop and meet the women who live and work in your neighborhood.</p>
            <Link to="/events/host" className="twc-btn">I’m interested in hosting <Icon name="arrow" className="twc-arrow" /></Link>
          </div>
          <div className="twc-panel twc-panel--short twc-c-ev-mint">
            <span className="twc-eyebrow text-sb-ink!">Know someone?</span>
            <h2>Bring a <i>guest</i></h2>
            <p className="copy">Members can invite a friend to her first Coffee Connection or Happy Hour, free with an RSVP. After that she can join, or buy a ticket to an event that’s open to guests.</p>
            <Link to="/membership" className="twc-btn self-start">See membership <Icon name="arrow" className="twc-arrow" /></Link>
          </div>
        </section>

        {/* What the program is made of: below the dates, so the first event is the first thing on the page. */}
        <Experiences heading="h2" />
      </main>
      <AppFooter />
    </AppPage>
  );
}
