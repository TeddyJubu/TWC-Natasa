// /admin/bookings: headshot sessions members asked for, to confirm, decline or refund.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { askConfirm } from "@/app/layout/confirm";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { Card, MailTo } from "@/app/layout/app-ui";
import { cn } from "@/index";
import { Button, Field, Input, QueryGate, TextButton } from "@/ui";
import { formatCents } from "@/features/cal/types";
import { formatDay } from "./format";
import { useRefundHeadshot, useSetBookingStatus, type BookingReview } from "./mutations";
import { adminBookingsQuery, adminMembersQuery, type AdminBooking } from "./queries";
import { Decisions, Empty, Item, MutationError, NamesError } from "./kit";
import { meta, partRefunded, paymentText } from "./kit-shared";

const BOOKING_OPTIONS = [{ status: "confirmed" as const, label: "Confirm" }, { status: "declined" as const, label: "Decline" }];

export function BookingsPanel() {
  const bookings = useQuery(adminBookingsQuery);
  const members = useQuery(adminMembersQuery);
  const people = new Map((members.data ?? []).map((m) => [m.id, m]));
  const nameFor = (userId: string) =>
    people.get(userId)?.full_name || (members.data ? "Unknown member" : members.isError ? "Member name unavailable" : "Loading name…");
  const list = bookings.data ?? [];
  return (
    <Card id="bookings" title="Headshot bookings" subtitle="Confirm or decline requested sessions">
      <QueryGate query={bookings} what="headshot bookings">
        <NamesError members={members} />
        {list.length === 0
          ? <Empty>No headshot sessions requested yet.</Empty>
          : list.map((b) => <BookingRow key={b.id} booking={b} name={nameFor(b.user_id)} email={people.get(b.user_id)?.email ?? null} />)}
      </QueryGate>
    </Card>
  );
}

export function BookingRow({ booking, name, email }: { booking: AdminBooking; name: string; email: string | null }) {
  const setStatus = useSetBookingStatus();
  const refund = useRefundHeadshot();
  const [reason, setReason] = React.useState<string | null>(null);
  // The button that answered goes with the answer: focus stays with the request, on her name (MEM-1).
  const land = useFocusLanding();
  const onDone = () => land(() => document.getElementById(`booking-${booking.id}`));
  const payment = paymentText(booking);
  const refundable = booking.payment_status === "seated" || booking.payment_status === "refund_failed";
  const reasonId = `refund-reason-${booking.id}`;
  return (
    <Item
      headingId={`booking-${booking.id}`} title={name} status={booking.status}
      details={<>
        <p className={cn(meta, "break-words")}>{email && <><MailTo email={email} /> · </>}{formatDay(booking.preferred_date)} · {booking.preferred_time}</p>
        {booking.notes && <p className="mt-1 text-sm break-words text-ink">{booking.notes}</p>}
        {payment && <p className={meta}>{payment}</p>}
      </>}
    >
      <MutationError mutation={setStatus} />
      <MutationError mutation={refund} />
      {refundable && (reason === null ? (
        <TextButton className="twc-hit w-fit" onClick={() => setReason("")}>Refund session</TextButton>
      ) : (
        <form
          className="flex flex-wrap items-end gap-x-3 gap-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (refund.isPending) return;
            const why = reason.trim();
            if (!why) return document.getElementById(reasonId)?.focus();
            void askConfirm(`Refund ${partRefunded(booking) ? `the ${formatCents((booking.payment_cents ?? 0) - partRefunded(booking))} left of ` : ""}${name}’s ${formatCents(booking.payment_cents ?? 0)}${partRefunded(booking) ? "" : " in full"} and decline her request? Her email gives your reason.`, "Refund session", true)
              .then((yes) => { if (yes && booking.payment_id) refund.mutate({ id: booking.id, payment: booking.payment_id, reason: why }, { onSuccess: () => { setReason(null); onDone(); } }); });
          }}
        >
          <Field id={reasonId} label="Reason (her email gives it)" className="min-w-0 flex-[1_1_16rem]">
            <Input compact required maxLength={300} value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
          </Field>
          <Button type="submit" variant="danger" size="compact" busy={refund.isPending} busyLabel="Refunding…">Refund session</Button>
          <Button variant="outline" size="compact" disabled={refund.isPending} onClick={() => setReason(null)}>Cancel</Button>
        </form>
      ))}
      <BookingDecisions booking={booking} name={name} pending={setStatus.isPending} onDecide={(status) => setStatus.mutate({ id: booking.id, status, was: booking.status, date: booking.preferred_date, time: booking.preferred_time }, { onSettled: onDone })} />
    </Item>
  );
}

/** Confirm and Decline, whichever she doesn't have: its row's, and Home's. */
export function BookingDecisions({ booking, name, pending, onDecide }: { booking: AdminBooking; name: string; pending: boolean; onDecide: (status: BookingReview["status"]) => void }) {
  return <Decisions current={booking.status} options={BOOKING_OPTIONS} subject={`${name}’s session`} pending={pending} onDecide={onDecide} />;
}
