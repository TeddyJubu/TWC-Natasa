import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Visibility } from "@/features/lexicon/prompts";
import { deleteMarketItemFn, marketTabFn, ownMarketFn, removeMarketItemFn, saveMarketItemFn, setMarketVisibilityFn } from "./fns";
import type { MarketItemInput, MarketTab, OwnMarket } from "./market";

export type * from "./market";

export const marketTabQuery = (slug: string) =>
  queryOptions({
    queryKey: ["market", "tab", slug],
    queryFn: (): Promise<MarketTab | null> => marketTabFn({ data: { slug } }),
  });

export const ownMarketQuery = (userId: string) =>
  queryOptions({
    queryKey: ["market", "own", userId],
    queryFn: (): Promise<OwnMarket> => ownMarketFn(),
  });

/** Her edits: her own list comes back in the answer, and every profile's tab goes stale. */
function useOwnChange<T>(userId: string, fn: (input: T) => Promise<OwnMarket>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (own) => {
      qc.setQueryData(ownMarketQuery(userId).queryKey, own);
      return qc.invalidateQueries({ queryKey: ["market", "tab"] });
    },
  });
}

export const useSaveMarketItem = (userId: string) => useOwnChange(userId, (item: MarketItemInput) => saveMarketItemFn({ data: item }));
export const useDeleteMarketItem = (userId: string) => useOwnChange(userId, (id: number) => deleteMarketItemFn({ data: { id } }));
export const useSetMarketVisibility = (userId: string) =>
  useOwnChange(userId, (visibility: Visibility) => setMarketVisibilityFn({ data: { visibility } }));

/** Admins: takes a listing down. */
export function useRemoveMarketItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => removeMarketItemFn({ data: { id, confirm: true } }),
    // Settled, not only on success: a listing someone else already removed answers 404, and the tab drops it too.
    onSettled: () => qc.invalidateQueries({ queryKey: ["market"] }),
  });
}
