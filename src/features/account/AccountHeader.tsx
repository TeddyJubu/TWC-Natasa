// The first column of "My profile" (owner's design, 2026-12-19): who she is, as the club knows her. Her round portrait
// (press it to change it), her standing and number, her name as the page's h1, what she does and where, her card and
// Edit, whether the directory lists her, and her home post. The star and its panel stand beside it, in the same section.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { initials } from "@/index";
import { Button, DialogClose, DialogShell, Flag, FormAlert, Icon, PhotoPicker, TextButton, TextLink, Toggle } from "@/ui";
import { introsQuery, viewerQuery, type Profile } from "@/features/members/queries";
import { useRemovePortrait, useUploadAvatar } from "@/features/members/mutations";
import { memberBadgesQuery } from "@/features/badges/queries";
import { BADGES } from "@/features/badges/rules";
import { badgesOf } from "@/features/directory/lexicon-text";
import { conName } from "@/features/directory/constellations";
import { conOf } from "@/features/directory/people";
import { CONSTELLATIONS } from "@/app/canvas/constellations";
import { PLACES } from "@/features/neighborhoods/places";
import type { Neighborhood } from "@/features/neighborhoods/queries";
import { askConfirm } from "@/app/layout/confirm";
import { JoinButton } from "@/app/layout/twc";
import { MemberIdCard } from "./MemberIdCard";
import { errorMessage, type ProfileEditor } from "./helpers";

/** Her tier as the canvas's flag names it; a Guest's says so too. */
const TIER = { guest: "Guest", member: "Member", business: "Business", nonprofit: "Nonprofit" } as const satisfies Record<Profile["tier"], string>;

/** Her portrait's input, which the star's Cover asks for too. */
export const PORTRAIT_ID = "account-portrait";

/** "Nov 8" in the year she joined, "Nov 2025" after it. */
function sinceWhen(iso: string | null, now = new Date()) {
  if (!iso) return null;
  const part = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-US", { timeZone: "America/New_York", ...o });
  const d = new Date(iso);
  return part(d, { year: "numeric" }) === part(now, { year: "numeric" }) ? part(d, { month: "short", day: "numeric" }) : part(d, { month: "short", year: "numeric" });
}

/**
 * Each part is dropped when it is missing. Before approval one flag says where her application stands instead of her tier,
 * with a line under her name; `applied` (an application on file) tells a pending account waiting on a review from one that
 * hasn't applied yet. `adminOnly`, an admin with no membership, is flagged Admin, in the solid flag so it isn't read as a
 * plan, and told what that means under her name: never an application's standing. A declined account has no `editor`:
 * nothing here to fill in for a directory she isn't in.
 * `children` stand beside the column, in the same section.
 */
