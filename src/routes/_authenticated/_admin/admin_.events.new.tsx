import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import { AppShell, TopBar } from "@/app/layout/AppShell";
import { Card, InlineError } from "@/app/layout/app-ui";
import { useAdminBusiness } from "@/features/cal/admin-state";
import { EventEditorForm } from "@/features/cal/admin-ui";
import { adminCalEventQuery } from "@/features/cal/queries";
import { refusedWords } from "@/app/refusal";
import { BackLink, Loading } from "@/ui";

/** `?from=<uid>` makes the new event a copy of that one (Duplicate on an event's page). */
type Search = { from?: string };

export const Route = createFileRoute("/_authenticated/_admin/admin_/events/new")({
  validateSearch: (raw: Record<string, unknown>): Search =>
    ({ from: typeof raw.from === "string" && /^[\w-]{1,100}$/.test(raw.from) ? raw.from : undefined }),
  head: () => ({ meta: [{ title: "New event — Admin — The Women’s Collective" }, { name: "robots", content: "noindex" }] }),
  component: NewGathering,
});

function NewGathering() {
  const { user } = Route.useRouteContext();
  const [business] = useAdminBusiness();
  const { from } = Route.useSearch();
  const source = useQuery({ ...adminCalEventQuery(from ?? "", business), enabled: !!from, retry: false });
  return (
    <AppPage trail={false}>
      <AppShell page="/admin/events" who={{ name: user.name || user.email }}>
        <main id="main" tabIndex={-1} className="outline-none">
          <TopBar title={from ? "Duplicate event" : "New event"} heading />
          <div className="flex max-w-250 flex-col gap-6 px-5 pt-5 pb-14 sm:px-8 sm:pt-8">
            <BackLink to="/admin/$section" params={{ section: "events" }}>Back to events</BackLink>
            {!from ? <Card title="Details"><EventEditorForm business={business} /></Card>
              : source.isError ? <div className="air-rows"><InlineError message={refusedWords(source.error, "We couldn’t load that event right now.")} error={source.error} onRetry={() => source.refetch()} /></div>
              : !source.data ? <Loading>Loading the event…</Loading>
              : <Card title="Details"><EventEditorForm key={source.data.uid} template={source.data} business={business} /></Card>}
          </div>
        </main>
      </AppShell>
    </AppPage>
  );
}
