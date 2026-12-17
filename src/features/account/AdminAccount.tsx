// /account for an account with the admin role (owner's decision, 2026-12-15: an admin has an admin profile, not a
// member's): the admin frame (AppShell, its sidebar and top bar) with only what is about her own account — her portrait
// and name, the members' calendar feed, and Account settings (email, notifications, password, two-step sign-in). None
// of the member cards (directory card, visibility, lexicon, headshot, introductions…): she runs the club from /admin.
// It chooses what she sees, never what she may do: every read and write is checked again on the server.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { initials } from "@/index";
import { Button, DoneNote, Field, FormAlert, Input, PhotoPicker, Section, TextAnchor, TextLink } from "@/ui";
import { AppShell, TopBar } from "@/app/layout/AppShell";
import { askConfirm } from "@/app/layout/confirm";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { billingQuery } from "@/features/billing/queries";
import { GuestbookSection } from "@/features/guestbook/GuestbookSection";
import type { Profile } from "@/features/members/queries";
import { NAME_MAX } from "@/features/members/profile-name";
import { useRemovePortrait, useSaveProfile, useUploadAvatar } from "@/features/members/mutations";
import { CalendarFeed } from "@/features/calendar-feed/CalendarFeed";
import { EveLauncher } from "@/features/eve/EveLauncher";
import { AccountSettings } from "./AccountSettings";
import { errorMessage } from "./helpers";
import { PhotoQuestion } from "./PhotoQuestion";

const TITLE = "My Account — The Women’s Collective";

/**
 * `proven`: her session has passed two-step sign-in, so the admin pages open (viewer.admin). Until then her admin pages
 * send her here, to Account settings, and Eve and the calendar feed (admin- or member-only reads) stay out.
 */
export function AdminAccount({ userId, email, profile, avatar, waitingPhoto, proven, children }: {
  userId: string; email?: string; profile: Profile; avatar?: string; waitingPhoto?: string; proven: boolean; children?: React.ReactNode;
}) {
  // The route's head names the member profile; this page is hers as an admin.
  React.useEffect(() => { document.title = TITLE; }, []);
  return (
    <AppShell page="/account" who={{ name: profile.full_name || email || "Your account", avatar }} eve={proven}>
      <main id="main" tabIndex={-1} className="outline-none">
        <TopBar title="My account" heading />
        <div className="flex max-w-250 flex-col gap-6 px-5 pt-5 pb-14 sm:px-8 sm:pt-8">
          {children}
          <PhotoQuestion userId={userId} path={waitingPhoto} />
          <AdminProfile userId={userId} profile={profile} avatar={avatar} />
          {proven && (
            <Section id="calendar-feed" title="Members’ calendar" subtitle="Our events in your own calendar app">
              <CalendarFeed userId={userId} />
            </Section>
          )}
          <MembershipBilling userId={userId} />
          {/* A member made an admin may still be listed: notes left on her Guestbook still wait on her decision. */}
          {profile.directory_visible && <GuestbookSection userId={userId} approved={profile.status === "approved"} applied />}
          <AccountSettings email={email} />
        </div>
      </main>
      {proven && <EveLauncher />}
    </AppShell>
  );
}

/** Her portrait (pick to upload, or remove) and her name, which her posts and the admin pages show. */
function AdminProfile({ userId, profile, avatar }: { userId: string; profile: Profile; avatar?: string }) {
  const upload = useUploadAvatar(userId);
  const remove = useRemovePortrait(userId);
  const picker = React.useRef<HTMLInputElement>(null);
  const imageError = upload.isError ? upload.error : remove.isError ? remove.error : null;
  return (
    <Section id="profile" title="Profile" subtitle="Your portrait and name, as members and the other admins see them">
      <div className="air-rule">
        <div className="air-mrow">
          <span className="air-lbl">Portrait</span>
          <span className="flex flex-wrap items-center justify-end gap-3">
            {avatar && (
              <Button variant="outline" size="compact" disabled={upload.isPending} busy={remove.isPending} busyLabel="Removing…"
                onClick={() => void askConfirm("Remove your portrait? Your initials show instead until you add another.", "Remove", true).then((yes) => { if (yes) remove.mutate(undefined, { onSuccess: () => picker.current?.focus() }); })}>
                Remove portrait
              </Button>
            )}
            <PhotoPicker
              ref={picker} src={avatar} fallback={initials(profile.full_name)} accept="image/jpeg,image/png,image/webp" busy={upload.isPending}
              label={`${avatar ? "Replace" : "Upload"} your portrait (JPG, PNG or WebP, up to 5 MB)`} onFiles={([file]) => { if (file) upload.mutate(file); }}
            />
          </span>
        </div>
        {imageError && <FormAlert className="mb-3">{errorMessage(imageError)}</FormAlert>}
        <NameRow userId={userId} name={profile.full_name} />
      </div>
    </Section>
  );
}

