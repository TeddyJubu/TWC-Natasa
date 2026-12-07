import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { memberBadgesFn, setStarOfTheMonthFn, starsOfTheMonthFn } from "./fns";
import type { BadgesByCard, StarOfTheMonth } from "./rules";

export type * from "./rules";

/** Every listed member's badges by card key ("catalogue-12"): `badges[card.key] ?? []`. */
export const memberBadgesQuery = queryOptions({
  queryKey: ["badges"],
  queryFn: (): Promise<BadgesByCard> => memberBadgesFn(),
  staleTime: 60_000,
  // Star of the Month turns over at midnight in New York: a page left open asks again, so it never keeps last month's.
  refetchInterval: 15 * 60_000,
});

export const starsOfTheMonthQuery = queryOptions({
  queryKey: ["badges", "stars"],
  queryFn: (): Promise<StarOfTheMonth[]> => starsOfTheMonthFn(),
});

/** Naming a star changes the stars list and that month's badges, so both go stale. */
export function useSetStarOfTheMonth() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { month: string; id: string | null }) => setStarOfTheMonthFn({ data: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["badges"] }),
  });
}
