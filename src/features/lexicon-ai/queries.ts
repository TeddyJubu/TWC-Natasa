import { queryOptions } from "@tanstack/react-query";
import type { YouBoth } from "@/features/lexicon/prompts";
import { helperStateFn, youBothSummaryFn } from "./fns";

export const helperStateQuery = (userId: string) =>
  queryOptions({ queryKey: ["lexicon-ai", "helper", userId], queryFn: () => helperStateFn() });

/**
 * Asked only when the profile says so (`youBothAsk`); a failure keeps the facts' line, so it is not retried. Keyed on the
 * facts the page shows too, so a sentence written from other facts (an answer since hidden or changed) is never reused.
 */
export const youBothSummaryQuery = (slug: string, facts: readonly YouBoth[]) =>
  queryOptions({
    queryKey: ["lexicon-ai", "you-both", slug, facts.map((f) => f.text)],
    queryFn: () => youBothSummaryFn({ data: { slug } }), retry: false, staleTime: Infinity,
  });
