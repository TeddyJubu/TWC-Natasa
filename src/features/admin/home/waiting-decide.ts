// Home's decisions: each section's own mutations, and what came of them. They live over the list, not in the open item,
// since a decided item leaves and "the email was not sent" must not leave with it.
import * as React from "react";
import type { UseMutationResult } from "@tanstack/react-query";
import { useMarkReviewDone } from "@/features/member-links/queries";
import { useDecideZoomHost } from "@/features/zoom/queries";
import { monthName } from "@/features/zoom/zoom";
import type { DecisionText } from "../decision";
import { errorMessage } from "../kit-shared";
import { useArchiveMessage, useReviewApplication, useSetBookingStatus, type BookingReview } from "../mutations";
import type { Decide } from "../kit";
import { useDecisions } from "../use-decisions";
import type { WaitingItem } from "./waiting-items";

export type Outcome = DecisionText & { id: number; key: string };

/**
 * The outcomes to show: the last that went well, and every one that didn't until it is dismissed, however many are
 * decided after it. `refused` ones go when the same item is tried again.
 */
function useOutcomes() {
  const [list, setList] = React.useState<(Outcome & { refused: boolean })[]>([]);
  const turn = React.useRef(0);
  const tell = React.useCallback((key: string, said: DecisionText, refused: boolean) => {
    const id = ++turn.current;
    setList((was) => [{ ...said, id, key, refused }, ...was.filter((o) => !o.ok && !(o.refused && o.key === key))]);
  }, []);
  return { outcomes: list as Outcome[], tell, dismiss: (id: number) => setList((was) => was.filter((o) => o.id !== id)) };
}

/**
 * `onSend` hears which item a decision is on its way for, `onRefuse` that it was refused. The item leaves once the lists
 * have been read again, then its outcome shows. `fresh`: the open item has only just taken a decided one's place, so a
 * press is the second half of a double one, meant for that one: the two actions that ask nothing first ignore it.
 */
export function useWaitingDecisions({ onSend, onRefuse, fresh }: { onSend: (key: string) => void; onRefuse: (key: string) => void; fresh: () => boolean }) {
  const { outcomes, tell: add, dismiss } = useOutcomes();
  const tell = (key: string, said: DecisionText, refused: boolean) => { if (refused) onRefuse(key); add(key, said, refused); };
  const review = useReviewApplication();
  const archive = useArchiveMessage();
  const handled = useMarkReviewDone();
  const booking = useSetBookingStatus();
  const zoom = useDecideZoomHost();
  /** Runs one of the sections' mutations and keeps what came of it, in words. */
  const run = <V,>(mutation: UseMutationResult<unknown, Error, V>, input: V, item: WaitingItem, done: string) => {
    onSend(item.key);
    mutation.mutate(input, {
      onSuccess: () => tell(item.key, { text: done, ok: true }, false),
      onError: (error) => tell(item.key, { text: `${item.name}: ${errorMessage(error)}`, ok: false }, true),
    });
  };
  const applications = useDecisions(review, (said, { id }, refused) => tell(`applications:${id}`, said, refused));
  return {
    outcomes, dismiss,
    applications: { pending: applications.pending, decide: (name, input) => { onSend(`applications:${input.id}`); applications.decide(name, input); } } satisfies Decide,
    archive: { pending: archive.isPending, send: (item: WaitingItem, id: string) => fresh() || run(archive, id, item, `Archived the message from ${item.name}.`) },
    handled: { pending: handled.isPending, send: (item: WaitingItem, id: string) => fresh() || run(handled, id, item, `Marked the review from ${item.name} as handled.`) },
    booking: {
      pending: booking.isPending,
      send: (item: WaitingItem, seen: Omit<BookingReview, "status">, status: BookingReview["status"]) =>
        run(booking, { ...seen, status }, item, `${status === "confirmed" ? "Confirmed" : "Declined"} ${item.name}’s session.`),
    },
    /** The mutation as the Zoom hosts page's own buttons take it. */
    zoomFor: (item: WaitingItem, month: string): Pick<typeof zoom, "isPending" | "variables" | "mutate"> => ({
      isPending: zoom.isPending, variables: zoom.variables,
      mutate: (input) => run(zoom, input, item, input.status === "confirmed" ? `Confirmed ${item.name} to host in ${monthName(month)}.` : `Declined ${item.name}’s request for ${monthName(month)}.`),
    }),
  };
}
export type WaitingDecisions = ReturnType<typeof useWaitingDecisions>;
