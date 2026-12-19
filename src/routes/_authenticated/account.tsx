import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { cn, type MemberProfile } from "@/index";
import { Button, FormAlert, LoadError, Section } from "@/ui";
import { AppPage } from "@/app/layout/AppLayout";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { useSignOut } from "@/app/layout/sign-out";
import { useNeighborhoods, type Neighborhood } from "@/features/neighborhoods/queries";
import { adminRoleOf, profileQuery, viewerQuery, type Profile } from "@/features/members/queries";
import { MemberDialog } from "@/features/members/MemberDialog";
import { useSaveProfile, type ProfilePatch } from "@/features/members/mutations";
import { AccountHeader } from "@/features/account/AccountHeader";
import { ProfileView } from "@/features/account/ProfileView";
import { AccountSettings, AdminProofNotice } from "@/features/account/AccountSettings";
import { AdminSection, MembershipBilling } from "@/features/account/AdminSections";
import { useAdminBilling } from "@/features/billing/queries";
import { useSettledHash } from "@/features/account/settled-hash";
import { AirShell } from "@/features/account/AirShell";
import { MemberFrame } from "@/features/account/MemberFrame";
import { DirectoryCard, MembershipCard, VisibilityCard, WordsCard } from "@/features/account/ProfileCards";
import { GatheringsList } from "@/features/account/GatheringsList";
import { HeadshotBooking } from "@/features/account/HeadshotBooking";
import { IntroductionsSection } from "@/features/account/IntroductionsSection";
import { WhereCard } from "@/features/account/WhereCard";
import { SaveActions } from "@/features/account/SaveActions";
import { PassDialog } from "@/features/account/MemberPass";
import { PhotoQuestion } from "@/features/account/PhotoQuestion";
import { YoureIn } from "@/features/account/YoureIn";
import { LexiconSection } from "@/features/account/LexiconSection";
import { GuestbookSection } from "@/features/guestbook/GuestbookSection";
import { LeadsSection } from "@/features/leads/LeadsSection";
import { showsLeads, useOwnLeads } from "@/features/leads/queries";
import { WeeklySection } from "@/features/weekly/WeeklyQuestion";
import { MarketSection } from "@/features/market/MarketSection";
import { UnlocksPanel } from "@/features/account/shared";
import { CalendarFeed } from "@/features/calendar-feed/CalendarFeed";
import { EDIT_PROFILE, PROFILE_FORM, changedFields, errorMessage, fieldId, landingAfterSave, type CardKey, type ProfileEditor } from "@/features/account/helpers";
import { useFocusLanding } from "@/app/layout/focus-landing";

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
  // Only decides what she sees (the Admin link, which page this is); /admin's own guard and the database enforce access.
  const viewer = useQuery(viewerQuery);
  const admin = viewer.data?.admin === true;
  // An account with the admin role (only such an account carries `secondFactor`), before two-step sign-in too, gets this
  // same page (owner's request, 2026-12-19): as the member she is, or, with no membership, only what is true of her.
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
        <ProfileEditorPage
          userId={user.id} email={user.email} profile={profile} avatar={avatar} logoUrl={profileState.data?.logoUrl} hoodList={hoodList}
          applied={profileState.data?.hasApplication === true} appliedAt={profileState.data?.appliedAt} waitingPhoto={profileState.data?.waitingPhoto}
          admin={admin} adminRole={adminRole} billing={billing}
        >
          {refreshFailed}
        </ProfileEditorPage>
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

/**
 * The page column. Edits collect in one draft over the saved profile; Save sends only the fields that changed
 * (edits go live at once, as before). Portrait, logo and headshot requests save on their own, as they always have.
 */