export function AccountHeader({ userId, profile, avatar, applied, appliedAt, adminOnly = false, nameAs: Name = "h1", editor, hoodList = [], children }: {
  userId: string; profile: Profile; avatar?: string; applied: boolean; appliedAt?: string; adminOnly?: boolean;
  /** Her name's heading: the page's h1 on /account, one under "Your profile" on an admin's page. */
  nameAs?: "h1" | "h3"; editor?: ProfileEditor; hoodList?: Neighborhood[]; children?: React.ReactNode;
}) {
  const upload = useUploadAvatar(userId);
  const remove = useRemovePortrait(userId);
  const picker = React.useRef<HTMLInputElement>(null);
  const approved = profile.status === "approved";
  const declined = profile.status === "declined";
  // She has applied again since: that application is waiting, whatever became of the last one.
  const again = declined && !!appliedAt;
  const badges = useQuery({ ...memberBadgesQuery, ...(approved && profile.catalogue_number !== null ? {} : { enabled: false }) }).data;
  const flags = approved
    ? [TIER[profile.tier], ...(badgesOf(badges, `catalogue-${profile.catalogue_number}`) ?? []).map((id) => BADGES[id].label)]
    : [adminOnly ? "Admin" : again ? "Application under review" : declined ? "Application not approved" : applied ? "Application under review" : "No application yet"];
  const since = approved ? sinceWhen(profile.member_since) : null;
  const number = approved && profile.catalogue_number !== null ? `No. ${profile.catalogue_number}` : null;
  const standing = [number, since && `Since ${since}`].filter(Boolean).join(" · ");
  const hood = profile.neighborhood?.trim();
  const viewer = useQuery({ ...viewerQuery, ...(approved ? {} : { enabled: false }) }).data;
  // Until she picks a neighborhood, the area her application came through, as her posts and her page say.
  const con = hood ? conOf(hood) : viewer?.constellation;
  const sky = con && CONSTELLATIONS.find((c) => c.name === conName(con))?.star;
  const work = [profile.role_title.trim(), profile.business.trim()].filter(Boolean).join(" · ");
  const place = con && [conName(con), sky].filter(Boolean).join(" · ");
  const waiting = adminOnly
    ? "This account runs the club as an admin. It has no membership, so it isn’t in the directory and has no member card or number."
    : again
    ? "We have your new application and will reply by email. Your card stays private until you’re welcomed in."
    : declined
    ? "We weren’t able to offer you a membership, so your card stays private."
    : applied
      ? "Polish your card while you wait. It stays private until you’re welcomed in, and only appears when you turn on the directory."
      : "Your card stays private until you apply and are welcomed in, and only appears when you turn on the directory.";

  return (
    <section id="profile" aria-labelledby="account-name" className="me-hero" data-alone={!children || undefined}>
      <div className="me-id">
        <div className="me-id__top">
          {/* Its camera is always there, not only on hover: a touch screen has no hover to say the portrait can be changed. */}
          <PhotoPicker
            ref={picker} id={PORTRAIT_ID} src={avatar} fallback={initials(profile.full_name)} accept="image/jpeg,image/png,image/webp" busy={upload.isPending}
            label={`${avatar ? "Replace" : "Upload"} a portrait (JPG, PNG or WebP, up to 5 MB)`} onFiles={([file]) => { remove.reset(); upload.mutate(file!); }}
          />
          <div className="me-id__standing">
            <p className="me-id__flags">{flags.map((f) => <Flag key={f} look={adminOnly ? "solid" : "dashed"}>{f}</Flag>)}</p>
            {standing && <p className="me-mono">{standing}</p>}
            {/* An admin may have added it for her (/admin/photos), so taking it off is hers too. */}
            {avatar && (
              <TextButton look="tool" className="me-id__off" disabled={upload.isPending} aria-busy={remove.isPending || undefined}
                onClick={() => { if (!remove.isPending) void askConfirm("Remove your portrait? Your initials show instead until you add another.", "Remove", true).then((yes) => { if (yes) { upload.reset(); remove.mutate(undefined, { onSuccess: () => picker.current?.focus() }); } }); }}>
                {remove.isPending ? "Removing…" : "Remove portrait"}
              </TextButton>
            )}
          </div>
        </div>
        {(upload.isError || remove.isError) && <FormAlert className="mt-3">{errorMessage(upload.isError ? upload.error : remove.error)}</FormAlert>}
        <Name id="account-name" className="me-id__name"><NameLine name={profile.full_name || "Welcome, neighbor"} /></Name>
        {work && <p className="me-id__work">{work}</p>}
        {place && <p className="me-id__place">{place}</p>}
        {!approved && (
          <p className="me-id__waiting">
            {waiting}{declined && !adminOnly && <> <TextLink look="tool" to="/contact">Have a question? Contact us</TextLink></>}
          </p>
        )}
        {/* The step that opens everything on this page, at its top (UX audit ACC-01); a declined account is offered none. */}
        {!approved && !adminOnly && !declined && !applied && (
          <p className="mt-4"><JoinButton size="compact" arrow={false}>Start your application</JoinButton></p>
        )}
        {editor && (
          <div className="me-id__acts">
            {!adminOnly && <MemberCard profile={profile} avatar={avatar} applied={applied} appliedAt={appliedAt} />}
            <Button variant="outline" onClick={() => editor.add("directory", "full_name")}><Icon name="pencil" className="size-4" />Edit<span className="sr-only"> your details</span></Button>
          </div>
        )}
        {editor && !adminOnly && <Visibility editor={editor} approved={approved} />}
        {editor && hood && <HomePost userId={userId} hood={hood} approved={approved} hoodList={hoodList} />}
      </div>
      {children}
    </section>
  );
}

/** Her name as the canvas sets it: the first word upright, the rest in italic; a single name is all italic. */
function NameLine({ name }: { name: string }) {
  const [first, ...rest] = name.split(" ");
  return rest.length ? <>{first} <i>{rest.join(" ")}</i></> : <i>{name}</i>;
}

/**
 * The directory switches; each marks the page unsaved like any other field. The first says in one plain sentence who can
 * see her card with it as it stands. No public-website switch: the directory is members-only (owner decision,
 * 2026-11-24), so the stored `public_profile` flag publishes nothing and is no longer offered. The second is her own yes
 * to a visitor's /directory page (owner's ask, 2026-12-21; `directory_public`, 0086): her name and portrait among at most
 * six, drawn at random, for anyone who isn't signed in. Off until she turns it on, never inferred from the first, offered
 * once she is welcomed in and listed, and switched off with the listing, so a card taken out of the directory never
 * stays on the visitors' page.
 */
