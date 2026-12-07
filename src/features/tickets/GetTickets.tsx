// Get tickets (SYE-79, slice T2b): the event panel's way to buy one ticket on Stripe's Checkout, and the page she comes
// back to. The server picks the price and opens the page; nothing here knows a card. A visitor gives her name and address,
// a signed-in buyer buys as herself.
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { postApi } from "@/app/api";
import { Refusal } from "@/app/refusal";
import { invalidateCal } from "@/features/cal/queries";
import { formatCents, isEmail, type CalEvent } from "@/features/cal/types";
import { FormField } from "@/features/cal/ui";

export type TicketState = "confirming" | "confirmed" | "refunded" | "unknown";
/** How often the return page asks, and for how long, before it says the email will follow. */
export const TICKET_POLL_MS = 2_000;
export const TICKET_POLL_FOR_MS = 3 * 60_000;

/** Opens Stripe's page for one ticket: `{}` signed in, a visitor's `{ name, email }`. */
export async function openCheckout(uid: string, body: { name?: string; email?: string }, go: (url: string) => void = (url) => window.location.assign(url)) {
  const { url } = await postApi<{ url: string; ticket: string }>(`/api/tickets/${encodeURIComponent(uid)}/checkout`, body);
  go(url);
}

/** The ticket's state for the return page: what the server says, and "unknown" for anything it couldn't answer. */
export async function readTicket(id: string): Promise<TicketState> {
  const res = await fetch(`/api/tickets/${encodeURIComponent(id)}`, { cache: "no-store" });
  if (!res.ok) throw new Refusal("We couldn’t check your ticket just now.", res.status, "UNAVAILABLE");
  const data = (await res.json().catch(() => null)) as { status?: unknown } | null;
  const status = data?.status;
  return status === "confirming" || status === "confirmed" || status === "refunded" ? status : "unknown";
}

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

  if (!signedIn && guestPrice === undefined) {
    return (
      <p className="text-sm">
        Tickets to this event are for members. Member? <Link to="/auth" search={{ next: `/events/${event.slug}` }} className="twc-link">Log in</Link> to buy yours.
      </p>
    );
  }
  const notice = problem && (
    <div className="twc-notice twc-notice--danger flex flex-col items-start gap-3">
      <p>{problem.message}</p>
      {(problem.code === "NETWORK" || problem.code === "UNAVAILABLE" || problem.status >= 500) && (
        <button type="button" className="twc-btn twc-btn--outline twc-btn--sm" disabled={busy} onClick={() => void buy()}>Try again</button>
      )}
    </div>
  );
  const status = <p role="status" aria-live="polite" className="sr-only">{busy ? "Opening the payment page" : problem?.message ?? ""}</p>;
  if (signedIn) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm">You pay by card on Stripe’s page, and the ticket is your RSVP. Members of a paid tier pay the member price.</p>
        {notice}
        <button type="button" className="twc-btn w-fit" disabled={busy} onClick={() => void buy()}>{busy ? "Opening…" : "Get tickets"}</button>
        {status}
      </div>
    );
  }
  return (
    <form ref={form} noValidate className="flex flex-col gap-5" aria-label={`Get tickets to ${event.title}`} onSubmit={(e) => { e.preventDefault(); void buy(); }}>
      <p className="text-sm">
        A guest ticket is {formatCents(guestPrice!)}, paid by card on Stripe’s page; it is your RSVP. Member? <Link to="/auth" search={{ next: `/events/${event.slug}` }} className="twc-link">Log in</Link> for yours.
      </p>
      <FormField label="Name" required error={errors.name}>
        {(p) => <input {...p} className="twc-input" autoComplete="name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />}
      </FormField>
      <FormField label="Email" required error={errors.email} hint="Your ticket and receipt go here. Only the host sees it.">
        {(p) => <input {...p} type="email" className="twc-input" autoComplete="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />}
      </FormField>
      {notice}
      <button type="submit" className="twc-btn w-fit" disabled={busy}>{busy ? "Opening…" : `Get a ticket, ${formatCents(guestPrice!)}`}</button>
      {status}
    </form>
  );
}

const SAID: Record<TicketState, string> = {
  confirming: "Payment received. We’re saving your seat…",
  confirmed: "You’re going. Your ticket is in your email.",
  refunded: "We couldn’t save your seat, so your ticket was refunded in full. Our email says why.",
  unknown: "We couldn’t find that payment. If you paid, your ticket email is on its way; if it doesn’t come, write to us.",
};

/** The page Stripe sends her back to (`?ticket=<id>`): asks every 2 seconds until her seat is saved or refunded. */
export function TicketReturn({ ticket, now = () => Date.now() }: { ticket: string; now?: () => number }) {
  const queryClient = useQueryClient();
  const started = React.useRef(now());
  const answer = useQuery({
    queryKey: ["ticket", ticket],
    queryFn: () => readTicket(ticket),
    refetchInterval: (q) => (q.state.data === "confirming" || q.state.data === undefined) && now() - started.current < TICKET_POLL_FOR_MS ? TICKET_POLL_MS : false,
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
    <div role="status" aria-live="polite" className={state === "refunded" || state === "unknown" ? "twc-notice twc-notice--danger" : "twc-notice"}>
      <p>{text}</p>
    </div>
  );
}
