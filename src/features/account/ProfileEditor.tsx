// Everything "My profile" holds, in one draft with one Save: a member's page (/account), and the lower half of an
// admin's one page (/admin, src/features/admin/home/You.tsx; owner's request, 2026-12-21). What each account is drawn is
// chosen here; what it may read or change is the server's to decide.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { MemberProfile } from "@/index";
import { Chapter, Icon, QueryGate, RuledHeading, Section } from "@/ui";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { ownHash } from "@/app/layout/shell-nav";
import type { Neighborhood } from "@/features/neighborhoods/queries";
import { viewerQuery, type Profile } from "@/features/members/queries";
import { MemberDialog } from "@/features/members/MemberDialog";
import { useSaveProfile, type ProfilePatch } from "@/features/members/mutations";
import { AccountHeader, PORTRAIT_ID } from "./AccountHeader";
import { OnYourPage, Standing } from "./ProfileView";
import { ProfileStar } from "./ProfileStar";
import { PointPanel, type Given } from "./PointPanel";
import { WeekStrip } from "./WeekStrip";
import { POINT_ORDER, coverOf, firstOpenPoint, progressOf, type CoverPart, type PointProgress } from "./star-points";
import { AccountSettings, AdminProofNotice } from "./AccountSettings";
import { MembershipBilling } from "./AdminSections";
import { DirectoryCard, MembershipCard, WordsCard } from "./ProfileCards";
import { GatheringsList } from "./GatheringsList";
import { HeadshotBooking } from "./HeadshotBooking";
import { IntroductionsSection } from "./IntroductionsSection";
import { WhereCard } from "./WhereCard";
import { SaveActions } from "./SaveActions";
import { PassDialog } from "./MemberPass";
import { PhotoQuestion } from "./PhotoQuestion";
import { YoureIn } from "./YoureIn";
import { LexiconSection } from "./LexiconSection";
import { GuestbookSection } from "@/features/guestbook/GuestbookSection";
import { LeadsSection } from "@/features/leads/LeadsSection";
import { WeeklySection } from "@/features/weekly/WeeklyQuestion";
import { MarketSection } from "@/features/market/MarketSection";
import { UnlocksPanel } from "./shared";
import { CalendarFeed } from "@/features/calendar-feed/CalendarFeed";
import { PROFILE_FORM, changedFields, errorMessage, fieldId, landingAfterSave, rebaseProfile, type CardKey, type ProfileEditor } from "./helpers";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { conOf } from "@/features/directory/people";
import type { StarPoint } from "@/features/lexicon/prompts";
import { ownLexiconQuery } from "@/features/lexicon/queries";

/**
 * Her profile, on /account and, for an admin, on /admin. Edits collect in one draft over the saved profile; Save sends only the fields that changed
 * (edits go live at once, as before). Portrait, logo and headshot requests save on their own, as they always have.
 */
