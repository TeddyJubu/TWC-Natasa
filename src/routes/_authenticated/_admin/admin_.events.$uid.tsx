import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import { AppShell, TopBar } from "@/app/layout/AppShell";
import { cn } from "@/index";
import { Card, InlineError } from "@/app/layout/app-ui";
import { useAdminBusiness } from "@/features/cal/admin-state";
import { CancelEventDialog, CancelledBar, EventEditorForm, PublicLinkCopy, PublishBar, RsvpTable, WaitlistCard } from "@/features/cal/admin-ui";
import { adminCalEventQuery } from "@/features/cal/queries";
import { TicketsCard } from "@/features/tickets/AdminTickets";
import { canRetry, refusedWords } from "@/app/refusal";
import { BackLink, ButtonAnchor, ButtonLink, FormAlert, Loading } from "@/ui";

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
      <AppShell page="/admin/events" who={{ name: user.name || user.email }}>
        <main id="main" tabIndex={-1} className="outline-none">
          <TopBar title={event?.title ?? "Event"} heading />
          <div className="flex max-w-250 flex-col gap-6 px-5 pt-5 pb-14 sm:px-8 sm:pt-8">
            <BackLink to="/admin/$section" params={{ section: "events" }}>Back to events</BackLink>
            {query.isError && !event ? <div className="air-rows">{canRetry(query.error)
              ? <InlineError message={refusedWords(query.error, "We couldn’t load this event right now.")} error={query.error} onRetry={() => query.refetch()} />
              : <FormAlert>{refusedWords(query.error, "We couldn’t load this event right now.")}</FormAlert>}</div>
              : !event ? <Loading>Loading the event…</Loading>
              : (
                <>
                  <CancelledBar event={event} />
                  <PublishBar event={event} business={business} />
                  {/* Two by two on phones, with a way past the RSVPs to the form and its Save. */}
                  <div className="flex flex-wrap gap-2 max-sm:grid max-sm:grid-cols-2">
                    <PublicLinkCopy slug={event.slug} />
                    <ButtonLink variant="outline" size="compact" to="/admin/events/new" search={{ from: event.uid }}>Duplicate</ButtonLink>
                    <ButtonAnchor variant="outline" size="compact" href="#details" className={cn("sm:hidden", event.status === "CANCELLED" && !event.cancelUnfinished && "col-span-2")}>Edit details</ButtonAnchor>
                    <CancelEventDialog event={event} business={business} />
                  </div>
                  <RsvpTable event={event} business={business} />
                  {!business && <TicketsCard uid={event.uid} />}
                  <WaitlistCard event={event} business={business} />
                  <Card id="details" title="Details"><EventEditorForm key={event.uid} event={event} business={business} /></Card>
                </>
              )}
          </div>
        </main>
      </AppShell>
    </AppPage>
  );
}
