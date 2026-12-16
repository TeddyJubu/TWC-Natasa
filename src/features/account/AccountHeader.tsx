import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cn, formatCatalogueNumber, initials } from "@/index";
import { Button, Flag, FormAlert, Icon, PhotoPicker, TextLink } from "@/ui";
import type { Profile } from "@/features/members/queries";
import { useRemovePortrait, useUploadAvatar } from "@/features/members/mutations";
import { bookingQuery, eventsQuery, plansQuery } from "@/features/events/queries";
import { eventWhen } from "@/features/events/format";
import { askConfirm } from "@/app/layout/confirm";
import { JoinButton } from "@/app/layout/twc";
import { dayParts, errorMessage } from "./helpers";

const NY = "America/New_York";
const shortMonthYear = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: NY }) : null;

/**
 * The profile head (the canvas's .cover + .phead): two colour fields (hers, picked on her card, and stone) with her
 * round portrait over their edge (click to upload), then a badge for where she stands, her name as the page h1, her
 * Specialty, role · business, and only the facts she or an admin set, each dropped when it is missing. Before approval
 * it says where her application stands instead; `applied` (an application on file) tells a pending account waiting on a
 * review from one that hasn't applied yet.
 */
export function AccountHeader({ userId, profile, avatar, onPreview, applied }: {
  userId: string; profile: Profile; avatar?: string; onPreview: () => void; applied: boolean;
}) {
  const upload = useUploadAvatar(userId);
  const remove = useRemovePortrait(userId);
  const picker = React.useRef<HTMLInputElement>(null);
  const approved = profile.status === "approved";
  const declined = profile.status === "declined";
  const booking = useQuery({ ...bookingQuery(userId), ...(approved ? {} : { enabled: false }) }).data;
  // Shares the Events card's caches: the next event she is going to.
  const events = useQuery({ ...eventsQuery, ...(approved ? {} : { enabled: false }) }).data ?? [];
  const going = new Set((useQuery({ ...plansQuery(userId), ...(approved ? {} : { enabled: false }) }).data ?? []).filter((p) => p.status === "GOING").map((p) => p.eventId));
  const next = events.find((e) => going.has(e.id));

  const number = approved && profile.catalogue_number !== null ? formatCatalogueNumber(profile.catalogue_number) : null;
  const joined = approved ? shortMonthYear(profile.member_since) : null;
  const hood = profile.neighborhood || null;
  const work = [profile.role_title, profile.business].filter((s) => s.trim()).join(" · ");
  const day = (d: { weekday: string; month: string; day: string }) => `${d.weekday}, ${d.month} ${d.day}`;
  const fields: { label: string; value: string }[] = [
    ...(hood ? [{ label: "Neighborhood", value: hood }] : []),
    ...(number ? [{ label: "Member", value: `No. ${number}` }] : []),
    ...(joined ? [{ label: "Joined", value: joined }] : []),
    ...(booking && booking.status !== "declined"
      ? [{ label: booking.status === "confirmed" ? "Headshot" : "Headshot requested", value: day(dayParts(booking.preferred_date)) }]
      : []),
    ...(next ? [{ label: "Next event", value: day(eventWhen(next.starts_at)) }] : []),
  ];
  const waiting = declined
    ? "We weren’t able to offer you a membership, so your card stays private."
    : applied
      ? "Polish your card while you wait — it stays private until you’re welcomed in, and only appears when you turn on Visibility."
      : "Your card stays private until you apply and are welcomed in, and only appears when you turn on Visibility.";

  return (
    <section id="profile" aria-labelledby="account-name">
      <div aria-hidden className={cn("air-cover", `pass--${profile.card_color ?? "mustard"}`)}><span /><span /></div>
      <div className="air-phead">
        {/* Its camera is always there, not only on hover: a touch screen has no hover to say the portrait can be changed. */}
        <PhotoPicker
          ref={picker} src={avatar} fallback={initials(profile.full_name)} accept="image/jpeg,image/png,image/webp" busy={upload.isPending}
          label={`${avatar ? "Replace" : "Upload"} a portrait (JPG, PNG or WebP, up to 5 MB)`} onFiles={([file]) => upload.mutate(file)}
        />
        <div className="air-phead-txt">
          <h1 id="account-name"><NameLine name={profile.full_name || "Welcome, neighbor"} /></h1>
          {(profile.specialty.trim() || work) && <p className="air-role">{[profile.specialty.trim(), work].filter(Boolean).join(" · ")}</p>}
        </div>
        <div className="air-phead-tags">
          <Flag>{approved ? "Verified member" : declined ? "Application not approved" : applied ? "Application under review" : "No application yet"}</Flag>
          {/* A declined account has no card to show anyone, so nothing to preview. */}
          {!declined && (
            <Button variant="outline" size="compact" onClick={onPreview} data-card-opener>
              View directory card <Icon name="arrow-right" />
            </Button>
          )}
          {/* An admin may have added it for her (/admin/photos), so taking it off is hers too. */}
          {avatar && (
            <Button variant="outline" size="compact" disabled={upload.isPending} busy={remove.isPending} busyLabel="Removing…"
              onClick={() => void askConfirm("Remove your portrait? Your initials show instead until you add another.", "Remove", true).then((yes) => { if (yes) remove.mutate(undefined, { onSuccess: () => picker.current?.focus() }); })}>
              Remove portrait
            </Button>
          )}
        </div>
      </div>
      {(upload.isError || remove.isError) && <FormAlert className="mt-3">{errorMessage(upload.isError ? upload.error : remove.error)}</FormAlert>}
      {fields.length > 0 && (
        <dl className="air-addr">
          {fields.map((f) => (
            <div key={f.label}><dt className="air-lbl">{f.label}</dt><dd>{f.value}</dd></div>
          ))}
        </dl>
      )}
      {!approved && (
        <p className="air-waiting">
          {waiting}{declined && <> <TextLink look="tool" to="/contact">Have a question? Contact us</TextLink></>}
        </p>
      )}
      {/* The step that opens everything on this page, at its top (UX audit ACC-01); a declined account is offered none. */}
      {!approved && !declined && !applied && (
        <p className="mt-4"><JoinButton size="compact" arrow={false}>Start your application</JoinButton></p>
      )}
    </section>
  );
}

/** Her name as the canvas sets it: the first word upright, the rest in italic. */
function NameLine({ name }: { name: string }) {
  const [first, ...rest] = name.split(" ");
  return rest.length ? <>{first} <i>{rest.join(" ")}</i></> : <>{name}</>;
}
