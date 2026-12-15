// A card's decisions and what came of them: the one hook the Applications and Members cards share.
import * as React from "react";
import type { UseMutationResult } from "@tanstack/react-query";
import type { Decision } from "./decision";
import type { Review } from "./mutations";
import { DecisionOutcome, type Decide } from "./kit";

/**
 * A card's decisions (audit A-12). The request and its outcome live in the card, not the row: a decided row often
 * leaves the list (a status filter, the next page), and "approved, but the email was not sent" must not leave with
 * it. One decision at a time; the outcome stays until the next decision or Dismiss.
 */
export function useDecisions<R extends Review>(mutation: UseMutationResult<Decision, Error, R>): Decide<R> & { outcome: React.ReactNode } {
  const [name, setName] = React.useState<string | null>(null);
  return {
    pending: mutation.isPending,
    decide: (subject, review) => { setName(subject); mutation.mutate(review); },
    outcome: name !== null && (mutation.isSuccess || mutation.isError)
      ? <DecisionOutcome key={mutation.submittedAt} name={name} decision={mutation.data} error={mutation.error} onDismiss={() => setName(null)} />
      : null,
  };
}