export function ProfileEditor({ userId, email, profile, avatar, logoUrl, coverUrl, hoodList, applied, appliedAt, waitingPhoto, leads, home = false, adminRole, billing, children }: {
  userId: string; email?: string; profile: Profile; avatar?: string; logoUrl?: string; coverUrl?: string; hoodList: Neighborhood[]; applied: boolean; appliedAt?: string; waitingPhoto?: string;
  /**
   * Drawn on an admin's one page (/admin, under the club), not as a page of its own: no `<main>`, her name a heading of
   * that page. `adminRole`: the account holds the role, its session proven or not. Both only choose what is drawn.
   */
  home?: boolean; adminRole: boolean; billing?: { payLink: string | null };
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

  const header = (
    <AccountHeader userId={userId} profile={profile} avatar={avatar} applied={applied} appliedAt={appliedAt} adminOnly={adminOnly} nameAs={home ? "h3" : "h1"} editor={editor} hoodList={hoodList}>
      {!adminOnly && <StarAndPanel userId={userId} profile={profile} avatar={avatar} hoodList={hoodList} point={point} onPoint={setPoint} onGive={setGiven} />}
    </AccountHeader>
  );
  const details = <DirectoryCard editor={editor} userId={userId} logoPath={profile.business_logo_url} logoUrl={logoUrl} hoodList={hoodList} adminOnly={adminOnly} />;
  const words = <WordsCard editor={editor} userId={userId} adminOnly={adminOnly} />;

  const body = (
    <>
      {children}
      {/* A member who runs the club reads it under This week, with what else waits on her today. */}
      {adminOnly && (secondFactor === "set-up" || secondFactor === "sign-in-again") && <AdminProofNotice state={secondFactor} className="max-w-3xl" />}
      <PhotoQuestion userId={userId} path={waitingPhoto} />
      {adminOnly ? (
        // No membership, so no star, lexicon or market: nobody could open them. Only who she is on what she posts.
        <>
          <div className="me-card3" data-two>
            <div className="me-col">{header}</div>
            <div className="me-col">{details}{words}</div>
          </div>
          {home && calendarFeed}
        </>
      ) : (
        <>
          {approved && welcome && <YoureIn userId={userId} />}
          {header}
          {approved && <WeekStrip userId={userId} profile={profile} avatar={avatar} lexicon={lexicon} />}
          <LexiconSection userId={userId} profile={profile} avatar={avatar} point={point} given={given.lexicon} onCover={onCover}>
            {approved && <WeeklySection />}
          </LexiconSection>
          <Chapter
            eyebrow="How members see you" title="Your card in the directory"
            lede="Signed-in members find you by neighborhood. The map shows your neighborhood, never your address."
          >
            <div className="me-card3">
              <div className="me-col">
                {details}
                {words}
                <WhereCard editor={editor} hood={profile.neighborhood || null} approved={approved} avatar={avatar} hoodList={hoodList} />
              </div>
              <div className="me-col"><OnYourPage userId={userId} profile={profile} avatar={avatar} coverUrl={coverUrl} editor={editor} onPreview={preview} /></div>
              <div className="me-col">
                <MembershipCard profile={profile} applied={applied} appliedAt={appliedAt} avatar={avatar} />
                <Standing userId={userId} profile={profile} admin={adminRole} />
              </div>
            </div>
          </Chapter>
          {/* Before approval, one panel in place of the members' sections (owner's decision, 2026-12-16: "one panel"). */}
          {approved ? (
            <Chapter
              eyebrow="Around the collective" title="Events, market and guestbook"
              lede="Save your seat at what’s coming up, then set what members can buy from you, book with you and write to you."
            >
              {/* On /admin `#events` is the club's calendar, so hers has a name of its own there (ownHash). */}
              <div id={home ? ownHash("events") : undefined}><GatheringsList userId={userId} /></div>
              {calendarFeed}
              <RuledHeading>Your tools · what members can buy, book and write</RuledHeading>
              <div className="me-tools">
                <MarketSection userId={userId} adminTier={adminRole ? profile.tier : undefined} />
                <HeadshotBooking userId={userId} />
                <GuestbookSection userId={userId} />
                <IntroductionsSection userId={userId} neighborhood={profile.neighborhood || null} onOpen={setOpenMember} />
              </div>
            </Chapter>
          ) : <div className="me-more"><UnlocksPanel applied={applied} /></div>}
        </>
      )}
      {(billing || leads) && (
        <div className="me-more">
          {billing && <MembershipBilling payLink={billing.payLink} />}
          {leads && <LeadsSection userId={userId} approved={approved} />}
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
    </>
  );
  return home ? <div className="me me-home">{body}</div> : <main id="main" tabIndex={-1} className="air-sec me outline-none">{body}</main>;
}

const PANEL_ID = "profile-point";

/** Her star and, beside it, the one point she is on. */
function StarAndPanel({ userId, profile, avatar, hoodList, point, onPoint, onGive }: {
  userId: string; profile: Profile; avatar?: string; hoodList: Neighborhood[]; point?: StarPoint; onPoint: (point: StarPoint) => void; onGive: (given: Given) => void;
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
              <PointPanel id={PANEL_ID} userId={userId} profile={profile} avatar={avatar} saved={saved} point={now} onPoint={onPoint} onGive={onGive} hoodList={hoodList} />
            </>
          );
        }}
      </QueryGate>
    </div>
  );
}
