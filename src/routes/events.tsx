import { createFileRoute } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { loadedOrUnavailable, loadFailed } from "@/app/loader-outcome";
import { jsonLdScript, parseSiteUrl } from "@/app/seo";
import { EventOffers } from "@/app/canvas/EventOffers";
import { Experiences } from "@/app/canvas/Experiences";
import { ProgramCards } from "@/app/canvas/ProgramCards";
import { StarDictionary } from "@/app/canvas/StarDictionary";
import { LoadMore } from "@/features/cal/events-ui";
import { businessParam, upcomingSpan } from "@/features/cal/event-state";
import { calEventsFn } from "@/features/cal/fns";
import { calEventsQuery, type EventsParams } from "@/features/cal/queries";
import type { EventList as EventPage } from "@/features/cal/types";
import { ErrorBanner } from "@/features/cal/ui";
import { PastEvents } from "@/features/events/PastEvents";
import { pastEvents } from "@/features/events/past-events";
import { gatheringsLd } from "@/features/events/structured-data";
import { NewsletterSignup } from "@/features/newsletter/NewsletterSignup";
import { siteUrl } from "@/app/site-url";

const TITLE = "Events — The Women’s Collective";
const DESCRIPTION = "Coffee introductions, supper clubs and headshot days. See what’s coming up at The Women’s Collective and RSVP.";
// The canvas shows the whole program and the whole past on one page; Cal's list gives at most this many at once.
const ALL = 100;

/** Another business's calendar (`?business=`) is the only thing the address chooses; the canvas page has no filters. */
export type EventsSearch = { business?: string };
const upcomingParams = (business?: string): EventsParams => ({ tab: "upcoming", take: ALL, ...(business ? { business } : {}) });
const pastParams = (business?: string): EventsParams => ({ tab: "past", take: ALL, ...(business ? { business } : {}) });

/** What the server's HTML is built from: the program and Cal's past events. The kept past events need no Cal. */
export type EventsLoad = { upcoming?: EventPage; past?: EventPage; failed?: true };

const monthName = (month: string, withYear = false) =>
  new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1, 15))
    .toLocaleDateString("en-US", { month: "long", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });

export const Route = createFileRoute("/events")({
  validateSearch: (raw: Record<string, unknown>): EventsSearch => ({ business: businessParam(raw.business) }),
  loaderDeps: ({ search }) => search,
  // The calendar is public, so it is in the server's HTML. If Cal is down the page still renders, says so, and keeps the
  // past events kept in the repo; the server answers 503 (audit A-32): the program is the read that decides it.
  loader: async ({ context, deps }): Promise<EventsLoad> => {
    const q = context.queryClient;
    const [upcoming, past] = await Promise.all([
      loadedOrUnavailable(() => q.ensureQueryData(calEventsQuery(upcomingParams(deps.business)))),
      q.ensureQueryData(calEventsQuery(pastParams(deps.business))).catch(() => undefined),
    ]);
    return loadFailed(upcoming) ? { past, failed: true } : { upcoming, past };
  },
  head: ({ loaderData }) => {
    const site = parseSiteUrl(siteUrl());
    const shown = loaderData?.upcoming?.events;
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
  component: EventsPage,
});

/**
 * The canvas's events page (the Claude export, owner's request 2026-12-18): the headline and experience tiles, the
 * program as the home page's tall cards on an ink band, every past event as a flyer card, the three panels, then the
 * Star dictionary.
 */
function EventsPage() {
  return (
    <AppPage>
      <AppNav />
      <main id="main" tabIndex={-1} className="outline-none">
        <Experiences heading="h1" />
        <Program />
        <Past />
        <EventOffers guest />
        <StarDictionary />
      </main>
      <AppFooter />
    </AppPage>
  );
}

function Program() {
  const { business } = Route.useSearch();
  const loaded = Route.useLoaderData();
  const program = useQuery({ ...calEventsQuery(upcomingParams(business)), initialData: loaded?.upcoming });
  const events = program.data?.events ?? [];
  // The head names the month when every upcoming event is in it, else the months the program spans.
  const span = upcomingSpan(events, program.data?.total ?? 0);
  const title = span?.month ? <>Program, <i>{monthName(span.month)}</i></> : <>Upcoming <i>events</i></>;
  const meta: [string, string] = span?.month ? ["Month", monthName(span.month, true)]
    : span ? ["Dates", span.complete ? `${monthName(span.from, true)} to ${monthName(span.to, true)}` : `From ${monthName(span.from, true)}`]
    : ["Month", "New dates posted as they’re announced"];
  const failed = (!!loaded?.failed || program.isError) && !program.data;

  return (
    <section aria-labelledby="program-title">
      <div className="twc-sec twc-prog__head">
        <div className="twc-shead twc-shead--meta">
          <h2 id="program-title" className="twc-h2">{title}</h2>
          <p className="twc-meta">{meta[0]}<br />{meta[1]}</p>
          <p className="twc-meta">Members<br />Zooms, coffees and happy hours included</p>
        </div>
      </div>
      {failed ? (
        <div className="px-(--twc-gut) pb-15"><ErrorBanner message="We couldn’t load the calendar right now." onRetry={() => program.refetch()} /></div>
      ) : events.length ? (
        <ProgramCards events={events} business={business} />
      ) : program.isPending ? null : (
        <div className="twc-sec">
          <p className="twc-home-next">No events on the calendar yet. Get the letter and hear about the next date first.</p>
          <NewsletterSignup className="mt-5 max-w-[440px]" />
        </div>
      )}
    </section>
  );
}

function Past() {
  const { business } = Route.useSearch();
  const loaded = Route.useLoaderData();
  const params = pastParams(business);
  const list = useInfiniteQuery({
    queryKey: ["cal", "events", "pages", params],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => calEventsFn({ data: { ...params, skip: pageParam } }),
    getNextPageParam: (last: EventPage, pages: EventPage[]) => {
      const shown = pages.reduce((n, p) => n + p.events.length, 0);
      return shown < last.total ? shown : undefined;
    },
    initialData: loaded?.past ? { pages: [loaded.past], pageParams: [0] } : undefined,
    staleTime: 60_000,
    retry: false,
  });
  const first = list.data?.pages[0];
  // Cal's past events laid among the ones kept from before it, newest first; the kept ones show while Cal is down.
  const past = pastEvents(list.data?.pages.flatMap((p) => p.events) ?? [], first?.total ?? 0, { business });
  if (!past.shown.length) return null;

  return (
    <section aria-labelledby="past-title" className="twc-sec">
      <div className="twc-shead">
        <h2 id="past-title" className="twc-h2">Past <i>events</i></h2>
        <p className="twc-meta max-[1100px]:hidden">Where we’ve been<br />{past.total === 1 ? "1 gathering" : `${past.total} gatherings`} so far</p>
      </div>
      {list.isError && !first && <ErrorBanner message="We couldn’t load the calendar right now, so the latest events may be missing here." onRetry={() => list.refetch()} />}
      <PastEvents events={past.shown} business={business} />
      <LoadMore shown={past.shown.length} total={past.total} busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()} />
      {list.isFetchNextPageError && <ErrorBanner message="We couldn’t load more events." onRetry={() => list.fetchNextPage()} />}
    </section>
  );
}
