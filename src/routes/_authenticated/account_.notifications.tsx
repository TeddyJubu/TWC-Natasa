// /account/notifications (TWCN-19): what the site emails her and puts on her bell, group by group (NotificationPrefs).
// Signed-in only; the server decides what is required and what each choice may be.
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppPage } from "@/app/layout/AppLayout";
import { AirShell } from "@/features/account/AirShell";
import { AppShell, TopBar } from "@/app/layout/AppShell";
import { profileQuery, viewerQuery } from "@/features/members/queries";
import { NotificationPrefs } from "@/features/notifications/NotificationPrefs";
import { notificationsQuery } from "@/features/notifications/queries";
import { BackLink } from "@/ui";

export const Route = createFileRoute("/_authenticated/account_/notifications")({
  head: () => ({ meta: [{ title: "Notifications — The Women’s Collective" }, { name: "robots", content: "noindex" }] }),
  component: NotificationsPage,
});

function NotificationsPage() {
  const { user } = Route.useRouteContext();
  const own = useQuery(profileQuery(user.id)).data;
  const viewer = useQuery(viewerQuery);
  // NotificationPrefs' own read, shared: until it answers, the footer waits (AirShell's `waiting`).
  const prefs = useQuery(notificationsQuery);
  const name = own?.profile.full_name || user.name || user.email;
  // An admin's account pages are in the admin frame (AdminAccount.tsx), her notifications too.
  if (viewer.data?.secondFactor !== undefined) {
    return (
      <AppPage trail={false}>
        <AppShell page="/account" who={{ name, avatar: own?.avatarUrl }} eve={false}>
          <main id="main" tabIndex={-1} className="outline-none">
            <TopBar title="Notifications" heading />
            <div className="flex max-w-[62ch] flex-col gap-6 px-5 pt-5 pb-14 sm:px-8 sm:pt-8" aria-live="polite">
              <NotificationPrefs />
              <BackLink to="/account">Back to your account</BackLink>
            </div>
          </main>
        </AppShell>
      </AppPage>
    );
  }
  return (
    <AppPage trail={false}>
      <AirShell
        page="/account/notifications" waiting={prefs.isPending} admin={viewer.data?.admin === true} declined={own?.profile.status === "declined"} name={name} avatar={own?.avatarUrl}
        catalogueNumber={own?.profile.status === "approved" ? own.profile.catalogue_number : null}
      >
        <main id="main" tabIndex={-1} className="outline-none">
          <section className="twc-phd">
            <div>
              <span className="twc-eyebrow">Account · Notifications</span>
              <h1>What we <i>tell</i> you</h1>
            </div>
          </section>
          {/* The section's rule runs the page's width, as every member page's does; its rows keep Account settings'
              width (UX audit SET-01 follow-up: at 834px a 62ch section left its rule and rows short of the right). */}
          <section className="air-sec" aria-live="polite">
            <div className="flex max-w-3xl flex-col gap-6">
              <NotificationPrefs />
              <BackLink to="/account">Back to your account</BackLink>
            </div>
          </section>
        </main>
      </AirShell>
    </AppPage>
  );
}
