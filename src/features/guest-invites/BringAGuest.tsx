// Bring a guest (task SYE-70; the Tiers spec §2, §3 and §6), self-contained for an event page: the events owner mounts
// `<BringAGuest eventUid={event.uid} />` and this does the rest. It shows nothing unless the server offers it (a member
// whose tier has it, an event that welcomes an invited guest, a guest waiver written), so it never needs hiding; a
// Guest-tier account on such an event reads which plan has it. Who may invite whom is the server's to decide.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { Button, Field, FormAlert, Input, Panel } from "@/ui";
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
    <Panel as="section" aria-labelledby={`bring-guest-${eventUid}`} className={cn("flex flex-col gap-4", className)}>
      <h2 ref={title} tabIndex={-1} id={`bring-guest-${eventUid}`} className="twc-label outline-none">Bring a guest</h2>
      {data.state === "locked" && <p className="twc-hint"><LockedWording text={data.locked} /></p>}
      {data.state === "open" && <InviteForm eventUid={eventUid} />}
      {data.state === "invited" && <Invited eventUid={eventUid} view={data} />}
    </Panel>
  );
}

function InviteForm({ eventUid }: { eventUid: string }) {
  const invite = useInviteGuest(eventUid);
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [tried, setTried] = React.useState(false);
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
      {/* Her errors show once she has tried to send, and each is read out as it appears beside its field. */}
      <Field label="Her name" error={show("name")}>
        <Input autoComplete="off" maxLength={GUEST_NAME_MAX} value={name} disabled={invite.isPending} onChange={(e) => { setName(e.target.value); invite.reset(); }} />
      </Field>
      <Field label="Her email" error={show("email")}>
        <Input type="email" autoComplete="off" maxLength={254} value={email} disabled={invite.isPending} onChange={(e) => { setEmail(e.target.value); invite.reset(); }} />
      </Field>
      {invite.isError && <FormAlert>{errorMessage(invite.error)}</FormAlert>}
      <Button type="submit" className="w-fit" busy={invite.isPending} busyLabel="Sending…">Send her invitation</Button>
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
  if (view.cancelled) return <p role="status" className="text-[15px]/[1.5]">This event was cancelled, so {name}’s invitation is closed. We’ve emailed her.</p>;
  if (view.acceptedAt) {
    return <p role="status" className="text-[15px]/[1.5]">{view.guest.name} accepted your invitation to come as your guest. If her plans change, she changes her answer herself, with the link in her confirmation.</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      <p role="status" className="text-[15px]/[1.5]">
        You invited {view.guest.name} ({view.guest.email}). We’ve emailed her; she’s on the list once she accepts the guest waiver.
      </p>
      {withdraw.isError && <FormAlert>{errorMessage(withdraw.error)}</FormAlert>}
      {asking ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[15px]/[1.5]">Withdraw {name}’s invitation? Her link stops working.</span>
          <Button variant="danger" size="caps" busy={withdraw.isPending} busyLabel="Withdrawing…" onClick={() => withdraw.mutate()}>Withdraw</Button>
          <Button ref={keep} variant="outline" size="caps" onClick={() => setAsking(false)}>Keep it</Button>
        </div>
      ) : (
        <Button ref={ask} variant="outline" size="caps" className="w-fit" onClick={() => setAsking(true)}>Withdraw the invitation</Button>
      )}
    </div>
  );
}
