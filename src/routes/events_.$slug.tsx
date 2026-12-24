import { createFileRoute, notFound } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { loadedOrUnavailable, loadFailed } from "@/app/loader-outcome";
import { NotFound } from "@/app/layout/StatusPages";
import { NOT_FOUND_TITLE, absoluteHttps, canonicalTags, jsonLdScript, parseSiteUrl } from "@/app/seo";
import {
  AttendanceSummary, AttendeeList, EventDescription, EventHero, EventsSkeleton, HostCard, ShareButton,
} from "@/features/cal/events-ui";
import { businessParam, isEnded, isFull, placeText, publicLocation, spotsLeft } from "@/features/cal/event-state";
import { calEventQuery, isEventNotFound, memberEventRsvpQuery } from "@/features/cal/queries";
import { RsvpPanel } from "@/features/cal/rsvp";
import { formatRange } from "@/features/cal/time";
import { ticketsOnSale, ticketsSoon, type CalEventDetail } from "@/features/cal/types";
import { ErrorBanner } from "@/features/cal/ui";
import type { viewerFn } from "@/features/auth/fns";
import { gatheringsLd } from "@/features/events/structured-data";
import { BringAGuest } from "@/features/guest-invites/BringAGuest";
import { viewerQuery } from "@/features/members/queries";
import { siteUrl } from "@/app/site-url";
import { Button } from "@/ui";

type Search = { business?: string; ticket?: string };
const SITE = "The Women’s Collective";
type Viewer = Awaited<ReturnType<typeof viewerFn>>;
/**
 * The event (null when it couldn't be read: Cal is down, and the server's answer is a 503) and who is looking (null if
 * that check failed: the guest form then).
 */
export type EventPageData = { event: CalEventDetail | null; viewer: Viewer | null };

export const Route = createFileRoute("/events_/$slug")({
  validateSearch: (raw: Record<string, unknown>): Search =>
    ({ business: businessParam(raw.business), ticket: ticketParam(raw.ticket) }),
  loaderDeps: ({ search }) => ({ business: search.business }),
  // Who is looking is asked here too, so the server's HTML already holds the right RSVP panel, not "Loading…".
  loader: async ({ context, params, deps }): Promise<EventPageData> => {
    const viewer = context.queryClient.ensureQueryData(viewerQuery).catch(() => null);
    // Cal down: the page renders and offers a retry, and the server answers 503 (audit A-32).
    const event = await loadedOrUnavailable(async () => {
      try {
        return await context.queryClient.ensureQueryData(calEventQuery(params.slug, deps.business));
      } catch (error) {
        if (isEventNotFound(error)) throw notFound();
        throw error;
      }
    });
    return { event: loadFailed(event) ? null : event, viewer: await viewer };
  },
  // This page's HTML can hold an internal event or a draft, or a call's link only a member or admin is sent, so no browser may
  // keep it for Back or a reopened tab.
  headers: ({ loaderData }) => {
    const e = loaderData?.event;
    // Read from the event itself, not from who was looking: that check can fail while the event still holds the link.
    const link = !!e && (!!e.joinDetails || (e.mode === undefined && publicLocation(e.location) !== (e.location?.trim() || null)));
    return e?.membersOnly || e?.draft || link ? { "Cache-Control": "private, no-store" } : undefined;
  },
  head: ({ loaderData, params }) => {
    const e = loaderData?.event;
    // Nothing loaded: the not-found page's title, unless the calendar is down (`loadFailed`).
    if (!e) return { meta: [{ title: loaderData ? `Event — ${SITE}` : NOT_FOUND_TITLE }, { name: "robots", content: "noindex" }] };
    const title = `${e.title} — ${SITE}`;
    const when = formatRange(e.startTime, e.endTime, e.timeZone, "en-US");
    const where = placeText(e); // never a call's link, even in a member's copy of the page
    const description = `${when}${where ? ` · ${where}` : ""}${e.description ? `. ${e.description.slice(0, 140)}` : ""}`;
    const seo = e.unlisted ? { meta: [], links: [] } : canonicalTags(siteUrl(), `/events/${params.slug}`);
    const site = parseSiteUrl(siteUrl());
    const image = absoluteHttps(site, e.coverSrc);
    // schema.org Event for a listed event only: an unlisted one stays out of search entirely.
    const ld = site && !e.unlisted ? gatheringsLd(site, [e]) : undefined;
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "event" },
        ...(image ? [{ property: "og:image", content: image }] : []),
        { name: "twitter:card", content: "summary_large_image" },
        ...(e.unlisted ? [{ name: "robots", content: "noindex" }] : []),
        ...seo.meta,
      ],
      links: seo.links,
      scripts: ld ? [jsonLdScript(ld)] : [],
    };
  },
  component: GatheringPage,
});

