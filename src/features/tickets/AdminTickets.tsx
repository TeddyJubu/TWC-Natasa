// An event's tickets sold online, on its admin page (SYE-79, slice T3), with Refund ticket. Checked again by requireAdmin.
import * as React from "react";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, FormAlert, LoadError, Select } from "@/ui";
import { Card, Chip, MailTo, type ChipTone } from "@/app/layout/app-ui";
import { askConfirm } from "@/app/layout/confirm";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { errorMessage as messageOf } from "@/features/account/helpers";
import { formatCents } from "@/features/cal/types";
import { adminRefundTicketFn, adminTicketsFn } from "./fns";
import type { AdminRefundWhy, TicketStatus } from "./tickets.server";

/** Under ["cal"], so the event's own refreshes (a cancel, an RSVP) refresh it too. */
const adminTicketsQuery = (uid: string) =>
  queryOptions({ queryKey: ["cal", "admin", "tickets", uid], queryFn: () => adminTicketsFn({ data: { uid } }) });

const STATUS: Record<TicketStatus, [string, ChipTone]> = {
  open: ["Paying", "pending"], expired: ["Expired", "muted"], paid: ["Paid, seating", "pending"], seated: ["Paid", "ok"],
  refunding: ["Refunding", "pending"], refunded: ["Refunded", "muted"], refund_failed: ["Refund failed", "no"],
};
const WHY_LABEL: Record<AdminRefundWhy, string> = {
  cant_come: "She can’t come", host: "The club changed the event", error: "Paid by mistake", other: "Something else",
};

function TicketRow({ t, uid }: { t: Awaited<ReturnType<typeof adminTicketsFn>>[number]; uid: string }) {
  const queryClient = useQueryClient();
  const [why, setWhy] = React.useState<AdminRefundWhy | "">("");
  const refund = useMutation({
    mutationFn: (w: AdminRefundWhy) => adminRefundTicketFn({ data: { ticket: t.id, why: w } }),
    // After a refusal too: it usually means another admin got there first.
    onSettled: () => queryClient.invalidateQueries({ queryKey: adminTicketsQuery(uid).queryKey }),
  });
  const who = t.name ?? "A removed account";
  // Refunding takes the button away: focus goes to her name on the row.
  const land = useFocusLanding();
  const name = React.useRef<HTMLSpanElement>(null);
  const [label, tone] = STATUS[t.status];
  // Part of it may have been given back in Stripe's dashboard already.
  // A refund made there that failed gave nothing back: the ticket stands, and can be refunded from here.
  const stands = t.status === "paid" || t.status === "seated" || (t.status === "refund_failed" && t.refundReason === "dashboard");
  const part = stands && t.refundedCents > 0;
  const ask = async () => {
    if (!why) return;
    const sure = await askConfirm(`Refund ${who}’s ${formatCents(t.cents)} ticket? ${part ? `${formatCents(t.refundedCents)} was refunded already, so Stripe refunds the ${formatCents(t.cents - t.refundedCents)} left` : "Stripe refunds it in full"}, ${t.email ? "her RSVP turns to Can’t go and she is emailed." : "and nobody is emailed: her account and address are gone."}`, "Refund ticket", true);
    if (sure) refund.mutate(why, { onSettled: () => land(() => name.current) });
  };
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 border-b border-app-rule px-4 py-2.5 wrap-anywhere last:border-0 max-lg:flex-col max-lg:items-start">
      {/* On phones: her name and the chip on one line, her email and the price on the next. */}
      <span className="flex max-w-full min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 max-sm:grid max-sm:w-full max-sm:grid-cols-[minmax(0,1fr)_auto]">
        <span ref={name} tabIndex={-1} className="font-medium outline-none">{who}</span>
        {t.email && <span className="text-sm text-app-muted max-sm:col-start-1 max-sm:row-start-2"><MailTo email={t.email} /></span>}
        <span className="tabular-nums max-sm:col-start-2 max-sm:row-start-2 max-sm:justify-self-end">{formatCents(t.cents)}{part && `, ${formatCents(t.refundedCents)} refunded`}</span>
        <Chip tone={tone} className="max-sm:col-start-2 max-sm:row-start-1 max-sm:justify-self-end">{label}</Chip>
      </span>
      {stands && (
        <span className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:flex-nowrap">
          <Select compact className="min-w-0 sm:w-auto" aria-label={`Why refund ${who}’s ticket`} value={why} onValueChange={(v) => setWhy(v as AdminRefundWhy | "")}>
            <option value="">Why refund it?</option>
            {(Object.keys(WHY_LABEL) as AdminRefundWhy[]).map((w) => <option key={w} value={w}>{WHY_LABEL[w]}</option>)}
          </Select>
          <Button variant="outline" size="compact" className="shrink-0" busy={refund.isPending} busyLabel="Refunding…" disabled={!why} onClick={() => void ask()}>
            Refund ticket<span className="sr-only">: {who}</span>
          </Button>
        </span>
      )}
      {refund.isError && <FormAlert className="w-full">{messageOf(refund.error)}</FormAlert>}
    </li>
  );
}

/** Shown only when the event has sold a ticket online. */
export function TicketsCard({ uid }: { uid: string }) {
  const list = useQuery({ ...adminTicketsQuery(uid), retry: false });
  if (list.isPending || (list.data && !list.data.length)) return null;
  return (
    <Card title="Tickets" subtitle="Paid online. Her own Can’t go frees her seat without a refund.">
      {list.isError ? <LoadError message={messageOf(list.error)} error={list.error} onRetry={() => list.refetch()} /> : (
        <ul role="list" className="flex flex-col">
          {list.data.map((t) => <TicketRow key={t.id} t={t} uid={uid} />)}
        </ul>
      )}
    </Card>
  );
}
