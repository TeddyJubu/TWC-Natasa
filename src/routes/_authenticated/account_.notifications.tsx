// /account/notifications (TWCN-19): what the site emails her and puts on her bell, group by group (NotificationPrefs).
// Signed-in only; the server decides what is required and what each choice may be.
import { Link, createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import { AirShell } from "@/features/account/AirShell";
import { profileQuery, viewerQuery } from "@/features/members/queries";
import { NotificationPrefs } from "@/features/notifications/NotificationPrefs";

export const Route = createFileRoute("/_authenticated/account_/notifications")({
  head: () => ({ meta: [{ title: "Notifications — The Women’s Collective" }, { name: "robots", content: "noindex" }] }),
  component: NotificationsPage,
});

function NotificationsPage() {
  const { user } = Route.useRouteContext();
  const own = useQuery(profileQuery(user.id)).data;
  const viewer = useQuery(viewerQuery);
  const name = own?.profile.full_name || user.name || user.email;
  return (
    <AppPage trail={false}>
      <AirShell
        page="/account/notifications" admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={name} avatar={own?.avatarUrl}
        catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}
      >
        <main id="main" tabIndex={-1} className="outline-none">
          <section className="twc-phd">
            <div>
              <span className="twc-eyebrow">Account · Notifications</span>
              <h1>What we <i>tell</i> you</h1>
            </div>
          </section>
          <section className="air-sec flex max-w-[62ch] flex-col gap-6" aria-live="polite">
            <NotificationPrefs />
            <Link to="/account" className="twc-link twc-hit self-start">Back to your account</Link>
          </section>
        </main>
      </AirShell>
    </AppPage>
  );
}
