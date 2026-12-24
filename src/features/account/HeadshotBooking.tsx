import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { bookingQuery, headshotPaymentQuery } from "@/features/events/queries";
import { useBookHeadshot, useHeadshotCheckout } from "@/features/events/mutations";
import { formatCents } from "@/features/cal/types";
import { POLICY } from "@/features/billing/plans";
import { localDateISO } from "@/features/events/format";
import { useShownAgain } from "@/app/shown-again";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { Button, DateBlock, Field, FormAlert, Icon, Input, LineField, LoadError, Notice, Section, Select, TextButton } from "@/ui";
import { dayParts, errorMessage } from "./helpers";

/** What the member sees for each headshot booking status (the database allows only these three). */
const BOOKING_COPY: Record<string, { title: string; body: string; tone?: "lime" | "grey" }> = {
  requested: { title: "Request received", body: "We’ll confirm it here once it’s scheduled." },
  confirmed: { title: "Session confirmed", body: "See you then. Changing it sends it back for confirmation.", tone: "lime" },
  declined: { title: "We couldn’t fit this one in", body: "Please choose another date.", tone: "grey" },
};
const bookingCopy = (status: string) => BOOKING_COPY[status] ?? BOOKING_COPY.requested;
const longDate = (iso: string) => new Date(iso + "T12:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

const DATE_ID = "headshot-date";
const NOTES_ID = "headshot-notes";
const STANDING_ID = "headshot-standing";

const CONFIRMING = <Notice role="status" icon="clock">Your payment is being confirmed. Your request appears here in a moment.</Notice>;

/** Her headshot session: the current request's status, or the request itself. Approved members only. */
export function HeadshotBooking({ userId }: { userId: string }) {
  return (
    <Section id="headshot" look="card" icon="camera" eyebrow="Your portrait" title="Headshot session" subtitle="Your portrait, professionally done, for the member directory.">
      <Booking userId={userId} />
    </Section>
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
  useShownAgain(() => checkout.reset());
  const sending = book.isPending || checkout.isPending || checkout.isSuccess;
  const failed = book.isError ? book.error : checkout.isError ? checkout.error : null;
  const [changing, setChanging] = React.useState(false);
  const [focus, setFocus] = React.useState<string | null>(null);
  // Sending swaps the form for where her request stands: focus goes to that (MEM-1).
  const land = useFocusLanding();
  const [request, setRequest] = React.useState({ preferred_date: "", preferred_time: "Morning", notes: "" });
  // A day typed by hand can be one that has gone: the calendar offers none, and the form says so itself.
  const past = request.preferred_date !== "" && request.preferred_date < localDateISO();
  const booking = changing ? null : bookingState.data ?? null;

  React.useLayoutEffect(() => {
    if (focus) document.getElementById(focus)?.focus();
    setFocus(null);
  }, [focus]);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!request.preferred_date || past) return document.getElementById(DATE_ID)?.focus();
    if (cents !== null) return checkout.mutate(request, { onSuccess: ({ url }) => window.location.assign(url) });
    book.mutate(request, { onSuccess: () => { setChanging(false); land(() => document.getElementById(STANDING_ID)); } });
  }

  if (bookingState.isError) return <LoadError message="We couldn’t load your headshot request." error={bookingState.error} onRetry={() => bookingState.refetch()} />;

  if (booking) {
    // A confirmed session whose day has gone is over: what comes next is another one, never a change to it.
    const over = booking.status === "confirmed" && booking.preferred_date < localDateISO();
    const copy = over ? { title: "Your last session", body: "Book another whenever you need a new portrait.", tone: "grey" as const } : { ...bookingCopy(booking.status), ...(booking.status === "declined" && terms.data?.kept ? { body: "Your payment is kept: choose another date at no charge." } : {}) };
    const card = (
      <div className="me-sitting">
        <DateBlock when={dayParts(booking.preferred_date)} tone={copy.tone} />
        <div>
          <h4 id={STANDING_ID} tabIndex={-1} className="outline-none">{copy.title}</h4>
          <p>{longDate(booking.preferred_date)} · {booking.preferred_time}. {copy.body}</p>
          {!confirming && <TextButton
            look="tool" className="mt-2"
            onClick={() => {
              book.reset();
              checkout.reset();
              setRequest(over ? { preferred_date: "", preferred_time: "Morning", notes: "" }
                : { preferred_date: booking.preferred_date < localDateISO() ? "" : booking.preferred_date, preferred_time: booking.preferred_time, notes: booking.notes ?? "" });
              setChanging(true);
              setFocus(DATE_ID);
            }}
          >
            {over ? "Book another session" : "Change request"}
          </TextButton>}
        </div>
      </div>
    );
    // One paid for just now, after an earlier session: said here until the payment writes it.
    return confirming ? <div className="flex flex-col gap-3">{CONFIRMING}{card}</div> : card;
  }

  return (
    <form onSubmit={submit} noValidate className="me-fill flex flex-col gap-3">
      {confirming && CONFIRMING}
      <div className="me-pair">
        <Field id={DATE_ID} label="Date" error={past ? "Choose today or a later day." : undefined}>
          <Input compact type="date" required min={localDateISO()} value={request.preferred_date} onChange={(e) => setRequest({ ...request, preferred_date: e.currentTarget.value })} />
        </Field>
        <Field id="headshot-time" label="Time of day">
          <Select compact value={request.preferred_time} onValueChange={(preferred_time) => setRequest({ ...request, preferred_time })}>
            <option>Morning</option><option>Afternoon</option><option>Evening</option>
          </Select>
        </Field>
      </div>
      <Field id={NOTES_ID} label="Notes">
        <LineField maxLength={300} placeholder="Bringing products, a team…" value={request.notes} onValue={(notes) => setRequest({ ...request, notes })} />
      </Field>
      {failed && <FormAlert>{errorMessage(failed)}</FormAlert>}
      <div className="me-end">
        <Button type="submit" size="compact" disabled={confirming} busy={sending} busyLabel="Sending…">
          {cents !== null ? <>Pay {formatCents(cents)} and request <Icon name="arrow-right" /></> : <>Request my session <Icon name="arrow-right" /></>}
        </Button>
      </div>
      {cents !== null && (
        <p className="me-quiet">
          You pay on Stripe’s page, and your request reaches us once it’s paid. Changing the date later keeps your payment. To withdraw it, write to {POLICY.cancelAddress}.
        </p>
      )}
    </form>
  );
}