function GatheringPage() {
  const { slug } = Route.useParams();
  const { business, ticket } = Route.useSearch();
  const loaded = Route.useLoaderData();
  // A members-only event or a draft, or a member's copy that holds a call's link, is drawn from the loader but never becomes the
  // query's starting data: a reset (signing out) would put it back, and the loader, run again, would believe it.
  const first = loaded?.event ?? undefined;
  const held = !!first && (first.membersOnly || first.draft || !!first.joinDetails
    || (first.mode === undefined && publicLocation(first.location) !== (first.location?.trim() || null)));
  const query = useQuery({ ...calEventQuery(slug, business), initialData: held ? undefined : first });
  const latest = query.data ?? first;
  // Approved members (and admins) answer as themselves; a failed check falls back to the guest form. The loader's
  // answer is drawn until the query has its own, so the server's HTML and the first browser render show the same panel;
  // it is never the query's starting data (audit A-72): a sign-out resets the query, and a reset would put a member's
  // answer straight back. The loader, run again on the sign-out, then has the visitor's. A read that failed once the
  // query asked for itself leaves the guest form, never the loader's member.
  const viewer = useQuery({ ...viewerQuery, retry: false });
  const who = viewer.data ?? (viewer.isError ? undefined : loaded?.viewer ?? undefined);
  const member = !!(who?.member || who?.admin);
  // Whatever copy is on hand, someone who isn't a member or admin is never drawn a call's link.
  const event = latest && !member
    ? { ...latest, joinDetails: undefined, location: latest.mode === undefined ? publicLocation(latest.location) : latest.location }
    : latest;
  // The server has the last word, whatever an old copy of this page was loaded with.
  if (isEventNotFound(query.error)) return <NotFound />;
  return (
    <AppPage>
      <AppNav />
      <main id="main" tabIndex={-1} className="outline-none">
        {!event ? (
          <div className="twc-phd flex flex-col items-stretch gap-6">
            <h1 className="twc-display">Event</h1>
            {query.isError || loaded?.event === null
              ? <ErrorBanner message="We couldn’t load this event right now." onRetry={() => query.refetch()} />
              : <EventsSkeleton />}
          </div>
        ) : (
          <>
            <EventHero event={event} membersOnly={first?.membersOnly}><EarlyRsvp event={event} business={business} visitor={!(!who && viewer.isPending) && !(member && !business)} insider={member && !business} /></EventHero>
            <div className="twc-sec grid grid-cols-1 gap-10 max-sm:gap-8 max-sm:py-10 lg:grid-cols-[minmax(0,1fr)_420px]">
              <div className="flex min-w-0 flex-col gap-6">
                <EventDescription text={event.description} />
                <HostCard host={event.host} />
                {/* Below lg the count and Share are one line over the names, so the RSVP panel comes sooner; from lg Share closes the column. */}
                <div className="flex items-center justify-between gap-4 lg:contents">
                  {!event.rsvp && event.status !== "CANCELLED" && <AttendanceSummary event={event} />}
                  <div className="lg:order-last"><ShareButton title={event.title} path={`/events/${encodeURIComponent(event.slug)}`} /></div>
                </div>
                <AttendeeList names={event.attendees} />
              </div>
              {/* Bring a guest (SYE-70) sits under the answer it goes with and sticks with it, so the panel never slides over it;
                  it draws nothing unless the server offers it, so a visitor never asks. */}
              <div className="flex min-w-0 flex-col gap-6 self-start lg:sticky lg:top-[calc(var(--twc-header-h)_+_16px)]">
                <RsvpPanel event={event} business={business} member={member} checking={!who && viewer.isPending} signedIn={who?.signedIn} ticket={ticket} />
                {who?.signedIn && <BringAGuest eventUid={event.uid} />}
              </div>
            </div>
          </>
        )}
      </main>
      <AppFooter />
    </AppPage>
  );
}

/**
 * Below lg the RSVP panel comes after the description, host and guests, so the answer is one tap away in the title
 * band, under the date and place: it scrolls to the panel and moves focus into it (a button, not a #hash link, so the router's route focus stays out).
 */
/** Stripe's return address names her ticket: an id the server minted, anything else is dropped. */
function ticketParam(value: unknown): string | undefined {
  return typeof value === "string" && /^[\w-]{16,64}$/.test(value) ? value : undefined;
}

function EarlyRsvp({ event, business, visitor, insider }: { event: CalEventDetail; business?: string; visitor: boolean; insider: boolean }) {
  const mine = useQuery({ ...memberEventRsvpQuery(event.uid), enabled: insider && !ticketsOnSale(event.access) && !event.rsvp }).data;
  const answered = insider && !!mine && (mine.status === "GOING" || mine.status === "MAYBE" || mine.waitlisted);
  if (event.status === "CANCELLED" || isEnded(event)) return null;
  const left = spotsLeft(event);
  const go = () => {
    const panel = document.getElementById("rsvp");
    if (!panel) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    panel.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
    panel.focus({ preventScroll: true });
  };
  return (
    <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 lg:hidden">
      <Button onClick={go}>{answered ? "Your answer" : ticketsOnSale(event.access) && !business ? "Get tickets" : ticketsSoon(event.access) ? "See prices" : visitor && event.access?.kind === "members" ? "Join to attend" : isFull(event) ? "Join the waitlist" : visitor && event.access?.kind === "guests" ? "Come as a guest" : "RSVP"}</Button>
      {left !== null && <span className="text-sm">{left === 1 ? "1 spot left" : `${left} spots left`}</span>}
    </div>
  );
}
