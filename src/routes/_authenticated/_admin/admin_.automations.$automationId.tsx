import * as React from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { AppPage } from "@/app/layout/AppLayout";
import { AppShell, TopBar } from "@/app/layout/AppShell";
import { ring } from "@/app/layout/app-classes";
import { Icon } from "@/app/layout/icons";
import { automationQuery } from "@/features/automations/queries";
import { isAutomationTab, type AutomationTab } from "@/features/automations/edit";

// The builder and its canvas load only when this page opens, never in the chunk every page loads.
const AutomationWorkspace = React.lazy(() => import("@/features/automations/AutomationWorkspace"));

// `admin_` un-nests it from /admin's page while keeping the `_admin` guard; every read and write is requireAdmin too.
export const Route = createFileRoute("/_authenticated/_admin/admin_/automations/$automationId")({
  head: () => ({
    meta: [
      { title: "Automation — Admin — The Women’s Collective" },
      { name: "robots", content: "noindex" },
    ],
  }),
  // ?tab= picks the tab (Build by default); anything else is dropped.
  validateSearch: (search: Record<string, unknown>): { tab?: AutomationTab } => ({ tab: isAutomationTab(search.tab) ? search.tab : undefined }), // undefined, not left out (A-43)
  component: AutomationPage,
});

/** One email automation's builder: its canvas, runs and settings. Admin-only, like all of /admin. */
function AutomationPage() {
  const { user } = Route.useRouteContext();
  const { automationId } = Route.useParams();
  const { tab = "build" } = Route.useSearch();
  const navigate = useNavigate();
  // The tab is in the URL (shareable, survives a reload) without a history entry per click.
  const onTab = (next: AutomationTab) =>
    void navigate({ to: "/admin/automations/$automationId", params: { automationId }, search: next === "build" ? {} : { tab: next }, replace: true });
  const automation = useQuery(automationQuery(automationId));
  return (
    <AppPage trail={false}>
      <AppShell page="/admin/automations/edit" who={{ name: user.name || user.email }}>
        <main id="main" tabIndex={-1} className="outline-none">
          <TopBar title={automation.data?.name ?? "Automation"} heading wide />
          <div className="flex flex-col gap-6 px-5 pt-5 pb-14 sm:px-8 sm:pt-8">
            <Link to="/admin/$section" params={{ section: "automations" }}
              className={cn("inline-flex min-h-11 w-fit items-center gap-1.5 rounded-sm text-sm text-app-muted underline-offset-4 hover:text-ink hover:underline", ring)}>
              <Icon name="arrow-left" className="size-4" />Back to automations
            </Link>
            <React.Suspense fallback={<p role="status" className="text-sm text-app-muted">Opening the builder…</p>}>
              <AutomationWorkspace id={automationId} tab={tab} onTab={onTab} />
            </React.Suspense>
          </div>
        </main>
      </AppShell>
    </AppPage>
  );
}
