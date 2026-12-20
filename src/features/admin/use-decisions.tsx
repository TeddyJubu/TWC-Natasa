// A card's decisions and what came of them: the one hook the Applications and Members cards share.
import * as React from "react";
import type { UseMutationResult } from "@tanstack/react-query";
import type { Decision } from "./decision";
import type { Review } from "./mutations";
import type { DecisionText } from "./decision";
import { DecisionOutcome, type Decide } from "./kit";
import { saidOf } from "./kit-shared";

/**
 * A card's decisions (audit A-12). The request and its outcome live in the card, not the row: a decided row often
 * leaves the list (a status filter, the next page), and "approved, but the email was not sent" must not leave with
 * it. One decision at a time; the outcome stays until the next decision or Dismiss. `onSaid` hears each one too, for a
 * page that keeps more than the last (Home).
 */
export function useDecisions<R extends Review>(mutation: UseMutationResult<Decision, Error, R>, onSaid?: (said: DecisionText, review: R, refused: boolean) => void): Decide<R> & { outcome: React.ReactNode } {
  const [name, setName] = React.useState<string | null>(null);
  return {
    pending: mutation.isPending,
    decide: (subject, review) => {
      setName(subject);
      mutation.mutate(review, { onSettled: (decision, error) => onSaid?.(saidOf(subject, decision, error), review, !!error) });
    },
    outcome: name !== null && (mutation.isSuccess || mutation.isError)
      ? <DecisionOutcome key={mutation.submittedAt} name={name} decision={mutation.data} error={mutation.error} onDismiss={() => setName(null)} />
      : null,
  };
}
