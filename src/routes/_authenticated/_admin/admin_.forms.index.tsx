import { createFileRoute } from "@tanstack/react-router";
import { AppPage } from "@/app/layout/AppLayout";
import { AppShell, AreaTabs, TopBar } from "@/app/layout/AppShell";
import { FormsListPanel } from "@/features/admin/panels";

// `admin_` un-nests it from /admin's page while keeping the `_admin` guard; every read and write is requireAdmin too.
export const Route = createFileRoute("/_authenticated/_admin/admin_/forms/")({
  head: () => ({
    meta: [
      { title: "Forms — Admin — The Women’s Collective" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: FormsPage,
});

/** Every form as a card: the five built-in ones and your own /f/… forms. Opening one is how you edit it. */
function FormsPage() {
  const { user } = Route.useRouteContext();
  return (
    <AppPage trail={false}>
      <AppShell page="/admin/forms" who={{ name: user.name || user.email }}>
        <main id="main" tabIndex={-1} className="outline-none">
          <TopBar title="Forms" heading />
          <div className="flex max-w-250 flex-col gap-6 px-5 pt-5 pb-14 sm:px-8 sm:pt-8">
            <AreaTabs page="/admin/forms" />
            <p className="text-[15px] text-app-muted max-lg:text-pretty">Every form on the site. Click a card to change its wording, open or close it, or read its answers.</p>
            <FormsListPanel />
          </div>
        </main>
      </AppShell>
    </AppPage>
  );
}