function ProfileEditorPage({ userId, email, profile, avatar, logoUrl, hoodList, applied, appliedAt, waitingPhoto, admin, adminRole, billing, children }: {
  userId: string; email?: string; profile: Profile; avatar?: string; logoUrl?: string; hoodList: Neighborhood[]; applied: boolean; appliedAt?: string; waitingPhoto?: string;
  /** Her session is an admin's (two-step sign-in passed); `adminRole`: the account holds the role, whatever the session. Both only choose what is drawn. */
  admin: boolean; adminRole: boolean; billing?: { payLink: string | null };
  children: React.ReactNode;
}) {
  const save = useSaveProfile(userId);
  const secondFactor = useQuery(viewerQuery).data?.secondFactor;
  const [draft, setDraft] = React.useState<ProfilePatch>({});
  const [editing, setEditing] = React.useState<Partial<Record<CardKey, boolean>>>({});
  const [focus, setFocus] = React.useState<string | null>(null);
  const [openMember, setOpenMember] = React.useState<MemberProfile | null>(null);
  const [passOpen, setPassOpen] = React.useState(false);
  // "All changes saved" stays up for a moment after a save, then the bar leaves.
  const [saved, setSaved] = React.useState(false);
  const savedFlash = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => { if (savedFlash.current) clearTimeout(savedFlash.current); }, []);
  const card = { ...profile, ...draft };
  const approved = profile.status === "approved";
  // An admin with no membership: she runs the club from this account, so nothing here speaks of applying or being welcomed in.
  const adminOnly = adminRole && !approved;
  // The welcome is decided when the page opens, so turning the directory on from it never pulls it out from under her.
  const [welcome] = React.useState(() => !profile.directory_visible);
  const changes = changedFields(profile, draft);
  const dirty = Object.keys(changes).length > 0;

  // Leaving with unsaved edits asks first: a link inside the app (the header, the menu's other pages) asks in the shell's
  // confirm dialog, closing or reloading the tab gets the browser's own prompt. "Done editing" only closes a card's
  // fields, so the draft (and this question) stays until Save or Discard. Moving between this page's own cards never asks.
  useUnsavedGuard(dirty, "your profile");
  const land = useFocusLanding();

  // "Add" opens a card and focuses its field once it has rendered.
  React.useLayoutEffect(() => {
    if (focus) document.getElementById(focus)?.focus();
    setFocus(null);
  }, [focus]);

  const editor: ProfileEditor = {
    card,
    set: (patch) => { setSaved(false); setDraft((d) => ({ ...d, ...patch })); },
    isEditing: (key) => !!editing[key],
    toggle: (key) => setEditing((e) => ({ ...e, [key]: !e[key] })),
    add: (key, field) => { setEditing((e) => ({ ...e, [key]: true })); setFocus(fieldId(field)); },
  };

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!dirty) return;
    const landing = landingAfterSave(editing, changes);
    save.mutate(changes, {
      onSuccess: (next) => {
        land(landing);
        // Keep only what still differs from the saved row (typing during the save survives), and show values again.
        setDraft((d) => changedFields(next, d));
        setEditing({});
        setSaved(true);
        if (savedFlash.current) clearTimeout(savedFlash.current);
        savedFlash.current = setTimeout(() => setSaved(false), 2500);
      },
    });
  }

  // "View directory card" (and the save bar's Preview, which shows unsaved edits too) opens her Lexicon card. Closing it
  // hands focus back to the control that opened it, or to Visibility's button when that one has gone (ACC-05).
  const opener = React.useRef<HTMLElement | null>(null);
  // The pressed button itself: a click doesn't focus a button in every browser (Safari), so focus can't say who opened it.
  const preview = (e?: React.MouseEvent<HTMLElement>) => {
    opener.current = e?.currentTarget ?? (document.activeElement as HTMLElement | null);
    setPassOpen(true);
  };
  const backToOpener = () => {
    const from = opener.current;
    const usable = from && from !== document.body && from.isConnected && !from.closest("[inert], [data-away]");
    return usable ? from : document.querySelector<HTMLElement>("[data-card-opener]");
  };

  // A declined account: the head (its honest message and the Contact link) and Account settings, nothing to fill in
  // for a directory she isn't in. Words only, as everywhere: what she may read is the server's to decide.
  if (profile.status === "declined" && !adminRole) {
    return (
      <main id="main" tabIndex={-1} className="air-sec outline-none">
        {children}
        <AccountHeader userId={userId} profile={profile} avatar={avatar} applied={applied} />
        <div className="air-grid">
          <AccountSettings email={email} />
        </div>
      </main>
    );
  }

  const calendarFeed = (
    <Section id="calendar-feed" title="Members’ calendar" subtitle="Our events in your own calendar app">
      <CalendarFeed userId={userId} />
    </Section>
  );

  return (
    <main id="main" tabIndex={-1} className="air-sec outline-none">
      {children}
      {/* My profile, as the canvas draws it: her head and what she has filled in. The cards under it are where she changes it. */}
      <AccountHeader userId={userId} profile={profile} avatar={avatar} applied={applied} adminOnly={adminOnly}>
        {(secondFactor === "set-up" || secondFactor === "sign-in-again") && <AdminProofNotice state={secondFactor} className="mt-6 max-w-3xl" />}
        <PhotoQuestion userId={userId} path={waitingPhoto} className="mt-8" />
        {approved && welcome && <YoureIn userId={userId} profile={profile} avatar={avatar} />}
        <ProfileView userId={userId} profile={profile} avatar={avatar} applied={applied} appliedAt={appliedAt} admin={adminRole} editor={editor} onPreview={preview} />
      </AccountHeader>
      <h2 id={EDIT_PROFILE} className="air-title air-edit-h">{adminOnly ? <>Edit <i>profile</i></> : <>Edit profile <i>&amp; privacy</i></>}</h2>
      {/* Eve's button floats at an admin's corner from lg: the cards keep clear of it, as the admin pages' column does. */}
      <div className={cn("air-grid", admin && "air-eve-clear")}>
        {/* Visibility first: turning it on is the step that makes her findable. An admin with no membership can't be
            listed, so it, her pin on the map of neighbors and the Membership card have nothing true to say and stay out. */}
        {!adminOnly && <VisibilityCard editor={editor} profile={profile} />}
        {!adminOnly && <WhereCard editor={editor} userId={userId} hood={profile.neighborhood || null} approved={approved} avatar={avatar} hoodList={hoodList} />}
        <DirectoryCard editor={editor} userId={userId} logoPath={profile.business_logo_url} logoUrl={logoUrl} hoodList={hoodList} adminOnly={adminOnly} />
        <WordsCard editor={editor} userId={userId} adminOnly={adminOnly} />
        {!adminOnly && <MembershipCard profile={profile} applied={applied} appliedAt={appliedAt} avatar={avatar} />}
        <LexiconSection userId={userId} profile={profile} avatar={avatar} adminOnly={adminOnly} />
        {/* Before approval, one panel in place of the seven members' cards (owner's decision, 2026-12-16: "one panel").
            An admin with no membership has the three of them the server answers an admin, once her session is proven. */}
        {adminOnly ? admin && (
          <>
            <WeeklySection adminOnly />
            <MarketSection userId={userId} adminOnly />
            {calendarFeed}
          </>
        ) : approved ? (
          <>
            <WeeklySection />
            <MarketSection userId={userId} adminTier={adminRole ? profile.tier : undefined} />
            <HeadshotBooking userId={userId} approved={approved} applied={applied} declined={false} />
            <GatheringsList userId={userId} approved={approved} applied={applied} declined={false} hoodList={hoodList} />
            {calendarFeed}
            <IntroductionsSection userId={userId} approved={approved} applied={applied} declined={false} neighborhood={profile.neighborhood || null} onOpen={setOpenMember} />
            <GuestbookSection userId={userId} approved={approved} applied={applied} />
          </>
        ) : <UnlocksPanel applied={applied} />}
        {billing && <MembershipBilling payLink={billing.payLink} />}
        {admin && <AdminSection />}
        <AccountSettings email={email} />
        <LeadsSection userId={userId} approved={approved} />
        <SaveActions
          formId={PROFILE_FORM} dirty={dirty} pending={save.isPending} saved={saved} error={save.isError ? errorMessage(save.error) : null}
          onSubmit={submit} onPreview={adminOnly ? undefined : preview}
          onDiscard={() => { land(landingAfterSave(editing, changes)); save.reset(); setDraft({}); setEditing({}); }}
        />
      </div>
      <MemberDialog member={openMember} onClose={() => setOpenMember(null)} />
      <PassDialog open={passOpen} onClose={() => setPassOpen(false)} facts={{ ...card, approved, avatar }} finalFocus={backToOpener} />
    </main>
  );
}
