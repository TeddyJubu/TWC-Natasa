// Get tickets (SYE-79, slice T2b): the event panel's way to buy one ticket on Stripe's Checkout, and the page she comes
// back to. The server picks the price and opens the page; nothing here knows a card. A visitor gives her name and address,
// a signed-in buyer buys as herself.
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Refusal } from "@/app/refusal";
import { useShownAgain } from "@/app/shown-again";
import { invalidateCal } from "@/features/cal/queries";
import { formatCents, isEmail, type CalEvent } from "@/features/cal/types";
import { openCheckout, readTicket, TICKET_POLL_FOR_MS, TICKET_POLL_MS, type TicketState } from "./client";
import { Button, Changing, Field, Input, Notice, TextAnchor, TextLink } from "@/ui";
import { POLICY } from "@/features/billing/plans";
import { LegalNote } from "@/features/legal/LegalNote";

/**
 * The panel's buying part. `signedIn` buys as herself with one button; a visitor fills in her name and address. An event
 * with no guest price sells to members only, so a visitor is asked to log in.
 */
export function GetTickets({ event, signedIn, go }: { event: CalEvent; signedIn: boolean; go?: (url: string) => void }) {
  const access = event.access;
  const guestPrice = access?.guestCents;
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [errors, setErrors] = React.useState<{ name?: string; email?: string }>({});
  const [problem, setProblem] = React.useState<Refusal | null>(null);
  const [busy, setBusy] = React.useState(false);
  const form = React.useRef<HTMLFormElement>(null);
  const [checks, setChecks] = React.useState(0);
  React.useEffect(() => {
    if (checks) form.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
  }, [checks]);

  const buy = async () => {
    if (busy) return;
    const body = signedIn ? {} : { name: name.trim(), email: email.trim() };
    if (!signedIn) {
      const found = {
        ...(body.name ? {} : { name: "Please give your name." }),
        ...(isEmail(body.email ?? "") ? {} : { email: "Please give an email address we can send your ticket to." }),
      };
      setErrors(found);
      if (Object.keys(found).length) {
        setProblem(null);
        setChecks((n) => n + 1);
        return;
      }
    }
    setProblem(null);
    setBusy(true);
    try {
      await openCheckout(event.uid, body, go);
    } catch (error) {
      setProblem(error instanceof Refusal ? error : new Refusal("Something went wrong. Please try again.", 0, "UNAVAILABLE"));
      setBusy(false);
    }
  };

  useShownAgain(() => setBusy(false));

  if (!signedIn && guestPrice === undefined) {
    return (
      <p className="text-sm">
        Tickets to this event are for members. Member? <TextLink to="/auth" search={{ next: `/events/${event.slug}` }}>Log in</TextLink> to buy yours.
      </p>
    );
  }
  // A refusal is announced, and shakes once, as it arrives.
  const notice = problem && (
    <Notice tone="danger" className="items-start gap-3">
      <p>{problem.message}</p>
      {(problem.code === "NETWORK" || problem.code === "UNAVAILABLE" || problem.status >= 500) && (
        <Button variant="outline" size="caps" busy={busy} busyLabel="Trying…" onClick={() => void buy()}>Try again</Button>
      )}
    </Notice>
  );
  // Her own Can't go frees her seat with no refund (the owner's default 4); the admins can refund one in their list.
  const noRefund = (
    <p className="text-sm">
      Tickets aren’t refunded when you can’t go; write to <TextAnchor className="wrap-anywhere" href={`mailto:${POLICY.cancelAddress}`}>{POLICY.cancelAddress}</TextAnchor> if something came up. <LegalNote pages={["/terms", "/privacy"]} />
    </p>
  );
  const status = <p role="status" aria-live="polite" className="sr-only">{busy ? "Opening the payment page" : ""}</p>;
  if (signedIn) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm">You pay by card on Stripe’s page, and the ticket is your RSVP. Members of a paid tier pay the member price.</p>
        {noRefund}
        {notice}
        <Button className="w-fit" busy={busy} busyLabel="Opening…" onClick={() => void buy()}>Get tickets</Button>
        {status}
      </div>
    );
  }
  return (
    <form method="post" ref={form} noValidate className="flex flex-col gap-5" aria-label={`Get tickets to ${event.title}`} onSubmit={(e) => { e.preventDefault(); void buy(); }}>
      <p className="text-sm">
        A guest ticket is {formatCents(guestPrice!)}, paid by card on Stripe’s page; it is your RSVP. Member? <TextLink to="/auth" search={{ next: `/events/${event.slug}` }}>Log in</TextLink> for yours.
      </p>
      <Field label="Name" required error={errors.name} announce={false}>
        <Input autoComplete="name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Email" required error={errors.email} announce={false} hint="Your ticket and receipt go here. Only the host sees it.">
        <Input type="email" autoComplete="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      {noRefund}
      {notice}
      <Button type="submit" className="w-fit" busy={busy} busyLabel="Opening…">{`Get a ticket, ${formatCents(guestPrice!)}`}</Button>
      {status}
    </form>
  );
}

const SAID: Record<TicketState, string> = {
  confirming: "Payment received. We’re saving your seat…",
  confirmed: "You’re going. Your ticket is in your email.",
  refunding: "Your ticket is being refunded in full, so you don’t have a seat. We’ll email you when it’s done; if no email comes within a few days, write to us.",
  refunded: "Your ticket was refunded in full, so you don’t have a seat. Our email says why.",
  unknown: "We couldn’t find that payment. If you paid, your ticket email is on its way; if it doesn’t come, write to us.",
};

/** The page Stripe sends her back to (`?ticket=<id>`): asks every 2 seconds until her seat is saved or refunded. */
export function TicketReturn({ ticket, now = () => Date.now() }: { ticket: string; now?: () => number }) {
  const queryClient = useQueryClient();
  const started = React.useRef(now());
  const answer = useQuery({
    queryKey: ["ticket", ticket],
    queryFn: () => readTicket(ticket),
    refetchInterval: (q) => (q.state.data === "confirming" || q.state.data === "refunding" || q.state.data === undefined) && now() - started.current < TICKET_POLL_FOR_MS ? TICKET_POLL_MS : false,
    retry: 2,
  });
  const state = answer.data;
  React.useEffect(() => {
    if (state === "confirmed") void invalidateCal(queryClient);
  }, [state, queryClient]);
  const late = state === "confirming" && now() - started.current >= TICKET_POLL_FOR_MS;
  const text = answer.isError && !state ? "We couldn’t check your ticket just now. Your ticket email is on its way."
    : !state ? "Checking your payment…"
    : late ? "Payment received. Saving your seat is taking longer than usual; we’ll email you as soon as it’s done."
    : SAID[state];
  return (
    <Notice role="status" aria-live="polite" tone={state === "refunding" || state === "refunded" || state === "unknown" ? "danger" : state === "confirmed" ? "ok" : "info"}>
      <p><Changing>{text}</Changing></p>
    </Notice>
  );
}
