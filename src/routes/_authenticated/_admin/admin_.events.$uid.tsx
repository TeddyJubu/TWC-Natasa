import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import { AppShell, TopBar } from "@/app/layout/AppShell";
import { cn } from "@/index";
import { linkClass, secondaryButton } from "@/app/layout/app-classes";
import { Card, InlineError } from "@/app/layout/app-ui";
import { useAdminBusiness } from "@/features/cal/admin-state";
import { CancelEventDialog, EventEditorForm, PublicLinkCopy, PublishBar, RsvpTable, WaitlistCard } from "@/features/cal/admin-ui";
import { adminCalEventQuery } from "@/features/cal/queries";
import { TicketsCard } from "@/features/tickets/AdminTickets";

export const Route = createFileRoute("/_authenticated/_admin/admin_/events/$uid")({
  head: () => ({ meta: [{ title: "Event — Admin — The Women’s Collective" }, { name: "robots", content: "noindex" }] }),
  component: EditGathering,
});

function EditGathering() {
  const { user } = Route.useRouteContext();
  const { uid } = Route.useParams();
  const [business] = useAdminBusiness();
  const query = useQuery({ ...adminCalEventQuery(uid, business), retry: false });
  const event = query.data;
  return (
    <AppPage trail={false}>
      <AppShell page="/admin/events">
        <main id="main" tabIndex={-1} className="outline-none">
          <TopBar title={event?.title ?? "Event"} heading who={{ name: user.name || user.email }} />
          <div className="flex max-w-250 flex-col gap-6 px-4 pt-5 pb-14 sm:px-8 sm:pt-8">
            <Link to="/admin/$section" params={{ section: "events" }} className={cn(linkClass, "inline-flex min-h-11 items-center")}>Back to events</Link>
            {query.isError ? <InlineError message={(query.error as Error).message || "The calendar isn’t responding."} onRetry={() => void query.refetch()} />
              : !event ? <p role="status" className="text-sm text-app-muted">Loading…</p>
              : (
                <>
                  <PublishBar event={event} business={business} />
                  <div className="flex flex-wrap gap-2">
                    <PublicLinkCopy slug={event.slug} />
                    <Link to="/admin/events/new" search={{ from: event.uid }} className={secondaryButton}>Duplicate</Link>
                    <CancelEventDialog event={event} business={business} />
                  </div>
                  <RsvpTable event={event} business={business} />
                  {!business && <TicketsCard uid={event.uid} />}
                  <WaitlistCard event={event} business={business} />
                  <Card title="Details"><EventEditorForm key={event.uid} event={event} business={business} /></Card>
                </>
              )}
          </div>
        </main>
      </AppShell>
    </AppPage>
  );
}
