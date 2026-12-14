// Bring a guest (task SYE-70; the Tiers spec §2, §3 and §6), self-contained for an event page: the events owner mounts
// `<BringAGuest eventUid={event.uid} />` and this does the rest. It shows nothing unless the server offers it (a member
// whose tier has it, an event that welcomes an invited guest, a guest waiver written), so it never needs hiding; a
// Guest-tier account on such an event reads which plan has it. Who may invite whom is the server's to decide.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { errorMessage } from "@/features/account/helpers";
import { GUEST_NAME_MAX, type BringGuestView } from "./guest-invites";
import { bringGuestQuery, useInviteGuest, useWithdrawGuest } from "./queries";
import { LockedWording } from "@/features/membership/LockedWording";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const first = (name: string) => name.trim().split(/\s+/)[0] || name;

export function BringAGuest({ eventUid, className }: { eventUid: string; className?: string }) {
  const view = useQuery(bringGuestQuery(eventUid));
  const data = view.data;
  // Sending (and withdrawing) replaces the form and its button: focus goes to the section's title, never to the page.
  const title = React.useRef<HTMLHeadingElement>(null);
  const state = data?.state;
  const was = React.useRef(state);
  React.useEffect(() => {
    if (was.current && was.current !== state && document.activeElement === document.body) title.current?.focus();
    was.current = state;
  }, [state]);
  if (!data || data.state === "off") return null;
  return (
    <section aria-labelledby={`bring-guest-${eventUid}`} className={cn("twc-card flex flex-col gap-4", className)}>
      <h2 ref={title} tabIndex={-1} id={`bring-guest-${eventUid}`} className="twc-label outline-none">Bring a guest</h2>
      {data.state === "locked" && <p className="twc-hint"><LockedWording text={data.locked} /></p>}
      {data.state === "open" && <InviteForm eventUid={eventUid} />}
      {data.state === "invited" && <Invited eventUid={eventUid} view={data} />}
    </section>
  );
}

function InviteForm({ eventUid }: { eventUid: string }) {
  const invite = useInviteGuest(eventUid);
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [tried, setTried] = React.useState(false);
  const ids = { name: React.useId(), email: React.useId(), nameError: React.useId(), emailError: React.useId() };
  const errors = {
    name: name.trim() ? "" : "Please give her name.",
    email: EMAIL.test(email.trim()) ? "" : "Please enter her email address.",
  };
  const show = (field: keyof typeof errors) => (tried ? errors[field] : "");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (errors.name || errors.email || invite.isPending) return;
    invite.mutate({ name: name.trim(), email: email.trim() });
  };
  return (
    <form method="post" noValidate className="flex flex-col gap-4" aria-label="Invite a guest" onSubmit={submit}>
      <p className="text-[15px]/[1.5]">Invite one friend to this event. Her first visit is free. We’ll email her an invitation, with the guest waiver to read and accept.</p>
      <div className="twc-field">
        <label htmlFor={ids.name}>Her name</label>
        <input id={ids.name} className="twc-input" autoComplete="off" maxLength={GUEST_NAME_MAX} value={name} disabled={invite.isPending}
          aria-invalid={!!show("name")} aria-describedby={show("name") ? ids.nameError : undefined}
          onChange={(e) => { setName(e.target.value); invite.reset(); }} />
        {show("name") && <p id={ids.nameError} className="twc-error">{show("name")}</p>}
      </div>
      <div className="twc-field">
        <label htmlFor={ids.email}>Her email</label>
        <input id={ids.email} type="email" className="twc-input" autoComplete="off" maxLength={254} value={email} disabled={invite.isPending}
          aria-invalid={!!show("email")} aria-describedby={show("email") ? ids.emailError : undefined}
          onChange={(e) => { setEmail(e.target.value); invite.reset(); }} />
        {show("email") && <p id={ids.emailError} className="twc-error">{show("email")}</p>}
      </div>
      {invite.isError && <p role="alert" className="twc-notice twc-notice--danger">{errorMessage(invite.error)}</p>}
      <button type="submit" className="twc-btn w-fit" disabled={invite.isPending}>{invite.isPending ? "Sending…" : "Send her invitation"}</button>
    </form>
  );
}

function Invited({ eventUid, view }: { eventUid: string; view: Extract<BringGuestView, { state: "invited" }> }) {
  const withdraw = useWithdrawGuest(eventUid);
  const [asking, setAsking] = React.useState(false);
  const keep = React.useRef<HTMLButtonElement>(null);
  const ask = React.useRef<HTMLButtonElement>(null);
  const opened = React.useRef(false);
  // The button pressed is replaced by the confirm row (and back): focus moves with it, never to the page.
  React.useEffect(() => {
    if (asking) keep.current?.focus();
    else if (opened.current) ask.current?.focus();
    opened.current ||= asking;
  }, [asking]);
  const name = first(view.guest.name);
  if (view.acceptedAt) {
    return <p role="status" className="text-[15px]/[1.5]">{view.guest.name} accepted your invitation and is coming as your guest.</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      <p role="status" className="text-[15px]/[1.5]">
        You invited {view.guest.name} ({view.guest.email}). We’ve emailed her; she’s on the list once she accepts the guest waiver.
      </p>
      {withdraw.isError && <p role="alert" className="twc-notice twc-notice--danger">{errorMessage(withdraw.error)}</p>}
      {asking ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[15px]/[1.5]">Withdraw {name}’s invitation? Her link stops working.</span>
          <button type="button" className="twc-btn twc-btn--danger twc-btn--sm" disabled={withdraw.isPending} onClick={() => withdraw.mutate()}>
            {withdraw.isPending ? "Withdrawing…" : "Withdraw"}
          </button>
          <button ref={keep} type="button" className="twc-btn twc-btn--outline twc-btn--sm" onClick={() => setAsking(false)}>Keep it</button>
        </div>
      ) : (
        <button ref={ask} type="button" className="twc-btn twc-btn--outline twc-btn--sm w-fit" onClick={() => setAsking(true)}>Withdraw the invitation</button>
      )}
    </div>
  );
}