export function Visibility({ editor, approved }: { editor: ProfileEditor; approved: boolean }) {
  const listed = editor.card.directory_visible;
  const visitors = approved && listed && editor.card.directory_public;
  return (
    <section id="visibility" aria-labelledby="visibility-title" className="me-id__see">
      <h2 id="visibility-title" className="sr-only">Visibility</h2>
      <Toggle
        label={listed ? "Shown in the member directory" : "Show me in the member directory"}
        description={!approved ? "Saved now, used from the day you’re welcomed in."
          : listed ? "Only signed-in members can find you." : "Only you and the collective’s admins can see your card."}
        checked={listed}
        onCheckedChange={(on) => editor.set(on ? { directory_visible: true } : { directory_visible: false, directory_public: false })}
      />
      {approved && (
        <Toggle
          label="Show my name and photo to visitors on the public Directory page"
          description={!listed ? "Turn on your place in the member directory first."
            : visitors ? "Anyone who isn’t signed in may see your name and photo there, with a few other members. Switch it off whenever you like."
              : "Off: no one who isn’t signed in sees you. Nothing else of yours is ever shown, and there is no link to your page."}
          checked={visitors}
          disabled={!listed}
          onCheckedChange={(on) => editor.set({ directory_public: on })}
        />
      )}
    </section>
  );
}

/** Her neighborhood's post: its ZIP, the nearest stop and how many listed neighbors live there. A fact we don't have is dropped. */
function HomePost({ userId, hood, approved, hoodList }: { userId: string; hood: string; approved: boolean; hoodList: Neighborhood[] }) {
  const slug = hoodList.find((h) => h.name === hood)?.slug;
  const place = slug ? PLACES[slug] : undefined;
  // Introductions' own read, shared: at most four, so four means "four or more". Members only, like that card.
  // Her plan may not read other members (the guest tier): nobody is counted for her then, rather than "just you".
  const viewer = useQuery({ ...viewerQuery, ...(approved ? {} : { enabled: false }) }).data;
  const intros = useQuery({ ...introsQuery(userId, hood), ...(approved && viewer && !viewer.locked?.directory ? {} : { enabled: false }) }).data;
  const near = viewer?.locked?.directory ? undefined : intros?.filter((m) => m.neighborhood === hood).length;
  const neighbors = near === undefined ? null : near === 0 ? "Just you, for now" : near >= 4 ? "4+ neighbors" : `${near} neighbor${near === 1 ? "" : "s"}`;
  return (
    <>
      <dl className="me-post">
        <div><dt>Home post</dt><dd>{hood}{place ? ` · ${place.zip}` : ""}</dd></div>
        {place && (
          <div>
            <dt>Nearest stop</dt>
            <dd>
              {place.stop}
              <span className="sr-only">, {place.lines.join(", ")} {place.lines.length === 1 ? "train" : "trains"}</span>
              {place.lines.map((l) => <span key={l} aria-hidden className="air-train">{l}</span>)}
            </dd>
          </div>
        )}
        {neighbors && <div><dt>Neighbors here</dt><dd>{neighbors}</dd></div>}
      </dl>
      <p className="me-post__note"><Icon name="lock" />Shown by neighborhood only, never your address.</p>
    </>
  );
}

/** "Show my card": her membership card (`MemberIdCard`) over the page, to hold up at the door. */
function MemberCard({ profile, avatar, applied, appliedAt }: { profile: Profile; avatar?: string; applied: boolean; appliedAt?: string }) {
  const [open, setOpen] = React.useState(false);
  const approved = profile.status === "approved";
  const viewer = useQuery({ ...viewerQuery, ...(approved ? {} : { enabled: false }) }).data;
  return (
    <>
      <Button onClick={() => setOpen(true)}><span aria-hidden>✦</span> Show my card</Button>
      <DialogShell open={open} onClose={() => setOpen(false)} size="bare" label={approved ? "My member card" : "My application"}>
        <div className="lex-dialog me-carddialog">
          <DialogClose bare className="lex-dialog-x" aria-label="Close your member card">×</DialogClose>
          <MemberIdCard facts={{
            name: profile.full_name, avatar, neighborhood: profile.neighborhood ?? "", constellation: viewer?.constellation,
            status: approved ? "approved" : "pending", applied, catalogueNumber: profile.catalogue_number, appliedAt,
          }} />
        </div>
      </DialogShell>
    </>
  );
}
