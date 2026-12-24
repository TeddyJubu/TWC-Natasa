import * as React from "react";
import { NeedsScript } from "@/app/layout/NeedsScript";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { errorMessage } from "@/features/account/helpers";
import { EventDateTime, EventLocation } from "@/features/cal/events-ui";
import { INVALID_INVITE } from "@/features/guest-invites/guest-invites";
import { guestInviteQuery, useAcceptGuestInvite } from "@/features/guest-invites/queries";
import { Button, Checkbox, FormAlert, LoadError, Loading } from "@/ui";
import { canRetry } from "@/app/refusal";

// A guest's invitation (task SYE-70), from the email a member's Bring a guest sent, its token in the fragment so it
// reaches no log. It shows who invited her to what, and the guest waiver; accepting it (an unticked box first) records
// when and puts her on the list, and her confirmation email brings her own link to change her answer.
export const Route = createFileRoute("/guest")({
  head: () => ({
    meta: [
      { title: "Your invitation — The Women’s Collective" },
      { name: "description", content: "Accept a member’s invitation to a Women’s Collective event." },
      // A one-off page reached from an emailed link, never for search engines.
      { name: "robots", content: "noindex" },
    ],
  }),
  component: GuestInvitePage,
});

function GuestInvitePage() {
  const [token, setToken] = React.useState<string | null>(null);
  React.useEffect(() => {
    const read = () => setToken(new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "");
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  return (
    <AppPage trail={false}>
      <AppNav bare />
      <main id="main" tabIndex={-1} className="twc-sec flex max-w-[640px] flex-col gap-6 outline-none">
        {token === null ? <><Title /><Loading className="air-wait">Opening your invitation…</Loading><NeedsScript /></>
          : token ? <Invitation key={token} token={token} />
          : <><Title /><FormAlert>This link isn’t complete. Open the link in your invitation email.</FormAlert></>}
      </main>
      <AppFooter bare />
    </AppPage>
  );
}

/** The page's heading until there is an event to name. */
const Title = () => <h1 className="twc-h2">Your invitation</h1>;

function Invitation({ token }: { token: string }) {
  const invite = useQuery(guestInviteQuery(token));
  const accept = useAcceptGuestInvite(token);
  const [agreed, setAgreed] = React.useState(false);
  const [tried, setTried] = React.useState(false);
  const waiverId = React.useId();
  const view = invite.data;
  // The waiver changed under her: the box goes back to unticked for the words she now has to read.
  React.useEffect(() => { setAgreed(false); setTried(false); }, [view?.waiver]);
  // The form and its button are gone once she has accepted: focus goes to the answer as it is drawn.
  const going = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => { if (accept.isSuccess) going.current?.focus(); }, [accept.isSuccess]);
  if (invite.isPending) return <><Title /><Loading>Opening your invitation…</Loading></>;
  if (invite.isError && !view) return <><Title />{canRetry(invite.error) ? <LoadError message={errorMessage(invite.error)} onRetry={() => invite.refetch()} /> : <FormAlert>{errorMessage(invite.error)}</FormAlert>}</>;
  if (accept.isSuccess) {
    return (
      <div role="status" className="flex flex-col gap-3">
        <h1 ref={going} tabIndex={-1} className="twc-h2 outline-none">You’re going.</h1>
        <p>{accept.data.emailed ? "We’ve emailed you a confirmation with the details and a link to change your answer." : "You’re on the list."} See you there.</p>
      </div>
    );
  }
  if (!view) return <><Title /><FormAlert>{INVALID_INVITE}</FormAlert></>;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!agreed || accept.isPending) return;
    accept.mutate(view.waiver);
  };
  const missing = tried && !agreed;
  return (
    <>
      <span className="twc-eyebrow">Your invitation</span>
      <h1 className="twc-h2">{view.event.title}</h1>
      <p className="text-[17px]/[1.5]">Hi {view.guestName.trim().split(/\s+/)[0]}, {view.memberName} has invited you as her guest. Your first visit is free.</p>
      <div className="flex flex-col gap-1">
        <EventDateTime event={view.event} />
        {view.event.location && <EventLocation location={view.event.location} />}
      </div>
      <form method="post" noValidate className="flex flex-col gap-4" aria-label="Accept your invitation" onSubmit={submit}>
        <h2 id={waiverId} className="twc-label">Guest waiver</h2>
        <div role="document" aria-labelledby={waiverId} tabIndex={0}
          className="max-h-[50dvh] overflow-y-auto whitespace-pre-wrap border-[1.5px] border-sb-ink bg-sb-paper p-4 text-[15px]/[1.55]">
          {view.waiver}
        </div>
        <Checkbox checked={agreed} onChange={(e) => { setAgreed(e.target.checked); accept.reset(); }}
          label="I have read the guest waiver and accept it." error={missing ? "Please tick the box to accept the waiver." : undefined} />
        {accept.isError && <FormAlert>{errorMessage(accept.error)}</FormAlert>}
        <Button type="submit" busy={accept.isPending} busyLabel="Sending…" className="w-fit">Accept and RSVP</Button>
      </form>
    </>
  );
}
