import * as React from "react";
import { Navigate, createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Button, FormAlert, LoadError } from "@/ui";
import { AppPage } from "@/app/layout/AppLayout";
import { ownHash } from "@/app/layout/shell-nav";
import { useSignOut } from "@/app/layout/sign-out";
import { useNeighborhoods } from "@/features/neighborhoods/queries";
import { adminRoleOf, profileQuery, viewerQuery } from "@/features/members/queries";
import { useAdminBilling } from "@/features/billing/queries";
import { useSettledHash } from "@/features/account/settled-hash";
import { AirShell } from "@/features/account/AirShell";
import { MemberFrame } from "@/features/account/MemberFrame";
import { ProfileEditor } from "@/features/account/ProfileEditor";
import { showsLeads, useOwnLeads } from "@/features/leads/queries";
import { errorMessage } from "@/features/account/helpers";

export const Route = createFileRoute("/_authenticated/account")({
  head: () => ({
    meta: [
      { title: "Your Member Profile — The Women’s Collective" },
      { name: "description", content: "Manage your directory card, membership, events, headshot session, and introductions." },
      { property: "og:title", content: "Your Member Profile — The Women’s Collective" },
      { property: "og:description", content: "Your corner of the constellation." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AccountPage,
});

function AccountPage() {
  const { user } = Route.useRouteContext();
  const { data: hoodList = [] } = useNeighborhoods();
  const profileState = useQuery(profileQuery(user.id));
  // Only decides what she sees; /admin's own guard and the server enforce access.
  const viewer = useQuery(viewerQuery);
  // A proven admin's profile is on her one page, /admin (owner's request, 2026-12-21). Not on an answer whose last read
  // failed: /admin's guard sends her here when it can't ask, and the two would send her to and fro.
  const admin = viewer.data?.admin === true && !viewer.isError;
  // Only on arriving: an admin who finishes two-step sign-in here reads that it is on, keeps what she was editing, and
  // goes on with that step's own "Go to admin".
  const [cameUnproven, setCameUnproven] = React.useState(false);
  if (!cameUnproven && viewer.data?.admin === false) setCameUnproven(true);
  // Before two-step sign-in an account with the admin role (only such an account carries `secondFactor`) has this page,
  // where the steps are: as the member she is, or, with no membership, only what is true of her.
  const adminRole = adminRoleOf(viewer.data);
  const profile = profileState.data?.profile;
  const avatar = profileState.data?.avatarUrl;
  useSettledHash(!!profile);
  // Her Business messages (#leads) join the account menu while the page draws them: LeadsSection's own read, shared.
  const leads = showsLeads(useOwnLeads(user.id, profile?.status === "approved").own);

  // Payments an admin without a Membership card still has to manage (#billing): one read for the card and the account menu.
  const billing = useAdminBilling(user.id, adminRole && !!profile && profile.status !== "approved");

  // The not-found screen's own Sign out; the shell has its own.
  const { signOut, error: signOutError } = useSignOut();

  if (admin && !cameUnproven) return <Navigate to="/admin" hash={ownHash(window.location.hash.slice(1))} replace />;

  // The viewer too, so an admin with no membership never sees an applicant's page flash up first.
  if (profileState.isPending || viewer.isPending) {
    // The frame the server drew, kept, so the header doesn't leave the screen while she loads (GLB-01).
    return <MemberFrame label="Loading your profile…" />;
  }

  // Only when there is nothing to show: a failed background refetch keeps the cached profile (and unsaved edits).
  if (!profile) {
    return (
      <main id="main" tabIndex={-1} className="app-ground grid min-h-screen place-items-center p-6 text-ink outline-none">
        <div className="flex max-w-md flex-col items-center gap-5 text-center">
          <p className="font-sans text-2xl font-medium">{profileState.isError ? "We Couldn’t Load Your Profile" : "Profile Not Found"}</p>
          <p role="alert" className="text-sm text-ink-muted">
            {profileState.isError
              ? errorMessage(profileState.error)
              : "We couldn’t find a member profile for this account. Sign out and try again, or contact us if this keeps happening."}
          </p>
          <div className="flex gap-3">
            {profileState.isError && <RetryButton onRetry={() => profileState.refetch()} />}
            <Button variant="outline" size="compact" onClick={signOut}>Sign out</Button>
          </div>
          {signOutError && <FormAlert>{signOutError}</FormAlert>}
        </div>
      </main>
    );
  }

  const refreshFailed = profileState.isError && <LoadError message="We couldn’t refresh your profile. What you see may be out of date." onRetry={() => profileState.refetch()} />;

  return (
    <AppPage trail={false}>
      <AirShell
        admin={admin} declined={profile.status === "declined" && !adminRole} leads={leads} billing={!!billing} name={profile.full_name} avatar={avatar}
        catalogueNumber={profile.status === "approved" ? profile.catalogue_number : null}
      >
        <ProfileEditor
          userId={user.id} email={user.email} profile={profile} avatar={avatar} logoUrl={profileState.data?.logoUrl} coverUrl={profileState.data?.coverUrl} hoodList={hoodList}
          applied={profileState.data?.hasApplication === true} appliedAt={profileState.data?.appliedAt} waitingPhoto={profileState.data?.waitingPhoto} leads={leads}
          adminRole={adminRole} billing={billing}
        >
          {refreshFailed}
        </ProfileEditor>
      </AirShell>
    </AppPage>
  );
}

/** Try again on the not-found screen: it turns until the read settles, so a press is always answered. */
function RetryButton({ onRetry }: { onRetry: () => Promise<unknown> }) {
  const [trying, setTrying] = React.useState(false);
  const retry = () => { setTrying(true); void onRetry().finally(() => setTrying(false)); };
  return <Button size="compact" busy={trying} busyLabel="Trying…" onClick={retry}>Try again</Button>;
}
