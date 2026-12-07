import { queryOptions } from "@tanstack/react-query";
import { helperStateFn, youBothSummaryFn } from "./fns";

export const helperStateQuery = (userId: string) =>
  queryOptions({ queryKey: ["lexicon-ai", "helper", userId], queryFn: () => helperStateFn() });

/** Asked only when the profile says so (`youBothAsk`); a failure keeps the facts' line, so it is not retried. */
export const youBothSummaryQuery = (slug: string) =>
  queryOptions({ queryKey: ["lexicon-ai", "you-both", slug], queryFn: () => youBothSummaryFn({ data: { slug } }), retry: false, staleTime: Infinity });
