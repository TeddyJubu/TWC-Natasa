import * as React from "react";
import { cn, SelectControl } from "@/index";
import { useQuery } from "@tanstack/react-query";
import { bookingQuery, headshotPaymentQuery } from "@/features/events/queries";
import { useBookHeadshot, useHeadshotCheckout } from "@/features/events/mutations";
import { formatCents } from "@/features/cal/types";
import { POLICY } from "@/features/billing/plans";
import { localDateISO } from "@/features/events/format";
import { fieldClass, primaryButton, ring } from "@/app/layout/app-classes";
import { InlineError } from "@/app/layout/app-ui";
import { LineField } from "@/app/layout/LineField";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { Icon } from "@/app/layout/icons";
import { dayParts, errorMessage } from "./helpers";
import { Field, Letter, TicketDate } from "@/app/layout/app-ui";
import { Locked } from "./shared";

/** What the member sees for each headshot booking status (the database allows only these three). */
const BOOKING_COPY: Record<string, { title: string; body: string; tone: "navy" | "red" | "muted" }> = {
  requested: { title: "Request received", body: "We’ll confirm it here once it’s scheduled.", tone: "navy" },
  confirmed: { title: "Session confirmed", body: "See you then. Changing it sends it back for confirmation.", tone: "red" },
  declined: { title: "We couldn’t fit this one in", body: "Please choose another date.", tone: "muted" },
};
const bookingCopy = (status: string) => BOOKING_COPY[status] ?? BOOKING_COPY.requested;
const longDate = (iso: string) => new Date(iso + "T12:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

const DATE_ID = "headshot-date";
const NOTES_ID = "headshot-notes";
const STANDING_ID = "headshot-standing";

/** Her headshot session: the current request's status, or the request rows (values until an Add opens them). */
export function HeadshotBooking({ userId, approved, applied, declined }: { userId: string; approved: boolean; applied: boolean; declined: boolean }) {
  return (
    <Letter id="headshot" no={7} title="Headshot session" subtitle="Your portrait, professionally done">
      {approved ? <Booking userId={userId} /> : <Locked applied={applied} declined={declined} />}
    </Letter>
  );
}

function Booking({ userId }: { userId: string }) {
  const terms = useQuery(headshotPaymentQuery(userId));
  // Back from Stripe's page paid (`#headshot-paid`): both are read again until the webhook has written her request.
  // Back from a cancel, her open page is no reason to wait: sending again reopens it.
  const [returnedPaid] = React.useState(() => typeof window !== "undefined" && window.location.hash === "#headshot-paid");
  // The return's fragment names no card: it becomes the card's own, and the card is brought into view.
  React.useEffect(() => {
    if (!returnedPaid) return;
    window.history.replaceState(window.history.state, "", "#headshot");
    document.getElementById("headshot")?.scrollIntoView?.({ block: "start" });
  }, [returnedPaid]);
  const confirming = returnedPaid && (terms.data?.confirming ?? false);
  const bookingState = useQuery({ ...bookingQuery(userId), refetchInterval: confirming ? 3000 : false });
  useQuery({ ...headshotPaymentQuery(userId), refetchInterval: confirming ? 3000 : false });
  const cents = terms.data?.cents ?? null;
  const book = useBookHeadshot(userId);
  const checkout = useHeadshotCheckout();
  const sending = book.isPending || checkout.isPending || checkout.isSuccess;
  const failed = book.isError ? book.error : checkout.isError ? checkout.error : null;
  const [changing, setChanging] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [focus, setFocus] = React.useState<string | null>(null);
  // Sending swaps the form for where her request stands: focus goes to that (MEM-1).
  const land = useFocusLanding();
  const [request, setRequest] = React.useState({ preferred_date: "", preferred_time: "Morning", notes: "" });
  const booking = changing ? null : bookingState.data ?? null;

  React.useLayoutEffect(() => {
    if (focus) document.getElementById(focus)?.focus();
    setFocus(null);
  }, [focus]);

  const open = (id: string) => { setEditing(true); setFocus(id); };

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!request.preferred_date) return open(DATE_ID);
    if (cents !== null) return checkout.mutate(request, { onSuccess: ({ url }) => window.location.assign(url) });
    book.mutate(request, { onSuccess: () => { setChanging(false); setEditing(false); land(() => document.getElementById(STANDING_ID)); } });
  }

  if (bookingState.isError) return <InlineError message="We couldn’t load your headshot request." onRetry={() => void bookingState.refetch()} />;

  if (booking) {
    const copy = bookingCopy(booking.status);
    return (
      <div className="air-tickets"><div className="air-ticket">
        <TicketDate when={dayParts(booking.preferred_date)} tone={copy.tone} />
        <div className="air-t-body">
        <h3 id={STANDING_ID} tabIndex={-1} className="outline-none">{copy.title}</h3>
        <p>{longDate(booking.preferred_date)} · {booking.preferred_time}. {copy.body}</p>
        <button
          type="button" className={cn("air-link mt-2.5", ring)}
          onClick={() => {
            book.reset();
            checkout.reset();
            setRequest({ preferred_date: booking.preferred_date, preferred_time: booking.preferred_time, notes: booking.notes ?? "" });
            setChanging(true);
            open(DATE_ID);
          }}
        >
          Change request
        </button>
        </div>
      </div></div>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {confirming && <p role="status" className="text-sm text-ink">Your payment is being confirmed. Your request appears here in a moment.</p>}
      <dl className="air-form">
      <Field
        label="Preferred date" htmlFor={editing ? DATE_ID : undefined} icon="calendar" empty={!editing && !request.preferred_date}
        add={editing ? undefined : { field: "preferred date", onClick: () => open(DATE_ID) }}
      >
        {editing
          ? <input id={DATE_ID} type="date" required min={localDateISO()} value={request.preferred_date} className={fieldClass} onChange={(e) => setRequest({ ...request, preferred_date: e.currentTarget.value })} />
          : request.preferred_date ? longDate(request.preferred_date) : "Choose a date"}
      </Field>
      <Field label="Time of day" htmlFor={editing ? "headshot-time" : undefined} icon="sun">
        {editing ? (
          <SelectControl id="headshot-time" value={request.preferred_time} className={fieldClass} onValueChange={(preferred_time) => setRequest({ ...request, preferred_time })}>
            <option>Morning</option><option>Afternoon</option><option>Evening</option>
          </SelectControl>
        ) : request.preferred_time}
      </Field>
      <Field
        label="Notes" htmlFor={editing ? NOTES_ID : undefined} icon="notebook-pen" empty={!editing && !request.notes}
        add={editing ? undefined : { field: "notes", onClick: () => open(NOTES_ID) }}
      >
        {editing
          ? <LineField id={NOTES_ID} maxLength={300} placeholder="Bringing products, a team…" value={request.notes} onValue={(notes) => setRequest({ ...request, notes })} />
          : request.notes || "Bringing products, a team…"}
      </Field>
      </dl>
      <div className="flex flex-wrap items-center gap-4 sm:justify-end">
        {failed && <p role="alert" className="mr-auto text-sm text-danger">{errorMessage(failed)}</p>}
        <button type="submit" disabled={sending || confirming} className={primaryButton}>
          {sending ? "Sending…" : cents !== null ? <>Pay {formatCents(cents)} and request <Icon name="arrow-right" /></> : <>Request my session <Icon name="arrow-right" /></>}
        </button>
      </div>
      {cents !== null && (
        <p className="text-sm text-app-muted">
          You pay on Stripe’s page, and your request reaches us once it’s paid. Changing the date later keeps your payment. To withdraw it, write to {POLICY.cancelAddress}.
        </p>
      )}
    </form>
  );
}
