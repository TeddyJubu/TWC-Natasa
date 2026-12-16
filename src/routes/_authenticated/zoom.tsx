// The members' Zoom calendar (DESIGN.md "Zoom calendar"; docs/agents/cal-events.md): the twelve months ahead, who hosts
// each one's Zoom, and the way to ask to host. Apart from the events at /calendar, which are Cal's. Members whose tier
// may host and admins only (the server decides); anyone else signed in reads why instead, with her own standing requests
// when her plan no longer has it.
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import { InlineError } from "@/app/layout/app-ui";
import { AirShell } from "@/features/account/AirShell";
import { Locked } from "@/features/account/shared";
import { profileQuery, viewerQuery } from "@/features/members/queries";
import { LockedWording } from "@/features/membership/LockedWording";
import { welcomedInWording } from "@/features/membership/plans";
import { CalendarTabs } from "@/features/zoom/CalendarTabs";
import { MyZooms, ZoomCalendar } from "@/features/zoom/ZoomCalendar";
import { zoomCalendarQuery } from "@/features/zoom/queries";

export const Route = createFileRoute("/_authenticated/zoom")({
  head: () => ({
    meta: [
      { title: "Zoom calendar — The Women’s Collective" },
      { name: "description", content: "The club’s Zooms over the next twelve months, and how to host one." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ZoomPage,
});

function ZoomPage() {
  const { user } = Route.useRouteContext();
  const own = useQuery(profileQuery(user.id)).data;
  const viewer = useQuery(viewerQuery);
  const member = viewer.data?.member === true || viewer.data?.admin === true;
  const months = useQuery({ ...zoomCalendarQuery(user.id), enabled: member });
  return (
    <AppPage trail={false}>
      <AirShell
        page="/zoom" admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={own?.profile.full_name || user.name || user.email}
        avatar={own?.avatarUrl} catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}
      >
        {/* A screen tall, as /feed and the member frame are, so the footer is never in view while "Loading…" gives way to
            the locked slot or the page (UX audit NEW-2: the footer moved, CLS up to 0.10 on a phone). */}
        <main id="main" tabIndex={-1} className="min-h-svh outline-none">
          <section className="twc-phd">
            <div>
              <span className="twc-eyebrow">Calendar</span>
              <h1>Zoom <i>calendar</i></h1>
              <p className="twc-lede">The next twelve months of our Zooms. Want to lead one? Pick a month and ask to host.</p>
            </div>
          </section>
          <section className="air-sec">
            <CalendarTabs page="/zoom" />
            {viewer.isSuccess && !member ? (
              // The one locked slot, with /join only when she has no application (UX audit LCK-01).
              <Locked applied={own?.hasApplication !== false} declined={viewer.data.declined} line={welcomedInWording("The Zoom calendar")} />
            ) : viewer.isError || (months.isError && !months.data) ? (
                <InlineError message="We couldn’t load the Zoom calendar right now." onRetry={() => (viewer.isError ? viewer.refetch() : months.refetch())} />
              ) : !months.data ? <p role="status" className="text-sm text-app-muted">Loading the Zoom calendar…</p>
              : Array.isArray(months.data) ? <ZoomCalendar months={months.data} /> : (
                <>
                  <p className="twc-notice text-sm"><LockedWording text={months.data.locked} /></p>
                  <MyZooms zooms={months.data.mine} />
                </>
              )}
          </section>
        </main>
      </AirShell>
    </AppPage>
  );
}
