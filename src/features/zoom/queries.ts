// The Zoom calendar's reads and changes. Every change reads both lists again, refused or not (a refusal usually means
// the page was behind), and the admin sidebar's counts with them (by key: a member's page loads no admin code).
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { adminZoomHostsFn, askToHostFn, decideZoomHostFn, withdrawZoomFn, zoomCalendarFn, type ZoomAsk, type ZoomDecision } from "./fns";
import type { AdminZoomHost, ZoomMonth } from "./zoom";

/** What members see; hers is marked in it, so it is kept by who is looking. */
export const zoomCalendarQuery = (userId: string) => queryOptions({
  queryKey: ["zoom", "calendar", userId],
  queryFn: (): Promise<ZoomMonth[]> => zoomCalendarFn(),
});

export const adminZoomHostsQuery = queryOptions({
  queryKey: ["zoom", "admin"],
  queryFn: (): Promise<AdminZoomHost[]> => adminZoomHostsFn(),
});

function useZoomChange<I>(fn: (input: I) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    // Awaited, so the button stays busy until the page shows what it did.
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ["zoom"] }), qc.invalidateQueries({ queryKey: ["admin", "counts"] })]),
  });
}

export const useAskToHost = () => useZoomChange((input: ZoomAsk) => askToHostFn({ data: input }));
export const useWithdrawZoom = () => useZoomChange((input: { id: string }) => withdrawZoomFn({ data: input }));
export const useDecideZoomHost = () => useZoomChange((input: ZoomDecision) => decideZoomHostFn({ data: input }));
