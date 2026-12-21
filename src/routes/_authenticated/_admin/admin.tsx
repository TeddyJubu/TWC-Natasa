import * as React from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AppPage } from "@/app/layout/AppLayout";
import { AppShell, TopBar } from "@/app/layout/AppShell";
import { isAdminSection } from "@/app/layout/shell-nav";
import { AdminHome } from "@/features/admin/panels";

export const Route = createFileRoute("/_authenticated/_admin/admin")({
  head: () => ({
    meta: [
      { title: "Admin — The Women’s Collective" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminPage,
});

/**
 * An admin's one page: who she is, the whole club, then her own profile and settings (src/features/admin/home/). The
 * `_admin` guard only lets admins in. An old /admin#<card> link (alert emails, bookmarks) forwards to that card's page; the
 * hash never reaches the server, so this happens here.
 */
function AdminPage() {
  const { user } = Route.useRouteContext();
  const navigate = useNavigate();
  React.useEffect(() => {
    const raw = window.location.hash.slice(1);
    const hash = raw === "gatherings" ? "events" : raw; // the section's old name, in sent emails
    if (isAdminSection(hash)) void navigate({ to: "/admin/$section", params: { section: hash }, replace: true });
  }, [navigate]);
  return (
    <AppPage trail={false}>
      <AppShell page="/admin" who={{ name: user.name || user.email }}>
        <main id="main" tabIndex={-1} className="outline-none">
          <TopBar title="Home" heading wide />
          <AdminHome me={{ id: user.id, name: user.name, email: user.email }} />
        </main>
      </AppShell>
    </AppPage>
  );
}
