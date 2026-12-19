import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { initials } from "@/index";
import { Flag, FormAlert, PhotoPicker, TextButton, TextLink } from "@/ui";
import type { Profile } from "@/features/members/queries";
import { useRemovePortrait, useUploadAvatar } from "@/features/members/mutations";
import { memberBadgesQuery } from "@/features/badges/queries";
import { BADGES } from "@/features/badges/rules";
import { badgesOf } from "@/features/directory/lexicon-text";
import { conName } from "@/features/directory/constellations";
import { conOf } from "@/features/directory/people";
import { askConfirm } from "@/app/layout/confirm";
import { JoinButton } from "@/app/layout/twc";
import { errorMessage } from "./helpers";

/** Her tier as the canvas's flag names it; a Guest's says so too. */
const TIER = { guest: "Guest", member: "Member", business: "Business", nonprofit: "Nonprofit" } as const satisfies Record<Profile["tier"], string>;

/**
 * The profile head (the canvas's .cover + .phead): the tomato and sky fields with her round portrait over their edge
 * (click to upload), her name as the page h1, then one line of what she does and where, each part dropped when it is
 * missing, and her flags at the end: her tier and the badges the club gave her (the canvas's "Met in person" is recorded
 * nowhere, so it isn't drawn). Before approval one flag says where her application stands instead, with a line under the
 * head; `applied` (an application on file) tells a pending account waiting on a review from one that hasn't applied yet.
 * `adminOnly`, an admin with no membership, is flagged Admin and told what that means: never an application's standing.
 * `children` are the rest of her profile, in the same section.
 */
export function AccountHeader({ userId, profile, avatar, applied, adminOnly = false, children }: {
  userId: string; profile: Profile; avatar?: string; applied: boolean; adminOnly?: boolean; children?: React.ReactNode;
}) {
  const upload = useUploadAvatar(userId);
  const remove = useRemovePortrait(userId);
  const picker = React.useRef<HTMLInputElement>(null);
  const approved = profile.status === "approved";
  const declined = profile.status === "declined";
  const badges = useQuery({ ...memberBadgesQuery, ...(approved && profile.catalogue_number !== null ? {} : { enabled: false }) }).data;
  const flags = approved
    ? [TIER[profile.tier], ...(badgesOf(badges, `catalogue-${profile.catalogue_number}`) ?? []).map((id) => BADGES[id].label)]
    : [adminOnly ? "Admin" : declined ? "Application not approved" : applied ? "Application under review" : "No application yet"];
  const hood = profile.neighborhood?.trim();
  const con = hood ? conOf(hood) : undefined;
  const line = [profile.role_title.trim(), profile.business.trim(), hood && [hood, con && conName(con)].filter(Boolean).join(", ")].filter(Boolean).join(" · ");
  const waiting = adminOnly
    ? "This account runs the club as an admin. It has no membership, so it isn’t in the directory and has no member card or number."
    : declined
    ? "We weren’t able to offer you a membership, so your card stays private."
    : applied
      ? "Polish your card while you wait — it stays private until you’re welcomed in, and only appears when you turn on Visibility."
      : "Your card stays private until you apply and are welcomed in, and only appears when you turn on Visibility.";

  return (
    <section id="profile" aria-labelledby="account-name">
      <div aria-hidden className="air-cover"><span className="twc-c-tomato" /><span className="twc-c-sky" /></div>
      <div className="air-phead">
        {/* Its camera is always there, not only on hover: a touch screen has no hover to say the portrait can be changed. */}
        <PhotoPicker
          ref={picker} src={avatar} fallback={initials(profile.full_name)} accept="image/jpeg,image/png,image/webp" busy={upload.isPending}
          label={`${avatar ? "Replace" : "Upload"} a portrait (JPG, PNG or WebP, up to 5 MB)`} onFiles={([file]) => upload.mutate(file)}
        />
        <div className="air-phead-txt">
          <h1 id="account-name"><NameLine name={profile.full_name || "Welcome, neighbor"} /></h1>
          {line && <p className="air-role">{line}</p>}
          {/* An admin may have added it for her (/admin/photos), so taking it off is hers too. */}
          {avatar && (
            <TextButton look="tool" disabled={upload.isPending} aria-busy={remove.isPending || undefined}
              onClick={() => { if (!remove.isPending) void askConfirm("Remove your portrait? Your initials show instead until you add another.", "Remove", true).then((yes) => { if (yes) remove.mutate(undefined, { onSuccess: () => picker.current?.focus() }); }); }}>
              {remove.isPending ? "Removing…" : "Remove portrait"}
            </TextButton>
          )}
        </div>
        <div className="air-phead-tags">{flags.map((f) => <Flag key={f}>{f}</Flag>)}</div>
      </div>
      {(upload.isError || remove.isError) && <FormAlert className="mt-3">{errorMessage(upload.isError ? upload.error : remove.error)}</FormAlert>}
      {!approved && (
        <p className="air-waiting">
          {waiting}{declined && !adminOnly && <> <TextLink look="tool" to="/contact">Have a question? Contact us</TextLink></>}
        </p>
      )}
      {/* The step that opens everything on this page, at its top (UX audit ACC-01); a declined account is offered none. */}
      {!approved && !adminOnly && !declined && !applied && (
        <p className="mt-4"><JoinButton size="compact" arrow={false}>Start your application</JoinButton></p>
      )}
      {children}
    </section>
  );
}

/** Her name as the canvas sets it: the first word upright, the rest in italic; a single name is all italic. */
function NameLine({ name }: { name: string }) {
  const [first, ...rest] = name.split(" ");
  return rest.length ? <>{first} <i>{rest.join(" ")}</i></> : <i>{name}</i>;
}
