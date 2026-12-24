// The Monday Highlights picker's reads and changes; each change answers with the whole picker.
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { adminHighlightsFn, clearHighlightFn, pickHighlightFn } from "./fns";
import type { AdminHighlights } from "./highlights";

export type * from "./highlights";

export const adminHighlightsQuery = queryOptions({
  queryKey: ["highlights", "admin"],
  queryFn: (): Promise<AdminHighlights> => adminHighlightsFn(),
});

function useHighlightsChange<I>(fn: (input: I) => Promise<AdminHighlights>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    // This week's pick marks her card in the directory, and the admin's Home names both weeks'.
    onSuccess: (h) => {
      qc.setQueryData(adminHighlightsQuery.queryKey, h);
      return Promise.all([qc.invalidateQueries({ queryKey: ["lexicon", "directory"] }), qc.invalidateQueries({ queryKey: ["admin", "home"] })]);
    },
    // Refused (no longer eligible, a past Monday): show what now stands.
    onError: () => qc.invalidateQueries({ queryKey: adminHighlightsQuery.queryKey }),
  });
}

export const usePickHighlight = () => useHighlightsChange((input: { week: string; member: string; was?: string | null }) => pickHighlightFn({ data: input }));
export const useClearHighlight = () => useHighlightsChange((input: { week: string; member: string }) => clearHighlightFn({ data: input }));
