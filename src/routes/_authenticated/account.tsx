import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { cn, type MemberProfile } from "@/index";
import { Button, Chapter, FormAlert, Icon, LoadError, QueryGate, RuledHeading, Section } from "@/ui";
import { AppPage } from "@/app/layout/AppLayout";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { useSignOut } from "@/app/layout/sign-out";
import { useNeighborhoods, type Neighborhood } from "@/features/neighborhoods/queries";
import { adminRoleOf, profileQuery, viewerQuery, type Profile } from "@/features/members/queries";
import { MemberDialog } from "@/features/members/MemberDialog";
import { useSaveProfile, type ProfilePatch } from "@/features/members/mutations";
import { AccountHeader, PORTRAIT_ID } from "@/features/account/AccountHeader";
import { OnYourPage, Standing } from "@/features/account/ProfileView";
import { ProfileStar } from "@/features/account/ProfileStar";
import { PointPanel, type Given } from "@/features/account/PointPanel";
import { WeekStrip } from "@/features/account/WeekStrip";
import { POINT_ORDER, coverOf, firstOpenPoint, progressOf, type CoverPart, type PointProgress } from "@/features/account/star-points";
import { AccountSettings, AdminProofNotice } from "@/features/account/AccountSettings";
import { AdminBanner, AdminSection, MembershipBilling } from "@/features/account/AdminSections";
import { useAdminBilling } from "@/features/billing/queries";
import { useSettledHash } from "@/features/account/settled-hash";
import { AirShell } from "@/features/account/AirShell";
import { MemberFrame } from "@/features/account/MemberFrame";
import { DirectoryCard, MembershipCard, WordsCard } from "@/features/account/ProfileCards";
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
import { PROFILE_FORM, changedFields, errorMessage, fieldId, landingAfterSave, rebaseProfile, type CardKey, type ProfileEditor } from "@/features/account/helpers";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { conOf } from "@/features/directory/people";
import type { StarPoint } from "@/features/lexicon/prompts";
import { ownLexiconQuery } from "@/features/lexicon/queries";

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
          userId={user.id} email={user.email} profile={profile} avatar={avatar} logoUrl={profileState.data?.logoUrl} coverUrl={profileState.data?.coverUrl} hoodList={hoodList}
          applied={profileState.data?.hasApplication === true} appliedAt={profileState.data?.appliedAt} waitingPhoto={profileState.data?.waitingPhoto} leads={leads}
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
function ProfileEditorPage({ userId, email, profile, avatar, logoUrl, coverUrl, hoodList, applied, appliedAt, waitingPhoto, leads, admin, adminRole, billing, children }: {
  userId: string; email?: string; profile: Profile; avatar?: string; logoUrl?: string; coverUrl?: string; hoodList: Neighborhood[]; applied: boolean; appliedAt?: string; waitingPhoto?: string;
  /** Her session is an admin's (two-step sign-in passed); `adminRole`: the account holds the role, whatever the session. Both only choose what is drawn. */
  admin: boolean; adminRole: boolean; billing?: { payLink: string | null };
  /** Her Business messages are drawn. */
  leads: boolean;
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
  // A save from the panel beside her star changes the profile under the draft (`given`: what it has just sent).
  const [given, setGiven] = React.useState<Given>({});
  const [base, setBase] = React.useState(profile);
  if (base !== profile) {
    setBase(profile);
    setDraft((d) => rebaseProfile(base, profile, d, given.profile));
  }
  const changes = changedFields(profile, draft);
  const dirty = Object.keys(changes).length > 0;

  // Leaving with unsaved edits asks first: a link inside the app (the header, the menu's other pages) asks in the shell's
  // confirm dialog, closing or reloading the tab gets the browser's own prompt. "Done editing" only closes a card's
  // fields, so the draft (and this question) stays until Save or Discard. Moving between this page's own cards never asks.
  useUnsavedGuard(dirty, "your profile");
  const land = useFocusLanding();

  // The point of her star open in the panel beside it, and marked on its card further down: the first one not lit yet,
  // until she picks another. It stays where it is when an answer lights it.
  const lexicon = useQuery(ownLexiconQuery(userId)).data;
  const [point, setPoint] = React.useState<StarPoint>();
  if (!point && lexicon) setPoint(firstOpenPoint(lexicon.star));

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
    setGiven((g) => ({ ...g, profile: undefined }));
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
  // hands focus back to the control that opened it, or to On your page's button when that one has gone (ACC-05).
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
      <main id="main" tabIndex={-1} className="air-sec me outline-none">
        {children}
        <AccountHeader userId={userId} profile={profile} avatar={avatar} applied={applied} />
        <AccountSettings email={email} />
      </main>
    );
  }

  // A part of the Cover: her headshot is the round picker under her name, the rest are fields of her Directory card.
  const onCover = (part: CoverPart) => {
    if (part !== "headshot") return editor.add("directory", part === "name" ? "full_name" : part === "neighborhood" ? "neighborhood" : "role_title");
    const picker = document.getElementById(PORTRAIT_ID);
    picker?.focus();
    picker?.click();
  };
  const calendarFeed = (
    <Section id="calendar-feed" look="stone" className="me-cal" title="Members’ calendar" subtitle="Our events in your own calendar app">
      <span className="me-band__mark"><Icon name="calendar-days" /></span>
      <CalendarFeed userId={userId} />
    </Section>
  );

  return (
    // Eve's button floats at an admin's corner from lg: the page keeps clear of it, as the admin pages' column does.
    <main id="main" tabIndex={-1} className={cn("air-sec me outline-none", admin && "air-eve-clear")}>
      {children}
      {/* An account that runs the club and has no membership says so first, in plain words, so it is never read as a member's
          page (owner's ask); a member who runs the club reads why the admin pages wait under This week, with what else waits on her today. */}
      {adminOnly && (
        <div className="grid max-w-3xl gap-3">
          <AdminBanner />
          {(secondFactor === "set-up" || secondFactor === "sign-in-again") && <AdminProofNotice state={secondFactor} />}
        </div>
      )}
      <PhotoQuestion userId={userId} path={waitingPhoto} />
      {approved && welcome && <YoureIn userId={userId} />}
      <AccountHeader userId={userId} profile={profile} avatar={avatar} applied={applied} appliedAt={appliedAt} adminOnly={adminOnly} editor={editor} hoodList={hoodList}>
        <StarAndPanel userId={userId} profile={profile} avatar={avatar} hoodList={hoodList} adminOnly={adminOnly} point={point} onPoint={setPoint} onGive={setGiven} />
      </AccountHeader>
      {approved && <WeekStrip userId={userId} profile={profile} avatar={avatar} lexicon={lexicon} />}
      <LexiconSection userId={userId} profile={profile} avatar={avatar} adminOnly={adminOnly} point={point} given={given.lexicon} onCover={onCover}>
        {adminOnly ? admin && <WeeklySection adminOnly /> : approved && <WeeklySection />}
      </LexiconSection>
      <Chapter
        eyebrow={adminOnly ? "Your details" : "How members see you"} title={adminOnly ? "Who you are here" : "Your card in the directory"}
        lede={adminOnly ? "Your name, role, business and neighborhood show on what you post. Only you and the other admins see the rest." : "Signed-in members find you by neighborhood. The map shows your neighborhood, never your address."}
      >
        <div className="me-card3" data-two={adminOnly || undefined}>
          <div className="me-col">
            <DirectoryCard editor={editor} userId={userId} logoPath={profile.business_logo_url} logoUrl={logoUrl} hoodList={hoodList} adminOnly={adminOnly} />
            <WordsCard editor={editor} userId={userId} adminOnly={adminOnly} />
            {/* An admin with no membership can't be listed, so her pin on the map of neighbors and the Membership card have nothing true to say and stay out. */}
            {!adminOnly && <WhereCard editor={editor} hood={profile.neighborhood || null} approved={approved} avatar={avatar} hoodList={hoodList} />}
          </div>
          <div className="me-col"><OnYourPage userId={userId} profile={profile} avatar={avatar} coverUrl={coverUrl} adminOnly={adminOnly} editor={editor} onPreview={preview} /></div>
          {!adminOnly && (
            <div className="me-col">
              <MembershipCard profile={profile} applied={applied} appliedAt={appliedAt} avatar={avatar} />
              <Standing userId={userId} profile={profile} admin={adminRole} />
            </div>
          )}
        </div>
      </Chapter>
      {/* Before approval, one panel in place of the members' sections (owner's decision, 2026-12-16: "one panel"). An
          admin with no membership has the two of them the server answers an admin, once her session is proven. */}
      {approved ? (
        <Chapter
          eyebrow="Around the collective" title="Events, market and guestbook"
          lede="Save your seat at what’s coming up, then set what members can buy from you, book with you and write to you."
        >
          <GatheringsList userId={userId} />
          {calendarFeed}
          <RuledHeading>Your tools · what members can buy, book and write</RuledHeading>
          <div className="me-tools">
            <MarketSection userId={userId} adminTier={adminRole ? profile.tier : undefined} />
            <HeadshotBooking userId={userId} />
            <GuestbookSection userId={userId} />
            <IntroductionsSection userId={userId} neighborhood={profile.neighborhood || null} onOpen={setOpenMember} />
          </div>
        </Chapter>
      ) : adminOnly ? admin && (
        <Chapter eyebrow="Around the collective" title="Calendar and market" lede="The club’s events in your own calendar app, and what you list for members.">
          {calendarFeed}
          <div className="me-tools"><MarketSection userId={userId} adminOnly /></div>
        </Chapter>
      ) : <div className="me-more"><UnlocksPanel applied={applied} /></div>}
      {(billing || leads || admin) && (
        <div className="me-more">
          {billing && <MembershipBilling payLink={billing.payLink} />}
          {leads && <LeadsSection userId={userId} approved={approved} />}
          {admin && <AdminSection />}
        </div>
      )}
      <AccountSettings email={email} />
      <SaveActions
        formId={PROFILE_FORM} dirty={dirty} pending={save.isPending} saved={saved} error={save.isError ? errorMessage(save.error) : null}
        onSubmit={submit} onPreview={adminOnly ? undefined : preview}
        onDiscard={() => { land(landingAfterSave(editing, changes)); save.reset(); setDraft({}); setEditing({}); }}
      />
      <MemberDialog member={openMember} onClose={() => setOpenMember(null)} />
      <PassDialog open={passOpen} onClose={() => setPassOpen(false)} facts={{ ...card, approved, avatar }} finalFocus={backToOpener} />
    </main>
  );
}