/**
 * A member made an admin keeps the subscription she had: the way to her payments stays (its page lists only what
 * she may do). Nothing shows without payments or without anything of hers to manage.
 */
function MembershipBilling({ userId }: { userId: string }) {
  const billing = useQuery(billingQuery(userId)).data;
  if (!billing?.enabled || (billing.status === "none" && !billing.payLink && !billing.cardSaved && !billing.portal)) return null;
  return (
    <Section id="billing" title="Membership billing" subtitle="The membership you pay for">
      <div className="air-rule">
        <div className="air-mrow">
          <span className="air-lbl">Billing</span>
          <span className="flex flex-wrap justify-end gap-x-4 gap-y-2">
            {billing.payLink && <TextAnchor look="tool" href={billing.payLink}>Finish your payment details</TextAnchor>}
            <TextLink look="tool" to="/account/billing">Payments and membership</TextLink>
          </span>
        </div>
      </div>
    </Section>
  );
}

/** "Change name": a one-field form in its row, as Change password is. Leaving with a changed name asks first. */
function NameRow({ userId, name }: { userId: string; name: string }) {
  const save = useSaveProfile(userId);
  // The name she is typing while the form is open; null while it is closed.
  const [draft, setDraft] = React.useState<string | null>(null);
  const open = draft !== null;
  const setOpen = (on: boolean) => setDraft(on ? name : null);
  useUnsavedGuard(open && draft.trim() !== name, "your name");
  const [done, setDone] = React.useState(false);
  const opener = React.useRef<HTMLButtonElement>(null);
  const field = React.useRef<HTMLInputElement>(null);
  const opened = React.useRef(false);
  // The button and the form swap places, so keyboard focus follows: into the field, and back on Cancel or once saved.
  React.useEffect(() => {
    if (open) { opened.current = true; field.current?.focus(); } else if (opened.current) opener.current?.focus();
  }, [open]);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const next = (draft ?? "").trim();
    if (next === name) { setOpen(false); return; }
    save.mutate({ full_name: next }, { onSuccess: () => { setDone(true); setOpen(false); } });
  }

  return (
    <>
      {open ? (
        <form onSubmit={submit} aria-label="Change your name" className="flex flex-col gap-3 border-t border-air-line py-4">
          <Field label="Full name" error={save.isError ? errorMessage(save.error) : undefined}>
            <Input ref={field} name="full_name" value={draft} onChange={(e) => setDraft(e.currentTarget.value)} required maxLength={NAME_MAX} autoComplete="name" />
          </Field>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" size="compact" busy={save.isPending} busyLabel="Saving…">Save name</Button>
            <Button variant="outline" size="compact" onClick={() => { save.reset(); setOpen(false); }}>Cancel</Button>
          </div>
        </form>
      ) : (
        <div className="air-mrow">
          <span className="air-lbl">Name</span>
          <span className="flex min-w-0 flex-wrap items-center justify-end gap-3">
            <span className="break-words">{name || "No name yet"}</span>
            <Button ref={opener} variant="outline" size="compact" onClick={() => { setDone(false); setOpen(true); }}>Change name</Button>
          </span>
        </div>
      )}
      <DoneNote show={done} className="pb-3">Name saved.</DoneNote>
    </>
  );
}