const PANEL_ID = "profile-point";

/** Her star and, beside it, the one point she is on. An admin with no membership has a lexicon too, only for herself. */
function StarAndPanel({ userId, profile, avatar, hoodList, adminOnly, point, onPoint, onGive }: {
  userId: string; profile: Profile; avatar?: string; hoodList: Neighborhood[]; adminOnly: boolean; point?: StarPoint; onPoint: (point: StarPoint) => void; onGive: (given: Given) => void;
}) {
  const state = useQuery(ownLexiconQuery(userId));
  return (
    <div id="profile-star" className="me-starside">
      <QueryGate query={state} what="your profile star" problem={state.isError ? errorMessage(state.error) : undefined}>
        {(saved) => {
          const now = point ?? firstOpenPoint(saved.star);
          const cover = coverOf(profile, avatar);
          const points = Object.fromEntries(POINT_ORDER.map((p) => [p, progressOf(p, saved, cover)])) as Record<StarPoint, PointProgress>;
          return (
            <>
              <div className="me-starcol">
                <h2 className="ui-eyebrow">Your profile star</h2>
                <p>Each point is a page of your lexicon. Finish one to light it.</p>
                <ProfileStar points={points} lit={saved.star.lit} current={now} con={conOf(profile.neighborhood?.trim() ?? "")} panelId={PANEL_ID} onPoint={onPoint} />
              </div>
              <PointPanel id={PANEL_ID} userId={userId} profile={profile} avatar={avatar} saved={saved} point={now} onPoint={onPoint} onGive={onGive} hoodList={hoodList} adminOnly={adminOnly} />
            </>
          );
        }}
      </QueryGate>
    </div>
  );
}
